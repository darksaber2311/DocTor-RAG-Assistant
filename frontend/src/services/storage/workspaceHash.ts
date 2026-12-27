import type { IngestedChunk } from '../../types/api';
import type { StoredChunk } from '../../types/storage';

/**
 * Convert a StoredChunk back into the exact ChunkRecord shape expected by
 * FastAPI POST /api/retrieve without expanding compact base64 vectors.
 */
export function toRetrieveChunkRecord(chunk: StoredChunk): IngestedChunk {
  const record: IngestedChunk = {
    id: chunk.id,
    text: chunk.text,
    metadata: chunk.metadata,
  };

  if (chunk.encoding === 'json_float') {
    if (chunk.embedding !== undefined) {
      record.embedding = chunk.embedding;
    }
  } else if (chunk.embedding_b64 !== undefined) {
    record.embedding_b64 = chunk.embedding_b64;
  }

  return record;
}

/**
 * Produce compact, key-sorted JSON matching Python's
 * `json.dumps(obj, sort_keys=True, separators=(",", ":"))`.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`).join(',')}}`;
}

/**
 * Compute a deterministic 16-hex-character SHA-256 workspace hash matching
 * `poc/ingestion/pipeline.py::_compute_workspace_hash` semantics.
 * Returns null when the workspace has no chunks.
 */
export async function computeWorkspaceHash(
  chunks: IngestedChunk[],
): Promise<string | null> {
  if (chunks.length === 0) {
    return null;
  }

  // Sort by chunk ID so hash is invariant to storage retrieval order.
  const ordered = [...chunks].sort((a, b) => a.id.localeCompare(b.id));
  const encoded = new TextEncoder().encode(canonicalJson(ordered));

  if (typeof globalThis.crypto?.subtle?.digest !== 'function') {
    throw new Error('Web Crypto API (crypto.subtle.digest) is unavailable in this environment.');
  }

  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex.slice(0, 16);
}
