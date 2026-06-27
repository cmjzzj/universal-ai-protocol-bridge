import { describe, it, expect } from 'vitest';
import { azureAdapter } from '../src/protocols/azure/index.js';
import type { CanonicalRequest } from '../src/canonical/types.js';
import type { ProxyConfig } from '../src/config/types.js';

const azureConfig: ProxyConfig = {
  version: 1,
  sourceProtocol: 'openai',
  targetProtocol: 'azure',
  targetBaseUrl: 'https://my-resource.openai.azure.com',
  auth: { type: 'azure', apiKey: 'test-azure-key', apiVersion: '2024-10-21' },
};

describe('azureAdapter', () => {
  it('has correct id', () => {
    expect(azureAdapter.id).toBe('azure');
  });

  it('detects paths with /openai/deployments/', () => {
    const req = new Request('http://localhost/openai/deployments/gpt-4/chat/completions', { method: 'POST' });
    expect(azureAdapter.detect(req, '/openai/deployments/gpt-4/chat/completions')).toBe(true);
  });

  it('does not detect standard OpenAI paths', () => {
    const req = new Request('http://localhost/v1/chat/completions', { method: 'POST' });
    expect(azureAdapter.detect(req, '/v1/chat/completions')).toBe(false);
  });
});

describe('azureAdapter.serializeRequest', () => {
  it('formats URL with Azure endpoint structure', async () => {
    const canonical: CanonicalRequest = {
      model: 'gpt-4o',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'Hello' }] }],
      stream: false,
    };
    const result = await azureAdapter.serializeRequest(canonical, azureConfig);
    expect(result.url).toBe('https://my-resource.openai.azure.com/openai/deployments/gpt-4o/chat/completions?api-version=2024-10-21');
  });

  it('uses api-key header instead of Authorization', async () => {
    const canonical: CanonicalRequest = {
      model: 'gpt-4o',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'test' }] }],
      stream: false,
    };
    const result = await azureAdapter.serializeRequest(canonical, azureConfig);
    expect(result.headers['api-key']).toBe('test-azure-key');
    expect(result.headers['Authorization']).toBeUndefined();
  });

  it('removes model from body (it is in URL)', async () => {
    const canonical: CanonicalRequest = {
      model: 'gpt-4o',
      messages: [{ role: 'user', content: [{ type: 'text', text: 'test' }] }],
      stream: false,
    };
    const result = await azureAdapter.serializeRequest(canonical, azureConfig);
    const body = result.body as Record<string, unknown>;
    expect(body['model']).toBeUndefined();
  });

  it('defaults api-version to 2024-10-21 for non-azure auth', async () => {
    const config: ProxyConfig = {
      ...azureConfig,
      auth: { type: 'bearer', token: 'test' },
    };
    const canonical: CanonicalRequest = {
      model: 'gpt-4o',
      messages: [],
      stream: false,
    };
    const result = await azureAdapter.serializeRequest(canonical, config);
    expect(result.url).toContain('api-version=2024-10-21');
  });
});
