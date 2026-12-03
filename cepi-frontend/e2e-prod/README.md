# e2e-prod — recorrido de la web contra producción

Suite de Playwright que prueba de punta a punta las funciones nuevas de la web en
**https://telemedicina.cepi.ec**, con la cuenta demo del revisor de tiendas. Esa cuenta vive
solo en la organización sandbox `cepi-testing` (D-Aux-21): nada de lo que hace la suite
alcanza a pacientes ni a médicos de Telemedicina o del Consultorio.

## Cómo correrla

```bash
cd cepi-frontend
node ../node_modules/@playwright/test/cli.js test -c e2e-prod/playwright.config.mjs
# o, si npx funciona en este disco (en NTFS puede dar «Exec format error»):
npx playwright test -c e2e-prod/playwright.config.mjs
```

`@playwright/test` está instalado en la raíz del repo (`/node_modules`), no en
`cepi-frontend/node_modules`; Node lo encuentra subiendo de carpeta. Los navegadores son los de
`~/.cache/ms-playwright` (chromium 1217 para Playwright 1.59).

Variables:

| Variable | Para qué | Por defecto |
|---|---|---|
| `E2E_EMAIL`, `E2E_PASSWORD` | Cuenta con la que se entra | `CEPI_REVISOR_EMAIL` y `CEPI_REVISOR_PASSWORD` del `.env` de la raíz, leídos al correr y nunca impresos |
| `E2E_BASE` | URL de la app | `https://telemedicina.cepi.ec` |
| `E2E_HEADED=1` | Ver el navegador | headless |
| `E2E_KEEP_AUTH=1` | No borrar `.auth/` al final (depurar) | se borra |

Un solo test: `… test -c e2e-prod/playwright.config.mjs -g "03 ·"`.
El informe HTML queda en `e2e-prod/report/` (`… show-report e2e-prod/report`); trazas y
capturas de los fallos, en `e2e-prod/test-results/`. Las dos carpetas y `.auth/` están en
`.gitignore`.

Vitest no la recoge: `vite.config.js` limita los tests de componentes a `tests/**/*.test.js`.

## Seguridad (en el código, no solo aquí)

- **Guardia de sandbox.** `global-setup.mjs` entra por API y lee la org activa con
  `/api/auth/me`. Si no es `cepi-testing`, o si la cuenta pertenece a cualquier otra org,
  la corrida aborta antes del primer test con «ABORTADO POR SEGURIDAD». Cada test vuelve a
  comprobar la sesión que usa la página, y `lib.mjs` bloquea cualquier escritura por API de
  un proceso que no pasó esa comprobación.
- **Paciente de prueba.** Uno solo, «E2E Prueba Automatizada», cédula `1234500099`, **sin
  celular ni email**: ningún aviso sale por WhatsApp ni por correo hacia una persona. Se crea
  la primera vez y se reutiliza (la cuenta puede no tener permiso para borrar pacientes). Si
  alguien le pone contacto, el setup se lo quita.
- **Eventos del calendario.** Motivo con prefijo «E2E». Participantes: solo el revisor y,
  en la cirugía, el colega de la sandbox (el otro miembro del grupo «todos», que se descubre al
  correr). Cada evento creado se anota en `.auth/created-events.json` y se cancela al final
  (`afterAll` y `global-teardown`), aunque el test falle. Además se cancela cualquier evento
  «E2E» que siga vigente en el paciente de prueba (por si una corrida anterior se cortó).
- **Prioridad.** Solo en las consultas del paciente de prueba; al final queda vacía.
- **Turnos.** No se asignan ni se quitan.
- **Fotos y bot.** No se sube ninguna foto de lesión (dispararía el clasificador ISIC) ni se
  manda ningún mensaje al bot (costo de LLM).
- **Términos.** Si tras el login sale el modal de términos, se aceptan (la cuenta es demo).

## Qué toca cada test en producción

| Test | Qué hace | Escrituras en prod (todas en `cepi-testing`) |
|---|---|---|
| setup | Login por API, guardia, paciente de prueba, colega | Crea el paciente la primera vez; un login |
| 01 Login y menú | Login por la UI, menú con Calendario y Reportes, sin Controles ni Turnos; `/#/controles` y `/#/turnos` llevan a `/#/calendario` | Un login; acepta términos si los pide |
| 02 Calendario | Mes, chips de filtro, «Turnos por semana» (8 semanas), «Responsable de turno hoy» | Ninguna |
| 03 Cita | ＋ Cita para el paciente de prueba (miércoles próximo, 07:15, médico = revisor) → reprogramar a 08:20 → marcar realizada → cancelar con motivo | Crea, edita y cancela 1 evento. El revisor es el único participante |
| 04 Cirugía | ＋ Cirugía (jueves próximo) con revisor (cirujano) y colega, con lugar → detalle → cancelar | Crea y cancela 1 evento. El colega recibe el aviso de alta y de cancelación |
| 05 Evolución | Dos filas en «Agendar citas y cirugías» (cita y cirugía, viernes próximo) → «Agendar» sin escribir evolución → «Próximas citas y cirugías» → enlace a `/#/calendario?dia=…` | Crea 2 eventos (solo el revisor) y los cancela |
| 06 Ficha | Sin botón «Imprimir»; Tarjetas ↔ Visual (en línea, sin modal); la vista se recuerda al recargar; vuelve a Tarjetas | Ninguna (la preferencia vive en el navegador) |
| 07 Prioridad | En la franja de la consulta: Programada → chip en la lista → ✕. Si el paciente no tiene consulta vigente, la abre con «＋ Nueva consulta» (comando del bot, sin LLM) | Guarda y quita la prioridad. La primera vez, una consulta nueva del paciente de prueba, que queda para las corridas siguientes |
| 08 Imágenes | «📄 Consentimiento para imprimir» con nombre y cédula; control «Subir foto de lesión»; sin recuadro de privacidad | Ninguna |
| 09 Galería | El nombre bajo una imagen abre la ficha de ese paciente. Se salta si la sandbox no tiene imágenes con paciente | Ninguna |
| 10 Chat | El botón 🤖 está junto a 📎 y alterna `aria-pressed`; se deja como estaba | Ninguna (la preferencia vive en el navegador) |
| 11 Reportes | Totales y gráfico (o estado vacío), «Ver tabla», agrupar por sexo vuelve a pedir; listado ordenado por apellido con el paciente de prueba; botones CSV | Ninguna |
| teardown | Cancela los eventos «E2E» pendientes, quita la prioridad, borra `.auth/` | Cancelaciones, si quedó algo |

Abrir un paciente en la web (tests 05, 07, 10) activa la sesión del bot para ese paciente
(`activar paciente <id>`), igual que cuando lo abre una persona. Es un comando, sin LLM.

**Sin probar a propósito:** pegar una imagen en el chat. El chip del adjunto existe, pero
pegar sube el archivo a producción y «quitar» solo lo saca del mensaje: quedaría un adjunto
huérfano en el almacenamiento.

## Limpieza manual

Si una corrida se mató con `kill -9` y no llegó al teardown, la siguiente cancela sola los
eventos «E2E» del paciente de prueba y le quita la prioridad. El paciente y su consulta se
quedan a propósito: se reutilizan.
