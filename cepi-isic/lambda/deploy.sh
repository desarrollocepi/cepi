#!/usr/bin/env bash
# Crea o actualiza la Lambda cepi-isic-inspect y su Function URL (PAPER §42).
# Idempotente: correrlo dos veces deja lo mismo.
#
# Requisitos:
#   - dist/cepi-isic-inspect.zip (bash build.sh)
#   - el rol cepi-isic-inspect-role (bash create-role.sh)
#   - CEPI_ISIC_KEY en el entorno: el secreto compartido con TodoERP. Nunca en el repo.
#
# Uso:
#   CEPI_ISIC_KEY="$(openssl rand -hex 32)" bash cepi-isic/lambda/deploy.sh
#   (la misma clave va al vault de prod; ver README.md)
#
# Variables opcionales:
#   AWS_REGION              (us-east-2)
#   LAMBDA_ARTIFACT_BUCKET  bucket privado para subir el zip si pesa más de 50 MB
#                           (por defecto cepi-lambda-artifacts-<cuenta>-<región>; se crea)
set -euo pipefail

: "${CEPI_ISIC_KEY:?Falta CEPI_ISIC_KEY (el secreto compartido con TodoERP)}"
if [ "${#CEPI_ISIC_KEY}" -lt 32 ]; then
  echo "ERROR: CEPI_ISIC_KEY tiene que tener al menos 32 caracteres (openssl rand -hex 32)" >&2
  exit 1
fi

HERE="$(cd "$(dirname "$0")" && pwd)"
ZIP="$HERE/dist/cepi-isic-inspect.zip"
REGION="${AWS_REGION:-us-east-2}"
export AWS_REGION="$REGION" AWS_DEFAULT_REGION="$REGION"
FUNCTION="cepi-isic-inspect"
ROLE_NAME="cepi-isic-inspect-role"
RUNTIME="python3.12"
MEMORY=1024
TIMEOUT=30

[ -f "$ZIP" ] || { echo "ERROR: no existe $ZIP; corre build.sh antes" >&2; exit 1; }

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
ROLE_ARN="arn:aws:iam::$ACCOUNT:role/$ROLE_NAME"
echo "== cuenta $ACCOUNT, región $REGION"

aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1 \
  || { echo "ERROR: falta el rol $ROLE_NAME; corre create-role.sh" >&2; exit 1; }

# El secreto va por archivo (umask 077), no en la línea de comandos: `ps` lo vería.
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
umask 077
python3 -I - "$TMP/env.json" <<'PY'
import json, os, sys
json.dump({"Variables": {"CEPI_ISIC_KEY": os.environ["CEPI_ISIC_KEY"]}}, open(sys.argv[1], "w"))
PY

# Subida directa hasta 50 MB; más grande, por S3.
ZIP_BYTES=$(stat -c %s "$ZIP")
CODE_ARGS=()
CREATE_CODE_ARGS=()
if [ "$ZIP_BYTES" -le $((50 * 1024 * 1024)) ]; then
  CODE_ARGS=(--zip-file "fileb://$ZIP")
  CREATE_CODE_ARGS=("${CODE_ARGS[@]}")
else
  BUCKET="${LAMBDA_ARTIFACT_BUCKET:-cepi-lambda-artifacts-$ACCOUNT-$REGION}"
  if ! aws s3api head-bucket --bucket "$BUCKET" >/dev/null 2>&1; then
    echo "== creando bucket privado $BUCKET"
    aws s3api create-bucket --bucket "$BUCKET" \
      --create-bucket-configuration "LocationConstraint=$REGION" >/dev/null
    aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration \
      BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  fi
  KEY="cepi-isic-inspect/$(date -u +%Y%m%dT%H%M%SZ)-$(sha256sum "$ZIP" | cut -c1-12).zip"
  echo "== subiendo el zip ($((ZIP_BYTES / 1024 / 1024)) MB) a s3://$BUCKET/$KEY"
  aws s3 cp "$ZIP" "s3://$BUCKET/$KEY" --only-show-errors
  CODE_ARGS=(--s3-bucket "$BUCKET" --s3-key "$KEY")
  # create-function no acepta --s3-bucket/--s3-key: pide --code.
  CREATE_CODE_ARGS=(--code "S3Bucket=$BUCKET,S3Key=$KEY")
fi

if aws lambda get-function --function-name "$FUNCTION" >/dev/null 2>&1; then
  echo "== actualizando código de $FUNCTION"
  aws lambda update-function-code --function-name "$FUNCTION" --architectures x86_64 \
    "${CODE_ARGS[@]}" >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FUNCTION"
  echo "== actualizando configuración"
  aws lambda update-function-configuration --function-name "$FUNCTION" \
    --runtime "$RUNTIME" --handler handler.handler --role "$ROLE_ARN" \
    --memory-size "$MEMORY" --timeout "$TIMEOUT" \
    --environment "file://$TMP/env.json" >/dev/null
  aws lambda wait function-updated-v2 --function-name "$FUNCTION"
else
  echo "== creando $FUNCTION"
  # Un rol recién creado tarda unos segundos en poder asumirse: se reintenta.
  for i in 1 2 3 4 5 6; do
    if aws lambda create-function --function-name "$FUNCTION" \
        --runtime "$RUNTIME" --architectures x86_64 --handler handler.handler \
        --role "$ROLE_ARN" --memory-size "$MEMORY" --timeout "$TIMEOUT" \
        --environment "file://$TMP/env.json" \
        --description "Inspección de calidad de fotos clínicas (cepi PAPER 42)" \
        "${CREATE_CODE_ARGS[@]}" >/dev/null; then
      break
    fi
    [ "$i" = 6 ] && { echo "ERROR: no se pudo crear la función" >&2; exit 1; }
    echo "   reintento en 10 s (rol aún no propagado)"; sleep 10
  done
  aws lambda wait function-active-v2 --function-name "$FUNCTION"
fi

# Function URL con auth NONE: la autenticación es el header x-cepi-isic-key.
if ! aws lambda get-function-url-config --function-name "$FUNCTION" >/dev/null 2>&1; then
  echo "== creando Function URL"
  aws lambda create-function-url-config --function-name "$FUNCTION" --auth-type NONE >/dev/null
fi

# Permisos públicos de la URL. Desde octubre de 2025 AWS pide los dos: InvokeFunctionUrl
# y InvokeFunction restringido a llamadas por la URL. Si ya están, add-permission
# responde ResourceConflictException y se sigue.
add_perm() {
  local out
  if ! out=$(aws lambda add-permission --function-name "$FUNCTION" "$@" 2>&1); then
    if grep -q ResourceConflictException <<<"$out"; then return 0; fi
    echo "$out" >&2; return 1
  fi
}
add_perm --statement-id FunctionURLAllowPublicAccess \
  --action lambda:InvokeFunctionUrl --principal '*' --function-url-auth-type NONE
add_perm --statement-id FunctionURLAllowInvokeAction \
  --action lambda:InvokeFunction --principal '*' --invoked-via-function-url

URL=$(aws lambda get-function-url-config --function-name "$FUNCTION" --query FunctionUrl --output text)
echo
echo "Function URL: $URL"
echo "CEPI_ISIC_INSPECT_URL=$URL"

# Humo: sin clave tiene que dar 401.
CODE=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "$URL" || true)
echo "humo sin clave → HTTP $CODE (se espera 401)"
