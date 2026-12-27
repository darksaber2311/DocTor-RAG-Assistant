/**
 * Centralized runtime environment configuration.
 * API base URL is always resolved here — never hardcoded in React components.
 */

const DEFAULT_DEV_API_URL = 'http://127.0.0.1:8000';
export const DEFAULT_TIMEOUT_MS = 30000;

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

const configuredUrl = import.meta.env.VITE_API_BASE_URL;

export const API_BASE_URL: string = configuredUrl
  ? normalizeBaseUrl(configuredUrl)
  : import.meta.env.DEV
    ? DEFAULT_DEV_API_URL
    : '';

const parsedTimeout = Number(import.meta.env.VITE_API_TIMEOUT_MS);
export const API_TIMEOUT_MS: number =
  Number.isFinite(parsedTimeout) && parsedTimeout > 0 ? parsedTimeout : DEFAULT_TIMEOUT_MS;

export const IS_API_CONFIGURED: boolean = API_BASE_URL.length > 0;
