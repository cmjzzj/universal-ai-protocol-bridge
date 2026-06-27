import { describe, it, expect } from 'vitest';
import { mistralAdapter } from '../src/protocols/mistral/index.js';
import type { CanonicalRequest } from '../src/canonical/types.js';
import type { ProxyConfig } from '../src/config/types.js';

const mistralConfig: ProxyConfig = {
  version: 1,
  sourceProtocol: 'openai',
  targetProtocol: 'mistral',
  targetBaseUrl: 'https://api.mistral.ai/v1',
  auth: { type: 'bearer', token: 'test-mistral-key' },
};

describe('mistralAdapter', () => {
  it('has correct id', () => {
    expect(mistralAdapter.id).toBe('mistral');
  });

  it('detect always returns false (never auto-detected)', () => {
    const req = new Request('http://localhost/v1/chat/completions', { method: 'POST' });
    expect(mistralAdapter.detect(req, '/v1/chat/completions')).toBe(false);
  });
});

describe('mistralAdapter.serializeRequest', () => {
  it('serializes request using OpenAI format', async () => {
    const canonical: CanonicalRequest = {
      model: 'mistral-large-latest',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
      stream: false,
    };
    const result = await mistralAdapter.serializeRequest(canonical, mistralConfig);
    expect(result.url).toBe('https://api.mistral.ai/v1/chat/completions');
    expect(result.headers['Authorization']).toBe('Bearer test-mistral-key');
    const body = result.body as Record<string, unknown>;
    expect(body['model']).toBe('mistral-large-latest');
    const msgs = body['messages'] as Array<Record<string, unknown>>;
    expect(msgs).toHaveLength(1);
    expect(msgs[0]?.['role']).toBe('user');
  });

  it('preserves all canonical fields in OpenAI format', async () => {
    const canonical: CanonicalRequest = {
      model: 'mistral-medium',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'test' }] }],
      systemPrompt: 'Be helpful',
      maxTokens: 500,
      temperature: 0.7,
      stream: true,
    };
    const result = await mistralAdapter.serializeRequest(canonical, mistralConfig);
    const body = result.body as Record<string, unknown>;
    expect(body['max_tokens']).toBe(500);
    expect(body['temperature']).toBe(0.7);
    expect(body['stream']).toBe(true);
  });
});

describe('mistralAdapter.parseRequest', () => {
  it('parses OpenAI-format request bodies', async () => {
    const body = {
      model: 'mistral-large-latest',
      messages: [
        { role: 'system', content: 'You are helpful' },
        { role: 'user', content: 'Hi' },
      ],
      max_tokens: 1000,
    };
    const result = await mistralAdapter.parseRequest(body, new Headers(), '/v1/chat/completions');
    expect(result.model).toBe('mistral-large-latest');
    expect(result.systemPrompt).toBe('You are helpful');
    expect(result.messages).toHaveLength(1);
    expect(result.maxTokens).toBe(1000);
  });
});

describe('mistralAdapter.parseResponse', () => {
  it('parses OpenAI-format responses', async () => {
    const body = {
      id: 'cmpl-123',
      object: 'chat.completion',
      created: 1234567890,
      model: 'mistral-large-latest',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Hello!' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    };
    const result = await mistralAdapter.parseResponse(body, 200);
    expect(result.content[0]).toEqual({ type: 'text', text: 'Hello!' });
    expect(result.stopReason).toBe('end_turn');
    expect(result.usage.inputTokens).toBe(10);
  });
});
