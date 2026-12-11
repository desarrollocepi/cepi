# e2e-local — varios usuarios a la vez contra el stack local

Suite de Playwright para lo que solo se ve con **dos sesiones abiertas**: lo que hace una,
la otra lo ve sin recargar (PAPER §43). Corre contra el stack local con los usuarios demo.
La guardia de `beforeAll` aborta si la URL no es `localhost`: escribe datos.

## Cómo correrla

```bash
# 1. Stack local (cepi-bot sin canales ni LLM: ver ⚠️ en CLAUDE.md)
cd TodoERP/backend && NODE_ENV=development STAGE=DEVELOP PORT=3001 CEPI_MEDICAL=1 \
  node --loader ts-node/esm src/app.ts
cd cepi-bot && PORT=3002 TODOERP_API_URL=http://localhost:3001 TELEGRAM_BOT_TOKEN= \
  TELEGRAM_PUBLIC_URL= CEPI_LLM_PROVIDER=stub DEEPSEEK_API_KEY= WHATSAPP_TOKEN= \
  WHATSAPP_WEBHOOK_PORT=19997 TELEGRAM_WEBHOOK_PORT=19998 node --loader ts-node/esm src/server.ts
cd cepi-frontend && node node_modules/vite/bin/vite.js --port 5174

# 2. La suite
cd cepi-frontend
node ../node_modules/@playwright/test/cli.js test -c e2e-local/playwright.config.mjs
```

| Variable | Para qué | Por defecto |
|---|---|---|
| `E2E_LOCAL_BASE` | URL de la web local | `http://localhost:5174` |
| `E2E_LOCAL_PASSWORD` | Clave de los usuarios demo | `Admin123!` |
| `E2E_HEADED=1` | Ver los navegadores | headless |

## `vivo.spec.mjs` — tiempo real (PAPER §43.2)

A = `primario@cepi.local`, B = `super@cepi.local`. Paciente de prueba «E2E Vivo Dos
Usuarios», cédula `1234500088`, sin celular ni email, con una consulta abierta (se crean la
primera vez y se reutilizan). Cada cambio de A tiene que verse en B en **menos de 3 s y sin
recargar** (una marca en `window` lo comprueba). Con el stream conectado, el sondeo de
respaldo es de 30–60 s: si el cambio llega en 3 s, lo trajo el aviso en vivo.

| Test | Qué comprueba |
|---|---|
| 01 | Las dos sesiones abren el stream (`<html data-realtime="on">`) |
| 02 | A cambia la prioridad → B la ve en la franja |
| 03 | … y en el chip de su lista de pacientes |
| 04 | Un mensaje de A aparece en el hilo de B |
| 05 | B en la pestaña Ficha ve la prioridad nueva |
| 06 | B pierde la red, A cambia algo, B vuelve: se reconecta y relee (resync) |
| 07 | Con el stream vivo no hay sondeo rápido del hilo (≤ 1 pedido en 12 s) |
| 08 | **Control**: una tercera sesión con `/api/events` bloqueado NO ve el cambio en 3 s |

Al final la prioridad de la consulta queda vacía.

## `sinleer.spec.mjs` — no leídos en la lista (PAPER §43.4)

A = primario escribe notas en el paciente «E2E SinLeer Lista»; B = super mira la lista.

| # | Qué prueba |
|---|---|
| 01 | La nota de A le aparece a B como número en la fila en < 3 s, sin recargar; a A no |
| 02 | El chip «Sin leer · N» cuenta y filtra |
| 03 | B abre el paciente: se marca visto, y en su otra pestaña la marca se apaga sola |
| 04 | Con el paciente abierto, lo que escribe A ya cuenta como visto |
| 05 | **Control**: sin `/api/events`, nada pide los no leídos en 3 s; recargando a mano sí aparece |

## `cerrar.spec.mjs` — «Cerrar» la consulta; responder no archiva (PAPER §43.5)

A = primario cierra la consulta de «E2E Cerrar Consulta», que tiene una revisión pedida a
B = super. B mira la lista sin buscar.

| # | Qué prueba |
|---|---|
| 01 | La abierta sale en la lista de B y en su cola de revisión; «Cerrar» habilitado |
| 02 | A cierra sin diálogo: botón gris «ya está cerrada», estado `cerrado`, nota firmada |
| 03 | La fila sale de la lista de B en < 3 s sin recargar; su revisión se apagó |
| 04 | Con «Cerrada» B la encuentra; abrirla no crea otra consulta y «Cerrar» está gris |
| 05 | Pasada a `respondida` vuelve a la lista de B en vivo, y «Cerrar» se habilita solo |

## `avisos.spec.mjs` — notificaciones obligatorias y suscripciones (PAPER §43.3)

A = primario actúa sobre «E2E Avisos Campana»; B = super configura y mira su campana.
Arrancar el backend con `NOTIFY_DEDUPE_SECONDS=5` para poder repetir la suite seguido (en
prod, 60 s: el mismo aviso no se repite dentro de esa ventana).

| # | Qué prueba |
|---|---|
| 01 | «⚙️ Notificaciones» desde el menú: los 9 eventos, con el motivo de lo obligatorio |
| 02 | B se suscribe a «Cambió la prioridad» de toda la org y queda guardado |
| 03 | A cambia la prioridad: la campana de B suma 1 en < 3 s sin recargar, con el mensaje |
| 04 | Desuscrito, el mismo cambio no le llega |
| 05 | Obligatorio: sin suscribirse, le llega el cierre de una consulta que le derivaron |

## `diagnostico.spec.mjs` — Dg del primario y del especialista (PAPER §43.6)

A = primario envía «E2E Dg Doble» con su Dg; B = super responde desde el formulario.

| # | Qué prueba |
|---|---|
| 01 | B responde con otro Dg: la consulta guarda `diagnostico_primario` y `diagnostico_especialista` |
| 02 | A los ve en la ficha (respuesta del especialista) sin recargar |
| 03 | Y en la evolución, en la primera cita |
| 04 | B ve la asertividad del primario en Reportes y los dos Dg en la fila del caso |
| 05 | Una segunda derivación no pisa el Dg del primario; la evolución de A se actualiza sola |
