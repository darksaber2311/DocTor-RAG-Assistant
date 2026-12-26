import { useCallback, useEffect, useRef, useState } from 'react';
import { checkBackendHealth } from '../services/healthService';
import { ApiClientError, type BackendHealthSnapshot } from '../types/api';

const INITIAL_STATE: BackendHealthSnapshot = {
  state: 'connecting',
  lastCheckedAt: null,
  latencyMs: null,
  statusMessage: 'Checking backend connection…',
};

/**
 * Checks backend health once on startup and exposes a manual `retry()` callback.
 * Intentionally does NOT poll continuously to avoid unnecessary serverless invocations.
 */
export function useBackendHealth() {
  const [snapshot, setSnapshot] = useState<BackendHealthSnapshot>(INITIAL_STATE);
  const activeControllerRef = useRef<AbortController | null>(null);
  const inFlightRef = useRef(false);

  const checkHealth = useCallback(async () => {
    if (inFlightRef.current) {
      return;
    }

    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    inFlightRef.current = true;

    setSnapshot((prev) => ({
      ...prev,
      state: 'connecting',
      statusMessage: 'Checking backend connection…',
    }));

    try {
      const result = await checkBackendHealth(controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      setSnapshot({
        state: result.isHealthy ? 'connected' : 'disconnected',
        lastCheckedAt: new Date(),
        latencyMs: result.latencyMs,
        statusMessage: result.isHealthy
          ? 'Backend API is reachable.'
          : 'Backend reported an unexpected status.',
      });
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      const message =
        error instanceof ApiClientError && error.kind === 'timeout'
          ? 'Connection timed out. Please retry.'
          : 'Unable to reach the backend service.';
      setSnapshot({
        state: 'disconnected',
        lastCheckedAt: new Date(),
        latencyMs: null,
        statusMessage: message,
      });
    } finally {
      if (activeControllerRef.current === controller) {
        inFlightRef.current = false;
      }
    }
  }, []);

  useEffect(() => {
    void checkHealth();
    return () => {
      activeControllerRef.current?.abort();
      inFlightRef.current = false;
    };
  }, [checkHealth]);

  return {
    ...snapshot,
    retry: checkHealth,
  };
}
