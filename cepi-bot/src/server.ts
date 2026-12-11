/**
 * cepi-bot HTTP server. Wraps the agent loop behind a minimal REST API
 * the medical frontend (Fase 5+) can call.
 *
 * Endpoints:
 *   POST /api/bot/chat
 *     body: { history: ChatTurn[], jwt?, apiKey?, mode? }
 *     resp: { text, history, toolCalls }
 *
 *   GET /health
 *     resp: { ok, service, mcpEntry }
 *
 * Auth model: the frontend forwards the user's TodoERP JWT in
 * Authorization: Bearer ... (or x-api-key); the bot uses it on every
 * MCP call so all permission checks happen as that user.
 *
 * Future (Fase 5+): SSE streaming, role-based dispatcher (guest path
 * keeps current legacy behavior, others route through the agent).
 */
import dotenv from 'dotenv';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import { runAgentTurn } from './agent.js';
import { ChatTurn, TEXTO_DE_AYUDA } from './llm.js';
import { TodoErpMcpClient } from './mcpClient.js';
import { createSession, loadSession, saveSession, BOT_SESSION_ENTITY_ID, BotSession } from './sessionStore.js';
import {
  handleV1Flow, fichaGroupFormFilled, firstIncompleteFichaGroup, fichaCompleta, recalcularCompletitud, guardarGrupoFicha, guardarFichaCompleta,
  nextIncompleteFichaGroupId, fichaGroupIsComplete, fichaBookmarks, BotForm,
  FICHA_GROUPS, createLesionImages,
} from './flowV1.js';
import { extraerEpisodio } from './extraerFicha.js';
import { vaciarRegistrosCrudos } from './canalRaw.js';
import { emitirTurnoDePaciente } from './canalEco.js';
import { icdSearch } from './icdWho.js';
import { extractPendingQuestions, pendingQuestionsNote } from './pendingQuestions.js';
import { listEpisodeImagesWithClassifications, CLINICAL_IMAGE_ENTITY_ID, HAM_TO_ICD } from './episodeImages.js';
import { erpClient } from './erp.js';
import { listarGaleria } from './galeria.js';
import { listarControles } from './controles.js';
import { buildReport, parseReportQuery, listDiagnoses, listCities } from './reportes.js';
import { buildDischargeBatch, dischargeBlockReason, buildCloseBatch, closeBlockReason } from './alta.js';
import {
  EVOLUTION_ENTITY_ID, buildAddEvolutionBatch, evolutionBlockReason, evolutionInputError,
  isLatestEvolution, recordField, planEvolutionEdit, buildInitialEvolution,
} from './evolucion.js';
import { startWhatsapp } from './whatsapp.js';
import { startTelegram } from './telegram.js';
import { buildAnswerBatch, canAnswer, ESTADOS_CON_INTERCONSULTA } from './interconsulta.js';
import { buildConsentCreate, CONSENT_LABELS, createConsents, isConsentType, listConsents, type ConsentType } from './consentimientos.js';

dotenv.config();

// Los secretos de producción NO se leen de disco: los inyecta `dotrino-env run --ns
// <cajón>` en el entorno del proceso, antes de que node arranque (ver ecosystem /
// PM2). Se hace así y no con `import '@dotrino/vault/config'` porque ese camino
// necesita top-level await, y bajo el loader `ts-node/esm` que corre este servicio
// el TLA revienta con un `[Object: null prototype] {}` sin traza — comprobado en la
// instancia de producción con un archivo de tres líneas.
//
// Consecuencia a tener presente: como llegan por entorno, `dotenv.config()` NO los
// pisa (dotenv no sobrescribe variables ya definidas).

const PATIENT_ENTITY_ID = '11000000-0000-0000-0000-000000000000';
const EPISODE_ENTITY_ID = '12000000-0000-0000-0000-000000000000';

/**
 * Open a new episode for the active patient and return its id. The episode
 * is the container the ficha clínica sections then fill in via entities.update.
 */
async function openEpisodeFicha(
  mcp: TodoErpMcpClient, _session: BotSession, patientId: string,
): Promise<string | null> {
  const today = new Date().toISOString().slice(0, 10);
  let medicoId: string | null = null;
  try {
    const me = await mcp.call('auth.whoami', {});
    medicoId = ((me as any)?.data?.user?.id as string) || null;
  } catch { /* leave null */ }
  const res = await mcp.call('entities.create', {
    record_type: 'business',
    entity_id: EPISODE_ENTITY_ID,
    title: `episode_${today}`,
    data: {
      [`${PATIENT_ENTITY_ID}:patient_id`]: patientId,
      medico_id: medicoId,
      fecha: today,
      tipo: 'presencial',
      estado: 'en_curso',
    },
  });
  return (res as any)?.ok ? (((res as any).data?.id as string) || null) : null;
}

const app = express();
const PORT = parseInt(process.env.PORT || '3002', 10);

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '5mb' }));

app.get('/health', (_req: Request, res: Response) => {
  res.json({ ok: true, service: 'cepi-bot', port: PORT, ts: new Date().toISOString() });
});

/**
 * /api/bot/sessions — list the caller's saved sessions, most recent first.
 * Used by the frontend sidebar to switch between past conversations.
 */
app.get('/api/bot/sessions', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const apiKey = req.header('x-api-key') || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    let userId: string | null = null;
    if (jwt) {
      try {
        const payload = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64').toString('utf8'));
        userId = payload?.sub || null;
      } catch {}
    }

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();
    const r = await mcp.call('entities.list', { type: BOT_SESSION_ENTITY_ID, limit: 200 });
    if (!r.ok) return res.status(500).json({ ok: false, error: r.error || 'list failed' });

    const rows: any[] = Array.isArray(r.data?.data) ? r.data.data
                       : Array.isArray(r.data) ? r.data : [];
    // Optional ?patient_id= filter: the frontend uses it to show all the chats
    // of one patient (single-chat-per-patient with session navigation).
    const patientId = String(req.query.patient_id || '').trim();
    const items = rows
      .filter(row => !userId || (row?.data?.user_id ?? '') === userId)
      .filter(row => !patientId || (row?.data?.active_patient_id ?? '') === patientId)
      .map(row => {
        const turnsRaw = row?.data?.turns;
        let preview = '';
        try {
          const turns = typeof turnsRaw === 'string' ? JSON.parse(turnsRaw) : (turnsRaw || []);
          const lastUserTurn = [...turns].reverse().find((t: any) => t?.role === 'user');
          preview = (lastUserTurn?.content || '').slice(0, 80);
        } catch {}
        // Patient name from the persisted context, so the session pill can
        // show who the chat is about.
        let patientName = '';
        let canalDeSesion = '';
        try {
          const slotsRaw = row?.data?.extracted_slots;
          const slots = typeof slotsRaw === 'string' ? JSON.parse(slotsRaw) : (slotsRaw || {});
          const pc = slots?.patient_context;
          if (pc) patientName = [pc.nombre, pc.apellidos].filter(Boolean).join(' ');
          canalDeSesion = typeof slots?.canal === 'string' ? slots.canal : '';
        } catch {}
        return {
          id:         row.id,
          title:      row.title || '',
          created_at: row.created_at,
          updated_at: row.updated_at,
          estado:     row?.data?.estado || 'abierta',
          active_patient_id: row?.data?.active_patient_id || null,
          preview,
          patient_name: patientName,
          canal: canalDeSesion,
        };
      })
      .sort((a, b) => String(b.updated_at || b.created_at || '').localeCompare(String(a.updated_at || a.created_at || '')));

    res.json({ ok: true, sessions: items });
  } catch (err) { next(err); }
  finally {
    if (mcp) await mcp.close().catch(() => {});
  }
});

/**
 * /api/bot/session/:id — hydrate a saved session so the frontend can resume
 * after a page refresh without losing the transcript.
 */
app.get('/api/bot/session/:id', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const apiKey = req.header('x-api-key') || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();
    const s = await loadSession(mcp, String(req.params.id));
    if (!s) return res.status(404).json({ ok: false, error: 'Session not found' });

    // Resume the persisted form, but re-evaluate ficha groups: a field shared
    // across sessions (e.g. fecha de nacimiento on the patient) may have been
    // filled elsewhere since this form was staged. If so, auto-skip it.
    let form: BotForm | null = (s.extracted_slots as any)?.active_form ?? null;
    const isFicha = (s.extracted_slots as any)?.form_state?.kind === 'ficha';
    if (isFicha && form && typeof form.id === 'string' && form.id.startsWith('ficha_grp_')) {
      const gid = form.id.slice('ficha_grp_'.length);
      if (await fichaGroupIsComplete(gid, mcp, s)) {
        const nid = await nextIncompleteFichaGroupId(gid, mcp, s);
        form = nid ? await fichaGroupFormFilled(nid, mcp, s) : null;
        s.extracted_slots = {
          ...(s.extracted_slots || {}),
          active_form: form,
          ...(nid ? { ficha_current: nid } : {}),
        };
        await saveSession(mcp, s);
      } else {
        // Refresh the form's pre-filled values from the current DB state.
        form = (await fichaGroupFormFilled(gid, mcp, s)) ?? form;
      }
    }

    res.json({
      ok: true,
      session_id: s.id,
      history: s.turns,
      active_patient_id: s.active_patient_id,
      active_episode_id: s.active_episode_id,
      pending_action: s.pending_action,
      form,
      bookmarks: isFicha ? await fichaBookmarks(mcp, s) : [],
      status_header: computeStatusHeader(s),
      // Una pregunta del bot que quedó sin contestar: quien retoma la sesión
      // (un canal tras un reinicio) la vuelve a mostrar en vez de adivinar.
      pendiente: (s.extracted_slots as any)?.pending_image?.attachment_id ? PREGUNTA_IMAGEN : null,
    });
  } catch (err) { next(err); }
  finally {
    if (mcp) await mcp.close().catch(() => {});
  }
});

/**
 * /api/bot/icd/search?q=… — proxy to the WHO ICD-11 MMS search.
 * The OAuth2 token + client_secret stay server-side.
 */
app.get('/api/bot/icd/search', async (req: Request, res: Response) => {
  try {
    const results = await icdSearch(String(req.query.q || ''));
    res.json({ ok: true, results });
  } catch (e: any) {
    res.status(502).json({ ok: false, error: e?.message || 'ICD search failed' });
  }
});

/**
 * /api/bot/capabilities — debug helper. Spawns an MCP client with the
 * caller's identity, lists tools, and reports the LLM provider in use.
 */
app.get('/api/bot/capabilities', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const apiKey = req.header('x-api-key') || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();
    const tools = await mcp.listTools();

    res.json({
      ok: true,
      llm_provider: process.env.CEPI_LLM_PROVIDER || 'stub',
      todoerp_url:  process.env.TODOERP_API_URL  || 'http://localhost:3001',
      tools: tools.map(t => ({ name: t.name, description: t.description })),
    });
  } catch (err) { next(err); }
  finally {
    if (mcp) await mcp.close().catch(() => {});
  }
});

/**
 * /api/bot/episode-images?episode_id=<uuid> — list the clinical images of an
 * episode plus, for each, its AI classifications. Read-only; used by the
 * frontend image gallery. Auth via Bearer JWT or x-api-key, like the other
 * /api/bot GET endpoints.
 */
app.get('/api/bot/episode-images', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const apiKey = req.header('x-api-key') || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    const episodeId = String(req.query.episode_id || '').trim();
    if (!episodeId) return res.status(400).json({ ok: false, error: 'episode_id required' });

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();
    const images = await listEpisodeImagesWithClassifications(mcp, episodeId);
    res.json({ ok: true, images });
  } catch (err) { next(err); }
  finally {
    if (mcp) await mcp.close().catch(() => {});
  }
});

/**
 * /api/bot/galeria?q=&patient_id=&limit=&offset= — las imágenes clínicas de la
 * organización activa (PAPER §24.2.1, D-Aux-22): la galería general con buscador y
 * las de un paciente, de todas sus consultas.
 *
 * `q` busca por nombre del paciente, cédula, diagnóstico, CIE-10 y fecha; sin `q`
 * ni `patient_id`, las más recientes primero. Paginado real: `limit` (60 por
 * defecto, tope 200), `offset` y `total`. Read-only, con el JWT del caller — el
 * alcance por organización lo pone TodoERP (D-Aux-21), no esta capa.
 */
app.get('/api/bot/galeria', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    // Sin el respaldo de CEPI_GUEST_API_KEY, a diferencia del chat: la clave de invitado
    // no tiene org activa, y con ella la galería listaría imágenes de cualquier
    // organización. Acá se entra con la identidad de quien pregunta o no se entra.
    const apiKey = req.header('x-api-key') || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    const r = await listarGaleria(erpClient({ jwt, apiKey }), {
      q: String(req.query.q || ''),
      patientId: String(req.query.patient_id || '').trim() || undefined,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : undefined,
      offset: req.query.offset !== undefined ? Number(req.query.offset) : undefined,
    });
    res.json({ ok: true, data: r.data, total: r.total });
  } catch (err: any) {
    // Un 401/403 del ERP es del caller, no del bot: se reenvía tal cual.
    if (err?.status === 401 || err?.status === 403) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

/**
 * /api/bot/controles?from=&to= — próximos controles de los pacientes (PAPER §33): el de
 * la consulta más reciente de cada paciente, con qué hacer. Read-only con el JWT del
 * caller; el alcance por organización lo pone TodoERP.
 */
app.get('/api/bot/controles', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    const r = await listarControles(erpClient({ jwt, apiKey: '' }), {
      from: String(req.query.from || '') || undefined,
      to: String(req.query.to || '') || undefined,
    });
    res.json({ ok: true, ...r });
  } catch (err: any) {
    if (err?.status === 401 || err?.status === 403) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

/**
 * /api/bot/reportes/diagnosticos — los diagnósticos que existen en las consultas de la
 * organización, para el filtro de Reportes (PAPER §41). Read-only con el JWT del caller.
 */
app.get('/api/bot/reportes/diagnosticos', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    res.json(await listDiagnoses(erpClient({ jwt, apiKey: '' })));
  } catch (err: any) {
    if (err?.status === 401 || err?.status === 403) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

/** /api/bot/reportes/ciudades — las ciudades / sectores de los pacientes de la org (§41). */
app.get('/api/bot/reportes/ciudades', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    res.json(await listCities(erpClient({ jwt, apiKey: '' })));
  } catch (err: any) {
    if (err?.status === 401 || err?.status === 403) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

/**
 * /api/bot/reportes — consultas filtradas y agrupadas, o el listado de pacientes
 * (`mode=patients`) (PAPER §41). Read-only con el JWT del caller: el alcance por
 * organización y la PII los pone TodoERP.
 */
app.get('/api/bot/reportes', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    res.json(await buildReport(erpClient({ jwt, apiKey: '' }), parseReportQuery(req.query as Record<string, any>)));
  } catch (err: any) {
    if (err?.status === 401 || err?.status === 403) {
      return res.status(err.status).json({ ok: false, error: err.message });
    }
    next(err);
  }
});

/**
 * /api/bot/ficha?episode_id=<uuid>&patient_id=<uuid> — la ficha completa de un caso:
 * los grupos en orden, cada uno con su formulario prellenado y si tiene dato.
 *
 * Read-only y SIN sesión de chat: es lo que consume el portal de revisión, donde el
 * médico abre un caso para leerlo y ver qué falta, no para llenarlo. Auth por Bearer
 * JWT o x-api-key, como el resto de los GET de /api/bot.
 */
app.get('/api/bot/ficha', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const apiKey = req.header('x-api-key') || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    const episodeId = String(req.query.episode_id || '').trim() || null;
    const patientId = String(req.query.patient_id || '').trim() || null;
    if (!episodeId && !patientId) {
      return res.status(400).json({ ok: false, error: 'episode_id o patient_id required' });
    }

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();
    const ficha = await fichaCompleta(mcp, { patientId, episodeId });
    res.json({ ok: true, episode_id: episodeId, patient_id: patientId, ...ficha });
  } catch (err) { next(err); }
  finally {
    if (mcp) await mcp.close().catch(() => {});
  }
});

