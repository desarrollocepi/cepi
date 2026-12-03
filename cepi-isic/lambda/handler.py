"""
cepi-isic-inspect — AWS Lambda de inspección de calidad de fotos clínicas (PAPER §42).

Se invoca por una Function URL (auth NONE). La autenticación es un secreto
compartido: el header `x-cepi-isic-key` tiene que ser igual a la variable de
entorno `CEPI_ISIC_KEY` (comparación en tiempo constante).

POST { "image_b64": "<bytes en base64>", "attachment_id": "<opcional>" }
200  { width, height, brightness, adequate, reasons[], has_face, face_count, attachment_id? }
401  clave ausente o distinta
413  cuerpo de más de 6 MB
400  JSON inválido, sin image_b64 o base64 roto

Mismo resultado que POST /inspect de app.py: los dos usan inspect_core.py.
La Lambda no ve la base ni datos del paciente, y nunca loguea el cuerpo.
"""
import base64
import binascii
import hmac
import json
import os
import sys

try:
    from inspect_core import inspect_bytes, invalid_image_result
except ImportError:  # corrida local desde el repo: inspect_core.py está en cepi-isic/
    sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    from inspect_core import inspect_bytes, invalid_image_result

MAX_BODY_BYTES = 6 * 1024 * 1024   # límite de payload síncrono de Lambda
KEY_HEADER = "x-cepi-isic-key"


def _response(status: int, payload: dict) -> dict:
    return {
        "statusCode": status,
        "headers": {"Content-Type": "application/json"},
        "body": json.dumps(payload, ensure_ascii=False),
    }


def _header(event: dict, name: str) -> str:
    # Las Function URL entregan los headers en minúsculas; por las dudas se normaliza.
    for k, v in (event.get("headers") or {}).items():
        if k.lower() == name:
            return v or ""
    return ""


def _authorized(event: dict) -> bool:
    expected = os.environ.get("CEPI_ISIC_KEY", "")
    if not expected:
        # Sin clave configurada nadie entra: una URL pública sin secreto no se sirve.
        return False
    given = _header(event, KEY_HEADER)
    return hmac.compare_digest(given.encode("utf-8"), expected.encode("utf-8"))


def handler(event, context):  # noqa: ARG001 — firma de Lambda
    if not _authorized(event):
        return _response(401, {"error": "unauthorized"})

    raw = event.get("body") or ""
    if len(raw) > MAX_BODY_BYTES:
        return _response(413, {"error": "payload too large", "max_bytes": MAX_BODY_BYTES})
    if event.get("isBase64Encoded"):
        try:
            raw = base64.b64decode(raw).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError):
            return _response(400, {"error": "invalid body encoding"})

    try:
        body = json.loads(raw)
    except (ValueError, TypeError):
        return _response(400, {"error": "invalid JSON"})
    if not isinstance(body, dict):
        return _response(400, {"error": "invalid JSON"})

    image_b64 = body.get("image_b64")
    attachment_id = body.get("attachment_id")
    if not isinstance(image_b64, str) or not image_b64:
        return _response(400, {"error": "image_b64 is required"})
    try:
        data = base64.b64decode(image_b64, validate=True)
    except (binascii.Error, ValueError):
        return _response(400, {"error": "image_b64 is not valid base64"})

    try:
        result = inspect_bytes(data)
    except Exception as exc:  # noqa: BLE001 — un archivo que no es imagen no es un 500
        result = invalid_image_result(exc)
    if isinstance(attachment_id, str) and attachment_id:
        result["attachment_id"] = attachment_id

    # Solo metadatos: la foto es clínica.
    print(json.dumps({
        "bytes": len(data),
        "adequate": result.get("adequate"),
        "has_face": result.get("has_face"),
    }))
    return _response(200, result)
