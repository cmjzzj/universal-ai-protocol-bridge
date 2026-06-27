import { describe, it, expect } from 'vitest';
import {
  parseCohereRequest,
  serializeCohereRequest,
  parseCohereResponse,
  serializeCohereResponse,
  createCohereOutboundStreamTransformer,
  cohereAdapter,
} from '../src/protocols/cohere/index.js';
import type { CanonicalRequest, CanonicalResponse, CanonicalStreamEvent } from '../src/canonical/types.js';
import type { ProxyConfig } from '../src/config/types.js';

const cohereConfig: ProxyConfig = {
  version: 1,
  sourceProtocol: 'cohere',
  targetProtocol: 'cohere',
  targetBaseUrl: 'https://api.cohere.com',
  auth: { type: 'bearer', token: 'test-key' },
};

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

describe('parseCohereRequest', () => {
  it('parses a basic text request', () => {
    const req = parseCohereRequest({
      model: 'command-r-plus',
      messages: [
        { role: 'user', content: 'Hello' },
      ],
      stream: false,
    });
    expect(req.model).toBe('command-r-plus');
    expect(req.messages).toHaveLength(1);
    expect(req.messages[0]?.role).toBe('user');
    expect(req.messages[0]?.content[0]).toEqual({ type: 'text', text: 'Hello' });
    expect(req.stream).toBe(false);
  });

  it('extracts system prompt', () => {
    const req = parseCohereRequest({
      model: 'command-r',
      messages: [
        { role: 'system', content: 'Be helpful' },
        { role: 'user', content: 'Hi' },
      ],
    });
    expect(req.systemPrompt).toBe('Be helpful');
    expect(req.messages).toHaveLength(1);
  });

  it('parses array content format', () => {
    const req = parseCohereRequest({
      model: 'command-r',
      messages: [
        { role: 'user', content: [{ type: 'text', text: 'Hello' }] },
      ],
    });
    expect(req.messages[0]?.content[0]).toEqual({ type: 'text', text: 'Hello' });
  });

  it('parses tool calls in messages', () => {
    const req = parseCohereRequest({
      model: 'command-r-plus',
      messages: [{
        role: 'assistant',
        content: 'Let me help',
        tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'search', arguments: '{"q":"test"}' } }],
      }],
    });
    const toolPart = req.messages[0]?.content.find(p => p.type === 'tool_call');
    expect(toolPart?.type).toBe('tool_call');
    if (toolPart?.type === 'tool_call') {
      expect(toolPart.name).toBe('search');
      expect(toolPart.arguments).toEqual({ q: 'test' });
    }
  });

  it('parses tool result messages', () => {
    const req = parseCohereRequest({
      model: 'command-r',
      messages: [
        { role: 'tool', tool_call_id: 'tc_1', content: 'result data' },
      ],
    });
    expect(req.messages[0]?.role).toBe('tool');
    const toolResult = req.messages[0]?.content.find(p => p.type === 'tool_result');
    expect(toolResult?.type).toBe('tool_result');
  });

  it('parses optional parameters', () => {
    const req = parseCohereRequest({
      model: 'command-r',
      messages: [{ role: 'user', content: 'test' }],
      max_tokens: 500,
      temperature: 0.7,
      p: 0.9,
      stop_sequences: ['END'],
    });
    expect(req.maxTokens).toBe(500);
    expect(req.temperature).toBe(0.7);
    expect(req.topP).toBe(0.9);
    expect(req.stopSequences).toEqual(['END']);
  });

  it('parses tools definitions', () => {
    const req = parseCohereRequest({
      model: 'command-r',
      messages: [{ role: 'user', content: 'test' }],
      tools: [{ type: 'function', function: { name: 'search', description: 'Search the web', parameters: { type: 'object', properties: { q: { type: 'string' } } } } }],
    });
    expect(req.tools).toHaveLength(1);
    expect(req.tools![0]?.name).toBe('search');
  });
});

describe('serializeCohereRequest', () => {
  it('serializes a basic request', () => {
    const canonical: CanonicalRequest = {
      model: 'command-r-plus',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
      stream: false,
    };
    const result = serializeCohereRequest(canonical, cohereConfig);
    expect(result.url).toBe('https://api.cohere.com/v2/chat');
    expect(result.headers['Authorization']).toBe('Bearer test-key');
    const body = result.body as Record<string, unknown>;
    expect(body['model']).toBe('command-r-plus');
    expect(body['stream']).toBe(false);
  });

  it('includes system prompt as first message', () => {
    const canonical: CanonicalRequest = {
      model: 'command-r',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      systemPrompt: 'Be helpful',
      stream: false,
    };
    const result = serializeCohereRequest(canonical, cohereConfig);
    const body = result.body as Record<string, unknown>;
    const msgs = body['messages'] as Array<Record<string, unknown>>;
    expect(msgs[0]?.['role']).toBe('system');
    expect(msgs[0]?.['content']).toBe('Be helpful');
  });

  it('includes optional parameters', () => {
    const canonical: CanonicalRequest = {
      model: 'command-r',
      messages: [],
      stream: false,
      maxTokens: 1000,
      temperature: 0.5,
      topP: 0.8,
      stopSequences: ['STOP'],
    };
    const result = serializeCohereRequest(canonical, cohereConfig);
    const body = result.body as Record<string, unknown>;
    expect(body['max_tokens']).toBe(1000);
    expect(body['temperature']).toBe(0.5);
    expect(body['p']).toBe(0.8);
    expect(body['stop_sequences']).toEqual(['STOP']);
  });

  it('serializes tool results correctly', () => {
    const canonical: CanonicalRequest = {
      model: 'command-r',
      messages: [{ role: 'tool', content: [{ type: 'tool_result', toolCallId: 'tc_1', content: 'result' }] }],
      stream: false,
    };
    const result = serializeCohereRequest(canonical, cohereConfig);
    const body = result.body as Record<string, unknown>;
    const msgs = body['messages'] as Array<Record<string, unknown>>;
    expect(msgs[0]?.['role']).toBe('tool');
    expect(msgs[0]?.['tool_call_id']).toBe('tc_1');
  });

  it('serializes tool calls in assistant messages', () => {
    const canonical: CanonicalRequest = {
      model: 'command-r',
      messages: [{
        role: 'assistant',
        content: [
          { type: 'text', text: 'Let me search' },
          { type: 'tool_call', id: 'tc_1', name: 'search', arguments: { q: 'test' } },
        ],
      }],
      stream: false,
    };
    const result = serializeCohereRequest(canonical, cohereConfig);
    const body = result.body as Record<string, unknown>;
    const msgs = body['messages'] as Array<Record<string, unknown>>;
    expect(msgs[0]?.['tool_calls']).toBeDefined();
  });
});

