# cepi-isic-inspect (AWS Lambda)

Inspección de calidad de fotos clínicas en una Lambda (PAPER §42). La foto se guarda
al instante con `inspeccion_estado = 'pendiente'`; el `clinicalImageProcessor` de
TodoERP la manda acá después y escribe el resultado en la fila.

- `handler.py` — `handler(event, context)` para una Function URL (auth NONE).
  Exige `x-cepi-isic-key` igual a `CEPI_ISIC_KEY`. Cuerpo `{image_b64, attachment_id?}`.
- `../inspect_core.py` — umbrales y lógica, compartidos con `POST /inspect` de `app.py`.
- Solo inspecciona. **No** embebe ni clasifica: esos endpoints de `app.py` son stubs.

## Contrato

```
POST <Function URL>
x-cepi-isic-key: <CEPI_ISIC_KEY>
{"image_b64": "...", "attachment_id": "..."}

200 {width, height, brightness, adequate, reasons[], has_face, face_count, attachment_id?}
401 clave ausente o distinta      413 cuerpo > 6 MB      400 JSON / base64 inválido
```

Un archivo que no es imagen da 200 con `adequate: false` y
`reasons: ["el archivo no es una imagen válida"]`.

## Tests (sin AWS)

```bash
python3 -m venv --copies /tmp/isic-venv          # el disco del repo es NTFS: --copies
/tmp/isic-venv/bin/pip install -r cepi-isic/lambda/requirements-lambda.txt pytest
/tmp/isic-venv/bin/python -I cepi-isic/lambda/test_handler.py
# o: /tmp/isic-venv/bin/python -I -m pytest cepi-isic/lambda/test_handler.py
```

## Despliegue (us-east-2)

Una sola vez por cuenta, o cuando cambie el código. Desde la raíz del repo, con
credenciales de AWS de la cuenta de CEPI:

```bash
# 1. Zip con las dependencias del runtime de Lambda (Docker). ~63 MB, ~184 MB descomprimido.
bash cepi-isic/lambda/build.sh

# 2. Rol de ejecución (solo logs). Lo corre quien tenga permisos de IAM.
bash cepi-isic/lambda/create-role.sh

# 3. Clave compartida: generarla UNA vez y guardarla (va también al vault de prod).
export CEPI_ISIC_KEY="$(openssl rand -hex 32)"

# 4. Función + Function URL + permisos públicos de la URL. Idempotente.
#    El zip pesa más de 50 MB: se sube a un bucket privado
#    cepi-lambda-artifacts-<cuenta>-us-east-2 (lo crea si falta; LAMBDA_ARTIFACT_BUCKET
#    para usar otro).
bash cepi-isic/lambda/deploy.sh
#    → imprime CEPI_ISIC_INSPECT_URL=https://xxxx.lambda-url.us-east-2.on.aws/
#    → humo: sin clave tiene que responder 401
```

Probar con clave (opcional):

```bash
python3 -c 'import base64,json,sys; print(json.dumps({"image_b64": base64.b64encode(open(sys.argv[1],"rb").read()).decode()}))' foto.jpg > /tmp/body.json
curl -s -X POST -H "x-cepi-isic-key: $CEPI_ISIC_KEY" -H 'Content-Type: application/json' \
  --data @/tmp/body.json "$CEPI_ISIC_INSPECT_URL"
```

Actualizar el código: `build.sh` y `deploy.sh` de nuevo, con la MISMA `CEPI_ISIC_KEY`
(deploy.sh reescribe las variables de entorno de la función).

Rotar la clave: `deploy.sh` con la nueva y cambiarla en el vault de prod; entre los dos
pasos las fotos quedan `pendiente` y reintentan (401 cuenta como fallo transitorio, hasta 5
intentos en ~8 min; si se pasa, ponerlas en `pendiente` de nuevo con SQL).

## Lado TodoERP (prod)

En el vault, namespace `cepi-prod`:

```
CEPI_ISIC_INSPECT_URL=https://xxxx.lambda-url.us-east-2.on.aws/
CEPI_ISIC_KEY=<la misma clave>
```

Y **sin** `CEPI_ISIC_URL`: apunta al servicio de stubs y escribiría clasificaciones falsas.
