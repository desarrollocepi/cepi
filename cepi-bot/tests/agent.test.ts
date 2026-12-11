/**
 * Agent loop unit tests. Uses a fake MCP client so we don't depend on a
 * running TodoERP backend.
 */
import { describe, it, expect } from 'vitest';
import { runAgentTurn, GIVE_UP_TEXT } from '../src/agent.js';
import { ChatTurn, LLMAdapter, ToolSpec } from '../src/llm.js';

class FakeMcp {
  public calls: Array<{ name: string; args: any }> = [];
  private toolList: ToolSpec[];
  private results: Map<string, any>;

  constructor(toolList: ToolSpec[], results: Map<string, any>) {
    this.toolList = toolList;
    this.results  = results;
  }
  async connect() { /* noop */ }
  async listTools() { return this.toolList; }
  async call(name: string, args: any) {
    this.calls.push({ name, args });
    if (this.results.has(name)) return { ok: true, data: this.results.get(name) };
    return { ok: false, error: `unknown tool ${name}` };
  }
  async close() { /* noop */ }
}

const toolList: ToolSpec[] = [
  { name: 'auth.whoami',     description: 'identity'    },
  { name: 'definitions.list',description: 'list defs'   },
  { name: 'entities.list',   description: 'list records'},
];

class ScriptedLLM implements LLMAdapter {
  name = 'scripted';
  private steps: any[];
  private idx = 0;
  constructor(steps: any[]) { this.steps = steps; }
  async step(_h: ChatTurn[], _t: ToolSpec[]) {
    return this.steps[this.idx++] || { kind: 'message', text: 'done' };
  }
}

describe('runAgentTurn', () => {
  const baseHistory: ChatTurn[] = [{ role: 'user', content: 'who am i' }];

  it('returns a plain message when LLM emits kind=message', async () => {
    const mcp = new FakeMcp(toolList, new Map());
    const llm = new ScriptedLLM([{ kind: 'message', text: 'hola' }]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });

    expect(out.text).toBe('hola');
    expect(out.toolCalls.length).toBe(0);
    expect(out.history.at(-1)?.role).toBe('assistant');
  });

  it('executes a tool call and feeds its result back before the final message', async () => {
    const mcp = new FakeMcp(toolList, new Map([['auth.whoami', { sub: 'u1', email: 'a@b.com' }]]));
    const llm = new ScriptedLLM([
      { kind: 'tool_call', tool: { name: 'auth.whoami', args: {} } },
      { kind: 'message',   text: 'eres a@b.com' },
    ]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });

    expect(mcp.calls).toEqual([{ name: 'auth.whoami', args: {} }]);
    expect(out.toolCalls.length).toBe(1);
    expect(out.toolCalls[0].result.ok).toBe(true);
    expect(out.text).toBe('eres a@b.com');
    // history should have user + tool + assistant
    expect(out.history.map(t => t.role)).toEqual(['user', 'tool', 'assistant']);
  });

  it('una tool inexistente vuelve al modelo como error y el médico no lo ve', async () => {
    const mcp = new FakeMcp(toolList, new Map());
    const llm = new ScriptedLLM([{ kind: 'tool_call', tool: { name: 'made.up', args: {} } }]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });
    expect(out.text).toBe('done');
    expect(out.text).not.toMatch(/desconocida|made\.up/i);
    expect(mcp.calls.length).toBe(0);
    expect(out.history.find(t => t.role === 'tool')?.content).toMatch(/no existe/);
  });

  it('no repite la misma llamada con los mismos argumentos', async () => {
    const mcp = new FakeMcp(toolList, new Map([['auth.whoami', {}]]));
    const llm = new ScriptedLLM(
      Array.from({ length: 10 }, () => ({ kind: 'tool_call', tool: { name: 'auth.whoami', args: {} } }))
    );
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });
    // El modelo pidió la misma tool 10 veces; al MCP llega UNA sola.
    expect(mcp.calls.length).toBe(1);
    expect(out.text).toBeTruthy();
  });

  it('corta a las 5 vueltas aunque las llamadas sean distintas', async () => {
    const mcp = new FakeMcp(toolList, new Map([['auth.whoami', {}]]));
    const llm = new ScriptedLLM(
      // Args distintos en cada vuelta: la deduplicación no aplica, manda el tope.
      Array.from({ length: 10 }, (_, i) => ({ kind: 'tool_call', tool: { name: 'auth.whoami', args: { n: i } } }))
    );
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });
    expect(mcp.calls.length).toBe(5);
    // Al usuario no se le habla del tope interno.
    expect(out.text).not.toMatch(/límite|tool/i);
    expect(out.text).toMatch(/repites/i);
  });

  it('forwards tool errors back into history', async () => {
    const mcp = new FakeMcp(toolList, new Map());           // returns ok:false for everything
    const llm = new ScriptedLLM([
      { kind: 'tool_call', tool: { name: 'entities.list', args: {} } },
      { kind: 'message',   text: 'falló pero seguimos' },
    ]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });
    expect(out.toolCalls[0].result.ok).toBe(false);
    expect(out.history.find(t => t.role === 'tool')?.content).toContain('error');
    expect(out.text).toBe('falló pero seguimos');
  });
});

