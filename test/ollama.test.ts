import { describe, it, expect } from 'vitest';
import {
  parseOllamaRequest,
  serializeOllamaRequest,
  parseOllamaResponse,
  serializeOllamaResponse,
  createOllamaInboundStreamTransformer,
  createOllamaOutboundStreamTransformer,
  ollamaAdapter,
} from '../src/protocols/ollama/index.js';
import type { CanonicalRequest, CanonicalResponse, CanonicalStreamEvent } from '../src/canonical/types.js';
import type { ProxyConfig } from '../src/config/types.js';

const ollamaConfig: ProxyConfig = {
  version: 1,
  sourceProtocol: 'ollama',
  targetProtocol: 'ollama',
  targetBaseUrl: 'http://localhost:11434',
  auth: { type: 'none' },
};

// Helper: collect events from a transform stream
async function collectCanonical(chunks: Uint8Array[], transformer: TransformStream<Uint8Array, CanonicalStreamEvent>): Promise<CanonicalStreamEvent[]> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    }
  });
  const reader = source.pipeThrough(transformer).getReader();
  const events: CanonicalStreamEvent[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    events.push(value);
  }
  return events;
}

async function collectBytes(events: CanonicalStreamEvent[], transformer: TransformStream<CanonicalStreamEvent, Uint8Array>): Promise<string> {
  const source = new ReadableStream<CanonicalStreamEvent>({
    start(controller) {
      for (const event of events) controller.enqueue(event);
      controller.close();
    }
  });
  const reader = source.pipeThrough(transformer).getReader();
  const parts: string[] = [];
  const decoder = new TextDecoder();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(decoder.decode(value));
  }
  return parts.join('');
}

describe('parseOllamaRequest', () => {
  it('parses a basic chat request', () => {
    const req = parseOllamaRequest({
      model: 'llama3.2',
      messages: [
        { role: 'user', content: 'Hello' },
      ],
      stream: false,
    });
    expect(req.model).toBe('llama3.2');
    expect(req.messages).toHaveLength(1);
    expect(req.messages[0]?.role).toBe('user');
    expect(req.messages[0]?.content[0]).toEqual({ type: 'text', text: 'Hello' });
    expect(req.stream).toBe(false);
  });

  it('extracts system prompt from messages', () => {
    const req = parseOllamaRequest({
      model: 'llama3.2',
      messages: [
        { role: 'system', content: 'You are helpful' },
        { role: 'user', content: 'Hi' },
      ],
    });
    expect(req.systemPrompt).toBe('You are helpful');
    expect(req.messages).toHaveLength(1);
    expect(req.messages[0]?.role).toBe('user');
  });

  it('defaults stream to true', () => {
    const req = parseOllamaRequest({ model: 'x', messages: [] });
    expect(req.stream).toBe(true);
  });

  it('parses options (temperature, top_p, top_k)', () => {
    const req = parseOllamaRequest({
      model: 'llama3.2',
      messages: [{ role: 'user', content: 'test' }],
      options: { temperature: 0.7, top_p: 0.9, top_k: 40 },
    });
    expect(req.temperature).toBe(0.7);
    expect(req.topP).toBe(0.9);
    expect(req.topK).toBe(40);
  });

  it('handles empty messages array', () => {
    const req = parseOllamaRequest({ model: 'test', messages: [] });
    expect(req.messages).toHaveLength(0);
    expect(req.systemPrompt).toBeUndefined();
  });

  it('handles missing messages', () => {
    const req = parseOllamaRequest({ model: 'test' });
    expect(req.messages).toHaveLength(0);
  });
});

describe('serializeOllamaRequest', () => {
  it('serializes a canonical request to Ollama format', () => {
    const canonical: CanonicalRequest = {
      model: 'llama3.2',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
      stream: false,
    };
    const result = serializeOllamaRequest(canonical, ollamaConfig);
    expect(result.url).toBe('http://localhost:11434/api/chat');
    expect(result.headers['Content-Type']).toBe('application/json');
    const body = result.body as Record<string, unknown>;
    expect(body['model']).toBe('llama3.2');
    expect(body['stream']).toBe(false);
    const msgs = body['messages'] as Array<Record<string, string>>;
    expect(msgs).toHaveLength(1);
    expect(msgs[0]?.role).toBe('user');
    expect(msgs[0]?.content).toBe('Hello');
  });

  it('includes system prompt as first message', () => {
    const canonical: CanonicalRequest = {
      model: 'llama3.2',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      systemPrompt: 'Be concise',
      stream: true,
    };
    const result = serializeOllamaRequest(canonical, ollamaConfig);
    const body = result.body as Record<string, unknown>;
    const msgs = body['messages'] as Array<Record<string, string>>;
    expect(msgs[0]?.role).toBe('system');
    expect(msgs[0]?.content).toBe('Be concise');
  });

  it('includes options when parameters are set', () => {
    const canonical: CanonicalRequest = {
      model: 'llama3.2',
      messages: [],
      temperature: 0.5,
      topP: 0.8,
      topK: 50,
      stream: false,
    };
    const result = serializeOllamaRequest(canonical, ollamaConfig);
    const body = result.body as Record<string, unknown>;
    const options = body['options'] as Record<string, unknown>;
    expect(options['temperature']).toBe(0.5);
    expect(options['top_p']).toBe(0.8);
    expect(options['top_k']).toBe(50);
  });

  it('omits options when no parameters set', () => {
    const canonical: CanonicalRequest = {
      model: 'llama3.2',
      messages: [],
      stream: false,
    };
    const result = serializeOllamaRequest(canonical, ollamaConfig);
    const body = result.body as Record<string, unknown>;
    expect(body['options']).toBeUndefined();
  });
});

