import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleProxyRequest } from '../src/proxy/handler.js';
import type { ProxyConfig } from '../src/config/types.js';

// Register all adapters (required for handler)
import { registerAdapter } from '../src/protocols/registry.js';
import { anthropicAdapter } from '../src/protocols/anthropic/index.js';
import { openAIAdapter } from '../src/protocols/openai/index.js';
import { geminiAdapter } from '../src/protocols/gemini/index.js';
import { bedrockAdapter } from '../src/protocols/bedrock/index.js';
import { azureAdapter } from '../src/protocols/azure/index.js';
import { ollamaAdapter } from '../src/protocols/ollama/index.js';
import { cohereAdapter } from '../src/protocols/cohere/index.js';
import { mistralAdapter } from '../src/protocols/mistral/index.js';

registerAdapter(anthropicAdapter);
registerAdapter(openAIAdapter);
registerAdapter(geminiAdapter);
registerAdapter(bedrockAdapter);
registerAdapter(azureAdapter);
registerAdapter(ollamaAdapter);
registerAdapter(cohereAdapter);
registerAdapter(mistralAdapter);

const openAIConfig: ProxyConfig = {
  version: 1,
  sourceProtocol: 'anthropic',
  targetProtocol: 'openai',
  targetBaseUrl: 'https://api.openai.com/v1',
  auth: { type: 'bearer', token: 'sk-test' },
};

describe('handleProxyRequest', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('returns error for invalid JSON body', async () => {
    const request = new Request('http://localhost/proxy/token/v1/chat/completions', {
      method: 'POST',
      body: 'not json',
      headers: { 'Content-Type': 'application/json' },
    });
    const response = await handleProxyRequest(request, openAIConfig, '/v1/chat/completions');
    expect(response.status).toBe(400);
    const body = await response.json() as Record<string, unknown>;
    expect(body['error_code']).toBe('INVALID_JSON');
  });

  it('throws RETRY_EXHAUSTED for upstream 429 rate limit after retries', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response('Rate limited', {
      status: 429,
      headers: { 'Retry-After': '0' },
    }));
    vi.stubGlobal('fetch', mockFetch);

    const request = new Request('http://localhost/proxy/token/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 100,
        messages: [{ role: 'user', content: 'Hi' }],
        stream: false,
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    await expect(handleProxyRequest(request, openAIConfig, '/v1/messages'))
      .rejects.toThrow('retry attempts exhausted');
  }, 15000);

  it('returns UPSTREAM_ERROR for non-retryable 4xx errors', async () => {
    const mockFetch = vi.fn().mockResolvedValue(new Response('Unauthorized', { status: 401 }));
    vi.stubGlobal('fetch', mockFetch);

    const request = new Request('http://localhost/proxy/token/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 100,
        messages: [{ role: 'user', content: 'Hi' }],
        stream: false,
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const response = await handleProxyRequest(request, openAIConfig, '/v1/messages');
    expect(response.status).toBe(502);
    const body = await response.json() as Record<string, unknown>;
    expect(body['error_code']).toBe('UPSTREAM_ERROR');
  });

  it('translates Anthropic request to OpenAI and returns non-streaming response', async () => {
    const mockResponse = {
      id: 'chatcmpl-123',
      object: 'chat.completion',
      created: 1234567890,
      model: 'gpt-4o-mini',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Hello!' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    };
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(mockResponse), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', mockFetch);

    const request = new Request('http://localhost/proxy/token/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 100,
        messages: [{ role: 'user', content: 'Hi' }],
        stream: false,
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const response = await handleProxyRequest(request, openAIConfig, '/v1/messages');
    expect(response.status).toBe(200);

    // Verify fetch was called with the OpenAI endpoint
    expect(mockFetch).toHaveBeenCalled();
    const fetchCall = mockFetch.mock.calls[0]!;
    expect(fetchCall[0]).toContain('api.openai.com');
  });

  it('applies model mapping', async () => {
    const config: ProxyConfig = {
      ...openAIConfig,
      modelMap: { 'claude-sonnet-4-6': 'gpt-4-turbo' },
    };
    const mockResponse = {
      id: 'x', object: 'chat.completion', created: 0, model: 'gpt-4-turbo',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    };
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(mockResponse), { status: 200 }));
    vi.stubGlobal('fetch', mockFetch);

    const request = new Request('http://localhost/proxy/token/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 100,
        messages: [{ role: 'user', content: 'Hi' }],
        stream: false,
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    await handleProxyRequest(request, config, '/v1/messages');

    const fetchBody = JSON.parse(mockFetch.mock.calls[0]![1].body as string) as Record<string, unknown>;
    expect(fetchBody['model']).toBe('gpt-4-turbo');
  });

  it('applies force model', async () => {
    const config: ProxyConfig = {
      ...openAIConfig,
      forceModel: 'forced-model',
    };
    const mockResponse = {
      id: 'x', object: 'chat.completion', created: 0, model: 'forced-model',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    };
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(mockResponse), { status: 200 }));
    vi.stubGlobal('fetch', mockFetch);

    const request = new Request('http://localhost/proxy/token/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 100,
        messages: [{ role: 'user', content: 'Hi' }],
        stream: false,
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    await handleProxyRequest(request, config, '/v1/messages');

    const fetchBody = JSON.parse(mockFetch.mock.calls[0]![1].body as string) as Record<string, unknown>;
    expect(fetchBody['model']).toBe('forced-model');
  });

  it('handles streaming response', async () => {
    const sseData = [
      `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'gpt-4o', choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] })}\n\n`,
      `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'gpt-4o', choices: [{ index: 0, delta: { content: 'Hello' }, finish_reason: null }] })}\n\n`,
      `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', model: 'gpt-4o', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 1 } })}\n\n`,
      'data: [DONE]\n\n',
    ].join('');

    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(sseData));
        controller.close();
      },
    });

    const mockFetch = vi.fn().mockResolvedValue(new Response(stream, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    }));
    vi.stubGlobal('fetch', mockFetch);

    const request = new Request('http://localhost/proxy/token/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 100,
        messages: [{ role: 'user', content: 'Hi' }],
        stream: true,
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    const response = await handleProxyRequest(request, openAIConfig, '/v1/messages');
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/event-stream');
    expect(response.body).not.toBeNull();
  });

  it('uses key rotation when keys array is provided', async () => {
    const config: ProxyConfig = {
      ...openAIConfig,
      auth: { type: 'bearer', token: 'sk-primary', keys: ['sk-key1', 'sk-key2', 'sk-key3'] },
    };
    const mockResponse = {
      id: 'x', object: 'chat.completion', created: 0, model: 'gpt-4o',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Hi' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
    };
    const mockFetch = vi.fn().mockResolvedValue(new Response(JSON.stringify(mockResponse), { status: 200 }));
    vi.stubGlobal('fetch', mockFetch);

    const request = new Request('http://localhost/proxy/token/v1/messages', {
      method: 'POST',
      body: JSON.stringify({
        model: 'claude-sonnet-4-6',
        max_tokens: 100,
        messages: [{ role: 'user', content: 'Hi' }],
        stream: false,
      }),
      headers: { 'Content-Type': 'application/json' },
    });
    await handleProxyRequest(request, config, '/v1/messages');

    // Verify it used one of the keys
    const authHeader = mockFetch.mock.calls[0]![1].headers['Authorization'] as string;
    expect(['Bearer sk-key1', 'Bearer sk-key2', 'Bearer sk-key3']).toContain(authHeader);
  });
});