describe('parseCohereResponse', () => {
  it('parses a text response', () => {
    const res = parseCohereResponse({
      id: 'resp-123',
      finish_reason: 'COMPLETE',
      message: { role: 'assistant', content: [{ type: 'text', text: 'Hello!' }] },
      usage: { billed_units: { input_tokens: 10, output_tokens: 5 } },
    });
    expect(res.id).toBe('resp-123');
    expect(res.content[0]).toEqual({ type: 'text', text: 'Hello!' });
    expect(res.stopReason).toBe('end_turn');
    expect(res.usage.inputTokens).toBe(10);
    expect(res.usage.outputTokens).toBe(5);
  });

  it('maps MAX_TOKENS stop reason', () => {
    const res = parseCohereResponse({
      id: 'x',
      finish_reason: 'MAX_TOKENS',
      message: { content: [] },
      usage: { billed_units: { input_tokens: 0, output_tokens: 0 } },
    });
    expect(res.stopReason).toBe('max_tokens');
  });

  it('maps TOOL_CALL stop reason and parses tool calls', () => {
    const res = parseCohereResponse({
      id: 'x',
      finish_reason: 'TOOL_CALL',
      message: {
        role: 'assistant',
        content: [],
        tool_calls: [{ id: 'tc_1', type: 'function', function: { name: 'search', arguments: '{"q":"test"}' } }],
      },
      usage: { billed_units: { input_tokens: 0, output_tokens: 0 } },
    });
    expect(res.stopReason).toBe('tool_use');
    expect(res.content[0]?.type).toBe('tool_call');
  });
});

describe('serializeCohereResponse', () => {
  it('serializes a text response', async () => {
    const canonical: CanonicalResponse = {
      id: 'resp-1',
      model: 'command-r',
      content: [{ type: 'text', text: 'Hello' }],
      stopReason: 'end_turn',
      usage: { inputTokens: 5, outputTokens: 3 },
    };
    const response = serializeCohereResponse(canonical);
    const body = await response.json() as Record<string, unknown>;
    expect(body['id']).toBe('resp-1');
    expect(body['finish_reason']).toBe('COMPLETE');
    const msg = body['message'] as Record<string, unknown>;
    expect(msg['role']).toBe('assistant');
  });

  it('serializes tool calls', async () => {
    const canonical: CanonicalResponse = {
      id: 'resp-2',
      model: 'command-r',
      content: [{ type: 'tool_call', id: 'tc_1', name: 'search', arguments: { q: 'test' } }],
      stopReason: 'tool_use',
      usage: { inputTokens: 5, outputTokens: 3 },
    };
    const response = serializeCohereResponse(canonical);
    const body = await response.json() as Record<string, unknown>;
    expect(body['finish_reason']).toBe('TOOL_CALL');
    const msg = body['message'] as Record<string, unknown>;
    expect(msg['tool_calls']).toBeDefined();
  });
});

describe('Cohere Outbound Stream Transformer', () => {
  it('converts canonical events to Cohere SSE format', async () => {
    const events: CanonicalStreamEvent[] = [
      { type: 'message_start', id: 'msg_1', model: 'command-r', inputTokens: 5 },
      { type: 'text_delta', index: 0, text: 'Hello' },
      { type: 'message_end', stopReason: 'end_turn', outputTokens: 3 },
    ];
    const output = await collectBytes(events, createCohereOutboundStreamTransformer('command-r', 'msg_1'));
    expect(output).toContain('message-start');
    expect(output).toContain('content-delta');
    expect(output).toContain('message-end');
    expect(output).toContain('COMPLETE');
  });
});

describe('cohereAdapter', () => {
  it('has correct id', () => {
    expect(cohereAdapter.id).toBe('cohere');
  });

  it('detects /v2/chat path', () => {
    const req = new Request('http://localhost/v2/chat', { method: 'POST' });
    expect(cohereAdapter.detect(req, '/v2/chat')).toBe(true);
  });

  it('does not detect other paths', () => {
    const req = new Request('http://localhost/v1/chat/completions', { method: 'POST' });
    expect(cohereAdapter.detect(req, '/v1/chat/completions')).toBe(false);
  });
});
