"""
Núcleo de la inspección de calidad de una foto clínica (PAPER §10, §42).

Lo importan `app.py` (POST /inspect, servicio FastAPI de dev) y la Lambda
(`lambda/handler.py`, prod). Los umbrales y los textos de los motivos viven SOLO
acá para que los dos caminos no puedan divergir.

Real, no stub: dimensiones, brillo medio y detección de rostro con la haar
cascade de OpenCV.
"""
import io
from typing import List

import cv2
import numpy as np
from PIL import Image

# Umbrales de aceptación de una foto de lesión (PAPER §10, §42.4).
MIN_SIDE_PX = 480          # el lado menor tiene que tener al menos esto
BRIGHTNESS_MIN = 40.0      # luma media por debajo → subexpuesta
BRIGHTNESS_MAX = 220.0     # luma media por encima → sobreexpuesta

INVALID_IMAGE_REASON = "el archivo no es una imagen válida"

_FACE_CASCADE = cv2.CascadeClassifier(
    cv2.data.haarcascades + "haarcascade_frontalface_default.xml"
)


def inspect_bytes(data: bytes) -> dict:
    """Dimensiones, brillo medio y presencia de rostro de una imagen.

    Lanza una excepción si `data` no es una imagen que Pillow pueda abrir; quien
    llama decide cómo reportarlo (ver `invalid_image_result`).
    """
    pil = Image.open(io.BytesIO(data)).convert("RGB")
    width, height = pil.size

    gray = pil.convert("L")
    brightness = float(np.asarray(gray, dtype=np.float32).mean())

    reasons: List[str] = []
    short_side = min(width, height)
    if short_side < MIN_SIDE_PX:
        reasons.append(
            f"resolución insuficiente ({width}x{height}px, mínimo "
            f"{MIN_SIDE_PX}px en el lado menor)"
        )
    if brightness < BRIGHTNESS_MIN:
        reasons.append(f"imagen subexpuesta (brillo medio {brightness:.0f}/255)")
    elif brightness > BRIGHTNESS_MAX:
        reasons.append(f"imagen sobreexpuesta (brillo medio {brightness:.0f}/255)")

    # Rostro: haar cascade de OpenCV sobre la imagen en grises.
    cv_gray = cv2.cvtColor(np.asarray(pil), cv2.COLOR_RGB2GRAY)
    faces = _FACE_CASCADE.detectMultiScale(
        cv_gray, scaleFactor=1.1, minNeighbors=5, minSize=(60, 60)
    )
    has_face = len(faces) > 0

    return {
        "width": width,
        "height": height,
        "brightness": round(brightness, 1),
        "adequate": len(reasons) == 0,
        "reasons": reasons,
        "has_face": has_face,
        "face_count": int(len(faces)),
    }


def invalid_image_result(exc: Exception) -> dict:
    """Respuesta para un archivo que no se pudo abrir como imagen."""
    return {
        "error": f"no pude procesar la imagen: {exc}",
        "adequate": False,
        "reasons": [INVALID_IMAGE_REASON],
        "has_face": False,
    }
