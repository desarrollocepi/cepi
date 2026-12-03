"""
Tests del handler de la Lambda (PAPER §42). Corren sin AWS.

    python3 -I cepi-isic/lambda/test_handler.py          # sin pytest
    python3 -I -m pytest cepi-isic/lambda/test_handler.py

Necesitan numpy, pillow y opencv-python-headless (requirements-lambda.txt).
"""
import base64
import io
import json
import os
import sys
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.dirname(HERE))

os.environ["CEPI_ISIC_KEY"] = "test-key-0123456789abcdef0123456789"

import numpy as np  # noqa: E402
from PIL import Image  # noqa: E402

import handler as lam  # noqa: E402

KEY = os.environ["CEPI_ISIC_KEY"]


def _png(width: int, height: int, value: int) -> bytes:
    """Imagen sintética: ruido suave alrededor de `value` (sin rostro)."""
    rng = np.random.default_rng(42)
    arr = np.clip(rng.normal(value, 12, (height, width, 3)), 0, 255).astype(np.uint8)
    buf = io.BytesIO()
    Image.fromarray(arr, "RGB").save(buf, format="PNG")
    return buf.getvalue()


def _event(body, key=KEY, raw=False):
    headers = {"content-type": "application/json"}
    if key is not None:
        headers["x-cepi-isic-key"] = key
    return {"headers": headers, "body": body if raw else json.dumps(body), "isBase64Encoded": False}


def _call(event):
    r = lam.handler(event, None)
    return r["statusCode"], json.loads(r["body"])


class HandlerTests(unittest.TestCase):
    def test_without_key_is_401(self):
        status, body = _call(_event({"image_b64": "AAAA"}, key=None))
        self.assertEqual(status, 401)
        self.assertEqual(body["error"], "unauthorized")

    def test_wrong_key_is_401(self):
        status, _ = _call(_event({"image_b64": "AAAA"}, key="otra-clave"))
        self.assertEqual(status, 401)

    def test_unset_server_key_rejects_everything(self):
        old = os.environ.pop("CEPI_ISIC_KEY")
        try:
            status, _ = _call(_event({"image_b64": "AAAA"}, key=""))
            self.assertEqual(status, 401)
        finally:
            os.environ["CEPI_ISIC_KEY"] = old

    def test_payload_over_6mb_is_413(self):
        big = "A" * (6 * 1024 * 1024 + 1)
        status, _ = _call(_event(big, raw=True))
        self.assertEqual(status, 413)

    def test_bad_json_and_missing_image_are_400(self):
        self.assertEqual(_call(_event("{no es json", raw=True))[0], 400)
        self.assertEqual(_call(_event({"attachment_id": "x"}))[0], 400)
        self.assertEqual(_call(_event({"image_b64": "%%%no-base64%%%"}))[0], 400)

    def test_synthetic_image_is_adequate(self):
        img = base64.b64encode(_png(640, 520, 128)).decode()
        status, body = _call(_event({"image_b64": img, "attachment_id": "att-1"}))
        self.assertEqual(status, 200)
        self.assertTrue(body["adequate"], body)
        self.assertEqual(body["reasons"], [])
        self.assertEqual((body["width"], body["height"]), (640, 520))
        self.assertFalse(body["has_face"])
        self.assertEqual(body["attachment_id"], "att-1")

    def test_dark_image_is_not_adequate(self):
        img = base64.b64encode(_png(640, 520, 15)).decode()
        status, body = _call(_event({"image_b64": img}))
        self.assertEqual(status, 200)
        self.assertFalse(body["adequate"])
        self.assertTrue(any("subexpuesta" in r for r in body["reasons"]), body["reasons"])
        self.assertNotIn("attachment_id", body)

    def test_small_image_reports_resolution(self):
        img = base64.b64encode(_png(300, 200, 128)).decode()
        _, body = _call(_event({"image_b64": img}))
        self.assertFalse(body["adequate"])
        self.assertTrue(any("resolución insuficiente" in r for r in body["reasons"]))

    def test_not_an_image_is_200_inadequate(self):
        img = base64.b64encode(b"esto no es una imagen").decode()
        status, body = _call(_event({"image_b64": img}))
        self.assertEqual(status, 200)
        self.assertFalse(body["adequate"])
        self.assertEqual(body["reasons"], ["el archivo no es una imagen válida"])

    def test_base64_encoded_body_from_function_url(self):
        img = base64.b64encode(_png(640, 520, 128)).decode()
        raw = base64.b64encode(json.dumps({"image_b64": img}).encode()).decode()
        ev = _event(raw, raw=True)
        ev["isBase64Encoded"] = True
        status, body = _call(ev)
        self.assertEqual(status, 200)
        self.assertTrue(body["adequate"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
