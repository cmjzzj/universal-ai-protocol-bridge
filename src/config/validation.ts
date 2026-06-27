import type { ProtocolId } from '../canonical/types.js';

const VALID_PROTOCOLS: ReadonlySet<string> = new Set<ProtocolId>([
  'anthropic', 'openai', 'gemini', 'bedrock', 'azure', 'ollama', 'cohere', 'mistral',
]);

export function isValidProtocolId(id: unknown): id is ProtocolId {
  return typeof id === 'string' && VALID_PROTOCOLS.has(id);
}

const BLOCKED_HOSTNAMES = [
  'metadata.google.internal',
  'metadata.google',
];

const PRIVATE_IP_PATTERNS = [
  /^127\./,
  /^10\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^fc00:/i,
  /^fd/i,
  /^fe80:/i,
  /^::1$/,
  /^::$/,
  /^localhost$/i,
];

export function isPrivateOrReservedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.includes(lower)) return true;
  return PRIVATE_IP_PATTERNS.some(p => p.test(lower));
}

const ALLOWED_SCHEMES = new Set(['https:', 'http:']);

export interface UrlValidationResult {
  valid: boolean;
  error?: string;
}

export function validateTargetUrl(rawUrl: string): UrlValidationResult {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { valid: false, error: 'Invalid URL format' };
  }

  if (!ALLOWED_SCHEMES.has(url.protocol)) {
    return { valid: false, error: `Unsupported URL scheme: ${url.protocol}` };
  }

  if (isPrivateOrReservedHost(url.hostname)) {
    return { valid: false, error: 'Target URL must not point to private or reserved network addresses' };
  }

  return { valid: true };
}

const MAX_UPSTREAM_ERROR_LENGTH = 512;

export function sanitizeUpstreamError(body: string): string {
  if (body.length <= MAX_UPSTREAM_ERROR_LENGTH) return body;
  return body.slice(0, MAX_UPSTREAM_ERROR_LENGTH) + '... [truncated]';
}
