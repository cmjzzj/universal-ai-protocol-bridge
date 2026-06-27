import { describe, it, expect } from 'vitest';
import { registerAdapter, getAdapter, detectProtocol } from '../src/protocols/registry.js';
import type { ProtocolAdapter } from '../src/protocols/registry.js';

// Import and register all adapters (like index.ts does)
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

describe('registerAdapter / getAdapter', () => {
  it('retrieves a registered adapter by id', () => {
    const adapter = getAdapter('openai');
    expect(adapter.id).toBe('openai');
  });

  it('throws for unregistered protocol', () => {
    expect(() => getAdapter('nonexistent' as any)).toThrow('No adapter registered for protocol: nonexistent');
  });

  it('can retrieve all registered adapters', () => {
    const ids = ['anthropic', 'openai', 'gemini', 'bedrock', 'azure', 'ollama', 'cohere', 'mistral'] as const;
    for (const id of ids) {
      expect(getAdapter(id).id).toBe(id);
    }
  });
});

describe('detectProtocol', () => {
  it('detects Bedrock via AWS4-HMAC-SHA256 auth', () => {
    const req = new Request('http://localhost/model/test/invoke', {
      method: 'POST',
      headers: { Authorization: 'AWS4-HMAC-SHA256 Credential=AKIA...' },
    });
    expect(detectProtocol(req)).toBe('bedrock');
  });

  it('detects Gemini via path pattern', () => {
    const req = new Request('http://localhost/v1beta/models/gemini-2.0-flash:generateContent', {
      method: 'POST',
      headers: { 'x-goog-api-key': 'test' },
    });
    expect(detectProtocol(req)).toBe('gemini');
  });

  it('detects Azure via /openai/deployments/ path', () => {
    const req = new Request('http://localhost/openai/deployments/gpt-4/chat/completions', {
      method: 'POST',
      headers: { 'api-key': 'test' },
    });
    expect(detectProtocol(req)).toBe('azure');
  });

  it('detects Anthropic via x-api-key header', () => {
    const req = new Request('http://localhost/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': 'sk-ant-test' },
    });
    expect(detectProtocol(req)).toBe('anthropic');
  });

  it('detects Ollama via /api/chat without auth', () => {
    const req = new Request('http://localhost/api/chat', {
      method: 'POST',
    });
    expect(detectProtocol(req)).toBe('ollama');
  });

  it('detects Cohere via /v2/chat path', () => {
    const req = new Request('http://localhost/v2/chat', {
      method: 'POST',
      headers: { Authorization: 'Bearer test' },
    });
    expect(detectProtocol(req)).toBe('cohere');
  });

  it('detects OpenAI via /v1/chat/completions as fallback', () => {
    const req = new Request('http://localhost/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: 'Bearer sk-test' },
    });
    expect(detectProtocol(req)).toBe('openai');
  });

  it('returns null for unknown paths/headers', () => {
    const req = new Request('http://localhost/unknown/path', {
      method: 'POST',
    });
    expect(detectProtocol(req)).toBeNull();
  });
});
