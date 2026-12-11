/**
 * Agent loop (PAPER §12.1). Drives one conversational turn:
 *
 *   1. Loads the persisted session (turns, slots, active patient/episode).
 *   2. Asks the LLM what to do next given history + available tools.
 *   3. If it asked for a tool, calls it via MCP; injects result; loops.
 *   4. Returns the final assistant text plus the updated session id.
 *
 * Safety gates baked in:
 *   - Hard limit on tool-call turns to prevent runaway loops.
 *   - No raw PII echoes: the agent never reads tool result data with PII
 *     fields back to the user without explicit permission (the backend
 *     redacts in transit per R4; this is belt-and-suspenders).
 */
import { TodoErpMcpClient, ToolCallResult } from './mcpClient.js';
import { LLMAdapter, ChatTurn, ToolSpec, getLLMAdapter, getFallbackLLMAdapter } from './llm.js';
import { redactPiiInJson } from './redact.js';
import { coercePatch, FICHA_GROUPS } from './flowV1.js';

/** Vueltas al modelo (pedir → ejecutar) por intento. Cada modelo tiene las suyas. */
const MAX_STEPS_PER_ATTEMPT = 5;
/** Tools ejecutadas por intento: una vuelta puede pedir varias a la vez. */
const MAX_TOOL_CALLS_PER_ATTEMPT = 10;
/** Lo que se le dice al médico solo si el modelo de respaldo tampoco pudo. */
export const GIVE_UP_TEXT = 'Me enredé procesando eso. ¿Me lo repites de otra forma?';

export interface AgentTurnInput {
  /** Caller identity (forwarded to MCP via JWT). */
  jwt?: string;
  apiKey?: string;
  /** Conversation history so far. The current user turn must be the last entry. */
  history: ChatTurn[];
  /** Optional: tool spec list cache. If not provided, the agent fetches it. */
  tools?: ToolSpec[];
  /** Optional: pre-bound MCP client (saves spawn cost when reused). */
  mcp?: TodoErpMcpClient;
  /** Optional LLM adapter override (tests inject a deterministic one). */
  llm?: LLMAdapter;
  /**
   * Modelo de respaldo cuando `llm` no resuelve el turno. Sin definir: el de
   * `getFallbackLLMAdapter()` si `llm` tampoco vino inyectado (en prod,
   * deepseek-reasoner); `null` lo apaga.
   */
  fallbackLlm?: LLMAdapter | null;
  /**
   * Bot en silencio (toggle 🤖 del chat web): las tools corren igual —la ficha se
   * llena como siempre— pero el texto final del modelo, que es donde pregunta, se
   * descarta y se responde con un acuse determinista de lo guardado.
   */
  quiet?: boolean;
}

export interface AgentTurnOutput {
  /** Final assistant text shown to the user. */
  text: string;
  /** Tool calls that were issued during this turn (for audit / debug). */
  toolCalls: Array<{ name: string; args: any; result: ToolCallResult }>;
  /** Updated history after this turn. */
  history: ChatTurn[];
  /** Modelo que dio la respuesta final (`null` si ninguno pudo). Para el log. */
  answeredBy?: string | null;
  /** Por qué falló el principal, si se pasó al respaldo. */
  escalatedBecause?: string;
}

type AttemptResult =
  | { ok: true; text: string }
  | { ok: false; reason: string };

