import { describe, it, expect } from 'vitest';
import { createJSONLinesDecoder, formatJSONLine } from '../src/streaming/adapters/jsonlines.js';

async function collectParsed(chunks: Uint8Array[], transformer: TransformStream<Uint8Array, unknown>): Promise<unknown[]> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    }
  });
  const reader = source.pipeThrough(transformer).getReader();
  const results: unknown[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    results.push(value);
  }
  return results;
}

describe('createJSONLinesDecoder', () => {
  it('decodes complete JSON lines', async () => {
    const chunks = [
      new TextEncoder().encode('{"a":1}\n{"b":2}\n'),
    ];
    const results = await collectParsed(chunks, createJSONLinesDecoder());
    expect(results).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('handles split chunks across lines', async () => {
    const chunks = [
      new TextEncoder().encode('{"he'),
      new TextEncoder().encode('llo":"world"}\n'),
    ];
    const results = await collectParsed(chunks, createJSONLinesDecoder());
    expect(results).toEqual([{ hello: 'world' }]);
  });

  it('skips empty lines', async () => {
    const chunks = [
      new TextEncoder().encode('\n\n{"a":1}\n\n{"b":2}\n\n'),
    ];
    const results = await collectParsed(chunks, createJSONLinesDecoder());
    expect(results).toEqual([{ a: 1 }, { b: 2 }]);
  });

  it('skips malformed JSON lines', async () => {
    const chunks = [
      new TextEncoder().encode('{"valid":true}\ninvalid json\n{"also_valid":true}\n'),
    ];
    const results = await collectParsed(chunks, createJSONLinesDecoder());
    expect(results).toEqual([{ valid: true }, { also_valid: true }]);
  });

  it('flushes remaining buffer on stream end', async () => {
    const chunks = [
      new TextEncoder().encode('{"final":true}'),
    ];
    const results = await collectParsed(chunks, createJSONLinesDecoder());
    expect(results).toEqual([{ final: true }]);
  });

  it('handles flush with malformed JSON (ignores it)', async () => {
    const chunks = [
      new TextEncoder().encode('not json'),
    ];
    const results = await collectParsed(chunks, createJSONLinesDecoder());
    expect(results).toEqual([]);
  });

  it('handles multiple JSON objects split across many chunks', async () => {
    const chunks = [
      new TextEncoder().encode('{"i":'),
      new TextEncoder().encode('1}\n{"i":2}\n'),
      new TextEncoder().encode('{"i":3}\n'),
    ];
    const results = await collectParsed(chunks, createJSONLinesDecoder());
    expect(results).toEqual([{ i: 1 }, { i: 2 }, { i: 3 }]);
  });
});

describe('formatJSONLine', () => {
  it('formats data as JSON with newline', () => {
    const result = formatJSONLine({ model: 'test', done: false });
    const decoded = new TextDecoder().decode(result);
    expect(decoded).toBe('{"model":"test","done":false}\n');
  });

  it('formats nested objects', () => {
    const result = formatJSONLine({ message: { role: 'assistant', content: 'Hi' } });
    const decoded = new TextDecoder().decode(result);
    expect(JSON.parse(decoded.trim())).toEqual({ message: { role: 'assistant', content: 'Hi' } });
  });
});
