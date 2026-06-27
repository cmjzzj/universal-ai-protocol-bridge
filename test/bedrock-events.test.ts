import { describe, it, expect } from 'vitest';
import { createBedrockEventStreamDecoder } from '../src/streaming/adapters/bedrock-events.js';
import type { BedrockEvent } from '../src/streaming/adapters/bedrock-events.js';

async function collectEvents(chunks: Uint8Array[], transformer: TransformStream<Uint8Array, BedrockEvent>): Promise<BedrockEvent[]> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    }
  });
  const reader = source.pipeThrough(transformer).getReader();
  const results: BedrockEvent[] = [];
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    results.push(value);
  }
  return results;
}

// Helper: build a Bedrock event-stream frame
function buildFrame(eventType: string, payload: unknown): Uint8Array {
  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));

  // Headers: :event-type as string (type 7)
  const headerName = ':event-type';
  const headerNameBytes = new TextEncoder().encode(headerName);
  const headerValueBytes = new TextEncoder().encode(eventType);

  const headersLength = 1 + headerNameBytes.length + 1 + 2 + headerValueBytes.length;
  const headersBuf = new Uint8Array(headersLength);
  let offset = 0;
  headersBuf[offset++] = headerNameBytes.length;
  headersBuf.set(headerNameBytes, offset); offset += headerNameBytes.length;
  headersBuf[offset++] = 7; // string type
  headersBuf[offset++] = (headerValueBytes.length >> 8) & 0xff;
  headersBuf[offset++] = headerValueBytes.length & 0xff;
  headersBuf.set(headerValueBytes, offset);

  const totalLength = 12 + headersLength + payloadBytes.length + 4;
  const frame = new Uint8Array(totalLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, totalLength);
  view.setUint32(4, headersLength);
  view.setUint32(8, 0); // prelude CRC
  frame.set(headersBuf, 12);
  frame.set(payloadBytes, 12 + headersLength);
  view.setUint32(totalLength - 4, 0); // message CRC

  return frame;
}

describe('createBedrockEventStreamDecoder', () => {
  it('decodes a single complete frame', async () => {
    const frame = buildFrame('chunk', { bytes: 'dGVzdA==' });
    const events = await collectEvents([frame], createBedrockEventStreamDecoder());
    expect(events).toHaveLength(1);
    expect(events[0]?.eventType).toBe('chunk');
    expect(events[0]?.payload).toEqual({ bytes: 'dGVzdA==' });
  });

  it('decodes multiple frames in one chunk', async () => {
    const frame1 = buildFrame('chunk', { data: 'first' });
    const frame2 = buildFrame('chunk', { data: 'second' });
    const combined = new Uint8Array(frame1.length + frame2.length);
    combined.set(frame1, 0);
    combined.set(frame2, frame1.length);
    const events = await collectEvents([combined], createBedrockEventStreamDecoder());
    expect(events).toHaveLength(2);
    expect((events[0]?.payload as Record<string, string>).data).toBe('first');
    expect((events[1]?.payload as Record<string, string>).data).toBe('second');
  });

  it('handles frame split across multiple chunks', async () => {
    const frame = buildFrame('chunk', { message: 'hello' });
    const mid = Math.floor(frame.length / 2);
    const chunk1 = frame.slice(0, mid);
    const chunk2 = frame.slice(mid);
    const events = await collectEvents([chunk1, chunk2], createBedrockEventStreamDecoder());
    expect(events).toHaveLength(1);
    expect(events[0]?.eventType).toBe('chunk');
    expect((events[0]?.payload as Record<string, string>).message).toBe('hello');
  });

  it('handles incomplete frame (waits for more data)', async () => {
    const frame = buildFrame('chunk', { data: 'test' });
    // Only send the first 10 bytes (less than minimum frame size for complete frame)
    const partial = frame.slice(0, 10);
    const events = await collectEvents([partial], createBedrockEventStreamDecoder());
    expect(events).toHaveLength(0);
  });

  it('skips malformed payload JSON', async () => {
    // Manually create a frame with non-JSON payload
    const headerName = ':event-type';
    const headerNameBytes = new TextEncoder().encode(headerName);
    const eventTypeBytes = new TextEncoder().encode('chunk');
    const headersLength = 1 + headerNameBytes.length + 1 + 2 + eventTypeBytes.length;
    const payloadBytes = new TextEncoder().encode('not valid json');

    const totalLength = 12 + headersLength + payloadBytes.length + 4;
    const frame = new Uint8Array(totalLength);
    const view = new DataView(frame.buffer);
    view.setUint32(0, totalLength);
    view.setUint32(4, headersLength);
    view.setUint32(8, 0);

    let offset = 12;
    frame[offset++] = headerNameBytes.length;
    frame.set(headerNameBytes, offset); offset += headerNameBytes.length;
    frame[offset++] = 7;
    frame[offset++] = (eventTypeBytes.length >> 8) & 0xff;
    frame[offset++] = eventTypeBytes.length & 0xff;
    frame.set(eventTypeBytes, offset); offset += eventTypeBytes.length;
    frame.set(payloadBytes, offset);
    view.setUint32(totalLength - 4, 0);

    const events = await collectEvents([frame], createBedrockEventStreamDecoder());
    expect(events).toHaveLength(0); // malformed payload skipped
  });

  it('reads :exception-type header as eventType', async () => {
    // Build a frame with :exception-type header
    const headerName = ':exception-type';
    const headerNameBytes = new TextEncoder().encode(headerName);
    const eventTypeBytes = new TextEncoder().encode('throttlingException');
    const payloadBytes = new TextEncoder().encode(JSON.stringify({ message: 'Too many requests' }));

    const headersLength = 1 + headerNameBytes.length + 1 + 2 + eventTypeBytes.length;
    const totalLength = 12 + headersLength + payloadBytes.length + 4;
    const frame = new Uint8Array(totalLength);
    const view = new DataView(frame.buffer);
    view.setUint32(0, totalLength);
    view.setUint32(4, headersLength);
    view.setUint32(8, 0);

    let offset = 12;
    frame[offset++] = headerNameBytes.length;
    frame.set(headerNameBytes, offset); offset += headerNameBytes.length;
    frame[offset++] = 7;
    frame[offset++] = (eventTypeBytes.length >> 8) & 0xff;
    frame[offset++] = eventTypeBytes.length & 0xff;
    frame.set(eventTypeBytes, offset); offset += eventTypeBytes.length;
    frame.set(payloadBytes, offset);
    view.setUint32(totalLength - 4, 0);

    const events = await collectEvents([frame], createBedrockEventStreamDecoder());
    expect(events).toHaveLength(1);
    expect(events[0]?.eventType).toBe('throttlingException');
  });
});