export async function runAgentTurn(input: AgentTurnInput): Promise<AgentTurnOutput> {
  const llm = input.llm || await getLLMAdapter();
  const fallback = input.fallbackLlm !== undefined
    ? input.fallbackLlm
    : (input.llm ? null : await getFallbackLLMAdapter());

  // 1. Ensure we have an MCP client connected as the caller.
  let mcp = input.mcp;
  let ownsMcp = false;
  if (!mcp) {
    mcp = new TodoErpMcpClient({ jwt: input.jwt, apiKey: input.apiKey });
    await mcp.connect();
    ownsMcp = true;
  }

  try {
    // 2. Load tool catalog (cheap; cache later if needed).
    const tools = input.tools || (await mcp.listTools());

    const state = {
      history: [...input.history] as ChatTurn[],
      toolCalls: [] as AgentTurnOutput['toolCalls'],
      // Compartido entre intentos: el respaldo no repite una escritura que ya se hizo.
      calledSignatures: new Set<string>(),
    };

    const finish = (text: string, answeredBy: string | null, escalatedBecause?: string): AgentTurnOutput => {
      state.history = [...state.history, { role: 'assistant', content: text }];
      return { text, toolCalls: state.toolCalls, history: state.history, answeredBy, escalatedBecause };
    };

    // 3. Primer intento con el modelo principal.
    const first = await attempt(llm, tools, mcp, state, !!input.quiet);
    if (first.ok) return finish(input.quiet ? quietAck(state.toolCalls) : first.text, llm.name);

    // 4. No resolvió: el médico no se entera todavía. El respaldo sigue desde donde
    //    quedó (ve las tools que ya corrieron y sus resultados) con vueltas propias.
    if (fallback) {
      console.warn(`[agent] ${llm.name} no resolvió (${first.reason}); paso el turno a ${fallback.name}`);
      const second = await attempt(fallback, tools, mcp, state, !!input.quiet);
      if (second.ok) return finish(input.quiet ? quietAck(state.toolCalls) : second.text, fallback.name, first.reason);
      console.warn(`[agent] ${fallback.name} tampoco resolvió (${second.reason}). ` +
                   `Secuencia: ${state.toolCalls.map(t => t.name).join(' → ') || '(ninguna)'}`);
    } else {
      console.warn(`[agent] ${llm.name} no resolvió (${first.reason}) y no hay respaldo. ` +
                   `Secuencia: ${state.toolCalls.map(t => t.name).join(' → ') || '(ninguna)'}`);
    }

    // 5. Ninguno pudo: recién ahora se le dice al médico, en su idioma.
    return finish(input.quiet ? quietAck(state.toolCalls) : GIVE_UP_TEXT, null, first.reason);

  } finally {
    if (ownsMcp) await mcp.close();
  }
}

/**
 * Un intento con un modelo: le pide la siguiente jugada, ejecuta TODAS las tools que
 * pida, le devuelve los resultados y repite. Termina con texto (ok) o con el motivo
 * por el que no pudo. Muta `state` (historial, tools ejecutadas).
 */
