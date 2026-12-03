#!/usr/bin/env bash
# Arma dist/cepi-isic-inspect.zip para la Lambda (PAPER §42).
#
# Las dependencias se instalan DENTRO de la imagen de build de SAM para python3.12
# (Amazon Linux, x86_64): las ruedas de numpy/opencv tienen que ser las del runtime
# de Lambda, no las de esta máquina.
#
# Uso: bash cepi-isic/lambda/build.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ISIC_DIR="$(dirname "$HERE")"
DIST="$HERE/dist"
BUILD="$HERE/build"
ZIP="$DIST/cepi-isic-inspect.zip"
IMAGE="public.ecr.aws/sam/build-python3.12"

rm -rf "$BUILD" "$ZIP"
mkdir -p "$BUILD" "$DIST"

echo "== dependencias (en $IMAGE, linux/amd64)"
docker run --rm --platform linux/amd64 \
  -v "$HERE:/src:ro" -v "$BUILD:/out" \
  --user "$(id -u):$(id -g)" -e HOME=/tmp \
  "$IMAGE" \
  pip install --no-cache-dir --only-binary=:all: \
    -r /src/requirements-lambda.txt -t /out

echo "== código"
cp "$HERE/handler.py" "$ISIC_DIR/inspect_core.py" "$BUILD/"

echo "== limpieza (tests, cachés, metadatos de pip)"
find "$BUILD" -type d \( -name '__pycache__' -o -name 'tests' -o -name 'test' \) -prune -exec rm -rf {} +
find "$BUILD" -type f \( -name '*.pyc' -o -name '*.pyo' \) -delete
# Los .pyi y los headers de numpy no hacen falta en runtime.
find "$BUILD" -type f -name '*.pyi' -delete
rm -rf "$BUILD"/numpy/_core/include "$BUILD"/numpy/f2py "$BUILD"/bin
# De las cascadas de OpenCV solo se usa la de rostro frontal (~10 MB menos).
find "$BUILD/cv2/data" -type f -name '*.xml' ! -name 'haarcascade_frontalface_default.xml' -delete

UNZIPPED=$(du -sb "$BUILD" | cut -f1)
echo "== tamaño descomprimido: $((UNZIPPED / 1024 / 1024)) MB (límite de Lambda: 250 MB)"
if [ "$UNZIPPED" -gt $((250 * 1024 * 1024)) ]; then
  echo "ERROR: supera los 250 MB descomprimidos" >&2
  exit 1
fi

(cd "$BUILD" && zip -qr9 "$ZIP" .)
echo "== $ZIP ($(( $(stat -c %s "$ZIP") / 1024 / 1024 )) MB comprimido)"
