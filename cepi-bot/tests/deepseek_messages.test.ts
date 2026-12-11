import { describe, it, expect } from 'vitest';
import { toOpenAIMessages } from '../src/llmDeepSeek.js';
import { ChatTurn } from '../src/llm.js';

/**
 * Regression: DeepSeek/OpenAI reject a role:'tool' message that doesn't follow
 * an assistant message whose tool_calls includes a matching id ("Messages with
 * role 'tool' must be a response to a preceding message with 'tool_calls'").
 * Our stored history carries bare tool turns, so the mapper must synthesize the
 * pairing.
 */
describe('toOpenAIMessages — tool pairing', () => {
  it('precedes every tool message with an assistant tool_calls of the same id', () => {
    const history: ChatTurn[] = [
      { role: 'user', content: 'resumen' },
      { role: 'tool', tool_name: 'chatter.list', content: '{"notes":[]}' },
      { role: 'assistant', content: 'No hay notas.' },
      { role: 'user', content: '¿y antecedentes?' },           // this is the turn that used to 400
    ];
    const msgs = toOpenAIMessages(history, 'SYS');

    for (let i = 0; i < msgs.length; i++) {
      if (msgs[i].role === 'tool') {
        const prev = msgs[i - 1];
        expect(prev).toBeDefined();
        expect(prev.role).toBe('assistant');
        expect(Array.isArray(prev.tool_calls)).toBe(true);
        const ids = prev.tool_calls.map((c: any) => c.id);
        expect(ids).toContain(msgs[i].tool_call_id);
      }
    }
    // The tool turn produced exactly one assistant(tool_calls)+tool pair.
    const toolMsgs = msgs.filter(m => m.role === 'tool');
    expect(toolMsgs.length).toBe(1);
    // function name is sanitized (dots → underscores).
    const synthAssistant = msgs.find(m => m.role === 'assistant' && m.tool_calls);
    expect(synthAssistant.tool_calls[0].function.name).toBe('chatter_list');
  });

  it('passes plain user/assistant/system turns through unchanged', () => {
    const msgs = toOpenAIMessages(
      [{ role: 'user', content: 'hola' }, { role: 'assistant', content: 'qué tal' }],
      'SYS'
    );
    expect(msgs[0]).toEqual({ role: 'system', content: 'SYS' });
    expect(msgs[1]).toEqual({ role: 'user', content: 'hola' });
    expect(msgs[2]).toEqual({ role: 'assistant', content: 'qué tal' });
    expect(msgs.some(m => m.role === 'tool')).toBe(false);
  });
});

describe('DeepSeekLLMAdapter — varias tools y modelo de respaldo', () => {
  const tools = [{ name: 'entities.update' }, { name: 'auth.whoami' }];
  const fake = (message: any, sink: any[] = []) => ({
    chat: { completions: { create: async (req: any) => { sink.push(req); return { choices: [{ message }] }; } } },
  });

  it('devuelve TODAS las tool_calls, con el nombre original (con puntos) y args parseados', async () => {
    process.env.DEEPSEEK_API_KEY = 'test';
    const { DeepSeekLLMAdapter } = await import('../src/llmDeepSeek.js');
    const a = new DeepSeekLLMAdapter();
    (a as any).client = fake({ tool_calls: [
      { id: '1', type: 'function', function: { name: 'entities_update', arguments: '{"id":"ep1","data":{"x":1}}' } },
      { id: '2', type: 'function', function: { name: 'auth_whoami', arguments: '' } },
      { id: '3', type: 'function', function: { name: 'entities_update', arguments: '{roto' } },
    ] });
    const r = await a.step([{ role: 'user', content: 'hola' }], tools);
    expect(r.kind).toBe('tool_call');
    expect(r.tools).toEqual([
      { name: 'entities.update', args: { id: 'ep1', data: { x: 1 } } },
      { name: 'auth.whoami', args: {} },
      { name: 'entities.update', args: {} },
    ]);
    expect(r.tool).toEqual(r.tools![0]);
  });

  it('el modelo sale de opts, luego de DEEPSEEK_MODEL, luego deepseek-chat', async () => {
    process.env.DEEPSEEK_API_KEY = 'test';
    const { DeepSeekLLMAdapter } = await import('../src/llmDeepSeek.js');
    const sink: any[] = [];
    delete process.env.DEEPSEEK_MODEL;
    const chat = new DeepSeekLLMAdapter();
    (chat as any).client = fake({ content: 'hola' }, sink);
    await chat.step([{ role: 'user', content: 'x' }], []);
    const reasoner = new DeepSeekLLMAdapter({ model: 'deepseek-reasoner' });
    (reasoner as any).client = fake({ content: 'hola' }, sink);
    await reasoner.step([{ role: 'user', content: 'x' }], []);
    expect(sink.map(r => r.model)).toEqual(['deepseek-chat', 'deepseek-reasoner']);
    expect(chat.name).toBe('deepseek:deepseek-chat');
    expect(reasoner.name).toBe('deepseek:deepseek-reasoner');
  });

  it('getFallbackLLMAdapter: reasoner por defecto con deepseek; none lo apaga; otros proveedores, null', async () => {
    const { getFallbackLLMAdapter } = await import('../src/llm.js');
    const prev = { p: process.env.CEPI_LLM_PROVIDER, f: process.env.DEEPSEEK_FALLBACK_MODEL };
    try {
      process.env.DEEPSEEK_API_KEY = 'test';
      process.env.CEPI_LLM_PROVIDER = 'deepseek';
      delete process.env.DEEPSEEK_FALLBACK_MODEL;
      expect((await getFallbackLLMAdapter())?.name).toBe('deepseek:deepseek-reasoner');
      process.env.DEEPSEEK_FALLBACK_MODEL = 'none';
      expect(await getFallbackLLMAdapter()).toBeNull();
      process.env.CEPI_LLM_PROVIDER = 'stub';
      delete process.env.DEEPSEEK_FALLBACK_MODEL;
      expect(await getFallbackLLMAdapter()).toBeNull();
    } finally {
      if (prev.p === undefined) delete process.env.CEPI_LLM_PROVIDER; else process.env.CEPI_LLM_PROVIDER = prev.p;
      if (prev.f === undefined) delete process.env.DEEPSEEK_FALLBACK_MODEL; else process.env.DEEPSEEK_FALLBACK_MODEL = prev.f;
    }
  });
});

describe('toOpenAIMessages — args de las tools del turno', () => {
  it('el tool_call sintetizado lleva los args reales (si los hay) para que el modelo no repita', () => {
    const msgs = toOpenAIMessages([
      { role: 'user', content: 'x' },
      { role: 'tool', tool_name: 'entities.update', tool_args: { id: 'ep1', data: { a: 1 } }, content: '{"ok":true}' },
      { role: 'tool', tool_name: 'auth.whoami', content: '{}' },   // turno viejo: sin args
    ], 'SYS');
    const calls = msgs.filter((m: any) => m.tool_calls).map((m: any) => m.tool_calls[0].function);
    expect(calls).toEqual([
      { name: 'entities_update', arguments: '{"id":"ep1","data":{"a":1}}' },
      { name: 'auth_whoami', arguments: '{}' },
    ]);
  });
});