async function attempt(
  llm: LLMAdapter,
  tools: ToolSpec[],
  mcp: TodoErpMcpClient,
  state: { history: ChatTurn[]; toolCalls: AgentTurnOutput['toolCalls']; calledSignatures: Set<string> },
  // En silencio el texto se descarta: un cierre vacío no es un fallo.
  allowEmpty = false,
): Promise<AttemptResult> {
  let callsThisAttempt = 0;
  for (let step = 0; step < MAX_STEPS_PER_ATTEMPT; step++) {
    // PAPER §13.3.1: redact PII from tool results BEFORE the LLM sees the
    // history. The unredacted history is what we return to the caller for
    // rendering in the UI; only this snapshot is fed to the model.
    const llmView: ChatTurn[] = state.history.map(t =>
      t.role === 'tool' ? { ...t, content: redactPiiInJson(t.content) } : t
    );
    let decision;
    try {
      decision = await llm.step(llmView, tools);
    } catch (err: any) {
      // El mensaje de error puede traer el prompt: solo el tipo y el estado.
      return { ok: false, reason: `error del modelo (${err?.status || err?.name || 'desconocido'})` };
    }

    if (decision.kind === 'message') {
      const text = (decision.text || '').trim();
      if (!text && !allowEmpty) return { ok: false, reason: 'respuesta vacía' };
      return { ok: true, text: decision.text || '' };
    }

    const requested = decision.tools?.length ? decision.tools : (decision.tool ? [decision.tool] : []);
    if (!requested.length) return { ok: false, reason: 'pidió una tool sin nombre' };

    for (const req of requested) {
      if (callsThisAttempt >= MAX_TOOL_CALLS_PER_ATTEMPT) break;
      const toolName = req.name || '';
      const args = req.args || {};

      // Una tool que no existe no corta el turno: se le devuelve el error como
      // resultado para que se corrija (y si insiste, se queda sin vueltas).
      if (!tools.find(t => t.name === toolName)) {
        console.warn(`[agent] ${llm.name} pidió una tool que no existe: ${toolName}`);
        state.history = [...state.history, {
          role: 'tool', tool_name: toolName, tool_args: args,
          content: JSON.stringify({ error: `La herramienta «${toolName}» no existe. Usa solo las del catálogo.` }),
        }];
        callsThisAttempt++;
        continue;
      }

      // Coerce select/radio field values to their valid options before saving,
      // so free-text-inferred values ("hombre", "negro") map to the option the
      // DB accepts (sexo=M, etnia=afro) instead of failing "Validación fallida".
      let callArgs: any = args;
      if ((toolName === 'entities.update' || toolName === 'entities.create')
          && args && typeof (args as any).data === 'object' && (args as any).data) {
        callArgs = { ...(args as any), data: coercePatch((args as any).data) };
      }

      // Corta el bucle más caro: el modelo repitiendo la MISMA llamada con los
      // mismos argumentos porque el resultado no le gustó. En vez de volver a
      // llamar, se le devuelve el aviso como resultado para que cierre con texto.
      const sig = `${toolName}:${JSON.stringify(callArgs)}`;
      if (state.calledSignatures.has(sig)) {
        console.warn(`[agent] llamada repetida a ${toolName}, no se ejecuta`);
        state.history = [...state.history, {
          role: 'tool', tool_name: toolName, tool_args: callArgs,
          content: JSON.stringify({
            error: 'Ya llamaste esta herramienta con los mismos argumentos en este turno. ' +
                   'No la repitas: responde al usuario con texto.',
          }),
        }];
        callsThisAttempt++;
        continue;
      }
      state.calledSignatures.add(sig);

      const result = await mcp.call(toolName, callArgs);
      callsThisAttempt++;
      // Solo el nombre y el resultado: los args llevan PII.
      console.log(`[agent] ${llm.name} tool ${callsThisAttempt}/${MAX_TOOL_CALLS_PER_ATTEMPT}: ${toolName} → ${result.ok ? 'ok' : 'error'}`);
      state.toolCalls.push({ name: toolName, args: callArgs, result });
      state.history = [...state.history, {
        role: 'tool', tool_name: toolName, tool_args: callArgs,
        content: JSON.stringify(result.ok ? result.data : { error: result.error }),
      }];
    }
    if (callsThisAttempt >= MAX_TOOL_CALLS_PER_ATTEMPT) {
      return { ok: false, reason: `tope de ${MAX_TOOL_CALLS_PER_ATTEMPT} tools` };
    }
    // Loop: feed the tool results back to the LLM for the next decision.
  }
  return { ok: false, reason: `tope de ${MAX_STEPS_PER_ATTEMPT} vueltas sin texto` };
}

let fieldLabels: Map<string, string> | null = null;
function fieldLabel(key: string): string {
  if (!fieldLabels) {
    fieldLabels = new Map();
    for (const g of FICHA_GROUPS) for (const f of g.fields) if (f.key) fieldLabels.set(f.key, f.label.replace(/[¿?]/g, '').trim());
  }
  return fieldLabels.get(key) || key.replace(/_/g, ' ');
}

/**
 * Acuse del modo silencioso: nombra los campos que las escrituras de este turno
 * dejaron en la ficha. Sin escrituras exitosas, «Anotado.». Nunca pregunta.
 */
export function quietAck(toolCalls: AgentTurnOutput['toolCalls']): string {
  const keys: string[] = [];
  for (const tc of toolCalls) {
    if (!tc.result.ok) continue;
    if (tc.name !== 'entities.update' && tc.name !== 'entities.create') continue;
    const data = tc.args?.data;
    if (!data || typeof data !== 'object') continue;
    for (const k of Object.keys(data)) if (!keys.includes(k)) keys.push(k);
  }
  if (!keys.length) return 'Anotado.';
  return `Guardado en la ficha: ${keys.map(fieldLabel).join(', ')}.`;
}