describe('runAgentTurn — bot en silencio (toggle 🤖)', () => {
  const tools: ToolSpec[] = [
    { name: 'entities.update', description: 'update' },
    { name: 'entities.list', description: 'list' },
  ];
  const historia: ChatTurn[] = [{ role: 'user', content: 'consulta por mancha en la espalda hace 3 meses' }];

  it('las escrituras corren igual y la respuesta es un acuse sin preguntas', async () => {
    const mcp = new FakeMcp(tools, new Map([['entities.update', { id: 'ep1' }]]));
    const llm = new ScriptedLLM([
      { kind: 'tool_call', tool: { name: 'entities.update', args: { id: 'ep1', record_type: 'business', data: { motivo_consulta: 'mancha en la espalda', antecedentes_personales_presente: true } } } },
      { kind: 'message', text: 'Guardé el motivo. ¿Desde cuándo la tiene?' },
    ]);
    const out = await runAgentTurn({ history: historia, mcp: mcp as any, llm, jwt: 'x', quiet: true });
    expect(mcp.calls.map((c) => c.name)).toEqual(['entities.update']);
    expect(mcp.calls[0].args.data.motivo_consulta).toBe('mancha en la espalda');
    expect(out.text).toBe('Guardado en la ficha: Motivo de consulta, Antecedentes personales.');
    expect(out.text).not.toMatch(/[?¿]/);
    expect(out.history.at(-1)).toEqual({ role: 'assistant', content: out.text });
  });

  it('sin nada guardado responde «Anotado.»; una escritura fallida no cuenta', async () => {
    const mcp = new FakeMcp(tools, new Map());   // entities.update falla
    const llm = new ScriptedLLM([
      { kind: 'tool_call', tool: { name: 'entities.update', args: { id: 'ep1', data: { motivo_consulta: 'x' } } } },
      { kind: 'message', text: '¿Cuál es el motivo de consulta?' },
    ]);
    const out = await runAgentTurn({ history: historia, mcp: mcp as any, llm, jwt: 'x', quiet: true });
    expect(out.text).toBe('Anotado.');
  });

  it('sin quiet, el texto del modelo pasa tal cual', async () => {
    const mcp = new FakeMcp(tools, new Map());
    const llm = new ScriptedLLM([{ kind: 'message', text: '¿Desde cuándo?' }]);
    const out = await runAgentTurn({ history: historia, mcp: mcp as any, llm, jwt: 'x' });
    expect(out.text).toBe('¿Desde cuándo?');
  });
});

/** Modelo guionado que además registra lo que vio en cada vuelta. */
class SpyLLM implements LLMAdapter {
  public seen: ChatTurn[][] = [];
  private idx = 0;
  constructor(public name: string, private steps: Array<any | (() => any)>) {}
  async step(h: ChatTurn[], _t: ToolSpec[]) {
    this.seen.push(h);
    const s = this.steps[this.idx++];
    if (typeof s === 'function') return s();
    return s ?? { kind: 'message', text: `${this.name}: listo` };
  }
}
const loops = (n: number, name = 'entities.list') =>
  Array.from({ length: n }, (_, i) => ({ kind: 'tool_call', tool: { name, args: { n: i } } }));

