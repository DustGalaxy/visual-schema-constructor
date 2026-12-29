import { useCallback, useEffect, useState } from 'react';
import type { EphemeralWpCredentials, WpPushMode } from '../domain/localProject';

export type { EphemeralWpCredentials, WpPushMode };

export const WP_CREDENTIAL_TTL_MS = 15 * 60 * 1000;

export interface EphemeralWpSessionState {
  credentials: EphemeralWpCredentials | null;
  expiresAt: number | null;
}

/**
 * Holds WordPress push credentials strictly in React memory for up to 15 minutes.
 * Never persists to localStorage, sessionStorage, cookies, or exported project files.
 */
export function useEphemeralWpSession() {
  const [state, setState] = useState<EphemeralWpSessionState>({
    credentials: null,
    expiresAt: null,
  });
  const [now, setNow] = useState(() => Date.now());

  const clearSession = useCallback(() => {
    setState({ credentials: null, expiresAt: null });
  }, []);

  const setSessionCredentials = useCallback((credentials: EphemeralWpCredentials) => {
    const ts = Date.now();
    setNow(ts);
    setState({
      credentials,
      expiresAt: ts + WP_CREDENTIAL_TTL_MS,
    });
  }, []);

  useEffect(() => {
    if (state.expiresAt === null) return;
    const interval = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (state.expiresAt !== null && current >= state.expiresAt) {
        setState({ credentials: null, expiresAt: null });
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [state.expiresAt]);

  const remainingMs = state.expiresAt !== null ? Math.max(0, state.expiresAt - now) : 0;
  const remainingSeconds = Math.ceil(remainingMs / 1000);
  const isActive = state.credentials !== null && remainingMs > 0;

  const assertNotExpired = useCallback((): EphemeralWpCredentials | null => {
    if (!state.credentials || state.expiresAt === null) return null;
    if (Date.now() >= state.expiresAt) {
      setState({ credentials: null, expiresAt: null });
      return null;
    }
    return state.credentials;
  }, [state.credentials, state.expiresAt]);

  return {
    credentials: isActive ? state.credentials : null,
    expiresAt: isActive ? state.expiresAt : null,
    remainingSeconds,
    isActive,
    setSessionCredentials,
    clearSession,
    assertNotExpired,
  };
}