/**
 * /api/bot/ficha/grupo — guarda UN grupo de la ficha desde el portal de casos.
 * Body: {group_id, data, episode_id?, patient_id?}
 *
 * Sin sesión de chat. Usa el mismo camino de guardado que el flujo conversacional
 * (`guardarGrupoFicha` → `prepararDatosGrupo` + `coercePatch`), así que las coerciones
 * y los campos derivados (gravedad_total, BLINK) salen iguales de los dos lados.
 */
app.post('/api/bot/ficha/grupo', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const apiKey = req.header('x-api-key') || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    const { group_id, data, episode_id, patient_id } = req.body || {};
    if (!group_id) return res.status(400).json({ ok: false, error: 'group_id required' });
    if (!data || typeof data !== 'object') return res.status(400).json({ ok: false, error: 'data required' });

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();
    const r = await guardarGrupoFicha(mcp, {
      groupId: String(group_id), data,
      patientId: patient_id ? String(patient_id) : null,
      episodeId: episode_id ? String(episode_id) : null,
    });
    res.json(r);
  } catch (err: any) {
    // Un payload inválido es culpa del cliente, no del servidor: 400, no 500.
    const msg = String(err?.message || err);
    if (/desconocido|falta |ningún campo|se completa subiendo/i.test(msg)) {
      return res.status(400).json({ ok: false, error: msg });
    }
    next(err);
  }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/interconsulta/responder — el especialista responde la interconsulta desde el
 * formulario «Responder interconsulta» (web y apps).
 * Body: {episode_id, recomendacion, diagnostico?, tratamiento?, observaciones?}
 *
 * Es una acción explícita del usuario: se guarda directo, sin gate (CLAUDE.md). Hace lo
 * mismo que `responder <texto>`: escribe en el episodio (ficha y evolución), apaga la
 * campana de revisar de todos los revisores y avisa al médico que envió el caso.
 */