describe('runAgentTurn — varias tools por vuelta', () => {
  const baseHistory: ChatTurn[] = [{ role: 'user', content: 'ficha pegada' }];

  it('ejecuta TODAS las tools de una vuelta, en orden, y le devuelve cada resultado', async () => {
    const mcp = new FakeMcp(toolList, new Map([['auth.whoami', { sub: 'u1' }], ['entities.list', { data: [] }]]));
    const llm = new SpyLLM('principal', [
      { kind: 'tool_call', tools: [
        { name: 'auth.whoami', args: {} },
        { name: 'entities.list', args: { a: 1 } },
        { name: 'definitions.list', args: {} },
      ] },
      { kind: 'message', text: 'hecho' },
    ]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });
    expect(mcp.calls.map(c => c.name)).toEqual(['auth.whoami', 'entities.list', 'definitions.list']);
    expect(out.toolCalls).toHaveLength(3);
    // La segunda vuelta ve los tres resultados, en el mismo orden.
    expect(llm.seen[1].filter(t => t.role === 'tool').map(t => t.tool_name))
      .toEqual(['auth.whoami', 'entities.list', 'definitions.list']);
    expect(out.text).toBe('hecho');
  });

  it('acepta el formato viejo (solo `tool`)', async () => {
    const mcp = new FakeMcp(toolList, new Map([['auth.whoami', {}]]));
    const llm = new SpyLLM('principal', [{ kind: 'tool_call', tool: { name: 'auth.whoami', args: {} } }]);
    await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });
    expect(mcp.calls.map(c => c.name)).toEqual(['auth.whoami']);
  });

  it('dentro de una misma vuelta tampoco repite una llamada idéntica', async () => {
    const mcp = new FakeMcp(toolList, new Map([['auth.whoami', {}]]));
    const llm = new SpyLLM('principal', [
      { kind: 'tool_call', tools: [{ name: 'auth.whoami', args: {} }, { name: 'auth.whoami', args: {} }] },
    ]);
    await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });
    expect(mcp.calls).toHaveLength(1);
  });

  it('con más de 10 tools en un intento corta ahí (y sin respaldo se rinde)', async () => {
    const mcp = new FakeMcp(toolList, new Map([['entities.list', {}]]));
    const many = Array.from({ length: 15 }, (_, i) => ({ name: 'entities.list', args: { i } }));
    const llm = new SpyLLM('principal', [{ kind: 'tool_call', tools: many }]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm, jwt: 'x' });
    expect(mcp.calls).toHaveLength(10);
    expect(out.text).toBe(GIVE_UP_TEXT);
    expect(out.escalatedBecause).toMatch(/tope de 10 tools/);
  });
});

