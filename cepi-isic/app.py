"""
cepi-isic — FastAPI service for image embeddings and classifications.

PAPER §10.3 / §10.4 Fase 6. /embed and /classify/* run in **stub mode**
(random numbers: dev only — CEPI_ISIC_URL must never point here in prod,
PAPER §42.6). Only /inspect is real; in prod it runs as an AWS Lambda
(lambda/handler.py) sharing inspect_core.py with this file. Stub mode:
deterministic random embeddings (per attachment_id seed) and
plausibly-distributed multiclass + binary triage scores. No real
GPU/model dependency, so the rest of the medical stack can integrate
end-to-end without waiting on weights.

Swap the stub for a real ResNet/EfficientNet by replacing
`embed_image()` and `classify_image()` — the HTTP contract stays the same.

Endpoints:
  GET  /health
  POST /embed             { attachment_id, model_id }
                          → { embedding: number[], dim }
  POST /classify/triage   { attachment_id, model_id }
                          → { labels: [{label, confidence}], raw }
  POST /classify/multiclass { attachment_id, model_id }
                          → { labels: [{label, confidence} x7], raw }
  POST /inspect           { attachment_id, file_url, auth? }
                          → { width, height, brightness, adequate,
                              reasons[], has_face }   (real, not stub)
"""
import hashlib
import os
import random
from typing import List, Optional

import numpy as np
from fastapi import FastAPI
from pydantic import BaseModel

import urllib.request

from inspect_core import inspect_bytes, invalid_image_result

PORT = int(os.environ.get("CEPI_ISIC_PORT", "8000"))

# Default dims must match models_registry seeds in TodoERP.
DEFAULT_EMBED_DIM = 2048   # isic-resnet50-v1

HAM10000_LABELS = ["akiec", "bcc", "bkl", "df", "mel", "nv", "vasc"]

app = FastAPI(title="cepi-isic", version="0.1.0")


def _seeded_rng(seed: str) -> random.Random:
    """Deterministic RNG keyed off attachment_id so re-classifying the same
    image yields the same numbers."""
    h = int(hashlib.sha256(seed.encode("utf-8")).hexdigest(), 16) & 0xFFFFFFFF
    return random.Random(h)


class EmbedReq(BaseModel):
    attachment_id: str
    model_id: str = "isic-resnet50-v1"
    dim: int | None = None


class ClassifyReq(BaseModel):
    attachment_id: str
    model_id: str


@app.get("/health")
def health():
    return {"ok": True, "service": "cepi-isic", "mode": "stub"}


@app.post("/embed")
def embed(req: EmbedReq):
    rng = _seeded_rng(f"emb:{req.model_id}:{req.attachment_id}")
    dim = req.dim or DEFAULT_EMBED_DIM
    # Random unit-ish vector with a stable seed.
    vec = np.array([rng.gauss(0, 1) for _ in range(dim)], dtype=np.float32)
    norm = float(np.linalg.norm(vec))
    if norm > 0:
        vec = vec / norm
    return {"embedding": vec.tolist(), "dim": dim, "stub": True}


@app.post("/classify/triage")
def classify_triage(req: ClassifyReq):
    """Binary triage (melanoma sospechoso / no melanoma). ~12% positive rate
    so the agent's escalation logic actually fires sometimes in dev."""
    rng = _seeded_rng(f"triage:{req.model_id}:{req.attachment_id}")
    melanoma = rng.random() < 0.12
    p_mel = rng.uniform(0.65, 0.97) if melanoma else rng.uniform(0.02, 0.35)
    labels = [
        {"label": "melanoma",    "confidence": round(p_mel,        3)},
        {"label": "no_melanoma", "confidence": round(1 - p_mel,    3)},
    ]
    labels.sort(key=lambda x: -x["confidence"])
    return {"labels": labels, "raw": {"source": "stub", "p_melanoma": p_mel}}


# ── Image inspection (real, not stub) ──────────────────────────────────────
# Quality (resolution + lighting) + face detection on a clinical image. The core
# (thresholds, reasons, face cascade) lives in inspect_core.py, shared with the
# AWS Lambda that runs it in prod (PAPER §42) so both paths can't drift.
# Here the caller passes a fully-qualified, authenticated file URL.

class InspectReq(BaseModel):
    attachment_id: str
    # Fully-qualified URL to fetch the image binary (e.g. TodoERP
    # /api/attachments/<id>/file). Optional only for tests that pass bytes.
    file_url: Optional[str] = None
    # Bearer token forwarded to the file URL, if it needs auth.
    auth: Optional[str] = None
    # API-key fallback (machine-to-machine) for the file URL.
    api_key: Optional[str] = None


def _fetch_image_bytes(req: InspectReq) -> bytes:
    if not req.file_url:
        raise ValueError("file_url is required")
    headers = {}
    if req.auth:
        headers["Authorization"] = req.auth
    if req.api_key:
        headers["x-api-key"] = req.api_key
    http_req = urllib.request.Request(req.file_url, headers=headers)
    with urllib.request.urlopen(http_req, timeout=20) as resp:
        return resp.read()


@app.post("/inspect")
def inspect(req: InspectReq):
    """Real quality + face inspection of a lesion image. Returns
    {width, height, brightness, adequate, reasons[], has_face}."""
    try:
        data = _fetch_image_bytes(req)
    except Exception as exc:  # noqa: BLE001
        return {
            "attachment_id": req.attachment_id,
            "error": f"no pude leer la imagen: {exc}",
            "adequate": False,
            "reasons": ["no se pudo descargar/abrir la imagen"],
            "has_face": False,
        }
    try:
        result = inspect_bytes(data)
    except Exception as exc:  # noqa: BLE001
        return {"attachment_id": req.attachment_id, **invalid_image_result(exc)}
    result["attachment_id"] = req.attachment_id
    return result


@app.post("/classify/multiclass")
def classify_multiclass(req: ClassifyReq):
    """HAM10000 7-class multiclass; returns full distribution sorted by
    confidence so the bot can pick the top-3."""
    rng = _seeded_rng(f"multi:{req.model_id}:{req.attachment_id}")
    raw = [(lbl, rng.expovariate(1.0)) for lbl in HAM10000_LABELS]
    s = sum(v for _, v in raw)
    dist = [(lbl, v / s) for lbl, v in raw]
    dist.sort(key=lambda x: -x[1])
    labels = [{"label": lbl, "confidence": round(p, 3)} for lbl, p in dist]
    return {"labels": labels, "raw": {"source": "stub"}}


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=PORT)