describe('parseOllamaResponse', () => {
  it('parses a non-streaming response', () => {
    const res = parseOllamaResponse({
      model: 'llama3.2',
      message: { role: 'assistant', content: 'Hello there!' },
      done: true,
      prompt_eval_count: 10,
      eval_count: 5,
    });
    expect(res.model).toBe('llama3.2');
    expect(res.content[0]).toEqual({ type: 'text', text: 'Hello there!' });
    expect(res.stopReason).toBe('end_turn');
    expect(res.usage.inputTokens).toBe(10);
    expect(res.usage.outputTokens).toBe(5);
  });

  it('handles missing message content', () => {
    const res = parseOllamaResponse({ model: 'x', done: true });
    expect(res.content[0]).toEqual({ type: 'text', text: '' });
  });
});

describe('serializeOllamaResponse', () => {
  it('serializes a canonical response to Ollama format', async () => {
    const canonical: CanonicalResponse = {
      id: 'test-id',
      model: 'llama3.2',
      content: [{ type: 'text', text: 'Hi there' }],
      stopReason: 'end_turn',
      usage: { inputTokens: 8, outputTokens: 3 },
    };
    const response = serializeOllamaResponse(canonical);
    const body = await response.json() as Record<string, unknown>;
    expect(body['model']).toBe('llama3.2');
    expect(body['done']).toBe(true);
    expect((body['message'] as Record<string, string>)['content']).toBe('Hi there');
    expect(body['prompt_eval_count']).toBe(8);
    expect(body['eval_count']).toBe(3);
  });

  it('handles response with no text content', async () => {
    const canonical: CanonicalResponse = {
      id: 'test-id',
      model: 'llama3.2',
      content: [],
      stopReason: 'end_turn',
      usage: { inputTokens: 0, outputTokens: 0 },
    };
    const response = serializeOllamaResponse(canonical);
    const body = await response.json() as Record<string, unknown>;
    expect((body['message'] as Record<string, string>)['content']).toBe('');
  });
});

describe('Ollama Inbound Stream Transformer', () => {
  it('converts JSON lines to canonical stream events', async () => {
    const chunks = [
      new TextEncoder().encode(JSON.stringify({ model: 'llama3.2', message: { role: 'assistant', content: 'Hello' }, done: false }) + '\n'),
      new TextEncoder().encode(JSON.stringify({ model: 'llama3.2', message: { role: 'assistant', content: ' world' }, done: false }) + '\n'),
      new TextEncoder().encode(JSON.stringify({ model: 'llama3.2', message: { role: 'assistant', content: '' }, done: true, eval_count: 10 }) + '\n'),
    ];
    const events = await collectCanonical(chunks, createOllamaInboundStreamTransformer());
    const types = events.map(e => e.type);
    expect(types).toContain('message_start');
    expect(types).toContain('text_delta');
    expect(types).toContain('message_end');

    const textDeltas = events.filter(e => e.type === 'text_delta') as Array<{ text: string }>;
    expect(textDeltas[0]?.text).toBe('Hello');
    expect(textDeltas[1]?.text).toBe(' world');
  });
});

describe('Ollama Outbound Stream Transformer', () => {
  it('converts canonical events to JSON lines', async () => {
    const events: CanonicalStreamEvent[] = [
      { type: 'message_start', id: 'msg_1', model: 'llama3.2', inputTokens: 5 },
      { type: 'text_delta', index: 0, text: 'Hello' },
      { type: 'message_end', stopReason: 'end_turn', outputTokens: 3 },
    ];
    const output = await collectBytes(events, createOllamaOutboundStreamTransformer('llama3.2', 'msg_1'));
    const lines = output.trim().split('\n').map(l => JSON.parse(l));
    expect(lines[0].message.content).toBe('Hello');
    expect(lines[0].done).toBe(false);
    expect(lines[1].done).toBe(true);
    expect(lines[1].eval_count).toBe(3);
  });
});

describe('ollamaAdapter', () => {
  it('has correct id', () => {
    expect(ollamaAdapter.id).toBe('ollama');
  });

  it('detects /api/chat without Authorization', () => {
    const req = new Request('http://localhost/api/chat', { method: 'POST' });
    expect(ollamaAdapter.detect(req, '/api/chat')).toBe(true);
  });

  it('does not detect with Authorization header', () => {
    const req = new Request('http://localhost/api/chat', {
      method: 'POST',
      headers: { Authorization: 'Bearer sk-test' },
    });
    expect(ollamaAdapter.detect(req, '/api/chat')).toBe(false);
  });

  it('does not detect non-/api/chat paths', () => {
    const req = new Request('http://localhost/v1/chat/completions', { method: 'POST' });
    expect(ollamaAdapter.detect(req, '/v1/chat/completions')).toBe(false);
  });
});
