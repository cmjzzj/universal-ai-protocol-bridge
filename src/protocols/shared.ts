import type {
  CanonicalContentPart, CanonicalTextPart, CanonicalToolCallPart,
  CanonicalToolResultPart, CanonicalStopReason,
} from '../canonical/types.js';
import type { ProtocolAuth } from '../config/types.js';

/**
 * Safely parse a JSON string, returning a fallback on failure.
 * Used across protocol adapters to parse tool call arguments.
 */
export function safeParseJSON(json: string | undefined, fallback: Record<string, unknown> = {}): Record<string, unknown> {
  try { return JSON.parse(json ?? '{}'); } catch { return fallback; }
}

/**
 * Serialize a CanonicalToolCallPart to the OpenAI-style tool_call format
 * shared by OpenAI, Cohere, and Mistral protocols.
 */
export function serializeToolCallToOpenAI(tc: CanonicalToolCallPart): { id: string; type: 'function'; function: { name: string; arguments: string } } {
  return { id: tc.id, type: 'function', function: { name: tc.name, arguments: JSON.stringify(tc.arguments) } };
}

/**
 * Extract and join all text content from canonical content parts.
 * Used by multiple serializers that flatten content into a single string.
 */
export function extractText(parts: CanonicalContentPart[]): string {
  return parts.filter((p): p is CanonicalTextPart => p.type === 'text').map(p => p.text).join('');
}

/**
 * Filter content parts by type with proper type narrowing.
 */
export function filterToolCalls(parts: CanonicalContentPart[]): CanonicalToolCallPart[] {
  return parts.filter((p): p is CanonicalToolCallPart => p.type === 'tool_call');
}

export function filterToolResults(parts: CanonicalContentPart[]): CanonicalToolResultPart[] {
  return parts.filter((p): p is CanonicalToolResultPart => p.type === 'tool_result');
}

/**
 * Create a JSON Response with Content-Type header.
 * Eliminates repeated `new Response(JSON.stringify(body), { headers: ... })`.
 */
export function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
}

/**
 * Apply standard auth headers based on ProtocolAuth type.
 * Handles bearer tokens and x-api-key patterns used across protocols.
 */
export function applyAuthHeaders(headers: Record<string, string>, auth: ProtocolAuth): void {
  if (auth.type === 'bearer') headers['Authorization'] = `Bearer ${auth.token}`;
  else if (auth.type === 'x-api-key') headers['x-api-key'] = auth.key;
}

/**
 * Serialize canonical content parts to Anthropic-style content blocks.
 * Shared by the Anthropic and Bedrock adapters.
 */
export function serializeAnthropicContentBlocks(parts: CanonicalContentPart[]): unknown[] {
  const blocks: unknown[] = [];
  for (const part of parts) {
    if (part.type === 'text') blocks.push({ type: 'text', text: part.text });
    else if (part.type === 'image') blocks.push({ type: 'image', source: { type: 'base64', media_type: part.mediaType, data: part.data } });
    else if (part.type === 'tool_call') blocks.push({ type: 'tool_use', id: part.id, name: part.name, input: part.arguments });
    else if (part.type === 'tool_result') blocks.push({ type: 'tool_result', tool_use_id: part.toolCallId, content: part.content });
  }
  return blocks;
}

/**
 * Anthropic/Bedrock stop reason mapping (upstream → canonical).
 * Shared by Anthropic and Bedrock stream transformers.
 */
export const ANTHROPIC_STOP_REASON_MAP: Record<string, CanonicalStopReason> = {
  end_turn: 'end_turn', max_tokens: 'max_tokens', tool_use: 'tool_use', stop_sequence: 'stop_sequence',
};