describe('runAgentTurn — respaldo (deepseek-reasoner) antes de rendirse', () => {
  const baseHistory: ChatTurn[] = [{ role: 'user', content: 'ficha pegada larga' }];

  it('si el principal agota las vueltas, responde el respaldo y el médico no ve el «me enredé»', async () => {
    const mcp = new FakeMcp(toolList, new Map([['entities.list', {}]]));
    const principal = new SpyLLM('chat', loops(10));
    const respaldo = new SpyLLM('reasoner', [{ kind: 'message', text: 'Listo, guardé todo.' }]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm: principal, fallbackLlm: respaldo, jwt: 'x' });
    expect(out.text).toBe('Listo, guardé todo.');
    expect(out.text).not.toMatch(/enred/i);
    expect(out.answeredBy).toBe('reasoner');
    expect(out.escalatedBecause).toMatch(/5 vueltas/);
    expect(mcp.calls).toHaveLength(5);
    // El respaldo arranca viendo lo que ya corrió: las 5 tools del principal.
    expect(respaldo.seen[0].filter(t => t.role === 'tool')).toHaveLength(5);
    // En el historial queda UNA sola respuesta del asistente: la del respaldo.
    expect(out.history.filter(t => t.role === 'assistant')).toEqual([{ role: 'assistant', content: 'Listo, guardé todo.' }]);
  });

  it('el respaldo no vuelve a ejecutar una escritura que el principal ya hizo', async () => {
    const tools: ToolSpec[] = [{ name: 'entities.update' }];
    const mcp = new FakeMcp(tools, new Map([['entities.update', { id: 'ep1' }]]));
    const write = { kind: 'tool_call', tool: { name: 'entities.update', args: { id: 'ep1', data: { motivo_consulta: 'x' } } } };
    const principal = new SpyLLM('chat', [write, ...loops(4, 'made.up')]);
    const respaldo = new SpyLLM('reasoner', [write, { kind: 'message', text: 'ok' }]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm: principal, fallbackLlm: respaldo, jwt: 'x' });
    expect(mcp.calls.filter(c => c.name === 'entities.update')).toHaveLength(1);
    expect(out.text).toBe('ok');
  });

  it('si el principal lanza un error, responde el respaldo', async () => {
    const mcp = new FakeMcp(toolList, new Map());
    const principal = new SpyLLM('chat', [() => { const e: any = new Error('boom con PII'); e.status = 503; throw e; }]);
    const respaldo = new SpyLLM('reasoner', [{ kind: 'message', text: 'aquí estoy' }]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm: principal, fallbackLlm: respaldo, jwt: 'x' });
    expect(out.text).toBe('aquí estoy');
    expect(out.escalatedBecause).toBe('error del modelo (503)');
    expect(out.escalatedBecause).not.toMatch(/PII/);
  });

  it('una respuesta vacía del principal también pasa al respaldo', async () => {
    const mcp = new FakeMcp(toolList, new Map());
    const principal = new SpyLLM('chat', [{ kind: 'message', text: '   ' }]);
    const respaldo = new SpyLLM('reasoner', [{ kind: 'message', text: 'respuesta' }]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm: principal, fallbackLlm: respaldo, jwt: 'x' });
    expect(out.text).toBe('respuesta');
    expect(out.escalatedBecause).toBe('respuesta vacía');
  });

  it('si el principal resuelve, el respaldo ni se llama', async () => {
    const mcp = new FakeMcp(toolList, new Map());
    const principal = new SpyLLM('chat', [{ kind: 'message', text: 'hola' }]);
    const respaldo = new SpyLLM('reasoner', []);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm: principal, fallbackLlm: respaldo, jwt: 'x' });
    expect(out.text).toBe('hola');
    expect(out.answeredBy).toBe('chat');
    expect(respaldo.seen).toHaveLength(0);
  });

  it('solo si el respaldo TAMBIÉN falla se le avisa al médico', async () => {
    const mcp = new FakeMcp(toolList, new Map([['entities.list', {}]]));
    const principal = new SpyLLM('chat', loops(10));
    const respaldo = new SpyLLM('reasoner', loops(10).map((s, i) => ({ ...s, tool: { ...s.tool, args: { r: i } } })));
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm: principal, fallbackLlm: respaldo, jwt: 'x' });
    expect(out.text).toBe(GIVE_UP_TEXT);
    expect(out.answeredBy).toBeNull();
    expect(mcp.calls).toHaveLength(10);   // 5 vueltas de cada uno, ni una más
    expect(out.history.at(-1)).toEqual({ role: 'assistant', content: GIVE_UP_TEXT });
  });

  it('con fallbackLlm: null se rinde sin segundo intento', async () => {
    const mcp = new FakeMcp(toolList, new Map([['entities.list', {}]]));
    const principal = new SpyLLM('chat', loops(10));
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm: principal, fallbackLlm: null, jwt: 'x' });
    expect(out.text).toBe(GIVE_UP_TEXT);
    expect(mcp.calls).toHaveLength(5);
  });

  it('en silencio, un cierre vacío no escala y responde el acuse', async () => {
    const tools: ToolSpec[] = [{ name: 'entities.update' }];
    const mcp = new FakeMcp(tools, new Map([['entities.update', { id: 'ep1' }]]));
    const principal = new SpyLLM('chat', [
      { kind: 'tool_call', tool: { name: 'entities.update', args: { id: 'ep1', data: { motivo_consulta: 'x' } } } },
      { kind: 'message', text: '' },
    ]);
    const respaldo = new SpyLLM('reasoner', []);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm: principal, fallbackLlm: respaldo, jwt: 'x', quiet: true });
    expect(out.text).toBe('Guardado en la ficha: Motivo de consulta.');
    expect(respaldo.seen).toHaveLength(0);
  });

  it('en silencio, si el principal se traba, el respaldo termina las escrituras y sale el acuse', async () => {
    const tools: ToolSpec[] = [{ name: 'entities.update' }, { name: 'entities.list' }];
    const mcp = new FakeMcp(tools, new Map([['entities.update', { id: 'ep1' }], ['entities.list', {}]]));
    const principal = new SpyLLM('chat', loops(10));
    const respaldo = new SpyLLM('reasoner', [
      { kind: 'tool_call', tool: { name: 'entities.update', args: { id: 'ep1', data: { motivo_consulta: 'x' } } } },
      { kind: 'message', text: '¿algo más?' },
    ]);
    const out = await runAgentTurn({ history: baseHistory, mcp: mcp as any, llm: principal, fallbackLlm: respaldo, jwt: 'x', quiet: true });
    expect(out.text).toBe('Guardado en la ficha: Motivo de consulta.');
  });
});

describe('runAgentTurn — args en el historial del turno', () => {
  it('cada resultado de tool guarda los args con que se llamó', async () => {
    const mcp = new FakeMcp(toolList, new Map([['entities.list', { data: [] }]]));
    const llm = new SpyLLM('chat', [{ kind: 'tool_call', tools: [{ name: 'entities.list', args: { q: 'a' } }, { name: 'made.up', args: { z: 1 } }] }]);
    const out = await runAgentTurn({ history: [{ role: 'user', content: 'x' }], mcp: mcp as any, llm, jwt: 'x' });
    const toolTurns = out.history.filter(t => t.role === 'tool');
    expect(toolTurns.map(t => t.tool_args)).toEqual([{ q: 'a' }, { z: 1 }]);
  });
});
