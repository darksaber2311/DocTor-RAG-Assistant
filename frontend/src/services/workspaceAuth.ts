import { API_BASE_URL, IS_API_CONFIGURED } from './config';
import {
  getWorkspaceMetadata,
  saveWorkspaceSession,
} from './storage/workspaceStorage';

export const WORKSPACE_TOKEN_HEADER = 'X-Workspace-Token';
const EXPIRY_SKEW_SECONDS = 60;
export const TOKEN_TIMEOUT_MS = 30000;

const TOKEN_ERROR_CODES = new Set([
  'WORKSPACE_TOKEN_MISSING',
  'WORKSPACE_TOKEN_INVALID',
  'WORKSPACE_TOKEN_EXPIRED',
]);

interface TokenResponsePayload {
  workspace_id?: unknown;
  workspace_token?: unknown;
  expires_at?: unknown;
}

let inflightTokenPromise: Promise<string | null> | null = null;

function isTokenFresh(expiresAt?: number | null): boolean {
  if (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt)) {
    return false;
  }
  const nowEpoch = Math.floor(Date.now() / 1000);
  return nowEpoch + EXPIRY_SKEW_SECONDS < expiresAt;
}

export function isWorkspaceTokenError(status: number, payload: unknown): boolean {
  if (status !== 401 || !payload || typeof payload !== 'object') {
    return false;
  }
  const code = (payload as { code?: unknown }).code;
  return typeof code === 'string' && TOKEN_ERROR_CODES.has(code);
}

async function fetchAndPersistNewToken(): Promise<string | null> {
  if (!IS_API_CONFIGURED) {
    return null;
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TOKEN_TIMEOUT_MS);
  try {
    const response = await fetch(`${API_BASE_URL}/api/workspace/token`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!contentType.includes('application/json')) {
      return null;
    }
    const data = (await response.json()) as TokenResponsePayload;
    if (
      typeof data.workspace_id !== 'string' ||
      !data.workspace_id ||
      typeof data.workspace_token !== 'string' ||
      !data.workspace_token ||
      typeof data.expires_at !== 'number'
    ) {
      return null;
    }

    await saveWorkspaceSession(
      data.workspace_id,
      data.workspace_token,
      data.expires_at,
    );
    return data.workspace_token;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Return the active anonymous workspace capability token, minting/renewing via
 * POST /api/workspace/token only when missing or near expiry.
 * Deduplicates concurrent callers so parallel requests share one token exchange.
 */
export async function ensureWorkspaceToken(
  options: { forceRenew?: boolean } = {},
): Promise<string | null> {
  if (!options.forceRenew) {
    try {
      const meta = await getWorkspaceMetadata();
      if (meta?.workspaceToken && isTokenFresh(meta.workspaceTokenExpiresAt)) {
        return meta.workspaceToken;
      }
    } catch {
      // Fall through to minting attempt.
    }
  }

  if (inflightTokenPromise) {
    return inflightTokenPromise;
  }

  inflightTokenPromise = fetchAndPersistNewToken().finally(() => {
    inflightTokenPromise = null;
  });
  return inflightTokenPromise;
}

export async function getWorkspaceAuthHeaders(
  options: { forceRenew?: boolean } = {},
): Promise<Record<string, string>> {
  const token = await ensureWorkspaceToken(options);
  if (!token) {
    return {};
  }
  return { [WORKSPACE_TOKEN_HEADER]: token };
}
