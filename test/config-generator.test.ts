import { describe, it, expect } from 'vitest';
import { generateConfigSnippets } from '../src/ui/config-generator.js';

describe('generateConfigSnippets', () => {
  const proxyUrl = 'https://worker.example.com/proxy/test-token';

  it('generates Anthropic snippets', () => {
    const snippets = generateConfigSnippets(proxyUrl, 'anthropic');
    expect(snippets.proxyUrl).toBe(proxyUrl);
    expect(snippets.claudeCode).toContain('ANTHROPIC_BASE_URL');
    expect(snippets.claudeCode).toContain(proxyUrl);
    expect(snippets.envBlock).toContain('ANTHROPIC_BASE_URL');
    expect(snippets.envBlock).toContain('ANTHROPIC_API_KEY');
    expect(snippets.curlExample).toContain('/v1/messages');
    expect(snippets.curlExample).toContain('x-api-key');
  });

  it('generates OpenAI snippets', () => {
    const snippets = generateConfigSnippets(proxyUrl, 'openai');
    expect(snippets.openaiPython).toContain('from openai import OpenAI');
    expect(snippets.openaiPython).toContain(proxyUrl);
    expect(snippets.openaiTS).toContain("import OpenAI from 'openai'");
    expect(snippets.envBlock).toContain('OPENAI_BASE_URL');
    expect(snippets.curlExample).toContain('/v1/chat/completions');
    expect(snippets.curlExample).toContain('Authorization: Bearer');
  });

  it('generates Mistral snippets (uses OpenAI format)', () => {
    const snippets = generateConfigSnippets(proxyUrl, 'mistral');
    expect(snippets.openaiPython).toBeDefined();
    expect(snippets.openaiTS).toBeDefined();
    expect(snippets.envBlock).toContain('OPENAI_BASE_URL');
  });

  it('generates Azure snippets (uses OpenAI format)', () => {
    const snippets = generateConfigSnippets(proxyUrl, 'azure');
    expect(snippets.openaiPython).toBeDefined();
    expect(snippets.envBlock).toContain('OPENAI_BASE_URL');
  });

  it('generates Gemini snippets', () => {
    const snippets = generateConfigSnippets(proxyUrl, 'gemini');
    expect(snippets.envBlock).toContain('GEMINI_BASE_URL');
    expect(snippets.curlExample).toContain('v1beta/models/gemini-2.0-flash:generateContent');
    expect(snippets.curlExample).toContain('x-goog-api-key');
  });

  it('generates Ollama snippets', () => {
    const snippets = generateConfigSnippets(proxyUrl, 'ollama');
    expect(snippets.envBlock).toContain('OLLAMA_HOST');
    expect(snippets.curlExample).toContain('/api/chat');
    expect(snippets.curlExample).toContain('llama3.2');
  });

  it('generates generic snippets for Cohere', () => {
    const snippets = generateConfigSnippets(proxyUrl, 'cohere');
    expect(snippets.envBlock).toContain('API_BASE_URL');
    expect(snippets.curlExample).toContain(proxyUrl);
  });

  it('generates generic snippets for Bedrock', () => {
    const snippets = generateConfigSnippets(proxyUrl, 'bedrock');
    expect(snippets.envBlock).toContain('API_BASE_URL');
  });

  it('always includes proxyUrl in result', () => {
    const snippets = generateConfigSnippets(proxyUrl, 'anthropic');
    expect(snippets.proxyUrl).toBe(proxyUrl);
  });
});
