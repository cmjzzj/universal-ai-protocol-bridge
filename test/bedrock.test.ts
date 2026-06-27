import { describe, it, expect } from 'vitest';
import { serializeBedrockRequest, createBedrockInboundStreamTransformer, bedrockAdapter } from '../src/protocols/bedrock/index.js';
import { signRequest } from '../src/protocols/bedrock/sigv4.js';
import type { CanonicalRequest, CanonicalStreamEvent } from '../src/canonical/types.js';
import type { ProxyConfig } from '../src/config/types.js';

const bedrockConfig: ProxyConfig = {
  version: 1,
  sourceProtocol: 'anthropic',
  targetProtocol: 'bedrock',
  targetBaseUrl: 'https://bedrock-runtime.us-east-1.amazonaws.com',
  auth: { type: 'aws', accessKeyId: 'AKIAIOSFODNN7EXAMPLE', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY', region: 'us-east-1' },
};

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

describe('bedrockAdapter', () => {
  it('has correct id', () => {
    expect(bedrockAdapter.id).toBe('bedrock');
  });

  it('detects AWS4-HMAC-SHA256 auth header', () => {
    const req = new Request('http://localhost/model/test/invoke', {
      method: 'POST',
      headers: { Authorization: 'AWS4-HMAC-SHA256 Credential=AKIA...' },
    });
    expect(bedrockAdapter.detect(req, '/model/test/invoke')).toBe(true);
  });

  it('does not detect Bearer auth', () => {
    const req = new Request('http://localhost/model/test/invoke', {
      method: 'POST',
      headers: { Authorization: 'Bearer sk-test' },
    });
    expect(bedrockAdapter.detect(req, '/model/test/invoke')).toBe(false);
  });
});

describe('serializeBedrockRequest', () => {
  it('throws if auth is not AWS type', () => {
    const config: ProxyConfig = { ...bedrockConfig, auth: { type: 'bearer', token: 'test' } };
    const canonical: CanonicalRequest = {
      model: 'anthropic.claude-3-sonnet',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
      stream: false,
    };
    expect(() => serializeBedrockRequest(canonical, config)).toThrow('Bedrock requires AWS auth');
  });

  it('constructs correct invoke URL for non-streaming', () => {
    const canonical: CanonicalRequest = {
      model: 'anthropic.claude-3-sonnet',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    expect(result.url).toBe('https://bedrock-runtime.us-east-1.amazonaws.com/model/anthropic.claude-3-sonnet/invoke');
  });

  it('constructs correct invoke-with-response-stream URL for streaming', () => {
    const canonical: CanonicalRequest = {
      model: 'anthropic.claude-3-sonnet',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
      stream: true,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    expect(result.url).toBe('https://bedrock-runtime.us-east-1.amazonaws.com/model/anthropic.claude-3-sonnet/invoke-with-response-stream');
  });

  it('includes anthropic_version in body', () => {
    const canonical: CanonicalRequest = {
      model: 'anthropic.claude-3-sonnet',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    const body = result.body as Record<string, unknown>;
    expect(body['anthropic_version']).toBe('bedrock-2023-05-31');
  });

  it('defaults max_tokens to 4096', () => {
    const canonical: CanonicalRequest = {
      model: 'anthropic.claude-3-sonnet',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    const body = result.body as Record<string, unknown>;
    expect(body['max_tokens']).toBe(4096);
  });

  it('uses provided max_tokens', () => {
    const canonical: CanonicalRequest = {
      model: 'anthropic.claude-3-sonnet',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      maxTokens: 1024,
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    const body = result.body as Record<string, unknown>;
    expect(body['max_tokens']).toBe(1024);
  });

  it('includes system prompt', () => {
    const canonical: CanonicalRequest = {
      model: 'anthropic.claude-3-sonnet',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      systemPrompt: 'Be helpful',
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    const body = result.body as Record<string, unknown>;
    expect(body['system']).toBe('Be helpful');
  });

  it('includes optional parameters', () => {
    const canonical: CanonicalRequest = {
      model: 'anthropic.claude-3-sonnet',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      temperature: 0.7,
      topP: 0.9,
      topK: 40,
      stopSequences: ['END'],
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    const body = result.body as Record<string, unknown>;
    expect(body['temperature']).toBe(0.7);
    expect(body['top_p']).toBe(0.9);
    expect(body['top_k']).toBe(40);
    expect(body['stop_sequences']).toEqual(['END']);
  });

  it('includes tools definitions', () => {
    const canonical: CanonicalRequest = {
      model: 'anthropic.claude-3-sonnet',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      tools: [{ name: 'search', description: 'Search', parameters: { type: 'object', properties: { q: { type: 'string' } } } }],
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    const body = result.body as Record<string, unknown>;
    const tools = body['tools'] as Array<Record<string, unknown>>;
    expect(tools).toHaveLength(1);
    expect(tools[0]?.name).toBe('search');
  });

  it('stores bedrock auth info in headers for deferred signing', () => {
    const canonical: CanonicalRequest = {
      model: 'test-model',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hi' }] }],
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    expect(result.headers['__bedrock_auth__']).toBeDefined();
    const authInfo = JSON.parse(result.headers['__bedrock_auth__']!);
    expect(authInfo.accessKeyId).toBe('AKIAIOSFODNN7EXAMPLE');
    expect(authInfo.region).toBe('us-east-1');
  });

  it('handles image content parts', () => {
    const canonical: CanonicalRequest = {
      model: 'test-model',
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: 'What is this?' },
          { type: 'image', mediaType: 'image/jpeg', data: 'base64data' },
        ],
      }],
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    const body = result.body as Record<string, unknown>;
    const msgs = body['messages'] as Array<Record<string, unknown>>;
    const content = msgs[0]?.content as Array<Record<string, unknown>>;
    expect(content[1]?.type).toBe('image');
  });

  it('handles tool_call content parts', () => {
    const canonical: CanonicalRequest = {
      model: 'test-model',
      messages: [{
        role: 'assistant',
        content: [{ type: 'tool_call', id: 'tu_1', name: 'search', arguments: { q: 'test' } }],
      }],
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    const body = result.body as Record<string, unknown>;
    const msgs = body['messages'] as Array<Record<string, unknown>>;
    const content = msgs[0]?.content as Array<Record<string, unknown>>;
    expect(content[0]?.type).toBe('tool_use');
    expect(content[0]?.name).toBe('search');
  });

  it('maps tool role to user role', () => {
    const canonical: CanonicalRequest = {
      model: 'test-model',
      messages: [{
        role: 'tool',
        content: [{ type: 'tool_result', toolCallId: 'tu_1', content: 'result' }],
      }],
      stream: false,
    };
    const result = serializeBedrockRequest(canonical, bedrockConfig);
    const body = result.body as Record<string, unknown>;
    const msgs = body['messages'] as Array<Record<string, unknown>>;
    expect(msgs[0]?.role).toBe('user');
  });
});

describe('signRequest (SigV4)', () => {
  it('produces a valid AWS4-HMAC-SHA256 authorization header', async () => {
    const url = new URL('https://bedrock-runtime.us-east-1.amazonaws.com/model/test/invoke');
    // Use lowercase header keys since signRequest lowercases keys for canonical headers lookup
    const headers = { 'content-type': 'application/json' };
    const body = '{"messages":[]}';
    const config = {
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      region: 'us-east-1',
      service: 'bedrock-runtime',
    };
    const signed = await signRequest('POST', url, headers, body, config);
    expect(signed['authorization']).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\//);
    expect(signed['x-amz-date']).toBeDefined();
    expect(signed['host']).toBe('bedrock-runtime.us-east-1.amazonaws.com');
  });

  it('includes x-amz-security-token when session token provided', async () => {
    const url = new URL('https://bedrock-runtime.us-east-1.amazonaws.com/model/test/invoke');
    const headers = { 'content-type': 'application/json' };
    const body = '{}';
    const config = {
      accessKeyId: 'AKIATEST',
      secretAccessKey: 'secrettest',
      sessionToken: 'session-token-123',
      region: 'us-west-2',
      service: 'bedrock-runtime',
    };
    const signed = await signRequest('POST', url, headers, body, config);
    expect(signed['x-amz-security-token']).toBe('session-token-123');
  });
});

describe('Bedrock Inbound Stream Transformer', () => {
  // Helper to create a Bedrock event frame
  function createBedrockFrame(eventType: string, payload: unknown): Uint8Array {
    const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));

    // Build headers: :event-type header
    const headerName = ':event-type';
    const headerNameBytes = new TextEncoder().encode(headerName);
    const headerValueBytes = new TextEncoder().encode(eventType);

    // Header format: [nameLen:1][name][valueType:1=7 for string][valueLen:2][value]
    const headersLength = 1 + headerNameBytes.length + 1 + 2 + headerValueBytes.length;
    const headersBuf = new Uint8Array(headersLength);
    let offset = 0;
    headersBuf[offset++] = headerNameBytes.length;
    headersBuf.set(headerNameBytes, offset); offset += headerNameBytes.length;
    headersBuf[offset++] = 7; // string type
    headersBuf[offset++] = (headerValueBytes.length >> 8) & 0xff;
    headersBuf[offset++] = headerValueBytes.length & 0xff;
    headersBuf.set(headerValueBytes, offset);

    // Frame: [totalLen:4][headersLen:4][preludeCRC:4][headers][payload][messageCRC:4]
    const totalLength = 12 + headersLength + payloadBytes.length + 4;
    const frame = new Uint8Array(totalLength);
    const view = new DataView(frame.buffer);
    view.setUint32(0, totalLength);
    view.setUint32(4, headersLength);
    view.setUint32(8, 0); // prelude CRC (skip validation)
    frame.set(headersBuf, 12);
    frame.set(payloadBytes, 12 + headersLength);
    view.setUint32(totalLength - 4, 0); // message CRC

    return frame;
  }

  it('decodes message_start event', async () => {
    const payload = { bytes: btoa(JSON.stringify({ type: 'message_start', message: { id: 'msg_1', model: 'claude-3-sonnet', usage: { input_tokens: 10 } } })) };
    const frame = createBedrockFrame('chunk', payload);
    const events = await collectCanonical([frame], createBedrockInboundStreamTransformer());
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('message_start');
    if (events[0]?.type === 'message_start') {
      expect(events[0].id).toBe('msg_1');
      expect(events[0].model).toBe('claude-3-sonnet');
      expect(events[0].inputTokens).toBe(10);
    }
  });

  it('decodes content_block_start for text', async () => {
    const payload = { bytes: btoa(JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })) };
    const frame = createBedrockFrame('chunk', payload);
    const events = await collectCanonical([frame], createBedrockInboundStreamTransformer());
    // text block start doesn't emit a canonical event except for tool_use
    expect(events).toHaveLength(0);
  });

  it('decodes text_delta event', async () => {
    const payload = { bytes: btoa(JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hello' } })) };
    const frame = createBedrockFrame('chunk', payload);
    const events = await collectCanonical([frame], createBedrockInboundStreamTransformer());
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('text_delta');
    if (events[0]?.type === 'text_delta') {
      expect(events[0].text).toBe('Hello');
    }
  });

  it('decodes tool_use block start', async () => {
    const payload = { bytes: btoa(JSON.stringify({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu_1', name: 'search' } })) };
    const frame = createBedrockFrame('chunk', payload);
    const events = await collectCanonical([frame], createBedrockInboundStreamTransformer());
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('tool_call_start');
  });

  it('decodes message_delta (message end)', async () => {
    const payload = { bytes: btoa(JSON.stringify({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } })) };
    const frame = createBedrockFrame('chunk', payload);
    const events = await collectCanonical([frame], createBedrockInboundStreamTransformer());
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('message_end');
    if (events[0]?.type === 'message_end') {
      expect(events[0].stopReason).toBe('end_turn');
      expect(events[0].outputTokens).toBe(20);
    }
  });

  it('decodes content_block_stop for tool_use emits tool_call_end', async () => {
    // First register the block type
    const startPayload = { bytes: btoa(JSON.stringify({ type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'tu_1', name: 'search' } })) };
    const stopPayload = { bytes: btoa(JSON.stringify({ type: 'content_block_stop', index: 1 })) };
    const frames = [createBedrockFrame('chunk', startPayload), createBedrockFrame('chunk', stopPayload)];
    const combined = new Uint8Array(frames[0]!.length + frames[1]!.length);
    combined.set(frames[0]!, 0);
    combined.set(frames[1]!, frames[0]!.length);
    const events = await collectCanonical([combined], createBedrockInboundStreamTransformer());
    const endEvents = events.filter(e => e.type === 'tool_call_end');
    expect(endEvents).toHaveLength(1);
  });

  it('decodes content_block_stop for text emits content_block_end', async () => {
    const startPayload = { bytes: btoa(JSON.stringify({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })) };
    const stopPayload = { bytes: btoa(JSON.stringify({ type: 'content_block_stop', index: 0 })) };
    const frames = [createBedrockFrame('chunk', startPayload), createBedrockFrame('chunk', stopPayload)];
    const combined = new Uint8Array(frames[0]!.length + frames[1]!.length);
    combined.set(frames[0]!, 0);
    combined.set(frames[1]!, frames[0]!.length);
    const events = await collectCanonical([combined], createBedrockInboundStreamTransformer());
    const endEvents = events.filter(e => e.type === 'content_block_end');
    expect(endEvents).toHaveLength(1);
  });
});
