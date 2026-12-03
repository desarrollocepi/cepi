#!/usr/bin/env bash
# Crea el rol de ejecución de la Lambda cepi-isic-inspect si no existe (PAPER §42.5).
# Solo AWSLambdaBasicExecutionRole: logs en CloudWatch, nada más. La Lambda no lee
# S3 ni ningún otro recurso de la cuenta.
#
# Aparte de deploy.sh porque crear IAM puede pedir credenciales que solo tiene el
# dueño. Idempotente: si el rol ya existe, solo se asegura la política.
#
# Uso: bash cepi-isic/lambda/create-role.sh
set -euo pipefail

ROLE_NAME="cepi-isic-inspect-role"
POLICY_ARN="arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"

TRUST='{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Principal": { "Service": "lambda.amazonaws.com" },
    "Action": "sts:AssumeRole"
  }]
}'

if aws iam get-role --role-name "$ROLE_NAME" >/dev/null 2>&1; then
  echo "rol $ROLE_NAME ya existe"
else
  aws iam create-role --role-name "$ROLE_NAME" \
    --assume-role-policy-document "$TRUST" \
    --description "cepi-isic-inspect: solo logs (PAPER 42)" >/dev/null
  echo "rol $ROLE_NAME creado"
fi

aws iam attach-role-policy --role-name "$ROLE_NAME" --policy-arn "$POLICY_ARN"
aws iam get-role --role-name "$ROLE_NAME" --query 'Role.Arn' --output text