app.post('/api/bot/interconsulta/responder', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    const { episode_id, recomendacion, diagnostico, tratamiento, observaciones, prioridad } = req.body || {};
    if (!episode_id) return res.status(400).json({ ok: false, error: 'episode_id required' });
    if (typeof recomendacion !== 'string' || !recomendacion.trim()) {
      return res.status(400).json({ ok: false, error: 'Escribe la respuesta para el médico que envió el caso' });
    }

    mcp = new TodoErpMcpClient({ jwt, apiKey: '' });
    await mcp.connect();
    const me: any = await mcp.call('auth.whoami', {});
    const userId = (me?.data?.user?.id as string) || null;
    const cur: any = await mcp.call('entities.get', { id: String(episode_id) });
    if (!cur?.ok) return res.status(404).json({ ok: false, error: 'No se encontró la consulta' });
    const ep = cur.data?.data || {};
    // Quien ingresó o envió el caso: a él se le responde (PAPER §30, §32).
    const primarioId: string | null = ep.medico_primario_id || ep.medico_id || null;
    if (!canAnswer(ep, userId)) {
      return res.status(409).json({ ok: false, error: ep.estado === 'respondida'
        ? 'Esta interconsulta ya fue respondida'
        : 'Esta consulta no tiene una interconsulta pendiente' });
    }
    if (userId && primarioId && primarioId === userId) {
      return res.status(409).json({ ok: false, error: 'No puedes responder una interconsulta que enviaste tú' });
    }

    const batch = buildAnswerBatch({
      episodeId: String(episode_id), userId, primarioId,
      recomendacion, diagnostico, tratamiento, observaciones, prioridad,
      current: { diagnostico: ep.diagnostico, diagnostico_primario: ep.diagnostico_primario },
    });
    for (const step of batch) {
      const r: any = await mcp.call(step.tool, step.args);
      // El aviso al primario no tumba la respuesta ya guardada; lo demás sí se informa.
      if ((r?.ok === false || r?.isError) && step.tool !== 'reminders.create') {
        return res.status(502).json({ ok: false, error: `No se pudo guardar la respuesta (${step.tool}): ${r?.error || 'error'}` });
      }
    }
    res.json({ ok: true, notified: !!primarioId });
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/consentimientos?patient_id= — los consentimientos del paciente, separados por
 * tipo (PAPER §31): `informado` (firma el paciente) y `privacidad_datos` (firma el
 * profesional). Read-only, con el JWT del caller: el alcance por org lo pone TodoERP.
 */
app.get('/api/bot/consentimientos', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    const patientId = String(req.query.patient_id || '').trim();
    if (!patientId) return res.status(400).json({ ok: false, error: 'patient_id required' });
    mcp = new TodoErpMcpClient({ jwt, apiKey: '' });
    await mcp.connect();
    const data = await listConsents(mcp, patientId);
    res.json({ ok: true, ...data });
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/consentimientos — sube las fotos de un consentimiento firmado.
 * Body: {patient_id, tipo: 'informado'|'privacidad_datos', attachment_ids: string[]}
 * Las fotos ya se subieron como adjuntos. Es una acción explícita: sin gate.
 */
app.post('/api/bot/consentimientos', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    const { patient_id, tipo, attachment_ids } = req.body || {};
    if (!patient_id) return res.status(400).json({ ok: false, error: 'patient_id required' });
    if (!isConsentType(tipo)) return res.status(400).json({ ok: false, error: 'tipo debe ser informado o privacidad_datos' });
    const ids = Array.isArray(attachment_ids)
      ? attachment_ids.filter((x: unknown): x is string => typeof x === 'string' && x.trim() !== '')
      : [];
    if (!ids.length) return res.status(400).json({ ok: false, error: 'Sube al menos una foto' });
    mcp = new TodoErpMcpClient({ jwt, apiKey: '' });
    await mcp.connect();
    const r = await createConsents(mcp, String(patient_id), tipo, ids);
    if (!r.ids.length) {
      return res.status(502).json({ ok: false, error: `No se pudo guardar el consentimiento: ${r.errors.join('; ')}` });
    }
    res.json({ ok: true, ids: r.ids, errors: r.errors });
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/imagenes-lesion — fotos de la lesión desde la sección Imágenes (PAPER §31.3).
 * Body: {patient_id, episode_id, attachment_ids: string[]}
 * Mismo camino que el grupo 4.7 de la ficha (`createLesionImages`): control de calidad
 * con cepi-isic, un `clinical_image` por foto apta ligado al episodio y al paciente, y el
 * worker ISIC las clasifica después. Subir es la acción explícita del usuario: sin gate.
 */
app.post('/api/bot/imagenes-lesion', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    const { patient_id, episode_id, attachment_ids } = req.body || {};
    if (!patient_id) return res.status(400).json({ ok: false, error: 'patient_id required' });
    if (!episode_id) return res.status(400).json({ ok: false, error: 'El paciente no tiene una consulta a la que ligar la foto' });
    const ids = Array.isArray(attachment_ids)
      ? attachment_ids.filter((x: unknown): x is string => typeof x === 'string' && x.trim() !== '')
      : [];
    if (!ids.length) return res.status(400).json({ ok: false, error: 'Sube al menos una foto' });
    mcp = new TodoErpMcpClient({ jwt, apiKey: '' });
    await mcp.connect();
    const r = await createLesionImages(mcp, { patientId: String(patient_id), episodeId: String(episode_id), attachmentIds: ids });
    if (!r.created) {
      const why = r.errors.length ? r.errors.join('; ') : r.notes.map(n => n.replace(/^\s*•\s*/, '')).join(' ');
      return res.status(422).json({ ok: false, error: `No se guardó ninguna foto: ${why}`, notes: r.notes });
    }
    res.json({ ok: true, created: r.created, ids: r.ids, notes: r.notes, errors: r.errors });
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/episodio/alta — da de alta al paciente (PAPER §35). Body: {episode_id, nota?}
 * Acción explícita: sin gate. Cierra el caso; si vuelve, es una consulta nueva.
 * Solo el cambio de estado es obligatorio: apagar los avisos y la nota no tumban el alta.
 */
app.post('/api/bot/episodio/alta', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    const { episode_id, nota } = req.body || {};
    if (!episode_id) return res.status(400).json({ ok: false, error: 'episode_id required' });
    mcp = new TodoErpMcpClient({ jwt, apiKey: '' });
    await mcp.connect();
    const cur: any = await mcp.call('entities.get', { id: String(episode_id) });
    const motivo = dischargeBlockReason(cur?.ok ? (cur.data?.data || {}) : null);
    if (motivo) return res.status(cur?.ok ? 409 : 404).json({ ok: false, error: motivo });
    const me: any = await mcp.call('auth.whoami', {});
    const user = me?.data?.user || {};
    const batch = buildDischargeBatch({
      episodeId: String(episode_id), userId: user.id || null, userName: user.name || null,
      nota: typeof nota === 'string' ? nota : null,
    });
    for (const step of batch) {
      const r: any = await mcp.call(step.tool, step.args);
      if ((r?.ok === false || r?.isError) && step.tool === 'entities.update') {
        return res.status(502).json({ ok: false, error: `No se pudo dar el alta: ${r?.error || 'error'}` });
      }
    }
    res.json({ ok: true });
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/episodio/cerrar — cierra la consulta (PAPER §43.5). Body: {episode_id}
 * Acción explícita: sin gate. La consulta sale de la lista (sigue a la vista con el filtro
 * «Cerrada» o buscándola). Solo el cambio de estado es obligatorio.
 */
app.post('/api/bot/episodio/cerrar', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    const { episode_id } = req.body || {};
    if (!episode_id) return res.status(400).json({ ok: false, error: 'episode_id required' });
    mcp = new TodoErpMcpClient({ jwt, apiKey: '' });
    await mcp.connect();
    const cur: any = await mcp.call('entities.get', { id: String(episode_id) });
    const motivo = closeBlockReason(cur?.ok ? (cur.data?.data || {}) : null);
    if (motivo) return res.status(cur?.ok ? 409 : 404).json({ ok: false, error: motivo });
    const me: any = await mcp.call('auth.whoami', {});
    const batch = buildCloseBatch({ episodeId: String(episode_id), userName: me?.data?.user?.name || null });
    for (const step of batch) {
      const r: any = await mcp.call(step.tool, step.args);
      if ((r?.ok === false || r?.isError) && step.tool === 'entities.update') {
        return res.status(502).json({ ok: false, error: `No se pudo cerrar la consulta: ${r?.error || 'error'}` });
      }
    }
    res.json({ ok: true });
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/episodio/evolucion — agrega una evolución (cita) a la ficha (PAPER §28.4).
 * Body: {episode_id, fecha?, hallazgos?, diagnostico?, tratamiento?, observaciones?,
 *        proximo_control_fecha?, proximo_control_motivo?} → 201 {ok, evolution_id}.
 * Acción explícita: sin gate. 409 si la ficha está de alta.
 * La evolución inicial y la nueva son obligatorias; si falla actualizar el episodio
 * o la nota, la evolución ya quedó guardada y se responde igual.
 */
app.post('/api/bot/episodio/evolucion', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    const body = req.body || {};
    const episodeId = body.episode_id ? String(body.episode_id) : '';
    if (!episodeId) return res.status(400).json({ ok: false, error: 'episode_id required' });
    const invalido = evolutionInputError(body);
    if (invalido) return res.status(400).json({ ok: false, error: invalido });
    mcp = new TodoErpMcpClient({ jwt, apiKey: '' });
    await mcp.connect();
    const cur: any = await mcp.call('entities.get', { id: episodeId });
    const ep = cur?.ok ? (cur.data?.data || {}) : null;
    const motivo = evolutionBlockReason(ep);
    if (motivo) return res.status(cur?.ok ? 409 : 404).json({ ok: false, error: motivo });
    const prev: any = await mcp.call('entities.list', {
      type: EVOLUTION_ENTITY_ID, filter: { episode_id: episodeId }, limit: 1,
    });
    if (prev?.ok === false) {
      return res.status(502).json({ ok: false, error: `No se pudieron leer las evoluciones: ${prev?.error || 'error'}` });
    }
    const me: any = await mcp.call('auth.whoami', {});
    const user = me?.data?.user || {};
    const batch = buildAddEvolutionBatch({
      episodeId,
      patientId: recordField(cur.data, 'patient_id') || null,
      ep,
      episodeCreatedBy: cur.data?.created_by || null,
      hasEvolutions: Array.isArray(prev?.data) && prev.data.length > 0,
      input: body,
      userId: user.id || null,
      userName: user.name || null,
    });
    let evolutionId: string | null = null;
    for (const step of batch) {
      const r: any = await mcp.call(step.tool, step.args);
      const fallo = r?.ok === false || r?.isError;
      if (fallo && (step.role === 'initial' || step.role === 'evolution')) {
        return res.status(502).json({ ok: false, error: `No se pudo guardar la evolución: ${r?.error || 'error'}` });
      }
      if (step.role === 'evolution') evolutionId = r?.data?.id || null;
    }
    res.status(201).json({ ok: true, evolution_id: evolutionId });
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/evolucion/editar — edita una evolución desde su formulario (PAPER §28.4).
 * Body: {evolution_id | episode_id, fecha?, hallazgos?, diagnostico?, tratamiento?,
 *        observaciones?, proximo_control_fecha?, proximo_control_motivo?} → {ok, evolution_id}.
 * Solo cambian las claves que vienen; un texto vacío borra el campo. Acción explícita: sin gate.
 * Con `episode_id` es la fila armada de una ficha sin evoluciones: primero se registra su
 * evolución inicial con lo que dice la ficha, y se edita esa. Si es la evolución más reciente,
 * el episodio (que muestra lo vigente) también cambia; su próximo control dispara el aviso de
 * cita al paciente (§36).
 */
app.post('/api/bot/evolucion/editar', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    if (!jwt) return res.status(401).json({ ok: false, error: 'Auth required' });
    const body = req.body || {};
    if (!body.evolution_id && !body.episode_id) {
      return res.status(400).json({ ok: false, error: 'evolution_id o episode_id required' });
    }
    mcp = new TodoErpMcpClient({ jwt, apiKey: '' });
    await mcp.connect();

    let evolutionId = body.evolution_id ? String(body.evolution_id) : '';
    let episodeId = '';
    if (evolutionId) {
      const cur: any = await mcp.call('entities.get', { id: evolutionId });
      if (!cur?.ok || String(cur.data?.entity_id || EVOLUTION_ENTITY_ID) !== EVOLUTION_ENTITY_ID) {
        return res.status(404).json({ ok: false, error: 'No se encontró la evolución' });
      }
      episodeId = String(recordField(cur.data, 'episode_id') || '');
    } else {
      episodeId = String(body.episode_id);
    }
    const ep: any = episodeId ? await mcp.call('entities.get', { id: episodeId }) : null;
    if (!evolutionId && !ep?.ok) return res.status(404).json({ ok: false, error: 'No se encontró la consulta' });
    const epData = ep?.ok ? (ep.data?.data || {}) : {};

    const plan = planEvolutionEdit(body, { discharged: epData.estado === 'alta' });
    if ('error' in plan) return res.status(400).json({ ok: false, error: plan.error });

    const hermanas: any = episodeId ? await mcp.call('entities.list', {
      type: EVOLUTION_ENTITY_ID, filter: { episode_id: episodeId }, limit: 500,
    }) : null;
    let rows = Array.isArray(hermanas?.data) ? hermanas.data : [];

    // Fila armada: la ficha no tiene evoluciones todavía. Se registra la inicial.
    if (!evolutionId) {
      if (rows.length) {
        return res.status(409).json({ ok: false, error: 'Esta ficha ya tiene evoluciones: edita una de ellas' });
      }
      const patientId = recordField(ep.data, 'patient_id');
      const created: any = await mcp.call('entities.create', buildInitialEvolution({
        episodeId, patientId: patientId ? String(patientId) : null, ep: epData,
        createdBy: ep.data?.created_by || null,
      }));
      evolutionId = String(created?.data?.id || created?.id || '');
      if (!evolutionId) return res.status(502).json({ ok: false, error: `No se pudo guardar: ${created?.error || 'error'}` });
      rows = [{ id: evolutionId, data: { fecha: epData.fecha }, created_at: new Date().toISOString() }];
    }

    const r: any = await mcp.call('entities.update', { id: evolutionId, record_type: 'business', data: plan.fields });
    if (r?.ok === false || r?.isError) {
      return res.status(502).json({ ok: false, error: `No se pudo guardar: ${r?.error || 'error'}` });
    }
    if (episodeId && Object.keys(plan.vigente).length) {
      // La fecha recién editada cuenta para saber cuál es la más reciente.
      const conCambio = rows.map((row: any) => String(row?.id) === evolutionId && plan.fields.fecha
        ? { ...row, data: { ...(row.data || {}), fecha: plan.fields.fecha } } : row);
      if (isLatestEvolution(conCambio, evolutionId)) {
        await mcp.call('entities.update', { id: episodeId, record_type: 'business', data: plan.vigente });
      }
    }
    res.json({ ok: true, evolution_id: evolutionId });
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/ficha/guardar — guarda la ficha ENTERA desde un formato documental.
 * Body: {episode_id?, patient_id?, data}
 *
 * Es el destino del botón «Guardar» del visor de formatos del portal. A diferencia
 * de /ficha/grupo, que recibe un grupo y valida contra sus campos declarados, acá
 * llega el documento completo y el reparto lo hace `guardarFichaCompleta`: §1-§2 al
 * paciente, §3 en adelante al episodio, descartando lo que no sea campo de la ficha
 * y sin dejar que un vacío borre lo guardado.
 */
app.post('/api/bot/ficha/guardar', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const apiKey = req.header('x-api-key') || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    const { data, episode_id, patient_id } = req.body || {};
    if (!data || typeof data !== 'object') return res.status(400).json({ ok: false, error: 'data required' });
    if (!episode_id && !patient_id) {
      return res.status(400).json({ ok: false, error: 'episode_id o patient_id required' });
    }

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();
    const r = await guardarFichaCompleta(mcp, {
      patientId: patient_id ? String(patient_id) : null,
      episodeId: episode_id ? String(episode_id) : null,
    }, data as Record<string, unknown>);
    res.json(r);
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/ficha/extraer — rellena campos vacíos leyendo el texto libre del crudo.
 * Body: {episode_id} o {episode_ids: [...]} para un lote.
 *
 * No consulta a DrPro: trabaja sobre `drpro_raw`, que es inmutable y ya está en la
 * base. Por eso se puede reescribir el prompt y volver a pasarlo cuantas veces haga
 * falta. Nunca pisa un campo con valor, y marca en `ficha_fuente` lo que escribió.
 */
app.post('/api/bot/ficha/extraer', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const apiKey = req.header('x-api-key') || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    const uno = req.body?.episode_id ? [String(req.body.episode_id)] : null;
    const varios = Array.isArray(req.body?.episode_ids) ? req.body.episode_ids.map(String) : null;
    const ids = uno || varios;
    if (!ids?.length) return res.status(400).json({ ok: false, error: 'episode_id o episode_ids required' });
    // Tope por petición: cada episodio es una llamada al LLM, y un lote sin límite
    // dejaría al bot minutos sin atender a nadie más.
    if (ids.length > 50) return res.status(400).json({ ok: false, error: 'máximo 50 episodios por petición' });

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();
    const soloVacios = req.body?.solo_vacios !== false;
    const resultados = [];
    for (const id of ids) {
      try { resultados.push(await extraerEpisodio(mcp, id, { soloVacios })); }
      catch (err: any) { resultados.push({ episode_id: id, ok: false, escritos: [], omitidos_por_ocupado: [], motivo: String(err?.message || err) }); }
    }
    res.json({ ok: true, total: resultados.length, resultados });
  } catch (err: any) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * /api/bot/ficha/recalcular — recalcula y GUARDA el % de llenado de un episodio.
 * Body: {episode_id, patient_id?} o {episode_ids: [...]} para un lote (backfill).
 *
 * Escribe en el episodio para que el portal pueda BUSCAR por deuda de datos con un
 * filtro SQL en vez de abrir ficha por ficha (PAPER §22.2).
 */
app.post('/api/bot/ficha/recalcular', async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const auth = req.header('authorization') || '';
    const jwt    = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const apiKey = req.header('x-api-key') || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) return res.status(401).json({ ok: false, error: 'Auth required' });

    const body = req.body || {};
    const ids: string[] = Array.isArray(body.episode_ids) && body.episode_ids.length
      ? body.episode_ids.map(String)
      : (body.episode_id ? [String(body.episode_id)] : []);
    if (!ids.length) return res.status(400).json({ ok: false, error: 'episode_id o episode_ids required' });

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();

    const resultados: any[] = [];
    for (const episodeId of ids) {
      try {
        // El paciente sale del propio episodio: los grupos §1-§2 viven en él y sin
        // resolverlo la ficha se leería a medias.
        let patientId: string | null = body.patient_id ? String(body.patient_id) : null;
        if (!patientId) {
          const ep: any = await mcp.call('entities.get', { id: episodeId });
          const d = ep?.data?.data || {};
          const rel = d['11000000-0000-0000-0000-000000000000:patient_id'];
          patientId = (typeof rel === 'string' ? rel : (Array.isArray(rel) ? rel[0]?.id : rel?.id)) || ep?.data?.patient_id || null;
        }
        const r = await recalcularCompletitud(mcp, { episodeId, patientId });
        resultados.push({ episode_id: episodeId, ...r });
      } catch (err: any) {
        resultados.push({ episode_id: episodeId, error: String(err?.message || err) });
      }
    }
    res.json({ ok: true, total: resultados.length, resultados });
  } catch (err) { next(err); }
  finally { if (mcp) await mcp.close().catch(() => {}); }
});

/**
 * Sin paciente activo el agente no tiene dónde guardar: si entrevista igual, el
 * médico dicta una ficha entera que nunca se persiste (pasó por WhatsApp). La
 * nota va en cada turno sin paciente, y la respuesta lleva los dos botones.
 */
const NOTA_SIN_PACIENTE =
  'NO hay paciente activo: nada de lo que el usuario dicte se puede guardar. ' +
  'PROHIBIDO pedir o recoger datos de un paciente (nombre, cédula, edad, motivo, síntomas, antecedentes) ' +
  'y PROHIBIDO crear el paciente tú. Si quiere registrar o atender a alguien, dile solo que escriba ' +
  '«nuevo paciente» para crearlo o «paciente» para buscarlo.';
/**
 * Bot en silencio (toggle 🤖 del chat web). El texto final del modelo se descarta
 * igual (agent.ts → quietAck); esta nota solo evita que el modelo se frene a
 * preguntar antes de guardar lo que ya tiene.
 */
const NOTA_SILENCIO =
  'Modo silencioso: guarda en la ficha todo lo que el mensaje permita, sin pedir confirmación ' +
  'ni datos faltantes. No hagas preguntas.';
/**
 * Pide a TodoERP que notifique por push a los demás participantes del hilo del
 * paciente (`POST /api/patient-thread/notify`), con el JWT de quien escribió.
 * De mejor esfuerzo: un aviso que no sale no rompe el turno.
 */
async function avisarHilo(jwt: string, patientId: string, sessionId: string): Promise<void> {
  const base = process.env.TODOERP_API_URL || 'http://localhost:3001';
  try {
    const r = await fetch(`${base}/api/patient-thread/notify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', authorization: `Bearer ${jwt}` },
      body: JSON.stringify({ patient_id: patientId, session_id: sessionId }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) console.error(`[hilo] aviso push ${r.status}`);
  } catch (e: any) {
    console.error('[hilo] aviso push:', e?.message || e);
  }
}

/**
 * «la consulta de Juan Pérez»: cómo nombrar el episodio activo en una pregunta
 * al médico. Antes decía «el episodio 22fce59a-ad80-…», que no le dice nada.
 */
function consultaDe(session: BotSession): string {
  const nombre = nombreDelPaciente(session);
  return nombre ? `la consulta de ${nombre}` : 'la consulta activa';
}

/** Nombre del paciente activo según el contexto de la sesión, o ''. */
function nombreDelPaciente(session: BotSession): string {
  const pc: any = (session.extracted_slots as any)?.patient_context;
  return pc ? [pc.nombre, pc.apellidos].filter(Boolean).join(' ').trim() : '';
}

/**
 * El feed de actividad dicho en texto, para un canal de chat: las últimas
 * entradas, cada una con fecha, autor y qué pasó. Los cambios de campo se
 * cuentan por nombre de campo, sin volcar valores (pueden ser largos).
 */
export function resumenDeChatter(data: unknown, max = 10): string {
  const lista: any[] = Array.isArray(data) ? data : Array.isArray((data as any)?.data) ? (data as any).data : [];
  if (!lista.length) return 'Sin actividad registrada.';
  const fecha = (v: any) => { const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const orden = [...lista].sort((a, b) => new Date(b?.created_at || 0).getTime() - new Date(a?.created_at || 0).getTime());
  const soloInterno = (e: any) => e?.type === 'change' && e?.changes && typeof e.changes === 'object'
    && Object.values(e.changes).length > 0
    && Object.values(e.changes).every((c: any) => /^Ficha\s+—/.test(String(c?.label || '')));
  const visibles = orden.filter(e => !soloInterno(e));
  const lineas = visibles.slice(0, max).map(e => {
    const quien = e?.author_name || 'Sistema';
    // Los campos «Ficha — …» son el recálculo interno de completitud: no son
    // algo que alguien haya hecho, y solos no merecen una línea.
    const campos = e?.changes && typeof e.changes === 'object'
      ? Object.values(e.changes).map((c: any) => String(c?.label || '')).filter(l => l && !/^Ficha\s+—/.test(l)) : [];
    const que = e?.type === 'note' ? String(e?.body || '').trim()
      : e?.type === 'create' ? 'creó el registro'
      : campos.length ? `actualizó ${campos.slice(0, 6).join(', ')}${campos.length > 6 ? '…' : ''}`
      : String(e?.body || 'cambio').trim();
    return `• ${fecha(e?.created_at)} ${quien}: ${que}`.replace(/\s+/g, ' ').slice(0, 300);
  });
  if (!lineas.length) return 'Sin actividad registrada.';
  const resto = visibles.length - lineas.length;
  return lineas.join('\n') + (resto > 0 ? `\n(y ${resto} entrada(s) anteriores)` : '');
}

/** La pregunta que queda abierta tras subir una imagen suelta (`pending_image`). */
const PREGUNTA_IMAGEN = {
  // Títulos cortos: WhatsApp corta los botones a 20 caracteres.
  // La opción «privacidad de los datos» se quitó el 2026-12-03 a pedido del dueño (PAPER §31).
  text: '¿Esta imagen es de la lesión o del consentimiento informado (firma el paciente)?',
  quick_replies: [
    { label: '🔬 Imagen de lesión', send: 'imagen lesion' },
    { label: '📄 Consentimiento', send: 'imagen consentimiento' },
  ],
};
const ATAJOS_SIN_PACIENTE = [
  { label: '➕ Nuevo paciente', send: 'nuevo paciente' },
  { label: '🔍 Buscar paciente', send: 'paciente' },
];

/**
 * One-line status used by non-UI channels (e.g. Telegram) as the first line of
 * every reply: the active patient's name, or — when there's no patient — a
 * human-readable description of the chat state. Derived from the session's
 * extracted_slots; returns '' when there's no session.
 */
function computeStatusHeader(session: BotSession | null): string {
  if (!session) return '';
  const slots: any = session.extracted_slots || {};
  const pc = slots.patient_context;
  if (session.active_patient_id && pc) {
    const name = [pc.nombre, pc.apellidos].filter(Boolean).join(' ').trim()
      || session.active_patient_id.slice(0, 8);
    if (slots.mode === 'patient_info') return `👤 ${name} (consulta de información)`;
    if (slots.form_state?.kind === 'ficha') {
      const g = FICHA_GROUPS.find(x => x.id === slots.ficha_current);
      return g ? `👤 ${name} — ficha §${g.label}` : `👤 ${name} — ficha`;
    }
    return `👤 ${name}`;
  }
  // Paciente recién creado: todavía sin contexto cargado, pero ya es el activo.
  if (session.active_patient_id) return '👤 Paciente';
  // No active patient → describe the chat state.
  if (/^Crear paciente/i.test(session.pending_action?.summary || '')) return '📋 Creando paciente';
  const formTitle: string = slots.active_form?.title || '';
  if (/buscar paciente/i.test(formTitle)) return '📋 Buscando paciente';
  if (/nuevo paciente/i.test(formTitle)) return '📋 Creando paciente';
  if (slots.mode === 'general') return '📋 Modo general (sin paciente)';
  return '📋 Sin paciente activo';
}

/**
 * Confirmation gate toggle. Historically every agent-inferred sensitive write
 * was staged into `session.pending_action` and required a sí/no from the user
 * (PAPER §13.3.1). That gate is now OFF by default: inferred writes execute
 * immediately. The real concern is *showing* sensitive data, which is handled
 * by the PII redaction layer (redact.ts), not by gating writes. Set
 * CEPI_CONFIRM_GATE=1 to bring the old sí/no gate back.
 */
const CONFIRM_GATE_ENABLED = process.env.CEPI_CONFIRM_GATE === '1';

const UUID_DESTINO = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Los destinos de "derivar a …": círculos (slug) y personas (uuid), separados por comas, y
 * después el motivo. Con un solo destino se comporta como siempre
 * ("derivar a dermatologia sospecha de melanoma").
 *
 * La lista de destinos TERMINA en el primero que trae texto detrás: desde ahí todo es
 * motivo, comas incluidas. Antes un motivo con coma se partía y lo que seguía a la coma
 * se tomaba por otro círculo ("derivar a medicina_interna revisar, urgente" derivaba
 * también al círculo «urgente» y perdía el motivo).
 *
 * `conocidos`, si viene, son los slugs de los círculos que existen: una palabra que no
 * es ninguno de ellos tampoco es un destino, es el comienzo del motivo. `desconocidos`
 * devuelve el primer destino inválido cuando no hubo ninguno válido antes.
 */
/** El círculo responsable de los casos (el mismo `CEPI_RESPONSIBLE_GROUP` de TodoERP). */
export function responsibleGroup(): string {
  return process.env.CEPI_RESPONSIBLE_GROUP || 'dermatologia';
}

/**
 * «derivar a responsable …»: el destino «responsable» es el círculo responsable, y derivar a
 * un círculo avisa solo a quien está de turno hoy (PAPER §32.2; sin nadie de turno, a todo
 * el círculo). Quien abre la consulta es su responsable hasta que la deriva (§32.2.1).
 */
export function resolverResponsable(texto: string): string {
  return texto.replace(/^\s*responsable\b/i, responsibleGroup());
}

export function parsearDestinos(texto: string, conocidos?: string[]): {
  circulos: string[]; personas: string[]; motivo: string; desconocido?: string;
} {
  const circulos: string[] = [];
  const personas: string[] = [];
  const validos = conocidos ? new Set(conocidos.map(c => c.toLowerCase())) : null;
  const trozos = texto.split(',');
  let motivo = '';
  let desconocido: string | undefined;
  for (let i = 0; i < trozos.length; i++) {
    const t = trozos[i].trim();
    if (!t) continue;
    const resto = () => trozos.slice(i).join(',').trim();
    const m = t.match(/^([0-9a-f-]{36}|[a-z][a-z0-9_-]*)\b\s*([\s\S]*)$/i);
    if (!m) { motivo = resto(); break; }
    const destino = m[1].toLowerCase();
    const esPersona = UUID_DESTINO.test(destino);
    if (!esPersona && validos && !validos.has(destino)) {
      // No es un círculo: si todavía no hay destinos, el pedido está mal dirigido.
      if (!circulos.length && !personas.length) desconocido = destino;
      motivo = resto();
      break;
    }
    if (esPersona) personas.push(destino); else circulos.push(destino);
    const detras = (m[2] || '').trim();
    if (detras) { motivo = [detras, ...trozos.slice(i + 1)].join(',').trim(); break; }
  }
  return { circulos: Array.from(new Set(circulos)), personas: Array.from(new Set(personas)), motivo, desconocido };
}

/** Consent entity (PAPER §8 image-consent records). Mirrors flowV1's constant. */

/**
 * Execute the session's staged `pending_action` now (the work the old "sí"
 * confirmation used to do): run the tool call(s), write the chatter audit note,
 * auto-activate newly created patient/episode entities, clear the action, and
 * return the response payload to send. Shared by the explicit confirm path and
 * by the auto-confirm that fires when the gate is disabled.
 */
async function executePendingActionResult(
  session: BotSession, mcp: TodoErpMcpClient, message: string, sessionId: string | null,
): Promise<any> {
  const pa = session.pending_action as any;

  // Multi-step (batch) pending action — run every step in order.
  if (Array.isArray(pa.batch) && pa.batch.length) {
    const ids: string[] = [];
    const errs: string[] = [];
    const batchCalls: any[] = [];
    for (const step of pa.batch) {
      const r = await mcp.call(step.tool, step.args);
      batchCalls.push({ name: step.tool, args: step.args, result: r });
      if ((r as any)?.ok) {
        const nid = (r as any)?.data?.id || '';
        if (nid) {
          ids.push(nid);
          await mcp.call('chatter.add_note', {
            entity_id: nid,
            body: `🤖 Acción ejecutada por el agente: \`${step.tool}\` — ${pa.summary}`,
          }).catch(() => {});
        }
      } else {
        errs.push((r as any)?.error || 'error');
      }
    }
    // `{{reviewers}}`: a quién se derivó, por nombre, tal como lo resolvió el backend
    // (un círculo son sus miembros). Así el hilo dice a quién fue, no un slug ni un uuid.
    const nombres: string[] = [];
    for (const c of batchCalls) {
      for (const n of ((c.result as any)?.data?.reviewer_names || [])) {
        if (!nombres.includes(n)) nombres.push(n);
      }
    }
    const conDatos = (t: string) => t
      .replace(/\{\{count\}\}/g, String(ids.length))
      .replace(/\{\{reviewers\}\}/g, nombres.length ? nombres.join(', ') : 'nadie');
    // El destino pedido no tenía a nadie aprobado y el backend lo mandó al respaldo de la
    // org (en CEPI, el supermédico): el mensaje de éxito pensado para el destino mentiría.
    const respaldo = batchCalls.some(c => (c.result as any)?.data?.fallback === true);
    // El grupo tenía a alguien de turno hoy y el aviso fue solo para esa persona (PAPER §32).
    const deTurno = batchCalls.some(c => (c.result as any)?.data?.on_call === true);
    const exito = respaldo
      ? `El destino no tenía a nadie disponible: el caso fue a ${nombres.join(', ') || 'nadie'} (respaldo de la organización). Se les notificó.`
      : deTurno
        ? `Caso enviado. Se notificó a ${nombres.join(', ') || 'nadie'}, de turno esta semana.`
        : conDatos(pa.successMessage);
    const ackText = errs.length
      ? `${exito} (con ${errs.length} error(es): ${errs.join('; ')})`
      : exito;
    session.pending_action = null;
    session.turns = [
      ...session.turns,
      { role: 'user',      content: message },
      { role: 'assistant', content: ackText },
    ];
    await saveSession(mcp, session);
    return {
      ok: true, session_id: sessionId, text: ackText,
      history: session.turns, toolCalls: batchCalls,
      active_patient_id: session.active_patient_id,
      active_episode_id: session.active_episode_id,
      bookmarks: ((session.extracted_slots as any)?.form_state?.kind === 'ficha')
        ? await fichaBookmarks(mcp, session) : undefined,
    };
  }

  // Single-action path (the `batch` case returned above, so tool/args exist).
  const paTool = String(pa.tool);
  const paArgs = (pa.args || {}) as Record<string, any>;
  const result = await mcp.call(paTool, paArgs);
  const newId  = result.ok ? (result.data?.id || '') : '';
  const ackText = result.ok
    ? pa.successMessage.replace(/\{\{id\}\}/g, newId)
    : `No pude completar la acción: ${result.error}`;

  // PAPER §13.3 — audit: every successful tool call leaves a chatter note.
  if (result.ok) {
    const targetForNote =
      (paTool === 'entities.create' && newId) ? newId :
      (paTool === 'entities.update' && paArgs?.id) ? paArgs.id :
      (paTool === 'entities.request_review' && paArgs?.entity_id) ? paArgs.entity_id :
      null;
    if (targetForNote) {
      await mcp.call('chatter.add_note', {
        entity_id: targetForNote,
        body: `🤖 Acción ejecutada por el agente: \`${paTool}\` — ${pa.summary}`,
      }).catch(() => {});
    }
  }

  // Auto-activate newly created clinical entities so the user can keep working.
  let extraForm: BotForm | null = null;
  if (result.ok && paTool === 'entities.create' && newId) {
    const createdType = paArgs?.entity_id;
    if (createdType === '11000000-0000-0000-0000-000000000000') {
      session.active_patient_id = newId;
      // Su nombre se conoce desde ya: sin esto, la respuesta que anuncia el alta
      // salía encabezada «Sin paciente activo».
      session.extracted_slots = {
        ...(session.extracted_slots || {}),
        patient_context: { id: newId, ...((paArgs?.data as Record<string, unknown>) || {}) },
      };
      if ((session.extracted_slots as any)?.mode !== 'patient_info') {
        const episodeId = await openEpisodeFicha(mcp, session, newId);
        session.active_episode_id = episodeId;
        const firstGroup = await firstIncompleteFichaGroup(mcp, session);
        extraForm = firstGroup
          ? await fichaGroupFormFilled(firstGroup, mcp, session)
          : null;
        session.extracted_slots = {
          ...(session.extracted_slots || {}),
          mode: 'patient',
          form_state: { kind: 'ficha' },
          ficha_done: [],
          ...(firstGroup ? { ficha_current: firstGroup } : {}),
          active_form: extraForm,
        };
      } else {
        // patient_info (non-presential): no ficha is opened, but the
        // patient_new form that triggered this create is still persisted as
        // active_form. Clear it — otherwise every later reply re-attaches it
        // (server echoes the persisted form on any response that lacks one),
        // and adapters that walk patient_new (Telegram) would restart the
        // walk on each turn. extraForm stays null.
        session.extracted_slots = {
          ...(session.extracted_slots || {}),
          active_form: null,
        };
      }
    } else if (createdType === '12000000-0000-0000-0000-000000000000') {
      session.active_episode_id = newId;
      // «＋ Nueva consulta»: la ficha nueva arranca con su primera pregunta, igual que al
      // registrar un paciente (PAPER §28.4.1). Antes quedaba el chat callado tras crearla.
      const firstGroup = await firstIncompleteFichaGroup(mcp, session);
      extraForm = firstGroup ? await fichaGroupFormFilled(firstGroup, mcp, session) : null;
      session.extracted_slots = {
        ...(session.extracted_slots || {}),
        mode: 'patient',
        form_state: { kind: 'ficha' },
        ficha_done: [],
        ...(firstGroup ? { ficha_current: firstGroup } : {}),
        active_form: extraForm,
      };
    }
  }
  session.pending_action = null;
  session.turns = [
    ...session.turns,
    { role: 'user',      content: message },
    { role: 'assistant', content: ackText },
  ];
  await saveSession(mcp, session);
  return {
    ok: true, session_id: sessionId, text: ackText,
    history: session.turns,
    toolCalls: [{ name: pa.tool, args: pa.args, result }],
    active_patient_id: session.active_patient_id,
    active_episode_id: session.active_episode_id,
    form: extraForm,
    bookmarks: ((session.extracted_slots as any)?.form_state?.kind === 'ficha')
      ? await fichaBookmarks(mcp, session) : undefined,
  };
}

const chatHandler = async (req: Request, res: Response, next: NextFunction) => {
  let mcp: TodoErpMcpClient | null = null;
  try {
    const {
      history,
      jwt: jwtFromBody,
      apiKey: keyFromBody,
      session_id: incomingSessionId,
      message = '',
      form_submission: formSubmission,
      explicit: explicitAction = false,
      // Toggle 🤖 del chat web: el bot guarda en la ficha pero no pregunta. Los
      // canales (Telegram/WhatsApp) no lo mandan.
      quiet: quietRaw = false,
      canal_raw: canalRaw,
      canal,
    } = req.body || {};
    const eventosCrudos: unknown[] = Array.isArray(canalRaw) ? canalRaw : [];

    // Una acción que el usuario disparó a propósito (un botón del menú: derivar, enviar
    // caso, nueva consulta) no se confirma: ya la confirmó al tocarla. El gate es para lo
    // que el agente INFIERE de texto libre (PAPER §13.3.1, D-Aux-1).
    const gateOn = CONFIRM_GATE_ENABLED && !explicitAction;
    const quiet = quietRaw === true;

    const auth = req.header('authorization') || '';
    const headerJwt = auth.toLowerCase().startsWith('bearer ') ? auth.slice(7) : '';
    const headerKey = req.header('x-api-key') || '';

    const jwt    = jwtFromBody || headerJwt || '';
    const apiKey = keyFromBody || headerKey || process.env.CEPI_GUEST_API_KEY || '';
    if (!jwt && !apiKey) {
      return res.status(401).json({ ok: false, error: 'Missing JWT or API key (and no CEPI_GUEST_API_KEY configured)' });
    }

    // Enrich every JSON reply with `status_header` (active patient name / chat
    // state) for non-UI channels, computed from the live in-memory session.
    // Done once here so the handler's many early `res.json(...)` returns all
    // get it without duplicating the logic at each return site.
    let sessionForHeader: BotSession | null = null;
    const _json = res.json.bind(res);
    (res as any).json = (payload: any) => {
      if (payload && typeof payload === 'object'
          && payload.status_header === undefined && payload.session_id) {
        payload.status_header = computeStatusHeader(sessionForHeader);
      }
      // Eco del hilo del paciente a los canales (canalEco.ts). Con un respiro:
      // hay ramas que terminan de guardar la sesión después de responder.
      if (payload && payload.ok !== false && !payload.solo_registro
          && payload.session_id && payload.active_patient_id) {
        const ev = { patientId: String(payload.active_patient_id), sessionId: String(payload.session_id) };
        const t = setTimeout(() => {
          emitirTurnoDePaciente(ev);
          // Y el aviso push a los demás participantes del hilo. TodoERP decide
          // si este turno fue contenido y a quién le llega; acá solo se avisa.
          if (jwt) void avisarHilo(jwt, ev.patientId, ev.sessionId);
        }, 400);
        if (typeof (t as any).unref === 'function') (t as any).unref();
      }
      return _json(payload);
    };

    // Two input modes:
    //   - history:  full transcript (caller manages state itself)
    //   - session_id + message: server loads session, appends, persists
    let inputHistory: ChatTurn[];
    let sessionId: string | null = null;

    mcp = new TodoErpMcpClient({ jwt, apiKey });
    await mcp.connect();

    let activePatientId: string | null = null;
    let activeEpisodeId: string | null = null;

    // Solo registro crudo, sin turno: el canal vacía su búfer (canalRaw.ts)
    // cuando pasa un rato sin mandar nada al cerebro. Nunca crea una sesión.
    const hayTurno = (typeof message === 'string' && message.length > 0) || !!formSubmission;
    if (!hayTurno && eventosCrudos.length && incomingSessionId) {
      const s = await loadSession(mcp, incomingSessionId);
      if (!s) return res.status(404).json({ ok: false, error: 'session not found' });
      s.canal_raw = [...s.canal_raw, ...eventosCrudos];
      await saveSession(mcp, s);
      return res.json({ ok: true, session_id: s.id, solo_registro: true, status_header: '' });
    }

    if (hayTurno) {
      // Session-managed path.
      let session = incomingSessionId ? await loadSession(mcp, incomingSessionId) : null;
      if (!session) {
        const me = await mcp.call('auth.whoami', {});
        const userId = (me.data?.user?.id as string) || null;
        session = await createSession(mcp, userId);
      }
      sessionId = session.id;
      sessionForHeader = session;   // mutated in place by the flow below

      // Registro crudo del canal: se guarda YA, antes de procesar el turno. Hay
      // ramas que recargan la sesión de la base y pisarían lo que solo está en
      // memoria, y si el turno revienta el crudo tiene que haber quedado igual.
      // De qué canal es la sesión («whatsapp», «telegram»): tras un reinicio el
      // canal la busca por acá para preguntar si sigue con el mismo paciente.
      const canalNuevo = typeof canal === 'string' && canal && (session.extracted_slots as any)?.canal !== canal;
      if (canalNuevo) session.extracted_slots = { ...(session.extracted_slots || {}), canal };
      if (eventosCrudos.length || canalNuevo) {
        if (eventosCrudos.length) session.canal_raw = [...session.canal_raw, ...eventosCrudos];
        await saveSession(mcp, session);
      }

      // ── Cambiar de episodio desde el navegador (PAPER §28.4.1): en silencio ──
      // Es navegar, no conversar: no deja turnos en el hilo. Pone la ficha de ese episodio
      // en su primera sección pendiente; sin esto el chat seguía en la sección del episodio
      // anterior y, tras varios cambios, dejaba de responder bien.
      if ((formSubmission as any)?.form_id === 'episode_switch') {
        const epId = String((formSubmission as any)?.data?.episode_id || (formSubmission as any)?.episode_id || '');
        let ok = false;
        try {
          const r: any = await mcp.call('entities.get', { id: epId });
          ok = !!r?.ok && String(recordField(r.data, 'patient_id') || '') === String(session.active_patient_id || '');
        } catch { ok = false; }
        if (!ok) {
          return res.status(404).json({ ok: false, error: 'Ese episodio no es del paciente abierto' });
        }
        session.active_episode_id = epId;
        const firstGroup = await firstIncompleteFichaGroup(mcp, session);
        const form = firstGroup ? await fichaGroupFormFilled(firstGroup, mcp, session) : null;
        session.extracted_slots = {
          ...(session.extracted_slots || {}),
          mode: 'patient',
          form_state: { kind: 'ficha' },
          ficha_done: [],
          ...(firstGroup ? { ficha_current: firstGroup } : {}),
          active_form: form,
        };
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: '', solo_registro: true,
          history: session.turns, toolCalls: [],
          active_patient_id: session.active_patient_id, active_episode_id: epId,
          form, bookmarks: await fichaBookmarks(mcp, session),
        });
      }

      // ── slash-style state commands handled server-side, no LLM needed ──
      const trimmed = message.trim();
      const setPatient = trimmed.match(/^\/?\s*activar\s+paciente\s+([0-9a-f-]{36})\s*$/i);
      const clrPatient = trimmed.match(/^\/?\s*(salir|cerrar|olvidar)\s+paciente\s*$/i);
      const setEpisode = trimmed.match(/^\/?\s*activar\s+episodio\s+([0-9a-f-]{36})\s*$/i);
      // NB: "cerrar episodio" is NOT an unlink — it CLOSES the episode (estado
      // cerrado) and is handled (with authorization) by the closeMatch branch
      // below. Only "salir/olvidar episodio" merely detaches the active pointer.
      const clrEpisode = trimmed.match(/^\/?\s*(salir|olvidar)\s+episodio\s*$/i);

      if (setPatient) {
        const pid = setPatient[1];
        // Un paciente borrado (o que ya no se alcanza) no se activa: el botón
        // «Anterior» de un canal lo ofrecía igual y se le abría una consulta nueva.
        let previo: any = null;
        try { previo = await mcp.call('entities.get', { id: pid }); } catch { previo = null; }
        if (!previo?.ok || previo?.data?.active === false) {
          const ackText = 'Ese paciente ya no está disponible. Busca otro o registra uno nuevo.';
          session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns, toolCalls: [],
            active_patient_id: session.active_patient_id || null, active_episode_id: session.active_episode_id || null,
            quick_replies: [
              { label: '🔍 Buscar paciente', send: 'paciente' },
              { label: '➕ Nuevo paciente', send: 'nuevo paciente' },
            ] });
        }
        session.active_patient_id = pid;

        // Pull the patient record so the bot has the data in context and can
        // greet with basic info (name, age, sex, weight…) instead of a bare id.
        let patientData: Record<string, any> = {};
        let patientTitle = pid;
        try {
          const pr = await mcp.call('entities.get', { id: pid });
          const rec = (pr as any)?.data || {};
          patientData = rec.data || {};
          patientTitle = rec.title || pid;
        } catch { /* fall back to the id */ }

        const nombre = [patientData.nombre, patientData.apellidos]
          .filter(Boolean).join(' ') || patientTitle;
        const edad = (() => {
          const dob = patientData.fecha_nac;
          if (!dob) return null;
          const d = new Date(dob);
          if (isNaN(d.getTime())) return null;
          const now = new Date();
          let a = now.getFullYear() - d.getFullYear();
          const m = now.getMonth() - d.getMonth();
          if (m < 0 || (m === 0 && now.getDate() < d.getDate())) a--;
          return a >= 0 && a < 150 ? a : null;
        })();
        const info = [
          edad != null ? `${edad} años` : null,
          patientData.sexo ? `sexo ${patientData.sexo}` : null,
          patientData.peso ? `${patientData.peso} kg` : null,
          patientData.cedula ? `cédula ${patientData.cedula}` : null,
          patientData.tipo_sangre ? `grupo ${patientData.tipo_sangre}` : null,
        ].filter(Boolean);

        // Most recent prior episode, summarised in one line for context.
        let prevLine = '';
        let lastEpisodeId: string | null = null;
        let openEpisodeId: string | null = null;
        let closedOnly = false;
        try {
          const er = await mcp.call('entities.list', {
            type: '12000000-0000-0000-0000-000000000000',
            filter: { patient_id: pid },
            limit: 50,
          });
          const eps = Array.isArray((er as any)?.data) ? (er as any).data : [];
          if (eps.length) {
            eps.sort((a: any, b: any) =>
              String(b?.data?.fecha || '').localeCompare(String(a?.data?.fecha || '')));
            const last = eps[0];
            lastEpisodeId = (last?.id as string) || null;
            const motivo = last?.data?.motivo_consulta;
            // Si la más reciente sigue abierta es la que se retoma: no es «anterior».
            // Llamarla así hacía que el modelo tratara lo pegado después como
            // historia y no lo guardara en la consulta en curso.
            if (motivo) {
              const isOpen = (last?.data?.estado || 'en_curso') !== 'cerrado';
              prevLine = `${isOpen ? 'Consulta en curso' : 'Consulta anterior'} (${last?.data?.fecha || 's/f'}): ${motivo}.`;
            }
            // The "current" consultation is the most recent episode still open
            // (estado !== 'cerrado'). A patient has at most one open at a time;
            // it stays current until it's closed, so we resume it instead of
            // asking "¿nueva o anterior?".
            const openEp = eps.find((e: any) => (e?.data?.estado || 'en_curso') !== 'cerrado');
            openEpisodeId = (openEp?.id as string) || null;
            // Todas cerradas (PAPER §43.5): se muestra la más reciente, no se abre una
            // nueva. Mirar un caso cerrado no puede crear consultas vacías; para otro
            // motivo está «＋ Nueva consulta».
            if (!openEpisodeId) { closedOnly = true; openEpisodeId = lastEpisodeId; }
          }
        } catch { /* no prior episode context */ }

        // "patient_info" is a non-presential lookup: show the data and stop.
        // "patient" (atención) assumes the patient is being attended, so the
        // bot opens a new episode and starts the ficha clínica.
        const infoOnly = (session.extracted_slots as any)?.mode === 'patient_info';
        const greet =
          `Paciente activo: ${nombre}` +
          (info.length ? `\n  ${info.join(' · ')}` : '') +
          (prevLine ? `\n  ${prevLine}` : '');

        if (infoOnly) {
          // Non-presential lookup: link the session to the patient's most
          // recent episode so "Mostrar ficha" opens that consultation.
          session.active_episode_id = lastEpisodeId;
          session.extracted_slots = {
            ...(session.extracted_slots || {}),
            mode: 'patient_info',
            patient_context: { id: pid, ...patientData },
            active_form: null,
          };
          const ackText = `${greet}\n\nModo información (no presencial). ¿Qué quieres saber del paciente?`;
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({
            ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: session.active_patient_id,
            active_episode_id: session.active_episode_id, form: null,
          });
        }

        // Atención mode. No "¿nueva o anterior?" prompt: if the patient has an
        // open consultation we resume it; only when none is open (every prior
        // episode is `cerrado`, or there are none) do we open a new one. The
        // open episode IS the current consultation until it's closed.
        const resumeId = openEpisodeId;
        session.active_episode_id = resumeId
          ? resumeId
          : await openEpisodeFicha(mcp, session, pid);
        // Compute ficha completion once and reuse it for both the form and the
        // greeting, so the bot can tell the user exactly what's still pending.
        const marks = await fichaBookmarks(mcp, session);
        const firstGroup = marks.find(m => !m.done)?.id ?? null;
        const pendingLabels = marks.filter(m => !m.done).map(m => m.label);
        const fichaForm = firstGroup
          ? await fichaGroupFormFilled(firstGroup, mcp, session)
          : null;
        session.extracted_slots = {
          ...(session.extracted_slots || {}),
          mode: 'patient',
          patient_context: { id: pid, ...patientData },
          form_state: { kind: 'ficha' },
          ...(resumeId ? {} : { ficha_done: [] }),
          ...(firstGroup ? { ficha_current: firstGroup } : {}),
          active_form: fichaForm,
        };
        const lead = closedOnly
          ? '🔒 La consulta más reciente está cerrada. Para otro motivo, abre una con «＋ Nueva consulta».'
          : (resumeId ? 'Continuamos la consulta en curso.' : 'Abrí una consulta nueva.');
        const fichaLine = pendingLabels.length
          ? (pendingLabels.length > 6
              ? `📋 Faltan ${pendingLabels.length} secciones de la ficha. Próximas: ${pendingLabels.slice(0, 3).join(', ')}…`
              : `📋 Falta completar en la ficha: ${pendingLabels.join(', ')}.`)
          : '✅ La ficha clínica está completa.';
        const ackText = `${greet}\n\n${lead}\n${fichaLine}`;
        session.turns = [...session.turns,
          { role: 'user', content: message }, { role: 'assistant', content: ackText }];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: session.active_patient_id,
          active_episode_id: session.active_episode_id,
          form: fichaForm,
          bookmarks: marks,
        });
      }
      if (clrPatient) {
        session.active_patient_id = null;
        const ackText = `Paciente activo limpiado.`;
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: ackText },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: null,
          active_episode_id: session.active_episode_id,
        });
      }
      if (setEpisode) {
        session.active_episode_id = setEpisode[1];
        const ackText = `Episodio activo: ${setEpisode[1]}.`;
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: ackText },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: session.active_patient_id,
          active_episode_id: session.active_episode_id,
        });
      }
      if (clrEpisode) {
        session.active_episode_id = null;
        const ackText = `Episodio activo limpiado.`;
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: ackText },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: session.active_patient_id,
          active_episode_id: null,
        });
      }

      // ── Episode choice after activating a patient with prior history ──
      //    (the "¿consulta nueva o continuar la anterior?" prompt).
      const newConsult  = trimmed.match(/^\/?\s*(consulta\s+nueva|nueva\s+consulta)\s*$/i);
      const contConsult = trimmed.match(/^\/?\s*continuar(\s+(consulta|anterior|la\s+anterior))?\s*$/i);
      if ((newConsult || contConsult) && session.active_patient_id) {
        const slots = (session.extracted_slots || {}) as any;
        let lead: string;
        if (contConsult) {
          const epId = slots.pending_resume_episode || session.active_episode_id;
          if (epId) {
            session.active_episode_id = epId;
            lead = 'Continuamos la consulta anterior.';
          } else {
            session.active_episode_id = await openEpisodeFicha(mcp, session, session.active_patient_id);
            lead = 'No encontré una consulta previa; abrí una nueva.';
          }
        } else {
          session.active_episode_id = await openEpisodeFicha(mcp, session, session.active_patient_id);
          lead = 'Consulta nueva abierta.';
        }
        const firstGroup = await firstIncompleteFichaGroup(mcp, session);
        const fichaForm = firstGroup ? await fichaGroupFormFilled(firstGroup, mcp, session) : null;
        const restSlots = { ...slots };
        delete restSlots.pending_resume_episode;
        session.extracted_slots = {
          ...restSlots,
          mode: 'patient',
          form_state: { kind: 'ficha' },
          ...(contConsult ? {} : { ficha_done: [] }),
          ...(firstGroup ? { ficha_current: firstGroup } : {}),
          active_form: fichaForm,
        };
        const ackText = lead + (fichaForm ? '\n\nSeguimos con la ficha clínica:'
          : '\n\nLa ficha está completa — revisa lo que quieras desde los marcadores.');
        session.turns = [...session.turns,
          { role: 'user', content: message }, { role: 'assistant', content: ackText }];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText, history: session.turns,
          toolCalls: [], active_patient_id: session.active_patient_id,
          active_episode_id: session.active_episode_id, form: fichaForm,
          bookmarks: await fichaBookmarks(mcp, session),
        });
      }

      // ── Close-session command: marks estado=cerrada and signals frontend
      //    so it can drop its sessionId and start fresh on next message.
      const closeSession = trimmed.match(/^\/?\s*(cerrar|cierra|finalizar?|terminar?|salir(?!\s+(paciente|episodio)))\s*(la\s+|de\s+)?(sesi[oó]n|chat)\s*$/i);
      if (closeSession) {
        session.estado = 'cerrada';
        session.pending_action = null;
        const ackText = 'Sesión cerrada. Inicia una nueva cuando quieras.';
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: ackText },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: session.active_patient_id,
          active_episode_id: session.active_episode_id,
          session_closed: true,
        });
      }

      activePatientId = session.active_patient_id;
      activeEpisodeId = session.active_episode_id;

      // ── Confirmation gate: handle "sí/no" against a pending_action ────
      const confirmYes = /^\s*(s[ií]|si|confirmar|ok|adelante|yes)\s*$/i;
      const confirmNo  = /^\s*(no|cancelar|cancel|abort)\s*$/i;
      if (session.pending_action) {
        if (confirmYes.test(message.trim())) {
          return res.json(await executePendingActionResult(session, mcp, message, sessionId));
        }
        if (confirmNo.test(message.trim())) {
          session.pending_action = null;
          const ackText = 'Acción cancelada.';
          session.turns = [
            ...session.turns,
            { role: 'user',      content: message },
            { role: 'assistant', content: ackText },
          ];
          await saveSession(mcp, session);
          return res.json({
            ok: true, session_id: sessionId, text: ackText,
            history: session.turns, toolCalls: [],
            active_patient_id: activePatientId,
            active_episode_id: activeEpisodeId,
          });
        }
        // Other input while a pending_action exists: keep the pending; the
        // LLM still sees state context, but user might be reconsidering.
        // Fall through to the normal LLM path below.
      }

      // ── Ayuda: determinista, antes del flujo y del modelo ──────────────
      // (En modo paciente sin paciente activo el flujo la tomaba como una
      // búsqueda, y el modelo la contestaba con «escribe nuevo paciente».)
      if (/^\/?\s*(help|ayuda|comandos)\s*$/i.test(message.trim())) {
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: TEXTO_DE_AYUDA },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: TEXTO_DE_AYUDA,
          history: session.turns, toolCalls: [],
          active_patient_id: session.active_patient_id,
          active_episode_id: session.active_episode_id,
        });
      }

      // ── V1 conversational flow gate (docs/CHATBOT_FLOW.md) ─────────────
      // Handles mode handshake, patient search/select and new-patient form.
      // Returns null when the turn should fall through to legacy handlers.
      {
        const v1 = await handleV1Flow({ session, message, mcp, formSubmission });
        if (v1) {
          // A flow that staged a pending_action (e.g. /nuevo-paciente): with the
          // gate disabled, execute it now instead of asking sí/no.
          if (!gateOn && session.pending_action) {
            return res.json(await executePendingActionResult(session, mcp, message, sessionId));
          }
          // session was already mutated + saved by handleV1Flow.
          // Persist the active form on the session so it survives reloads
          // and conversation switches (the form stays until it's filled).
          if ('form' in v1) {
            session.extracted_slots = {
              ...(session.extracted_slots || {}),
              active_form: v1.form ?? null,
            };
            await saveSession(mcp, session);
          }
          return res.json({
            ok: true, session_id: sessionId, text: v1.text,
            history: session.turns,
            toolCalls: [],
            active_patient_id: session.active_patient_id,
            active_episode_id: session.active_episode_id,
            pending_action: session.pending_action,
            quick_replies: v1.quick_replies || [],
            await_isic: v1.await_isic || [],
            form: (session.extracted_slots as any)?.active_form ?? null,
            bookmarks: v1.bookmarks ?? (((session.extracted_slots as any)?.form_state?.kind === 'ficha')
              ? await fichaBookmarks(mcp, session) : undefined),
          });
        }
      }

      // ── "resumen" — quick patient summary using entities.list filters ──
      if (/^\s*\/?\s*resumen\s*$/i.test(message.trim())) {
        if (!activePatientId) {
          const ackText = 'Activa un paciente primero (activar paciente <uuid>).';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const [pat, eps, imgs] = await Promise.all([
          mcp.call('entities.get',  { id: activePatientId }),
          mcp.call('entities.list', { type: '12000000-0000-0000-0000-000000000000', filter: { patient_id: activePatientId }, limit: 50 }),
          mcp.call('entities.list', { type: '16000000-0000-0000-0000-000000000000', filter: { patient_id: activePatientId }, limit: 50 }),
        ]);
        const epList   = Array.isArray(eps.data)  ? eps.data  : [];
        const imgList  = Array.isArray(imgs.data) ? imgs.data : [];
        const lastEp   = epList[0];
        const text =
          `Resumen de paciente \`${activePatientId.slice(0,8)}…\`:\n` +
          `  • episodios totales: ${epList.length}\n` +
          `  • imágenes clínicas: ${imgList.length}\n` +
          (lastEp ? `  • último episodio: ${lastEp.data?.fecha || '?'} (${lastEp.data?.estado || '?'})\n` : '') +
          `Para detalle, "ver paciente" o "ver episodio" tras activarlo.`;
        session.turns = [...session.turns,
          { role: 'user', content: message },
          { role: 'tool', tool_name: 'entities.list', content: JSON.stringify({ episodios: epList.length, imagenes: imgList.length, ultimo_episodio: lastEp?.id || null }) },
          { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text, history: session.turns,
          toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }

      // ── chatter ─────────────────────────────────────────────────
      const noteMatch = message.trim().match(/^\/?\s*nota\s+(.+)$/i);
      if (noteMatch) {
        const target = activeEpisodeId || activePatientId;
        if (!target) {
          const ackText = 'Necesito un paciente o episodio activo para anclar la nota.';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const r = await mcp.call('chatter.add_note', { entity_id: target, body: noteMatch[1] });
        // El acuse nombra al paciente: el uuid no le dice nada a quien lo lee en un chat.
        const deQuien = nombreDelPaciente(session);
        const text = !r.ok ? `No pude agregar nota: ${r.error}`
          : deQuien ? `Nota agregada a ${activeEpisodeId ? 'la consulta' : 'la ficha'} de ${deQuien}.`
          : `Nota agregada al ${activeEpisodeId ? 'episodio' : 'paciente'} ${target}.`;
        session.turns = [...session.turns,
          { role: 'user', content: message }, { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text, history: session.turns,
          toolCalls: [{ name: 'chatter.add_note', args: { entity_id: target }, result: r }],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }
      if (/^\s*\/?\s*ver\s+chatter\s*$/i.test(message.trim())) {
        const target = activeEpisodeId || activePatientId;
        if (!target) {
          const ackText = 'Necesito paciente o episodio activo.';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const r = await mcp.call('chatter.list', { entity_id: target });
        const text = r.ok ? `Feed de actividad del ${activeEpisodeId ? 'episodio' : 'paciente'}.` : `Error: ${r.error}`;
        // La web pinta el feed desde `toolCalls`; un canal solo tiene texto.
        const channelText = r.ok ? `${text}\n${resumenDeChatter(r.data)}` : text;
        session.turns = [...session.turns,
          { role: 'user', content: message },
          { role: 'tool', tool_name: 'chatter.list', content: JSON.stringify(r.ok ? r.data : { error: r.error }) },
          { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text, channel_text: channelText, history: session.turns,
          toolCalls: [{ name: 'chatter.list', args: { entity_id: target }, result: r }],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }

      // ── reminder actions (no gate; reversible-ish) ──
      const completeRem = message.trim().match(/^\/?\s*completar\s+reminder\s+([0-9a-f-]{36})\s*(.*)$/i);
      if (completeRem) {
        const r = await mcp.call('reminders.complete', { id: completeRem[1], result: completeRem[2] || 'Marcado como completado por el agente' });
        const text = r.ok ? `Recordatorio ${completeRem[1]} marcado como completado.` : `No pude completar: ${r.error}`;
        session.turns = [...session.turns,
          { role: 'user', content: message }, { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text, history: session.turns,
          toolCalls: [{ name: 'reminders.complete', args: { id: completeRem[1] }, result: r }],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }
      const cancelRem = message.trim().match(/^\/?\s*cancelar\s+reminder\s+([0-9a-f-]{36})\s*$/i);
      if (cancelRem) {
        const r = await mcp.call('reminders.cancel', { id: cancelRem[1] });
        const text = r.ok ? `Recordatorio ${cancelRem[1]} cancelado.` : `No pude cancelar: ${r.error}`;
        session.turns = [...session.turns,
          { role: 'user', content: message }, { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text, history: session.turns,
          toolCalls: [{ name: 'reminders.cancel', args: { id: cancelRem[1] }, result: r }],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }
      const snoozeRem = message.trim().match(/^\/?\s*snooze\s+reminder\s+([0-9a-f-]{36})\s+([0-9]{4}-[0-9]{2}-[0-9]{2})\s*$/i);
      if (snoozeRem) {
        const until = `${snoozeRem[2]}T09:00:00.000Z`;
        const r = await mcp.call('reminders.snooze', { id: snoozeRem[1], until });
        const text = r.ok ? `Recordatorio ${snoozeRem[1]} pospuesto hasta ${snoozeRem[2]}.` : `No pude posponer: ${r.error}`;
        session.turns = [...session.turns,
          { role: 'user', content: message }, { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text, history: session.turns,
          toolCalls: [{ name: 'reminders.snooze', args: { id: snoozeRem[1], until }, result: r }],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }

      // ── "/logout" — close the bot session ──────────────────────
      if (/^\s*\/?\s*logout\s*$/i.test(message.trim())) {
        session.estado = 'cerrada';
        session.active_patient_id = null;
        session.active_episode_id = null;
        session.pending_action = null;
        const ackText = 'Sesión cerrada. Hasta luego.';
        session.turns = [...session.turns,
          { role: 'user', content: message }, { role: 'assistant', content: ackText }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
          toolCalls: [], active_patient_id: null, active_episode_id: null, pending_action: null });
      }

      // ── "/exportar [anonimizado]" — bundle paciente + episodios + diagnósticos + imágenes ──
      const exportMatch = message.trim().match(/^\s*\/?\s*exportar\s*(anonimizado)?\s*$/i);
      if (exportMatch) {
        const anonimizar = !!exportMatch[1];
        if (!activePatientId) {
          const ackText = 'Activa un paciente primero.';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const [pat, eps, imgs] = await Promise.all([
          mcp.call('entities.get',  { id: activePatientId }),
          mcp.call('entities.list', { type: '12000000-0000-0000-0000-000000000000', filter: { patient_id: activePatientId }, limit: 100 }),
          mcp.call('entities.list', { type: '16000000-0000-0000-0000-000000000000', filter: { patient_id: activePatientId }, limit: 100 }),
        ]);
        const mcpRef = mcp;
        const epIds = (Array.isArray(eps.data) ? eps.data : []).map((e: any) => e.id);
        const dxs   = (await Promise.all(epIds.map(id =>
          mcpRef.call('entities.list', { type: '13000000-0000-0000-0000-000000000000', search: id, limit: 50 })
        ))).flatMap(r => (Array.isArray(r.data) ? r.data : []));

        const rawBundle = {
          exported_at: new Date().toISOString(),
          patient: pat.data || null,
          episodes: eps.data || [],
          clinical_images: imgs.data || [],
          diagnoses: dxs,
        };
        const { redactPiiDeep } = await import('./redact.js');
        const bundle = anonimizar ? redactPiiDeep(rawBundle) : rawBundle;
        const ackText = `Bundle del paciente listo${anonimizar ? ' (anonimizado)' : ''} — ${(eps.data || []).length} episodios, ${(imgs.data || []).length} imágenes, ${dxs.length} diagnósticos.`;
        session.turns = [...session.turns,
          { role: 'user', content: message },
          { role: 'tool', tool_name: 'export.bundle', content: JSON.stringify(bundle) },
          { role: 'assistant', content: ackText }];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText, history: session.turns,
          toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
          download: {
            filename: `paciente_${activePatientId.slice(0,8)}${anonimizar ? '_anon' : ''}.json`,
            content_type: 'application/json',
            content: JSON.stringify(bundle, null, 2),
          },
        });
      }

      // ── "/signs k=v k=v" — update signos_vitales on the active episode ──
      const signsMatch = message.trim().match(/^\/?\s*signs?\s+(.+)$/i);
      if (signsMatch && activeEpisodeId) {
        const pairs = signsMatch[1].split(/\s+/).map((p: string) => p.split('=')).filter((p: string[]) => p.length === 2);
        if (!pairs.length) {
          const ackText = 'Formato: signs PA=120/80 FC=70 T=36.5 SatO2=98';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const sv: Record<string, string> = {};
        for (const [k, v] of pairs) sv[k] = v;

        const cur = await mcp.call('entities.get', { id: activeEpisodeId });
        const curData = (cur.ok && cur.data?.data) ? { ...cur.data.data } : {};
        delete (curData as any)._relations;
        curData.signos_vitales = JSON.stringify(sv);

        session.pending_action = {
          summary: `Registrar signos vitales (${Object.keys(sv).join(', ')}) en el episodio activo`,
          tool: 'entities.update',
          args: { id: activeEpisodeId, record_type: 'business', data: curData },
          successMessage: `Signos vitales guardados.`,
          createdAt: new Date().toISOString(),
        };
        if (!gateOn) {
          return res.json(await executePendingActionResult(session, mcp, message, sessionId));
        }
        const ackText =
          `Voy a registrar:\n` +
          Object.entries(sv).map(([k, v]) => `  • ${k}: ${v}`).join('\n') +
          `\n\n¿Confirmas? (sí / no)`;
        session.turns = [...session.turns,
          { role: 'user', content: message }, { role: 'assistant', content: ackText }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
          toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
          pending_action: session.pending_action });
      }

      // ── "mostrar resultados imagen" — classifications, optionally scoped ──
      // Trailing clinical_image UUIDs scope the result to those images (the
      // §4.7 auto-flow passes the new ones); without ids it lists them all.
      // Each image is emitted with an inline [img:<attachment_id>] marker the
      // frontend renders as a thumbnail — no separate tool-result block.
      const mostrarImgMatch = message.trim().match(
        /^\/?\s*mostrar\s+resultados?\s+(?:de\s+(?:las?\s+)?)?im[áa]gen(?:es)?\b\s*(.*)$/i,
      );
      if (mostrarImgMatch) {
        if (!activeEpisodeId) {
          const ackText = 'Activa un episodio primero (activar episodio <uuid>).';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const wantIds = (mostrarImgMatch[1] || '')
          .split(/\s+/).filter((x: string) => /^[0-9a-f-]{36}$/i.test(x));
        let images = await listEpisodeImagesWithClassifications(mcp, activeEpisodeId);
        if (wantIds.length) images = images.filter(im => wantIds.includes(im.id));
        let text: string;
        if (!images.length) {
          text = wantIds.length
            ? 'No encontré esas imágenes en el episodio.'
            : 'No hay imágenes clínicas en el episodio. Adjunta una primero (📎).';
        } else {
          const blocks = images.map((img, i) => {
            const head = `**Imagen ${i + 1}**` +
              (img.privada ? ' · 🔒 privada (contiene rostro)' : '');
            const imgTag = img.attachment_id ? `[img:${img.attachment_id}]` : '';
            if (img.embedding_status === 'pending' && !img.classifications.length) {
              return [head, imgTag, '  Sin clasificación automática todavía.'].filter(Boolean).join('\n');
            }
            if (!img.classifications.length) {
              return [head, imgTag, '  Sin resultados aún.'].filter(Boolean).join('\n');
            }
            const clsLines = img.classifications.map((c: any) => {
              const labels = [...c.labels]
                .sort((a: any, b: any) => (b.confidence || 0) - (a.confidence || 0))
                .slice(0, 3)
                .map((l: any) => `${l.label} ${((l.confidence || 0) * 100).toFixed(0)}%`)
                .join(', ');
              return `  • ${c.model_id}: ${labels || '—'}`;
            });
            return [head, imgTag, ...clsLines].filter(Boolean).join('\n');
          });
          text = [
            `**Resultados de los modelos IA** — ${images.length} imagen(es):`,
            '',
            ...blocks,
            '',
            'Recuerda: las clasificaciones son informativas. El diagnóstico es decisión del médico (D-Aux-1).',
          ].join('\n');
        }
        const userTurn = wantIds.length
          ? '🔬 Resultados de las imágenes cargadas'
          : 'Mostrar resultados de imagen';
        session.turns = [...session.turns,
          { role: 'user', content: userTurn },
          { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text, history: session.turns,
          toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }

      // ── "sugerir diagnostico" — read classifications + map to CIE-10 ──
      if (/^\s*\/?\s*sugerir\s+diagn[óo]stico\s*$/i.test(message.trim())) {
        if (!activeEpisodeId) {
          const ackText = 'Activa un episodio primero (activar episodio <uuid>).';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const list = await mcp.call('entities.list', {
          type: CLINICAL_IMAGE_ENTITY_ID,
          filter: { episode_id: activeEpisodeId },
          limit: 1,
        });
        const img = Array.isArray(list.data) && list.data.length ? list.data[0] : null;
        if (!img) {
          const ackText = 'No hay imágenes en el episodio. Adjunta una primero.';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const cls = await mcp.call('classifications.list', { entity_id: img.id });
        const classifList = Array.isArray(cls.data) ? cls.data : [];
        const multi = classifList.find((c: any) => c.model_id === 'isic-multiclass-v1');
        const triage = classifList.find((c: any) => c.model_id === 'isic-bin-triage-v1');
        if (!multi && !triage) {
          const ackText = 'La imagen aún no tiene clasificaciones. Espera a que el worker ISIC procese.';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const top = Array.isArray(multi?.labels) && multi.labels.length ? multi.labels[0] : null;
        const triageTop = Array.isArray(triage?.labels) && triage.labels.length ? triage.labels[0] : null;
        const mapped = top && HAM_TO_ICD[top.label] ? HAM_TO_ICD[top.label] : null;
        const text = [
          `**Sugerencia IA** (imagen \`${img.id.slice(0,8)}…\`):`,
          triageTop ? `  • Triage: ${triageTop.label} (${(triageTop.confidence * 100).toFixed(0)}%)` : null,
          top       ? `  • Clase top: ${top.label} (${(top.confidence * 100).toFixed(0)}%)` : null,
          mapped    ? `  • Mapping CIE-10 propuesto: **${mapped[0]}** — ${mapped[1]}` : null,
          '',
          'Recuerda: la sugerencia es informativa. El diagnóstico es decisión del médico (D-Aux-1).',
          mapped    ? `Para registrarlo: \`diagnostico ${mapped[0]} ${mapped[1]}\`` : null,
        ].filter(Boolean).join('\n');
        session.turns = [...session.turns,
          { role: 'user', content: message },
          { role: 'tool', tool_name: 'classifications.list', content: JSON.stringify(classifList) },
          { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text, history: session.turns,
          toolCalls: [{ name: 'classifications.list', args: { entity_id: img.id }, result: cls }],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }

      // ── "casos similares" — vector search over the latest image of the active episode ──
      if (/^\s*\/?\s*(casos\s+similares|similares)\s*$/i.test(message.trim())) {
        if (!activeEpisodeId) {
          const ackText = 'Necesito un episodio activo. Usa "activar episodio <uuid>" primero.';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        // Find the most recent clinical_image whose data references this episode.
        const list = await mcp.call('entities.list', {
          type: '16000000-0000-0000-0000-000000000000',
          filter: { episode_id: activeEpisodeId },
          limit: 5,
        });
        const img = Array.isArray(list.data) && list.data.length ? list.data[0] : null;
        if (!img) {
          const ackText = 'No encontré imágenes clínicas del episodio activo. Adjunta una primero (📎).';
          session.turns = [...session.turns,
            { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const search = await mcp.call('vectors.search', {
          model_id: 'isic-resnet50-v1',
          entity_id: img.id,
          k: 5,
        });
        const text = search.ok
          ? `Casos similares a la imagen \`${img.id.slice(0,8)}…\` (modelo isic-resnet50-v1):`
          : `No pude buscar similares: ${search.error || 'sin embedding aún (¿ya corrió el worker ISIC?)'}`;
        session.turns = [...session.turns,
          { role: 'user', content: message },
          { role: 'tool', tool_name: 'vectors.search',
            content: JSON.stringify(search.ok ? search.data : { error: search.error }) },
          { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text,
          history: session.turns,
          toolCalls: [{ name: 'vectors.search', args: { model_id: 'isic-resnet50-v1', entity_id: img.id, k: 5 }, result: search }],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
        });
      }

      // ── Stage "/diagnostico <CIE10> <descripcion>" (presuntivo by default) ──
      const diagMatch = message.trim().match(/^\/?\s*diagn[óo]stico\s+([A-Z][0-9]{1,2}(?:\.[0-9]{1,2})?)\s+(.+)$/i);
      if (diagMatch && activeEpisodeId) {
        const codigo = diagMatch[1].toUpperCase();
        const desc   = diagMatch[2].trim();
        session.pending_action = {
          summary: `Crear diagnóstico presuntivo (${codigo}) en el episodio ${activeEpisodeId}`,
          tool: 'entities.create',
          args: {
            record_type: 'business',
            entity_id:   '13000000-0000-0000-0000-000000000000',
            title:       `dx_${codigo}`,
            data: {
              ['12000000-0000-0000-0000-000000000000:episode_id']: activeEpisodeId,
              tipo:          'presuntivo',
              codigo_cie10:  codigo,
              descripcion:   desc,
            },
          },
          successMessage: `Diagnóstico presuntivo guardado (id: {{id}}, CIE-10: ${codigo}).`,
          createdAt: new Date().toISOString(),
        };
        if (!gateOn) {
          return res.json(await executePendingActionResult(session, mcp, message, sessionId));
        }
        const ackText =
          `Voy a crear un diagnóstico presuntivo:\n` +
          `  • episodio: ${activeEpisodeId}\n` +
          `  • CIE-10: ${codigo}\n` +
          `  • descripción: ${desc}\n` +
          `  • tipo: presuntivo\n\n` +
          `¿Confirmas? (sí / no)\n` +
          `_(Para definitivo necesitarás evidencia AP — D-Aux-2.)_`;
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: ackText },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
          pending_action: session.pending_action,
        });
      }

      // ── Stage "/escalar a <user-uuid> <razón>" behind gate ──
      const escalateMatch = message.trim().match(/^\/?\s*escalar\s+a\s+([0-9a-f-]{36})\b\s*(.*)$/i);
      // Sin consulta activa se dice eso y se corta: antes caía al LLM, que contestaba
      // "voy a derivar… ¿confirmas?" a una acción que el usuario ya había confirmado al
      // tocar el menú, y no derivaba nada.
      if (escalateMatch && !activeEpisodeId) {
        const ackText = 'Abre o reclama una consulta antes de derivarla.';
        session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: ackText }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns, toolCalls: [],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }
      if (escalateMatch && activeEpisodeId) {
        const reviewer = escalateMatch[1];
        const reason   = (escalateMatch[2] || '').trim() || 'Derivado para segunda opinión';
        session.pending_action = {
          summary: `Escalar episodio ${activeEpisodeId} a ${reviewer}`,
          tool: 'entities.request_review',
          args: {
            entity_id: activeEpisodeId,
            reviewers: [reviewer],
            reason,
          },
          successMessage: `Episodio escalado. Recordatorio creado para el reviewer.`,
          createdAt: new Date().toISOString(),
        };
        if (!gateOn) {
          return res.json(await executePendingActionResult(session, mcp, message, sessionId));
        }
        const ackText =
          `Voy a escalar el episodio ${activeEpisodeId}.\n` +
          `  • reviewer: ${reviewer}\n` +
          `  • motivo: ${reason}\n\n` +
          `¿Confirmas? (sí / no)`;
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: ackText },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
          pending_action: session.pending_action,
        });
      }

      // ══════════════════════════════════════════════════════════════════
      // Telemedicina (TELEMEDICINA.md): el episodio es el "caso" que viaja
      // primario → turno → especialistas. Comandos:
      //   enviar caso [motivo]        (médico primario)  → estado 'enviada' + bandeja de turno
      //   entrantes | turno           (residente)        → bandeja compartida de entrantes
      //   reclamar [<uuid>]           (residente)        → claim → estado 'en_triage'
      //   derivar a <especialidad> .. (residente)        → request_review a círculo + 'derivada'
      //   responder <texto>           (residente/espec.) → recomendación + 'respondida' + notifica primario
      // ══════════════════════════════════════════════════════════════════

      // ── "enviar caso [motivo]" — el primario envía el episodio al turno ──
      const sendCaseMatch = message.trim().match(/^\/?\s*enviar\s+caso\b\s*(.*)$/i);
      if (sendCaseMatch) {
        if (!activeEpisodeId) {
          const ackText = 'Necesito un episodio activo (la ficha del caso) antes de enviarlo. Activa o crea uno.';
          session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
            toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const motivo = (sendCaseMatch[1] || '').trim();
        const me2 = await mcp.call('auth.whoami', {});
        const userId2 = ((me2 as any)?.data?.user?.id as string) || null;
        const reason = motivo || 'Teleconsulta enviada a turno para triage';
        session.pending_action = {
          summary: `Enviar ${consultaDe(session)} a la bandeja de turno`,
          batch: [
            { tool: 'entities.update', args: { id: activeEpisodeId, record_type: 'business',
              data: { medico_primario_id: userId2, ...(motivo ? { motivo_consulta: motivo } : {}) } } },
            { tool: 'entities.request_review', args: { entity_id: activeEpisodeId, group_id: 'turno',
              reason, status_value: 'enviada', subject: nombreDelPaciente(session) } },
          ],
          successMessage: 'Caso enviado a la bandeja de turno. Los médicos en turno fueron notificados.',
          createdAt: new Date().toISOString(),
        };
        if (!gateOn) return res.json(await executePendingActionResult(session, mcp, message, sessionId));
        const ackText = `Voy a enviar ${consultaDe(session)} a la bandeja de turno.\n  • motivo: ${reason}\n\n¿Confirmas? (sí / no)`;
        session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: ackText }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns, toolCalls: [],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId, pending_action: session.pending_action });
      }

      // ── "entrantes" / "turno" — bandeja compartida de casos por triagear ──
      if (/^\/?\s*(entrantes|turno|bandeja(?:\s+de)?\s+turno)\s*$/i.test(message.trim())) {
        const calls: any[] = [];
        const seen = new Set<string>();
        const rows: any[] = [];
        for (const estado of ['enviada', 'en_triage']) {
          const r = await mcp.call('entities.list', { type: EPISODE_ENTITY_ID, filter: { estado }, limit: 100 });
          calls.push({ name: 'entities.list', args: { type: EPISODE_ENTITY_ID, filter: { estado } }, result: r });
          for (const e of (Array.isArray((r as any)?.data) ? (r as any).data : [])) {
            if (!seen.has(e.id)) { seen.add(e.id); rows.push(e); }
          }
        }
        const lines = rows.map((e: any) => {
          const d = e.data || {};
          const who = d.responsable_actual_id ? ` · reclamado` : '';
          return `  • \`${String(e.id).slice(0, 8)}…\` [${d.estado || '?'}] ${d.motivo_consulta || e.title || 's/motivo'}${who}`;
        });
        const text = rows.length
          ? `**Bandeja de turno** (${rows.length} caso(s) entrante(s)):\n${lines.join('\n')}\n\nToca «Reclamar» en el caso que vas a tomar.`
          : 'Bandeja de turno vacía: no hay casos entrantes.';
        session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        // La lista muestra el id recortado: sin un botón por caso no hay forma de
        // reclamar desde un canal (y en la web ahorra copiar el uuid).
        const porReclamar = rows.filter((e: any) => !e?.data?.responsable_actual_id).slice(0, 8).map((e: any) => ({
          label: `Reclamar: ${String(e?.data?.motivo_consulta || e.title || String(e.id).slice(0, 8)).slice(0, 40)}`,
          send: `reclamar ${e.id}`,
        }));
        return res.json({ ok: true, session_id: sessionId, text, history: session.turns, toolCalls: calls,
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
          ...(porReclamar.length ? { quick_replies: porReclamar } : {}) });
      }

      // ── "reclamar [<uuid>]" — el médico en turno toma un caso ──
      const claimMatch = message.trim().match(/^\/?\s*reclamar\b\s*([0-9a-f-]{36})?\s*$/i);
      if (claimMatch) {
        const target = claimMatch[1] || activeEpisodeId;
        if (!target) {
          const ackText = 'Indica qué caso reclamar: `reclamar <uuid>` (o activa un episodio).';
          session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns, toolCalls: [],
            active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const r = await mcp.call('entities.claim', { entity_id: target, status_value: 'en_triage' });
        let text: string;
        if ((r as any)?.ok) {
          session.active_episode_id = target;
          activeEpisodeId = target;
          text = `Reclamaste el caso \`${String(target).slice(0, 8)}…\` (ahora en triage). Quedó como tu episodio activo.\nPodés \`responder <texto>\` o \`derivar a <especialidad> <motivo>\`.`;
        } else {
          // Un 403 no es una falla: quien no está de turno no reclama. Se dice así,
          // no con el error crudo del servidor.
          const err = String((r as any)?.error || 'error');
          text = /\b403\b|permission/i.test(err)
            ? 'No puedes reclamar casos: eso lo hace quien está de turno.'
            : `No pude reclamar el caso: ${err}.`;
        }
        session.turns = [...session.turns, { role: 'user', content: message },
          { role: 'tool', tool_name: 'entities.claim', content: JSON.stringify(r) }, { role: 'assistant', content: text }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text, history: session.turns,
          toolCalls: [{ name: 'entities.claim', args: { entity_id: target, status_value: 'en_triage' }, result: r }],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
      }

      // ── "derivar a <destino>[, <destino>…] [motivo]" ──────────────────────
      // Un destino es un círculo (slug) o una persona (uuid), y se pueden mezclar en una
      // sola derivación: "derivar a dermatologia, 3f2a…, 9b1c… sospecha de melanoma".
      // El motivo es lo que sobra del último destino, como cuando había uno solo.
      const deriveMatch = message.trim().match(/^\/?\s*derivar\s+a\s+(.+)$/is);
      if (deriveMatch) {
        if (!activeEpisodeId) {
          const ackText = 'Abre o reclama una consulta antes de derivarla.';
          session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns, toolCalls: [],
            active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        // Los círculos que existen: así una palabra del motivo no pasa por destino.
        let conocidos: string[] | undefined;
        try {
          const g: any = await mcp.call('groups.list', {});
          const filas: any[] = Array.isArray(g?.data?.data) ? g.data.data : Array.isArray(g?.data) ? g.data : [];
          if (g?.ok && filas.length) conocidos = filas.map(x => String(x?.slug || '')).filter(Boolean);
        } catch { conocidos = undefined; }
        const { circulos, personas, motivo, desconocido } = parsearDestinos(resolverResponsable(deriveMatch[1]), conocidos);
        if (!circulos.length && !personas.length) {
          const ackText = desconocido && conocidos
            ? `No conozco el círculo «${desconocido}». Círculos: ${conocidos.join(', ')}.`
            : 'Dime a quién derivar: un círculo (dermatologia) o una persona, separados por comas.';
          session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: ackText }];
          await saveSession(mcp, session);
          return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns, toolCalls: [],
            active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
        }
        const destinos = [...circulos, ...personas];
        const comoTexto = circulos.length
          ? `al círculo "${circulos.join('", "')}"${personas.length ? ` y a ${personas.length} persona(s)` : ''}`
          : `a ${personas.length} persona(s)`;
        const reason = motivo || `Derivado ${comoTexto} para segunda opinión`;
        const batch: any[] = [];
        // `derivado_a` guarda el círculo (es lo que la lista muestra como "a cargo"); con
        // varios, el primero. A quién está derivado de verdad son las revisiones pendientes.
        if (circulos.length) {
          batch.push({ tool: 'entities.update', args: { id: activeEpisodeId, record_type: 'business',
            data: { derivado_a: circulos[0], especialidad: circulos[0] } } });
        }
        batch.push({ tool: 'entities.request_review', args: {
          entity_id: activeEpisodeId,
          ...(personas.length ? { reviewers: personas } : {}),
          ...(circulos.length ? { group_ids: circulos } : {}),
          reason, status_value: 'derivada', subject: nombreDelPaciente(session),
        } });
        session.pending_action = {
          summary: `Derivar ${consultaDe(session)} ${comoTexto}`,
          batch,
          successMessage: `Caso derivado ${comoTexto}: {{reviewers}}. Se les notificó.`,
          createdAt: new Date().toISOString(),
        };
        if (!gateOn) return res.json(await executePendingActionResult(session, mcp, message, sessionId));
        const ackText = `Voy a derivar ${consultaDe(session)} ${comoTexto} (${destinos.length} destino(s)).\n  • motivo: ${reason}\n\n¿Confirmas? (sí / no)`;
        session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: ackText }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns, toolCalls: [],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId, pending_action: session.pending_action });
      }

      // ── "responder <texto>" — recomendación diagnóstica que vuelve al primario ──
      const answerMatch = message.trim().match(/^\/?\s*responder\s+([\s\S]+)$/i);
      if (answerMatch && activeEpisodeId) {
        const recomendacion = answerMatch[1].trim();
        const me3 = await mcp.call('auth.whoami', {});
        const userId3 = ((me3 as any)?.data?.user?.id as string) || null;
        const cur = await mcp.call('entities.get', { id: activeEpisodeId });
        const curData = ((cur as any)?.ok && (cur as any)?.data?.data) ? (cur as any).data.data : {};
        const primarioId = curData.medico_primario_id || null;
        // Mismo lote que el formulario «Responder interconsulta»: guarda en la ficha,
        // apaga la campana de los revisores y avisa al primario (interconsulta.ts).
        const batch: any[] = buildAnswerBatch({ episodeId: activeEpisodeId, userId: userId3, primarioId, recomendacion,
          current: { diagnostico: curData.diagnostico, diagnostico_primario: curData.diagnostico_primario } });
        session.pending_action = {
          summary: `Responder ${consultaDe(session)}`,
          batch,
          successMessage: primarioId
            ? 'Recomendación registrada y notificada al médico primario.'
            : 'Recomendación registrada (sin médico primario asociado para notificar).',
          createdAt: new Date().toISOString(),
        };
        if (!gateOn) return res.json(await executePendingActionResult(session, mcp, message, sessionId));
        const ackText = `Voy a registrar tu recomendación en ${consultaDe(session)} y notificar al primario.\n\n¿Confirmas? (sí / no)`;
        session.turns = [...session.turns, { role: 'user', content: message }, { role: 'assistant', content: ackText }];
        await saveSession(mcp, session);
        return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns, toolCalls: [],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId, pending_action: session.pending_action });
      }

      // ── Stage "cerrar episodio [YYYY-MM-DD] [motivo]" behind gate ──
      const closeMatch = message.trim().match(/^\/?\s*cerrar\s+episodio\b\s*([0-9]{4}-[0-9]{2}-[0-9]{2})?\s*(.*)$/i);
      if (closeMatch && activeEpisodeId) {
        const proxFecha   = closeMatch[1] || '';
        const proxMotivo  = (closeMatch[2] || '').trim() || 'Control de seguimiento';

        // PUT replaces `data` wholesale, so we fetch the current episode and
        // merge the close fields on top to preserve patient_id, medico_id,
        // fecha, motivo_consulta, etc.
        const cur = await mcp.call('entities.get', { id: activeEpisodeId });
        const curData = (cur.ok && cur.data?.data) ? { ...cur.data.data } : {};
        delete (curData as any)._relations;

        // Authorization (PAPER §13.6): the responsible doctor — the current
        // responsable_actual_id, or the treating medico_id when no one has
        // claimed the case — may close their own episode (ownership). Closing
        // ANY episode requires the `episode:close` permission (granted to
        // supermedico; admin via the *:*:*:* wildcard).
        const meClose = await mcp.call('auth.whoami', {});
        const meUser: any = meClose.data?.user || {};
        const callerId = meUser.id || null;
        const perms: string[] = Array.isArray(meUser.permissions) ? meUser.permissions : [];
        const respId   = (curData as any).responsable_actual_id || '';
        const medicoId = (curData as any).medico_id || '';
        const isResponsible = respId ? callerId === respId : callerId === medicoId;
        const canCloseAny  = perms.includes('episode:close') || perms.includes('*:*:*:*');
        if (!isResponsible && !canCloseAny) {
          const ackText = 'Solo el médico responsable del episodio (o alguien con permiso para cerrar episodios) puede cerrarlo.';
          session.turns = [
            ...session.turns,
            { role: 'user',      content: message },
            { role: 'assistant', content: ackText },
          ];
          await saveSession(mcp, session);
          return res.json({
            ok: true, session_id: sessionId, text: ackText,
            history: session.turns, toolCalls: [],
            active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
          });
        }

        const merged: Record<string, unknown> = { ...curData, estado: 'cerrado' };
        if (proxFecha) {
          merged.proximo_control_fecha  = proxFecha;
          merged.proximo_control_motivo = proxMotivo;
        }

        session.pending_action = {
          summary: `Cerrar episodio ${activeEpisodeId}`,
          tool: 'entities.update',
          args: {
            id: activeEpisodeId,
            record_type: 'business',
            data: merged,
          },
          successMessage: proxFecha
            ? `Episodio cerrado. Programé recordatorio de control para ${proxFecha} ("${proxMotivo}").`
            : `Episodio cerrado.`,
          createdAt: new Date().toISOString(),
        };
        if (!gateOn) {
          return res.json(await executePendingActionResult(session, mcp, message, sessionId));
        }
        const ackText =
          `Voy a cerrar el episodio ${activeEpisodeId}.\n` +
          (proxFecha
            ? `  • próximo control: ${proxFecha}\n  • motivo: ${proxMotivo}\n`
            : `  • sin próximo control programado\n`) +
          `\n¿Confirmas? (sí / no)`;
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: ackText },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
          pending_action:    session.pending_action,
        });
      }

      // ── Stage "nuevo episodio <motivo>" behind confirmation gate ──
      const newEpisodeMatch = message.trim().match(/^\/?\s*nuevo\s+episodio\b\s*(.*)$/i);
      if (newEpisodeMatch) {
        if (!activePatientId) {
          const ackText = 'Necesito un paciente activo. Usa "activar paciente <uuid>" primero.';
          session.turns = [
            ...session.turns,
            { role: 'user',      content: message },
            { role: 'assistant', content: ackText },
          ];
          await saveSession(mcp, session);
          return res.json({
            ok: true, session_id: sessionId, text: ackText,
            history: session.turns, toolCalls: [],
            active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
          });
        }
        const motivo = (newEpisodeMatch[1] || '').trim() || 'Consulta general';
        const today  = new Date().toISOString().slice(0, 10);
        const me = await mcp.call('auth.whoami', {});
        const userId = (me.data?.user?.id as string) || null;
        session.pending_action = {
          summary: `Crear episodio para paciente ${activePatientId}`,
          tool: 'entities.create',
          args: {
            record_type: 'business',
            entity_id:   '12000000-0000-0000-0000-000000000000',
            title:       `episode_${today}`,
            data: {
              ['11000000-0000-0000-0000-000000000000:patient_id']: activePatientId,
              medico_id:       userId,
              fecha:           today,
              tipo:            'presencial',
              motivo_consulta: motivo,
              estado:          'en_curso',
            },
          },
          successMessage: `Consulta nueva abierta. Empecemos con la ficha.`,
          createdAt: new Date().toISOString(),
        };
        if (!gateOn) {
          return res.json(await executePendingActionResult(session, mcp, message, sessionId));
        }
        const ackText =
          `Voy a crear un episodio:\n` +
          `  • paciente: ${activePatientId}\n` +
          `  • fecha: ${today}\n` +
          `  • tipo: presencial\n` +
          `  • motivo: ${motivo}\n` +
          `  • estado: en_curso\n\n` +
          `¿Confirmas? (sí / no)`;
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: ackText },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: activePatientId, active_episode_id: activeEpisodeId,
          pending_action:    session.pending_action,
        });
      }

      // ── Image classification answer: lesión vs consentimiento ──
      // Resolves the pending image saved when the user uploaded it. The choice
      // IS the explicit user action, so we write directly (no sí/no gate).
      const imgKind = message.trim().match(/^\/?\s*imagen\s+(lesi[oó]n|consentimiento)\s*$/i);
      const pendingImage = (session.extracted_slots as any)?.pending_image;
      if (imgKind && pendingImage?.attachment_id) {
        const consentType: ConsentType | null = /consent/i.test(imgKind[1]) ? 'informado' : null;
        const isConsent = consentType !== null;
        const aid  = pendingImage.attachment_id as string;
        const name = (pendingImage.name as string) || aid.slice(0, 8);
        // Clear the pending image regardless of outcome.
        const slots = { ...(session.extracted_slots || {}) };
        delete (slots as any).pending_image;
        session.extracted_slots = slots;

        if (isConsent) {
          if (!activePatientId) {
            const ackText = 'Necesito un paciente activo para registrar el consentimiento.';
            session.turns = [...session.turns,
              { role: 'user', content: message }, { role: 'assistant', content: ackText }];
            await saveSession(mcp, session);
            return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
              toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
          }
          session.pending_action = {
            summary: `Crear ${CONSENT_LABELS[consentType!]} (foto) para paciente ${activePatientId}`,
            tool: 'entities.create',
            args: buildConsentCreate(activePatientId, consentType!, aid),
            successMessage: `Foto registrada como ${CONSENT_LABELS[consentType!]} del paciente.`,
            createdAt: new Date().toISOString(),
          };
        } else {
          if (!activeEpisodeId) {
            const ackText = 'Necesito un episodio activo para registrar la imagen de la lesión.';
            session.turns = [...session.turns,
              { role: 'user', content: message }, { role: 'assistant', content: ackText }];
            await saveSession(mcp, session);
            return res.json({ ok: true, session_id: sessionId, text: ackText, history: session.turns,
              toolCalls: [], active_patient_id: activePatientId, active_episode_id: activeEpisodeId });
          }
          session.pending_action = {
            summary: `Crear clinical_image '${name}' ligada al episodio ${activeEpisodeId}`,
            tool: 'entities.create',
            args: {
              record_type: 'business',
              entity_id:   CLINICAL_IMAGE_ENTITY_ID,
              title:       `clinical_image_${name}`,
              data: {
                ['12000000-0000-0000-0000-000000000000:episode_id']: activeEpisodeId,
                [`${PATIENT_ENTITY_ID}:patient_id`]: activePatientId,
                attachment_id: aid,
                field_key:     'lesion',
                consentimiento_uso_imagen: true,
                embedding_status: 'pending',
                // Revisión de calidad + rostro en segundo plano (PAPER §42).
                inspeccion_estado: 'pendiente',
                privada: false,
              },
            },
            successMessage: 'Imagen registrada como imagen de lesión ligada al episodio. La revisión de calidad corre en segundo plano.',
            createdAt: new Date().toISOString(),
          };
        }
        const payload = await executePendingActionResult(session, mcp, message, sessionId);
        // Take the initiative: keep the ficha moving by asking the next pending
        // section instead of stopping at "imagen registrada".
        if ((session.extracted_slots as any)?.form_state?.kind === 'ficha') {
          const nextGroup = await firstIncompleteFichaGroup(mcp, session);
          const nextForm = nextGroup ? await fichaGroupFormFilled(nextGroup, mcp, session) : null;
          session.extracted_slots = {
            ...(session.extracted_slots || {}),
            ...(nextGroup ? { ficha_current: nextGroup } : {}),
            active_form: nextForm,
          };
          await saveSession(mcp, session);
          payload.form = nextForm;
          payload.text = nextForm
            ? `${payload.text}\n\nSigamos con la ficha:`
            : `${payload.text}\n\nLa ficha está completa. ¿Necesitás algo más?`;
          payload.bookmarks = await fichaBookmarks(mcp, session);
        }
        return res.json(payload);
      }

      // ── Image uploaded: ask whether it's a lesion image or a consent form ──
      // (No sí/no gate; the lesion/consent choice is the explicit action.)
      const attachMatch = message.match(/\[adjunto:\s*([^·]+)·\s*([0-9a-f-]{36})\s*\]/i);
      if (attachMatch && activePatientId) {
        const fileName     = attachMatch[1].trim();
        const attachmentId = attachMatch[2];
        session.extracted_slots = {
          ...(session.extracted_slots || {}),
          pending_image: { attachment_id: attachmentId, name: fileName },
        };
        const ackText = PREGUNTA_IMAGEN.text;
        session.turns = [
          ...session.turns,
          { role: 'user',      content: message },
          { role: 'assistant', content: ackText },
        ];
        await saveSession(mcp, session);
        return res.json({
          ok: true, session_id: sessionId, text: ackText,
          history: session.turns, toolCalls: [],
          active_patient_id: activePatientId,
          active_episode_id: activeEpisodeId,
          quick_replies: PREGUNTA_IMAGEN.quick_replies,
        });
      }

      // Inject current state as a system turn so the LLM is aware.
      const stateNote: ChatTurn = {
        role: 'system',
        content: `Contexto activo: paciente=${activePatientId ?? '(ninguno)'}, episodio=${activeEpisodeId ?? '(ninguno)'}. ` +
                 `Comandos: "activar paciente <uuid>", "salir paciente", "activar episodio <uuid>", "salir episodio".` +
                 (activePatientId ? '' : ' ' + NOTA_SIN_PACIENTE) +
                 // Las dudas que quedaron en cola de turnos anteriores, para que
                 // el agente las retome de a una en vez de perderlas.
                 // En silencio no se retoma la cola: la cola se conserva para cuando
                 // vuelva a preguntar.
                 (!quiet && session.pending_slots?.length ? ' ' + pendingQuestionsNote(session.pending_slots) : '') +
                 (quiet ? ' ' + NOTA_SILENCIO : ''),
      };
      inputHistory = [...session.turns, stateNote, { role: 'user', content: message }];
    } else if (Array.isArray(history)) {
      inputHistory = history as ChatTurn[];
    } else {
      return res.status(400).json({ ok: false, error: 'Provide either { message, session_id? } or { history }' });
    }

    const out = await runAgentTurn({ jwt, apiKey, history: inputHistory, mcp, quiet });

    // El agente adjunta las dudas que deja en cola en un marcador al final del
    // mensaje. Se saca ANTES de responder y de persistir: el usuario no debe
    // verlo, ni acá ni al releer el hilo.
    const queued = extractPendingQuestions(out.text);
    if (queued.questions !== null) {
      out.text = queued.text;
      const lastIdx = out.history.map(t => t.role).lastIndexOf('assistant');
      if (lastIdx >= 0) {
        out.history = out.history.map((t, i) =>
          i === lastIdx ? { ...t, content: extractPendingQuestions(t.content).text } : t);
      }
    }

    if (sessionId && mcp) {
      const session = await loadSession(mcp, sessionId);
      if (session) {
        // Don't persist the synthetic system note — strip it before saving.
        // Lo nuevo de este turno es conversación con el agente: se marca para
        // que el hilo del paciente lo distinga de los pasos del flujo guiado.
        const yaEstaban = session.turns.length;
        // Los args de cada tool solo sirven dentro del turno (llevan PII): no se guardan.
        session.turns = out.history.filter(t => t.role !== 'system').map(({ tool_args: _a, ...t }, i) =>
          i >= yaEstaban && (t.role === 'user' || t.role === 'assistant') ? { ...t, origen: 'agente' as const } : t);
        // Sin marcador se conserva la cola anterior: el agente pudo haber hecho
        // solo una tool call, y perderla ahí lo haría olvidar lo que faltaba.
        if (queued.questions !== null) session.pending_slots = queued.questions;
        session.tool_calls = [
          ...session.tool_calls,
          ...out.toolCalls.map(tc => ({
            name: tc.name, args: tc.args, ok: tc.result.ok, t: new Date().toISOString(),
          })),
        ];
        await saveSession(mcp, session);
        activePatientId = session.active_patient_id;
        activeEpisodeId = session.active_episode_id;
        sessionForHeader = session;
      }
    }

    let pendingAction: any = null;
    let statusHeader = '';
    if (sessionId && mcp) {
      const finalSession = await loadSession(mcp, sessionId);
      pendingAction = finalSession?.pending_action || null;
      statusHeader = computeStatusHeader(finalSession);
    }

    res.json({
      ok: true,
      session_id: sessionId,
      active_patient_id: activePatientId,
      active_episode_id: activeEpisodeId,
      pending_action: pendingAction,
      status_header: statusHeader,
      ...(sessionId && !activePatientId && !pendingAction ? { quick_replies: ATAJOS_SIN_PACIENTE } : {}),
      ...out,
    });
  } catch (err) { next(err); }
  finally {
    if (mcp) await mcp.close().catch(() => {});
  }
};

app.post('/api/bot/chat', chatHandler);

/**
 * Programmatic entry point to the exact same chat brain used by the HTTP
 * endpoint. Builds a minimal Express-compatible req/res shim and runs
 * `chatHandler`, so any non-HTTP channel (e.g. the WhatsApp webhook on
 * :9997) goes through identical session handling, the confirmation gate
 * and PII redaction — no logic is duplicated.
 */
export function invokeChat(input: {
  body: any;
  headers?: Record<string, string>;
}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const headers = Object.fromEntries(
      Object.entries(input.headers || {}).map(([k, v]) => [k.toLowerCase(), v]),
    );
    const req: any = {
      body: input.body || {},
      header: (name: string) => headers[name.toLowerCase()] ?? '',
    };
    let statusCode = 200;
    const res: any = {
      status(code: number) { statusCode = code; return res; },
      json(payload: any) { resolve({ status: statusCode, body: payload }); return res; },
    };
    Promise.resolve(chatHandler(req, res, (err: any) => reject(err))).catch(reject);
  });
}

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  console.error('[cepi-bot] error:', err);
  res.status(500).json({ ok: false, error: err?.message || 'Internal error' });
});

const server = app.listen(PORT, () => {
  console.log(`🤖 cepi-bot listening on :${PORT}`);
});

// WhatsApp webhook on its own port (default :9997), sharing the same brain.
const whatsappServer = startWhatsapp(invokeChat);

// Telegram webhook on its own port (default :9998), sharing the same brain.
const telegramServer = startTelegram(invokeChat);

async function shutdown(signal: string) {
  console.log(`[${signal}] shutting down cepi-bot`);
  setTimeout(() => process.exit(1), 5000);
  // Lo que los canales tengan sin mandar del registro crudo, antes de cerrar.
  await Promise.race([
    vaciarRegistrosCrudos().catch(() => {}),
    new Promise(r => setTimeout(r, 3000)),
  ]);
  whatsappServer.close();
  telegramServer.close();
  server.close(() => process.exit(0));
}
process.on('SIGINT',  () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

export default app;
