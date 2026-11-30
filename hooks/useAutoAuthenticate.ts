"use client";

import { useEffect, useCallback, useState, useRef } from "react";
import { useActiveAccount } from "@/lib/wallet/react";
import {
  endSession,
  fetchSessionProfile,
  hasSessionFor,
  readSessionHint,
} from "@/lib/session";

interface AuthState {
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;
}

interface LoginResponse {
  success: boolean;
  data?: {
    user: {
      username: string;
      fullName?: string;
      role?: string;
    };
  };
  error?: string;
}

// Global event name for auth completion
const AUTH_COMPLETED_EVENT = "auth:completed";

// Bounds every step of performAuth. Without it a stalled fetch or a stuck
// wallet SDK call left the UI on "Signing you in..." with nothing to time out,
// since the 15s timer in the sign-in card only ever repainted the screen.
const AUTH_STEP_TIMEOUT_MS = 15_000;

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => reject(new Error(`${label} timed out`)), ms);
    promise.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        globalThis.clearTimeout(timer);
        reject(error);
      }
    );
  });
}

// Providers mounts exactly one AutoAuthenticate, deliberately: two instances
// would each hold their own in-progress flag and both prompt the wallet to
// sign. Anything else that needs to know whether sign-in is stuck, such as
// the sign-in card, cannot call the hook a second time to find out, so the
// one instance publishes its state here instead.
const AUTH_STATE_EVENT = "auth:state";
let sharedAuthState: AuthState = {
  isAuthenticated: false,
  isLoading: false,
  error: null,
};
let sharedRetry: (() => void) | null = null;

export const isAuthInFlight = () => sharedAuthState.isLoading;

const publishAuthState = (state: AuthState, retry: () => void) => {
  sharedAuthState = state;
  sharedRetry = retry;
  globalThis.dispatchEvent(new CustomEvent(AUTH_STATE_EVENT));
};

export function clearAuthStorage() {
  // Clears the session cookie server-side; nothing sensitive is held locally.
  void endSession();

  try {
    localStorage.removeItem("accountType");

    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k) continue;
      if (k.startsWith("authCheck:")) keys.push(k);
    }

    for (const k of keys) {
      localStorage.removeItem(k);
    }
  } catch {
    // ignore
  }
}

/**
 * Hook to automatically authenticate user when wallet connects
 * 
 * Flow:
 * 1. Detect wallet connection
 * 2. Check if valid token exists
 * 3. If no valid token, trigger auth flow:
 *    - Get auth message from backend
 *    - Sign message with wallet
 *    - Login with signature
 *    - Save token to localStorage
 *    - Dispatch global event for other hooks to retry
 */
export function useAutoAuthenticate() {
  const account = useActiveAccount();
  const [authState, setAuthState] = useState<AuthState>({
    isAuthenticated: false,
    isLoading: false,
    error: null,
  });
  
  // Addresses whose sign-in failed, so a rejected signature is not re-prompted
  // in a loop. Success is deliberately not recorded here: the session hint
  // already stops a signed-in address from signing again, and latching on
  // success meant a disconnect followed by a reconnect was refused outright,
  // because this hook lives at the root and its refs outlive the connection.
  const attemptedRef = useRef<Set<string>>(new Set());
  // Track if auth is currently in progress to prevent duplicates
  const inProgressRef = useRef(false);

  /**
   * Get auth message from backend
   */
  const getAuthMessage = useCallback(async (address: string): Promise<string | null> => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), AUTH_STEP_TIMEOUT_MS);

    try {
      const response = await fetch(`/api/auth/message/${address}`, {
        credentials: "include",
        signal: controller.signal,
      });
      const data = await response.json();

      if (data.success && data.data?.message) {
        return data.data.message;
      }
      return null;
    } catch (error) {
      console.error("[useAutoAuthenticate] Failed to get auth message:", error);
      return null;
    } finally {
      globalThis.clearTimeout(timer);
    }
  }, []);

  /**
   * Sign message with connected wallet
   */
  const signMessage = useCallback(async (message: string): Promise<string | null> => {
    if (!account) return null;

    try {
      // thirdweb's call has no AbortController of its own, so a stall is
      // capped by racing it rather than cancelling it; the SDK call itself
      // may still resolve later, unobserved.
      const signature = await withTimeout(
        account.signMessage({ message }),
        AUTH_STEP_TIMEOUT_MS,
        "signMessage"
      );
      return signature;
    } catch (error) {
      console.error("[useAutoAuthenticate] Failed to sign message:", error);

      // A declined signature is a choice, not a fault, and asking the wallet
      // again immediately is the wrong response to it. Anything else, a
      // network hiccup or the wallet not being ready, is worth saying plainly:
      // it used to fail silently here, which left the caller with no signature
      // and no explanation, so a retry had nothing to go on.
      const rejected = error instanceof Error && error.message?.includes("rejected");
      setAuthState((prev) => ({
        ...prev,
        error: rejected
          ? "Signature rejected. Please sign the message to continue."
          : "Could not get a signature from your wallet. Please try again.",
      }));
      return null;
    }
  }, [account]);

  /**
   * Login with signature
   */
  const login = useCallback(async (
    address: string,
    signature: string
  ): Promise<LoginResponse | null> => {
    const controller = new AbortController();
    const timer = globalThis.setTimeout(() => controller.abort(), AUTH_STEP_TIMEOUT_MS);

    try {
      // Signature only. The server rebuilds the message from the challenge it
      // issued, so there is nothing here worth forging.
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // The response sets an httpOnly session cookie; nothing is returned
        // for the client to store.
        credentials: "include",
        body: JSON.stringify({
          walletAddress: address,
          signature,
        }),
        signal: controller.signal,
      });

      const data: LoginResponse = await response.json();
      return data;
    } catch (error) {
      console.error("[useAutoAuthenticate] Login failed:", error);
      return null;
    } finally {
      globalThis.clearTimeout(timer);
    }
  }, []);

  /**
   * Main authentication flow
   */
  const performAuth = useCallback(async (address: string) => {
    // Prevent duplicate auth attempts
    if (inProgressRef.current) return;
    if (attemptedRef.current.has(address)) return;
    
    inProgressRef.current = true;
    setAuthState(prev => ({ ...prev, isLoading: true, error: null }));
    
    try {
      // 1. Get auth message
      const message = await getAuthMessage(address);
      if (!message) {
        attemptedRef.current.add(address);
        setAuthState({
          isAuthenticated: false,
          isLoading: false,
          error: "Failed to get authentication message",
        });
        return;
      }

      // 2. Sign message
      const signature = await signMessage(message);
      if (!signature) {
        attemptedRef.current.add(address);
        setAuthState(prev => ({
          ...prev,
          isLoading: false,
          // Don't set error here if user rejected - signMessage handles that
        }));
        return;
      }

      // 3. Login
      const loginResult = await login(address, signature);
      if (!loginResult?.success) {
        attemptedRef.current.add(address);
        setAuthState({
          isAuthenticated: false,
          isLoading: false,
          error: loginResult?.error || "Login failed",
        });
        return;
      }

      setAuthState({
        isAuthenticated: true,
        isLoading: false,
        error: null,
      });
      
      // 5. Dispatch global event so other hooks can retry
      globalThis.dispatchEvent(new CustomEvent(AUTH_COMPLETED_EVENT));
      
      console.log("[useAutoAuthenticate] Authentication successful");
    } catch (error) {
      console.error("[useAutoAuthenticate] Auth flow error:", error);
      attemptedRef.current.add(address);
      setAuthState({
        isAuthenticated: false,
        isLoading: false,
        error: "Authentication failed",
      });
    } finally {
      inProgressRef.current = false;
    }
  }, [getAuthMessage, signMessage, login]);

  /**
   * Clear auth state and retry
   */
  const retry = useCallback(() => {
    if (account?.address) {
      attemptedRef.current.delete(account.address);
      performAuth(account.address);
    }
  }, [account?.address, performAuth]);

  /**
   * Effect: Monitor wallet connection and trigger auth when needed
   */
  useEffect(() => {
    const address = account?.address;
    
    if (!address) {
      // Disconnecting forgets the failures too, so reconnecting is a fresh
      // start rather than something a latch from the last connection refuses.
      attemptedRef.current.clear();
      setAuthState({
        isAuthenticated: false,
        isLoading: false,
        error: null,
      });
      return;
    }

    // The session cookie is httpOnly, so this reads the non-secret hint the
    // backend sets alongside it. Believing it costs no round trip, which is the
    // whole point, but it is checked behind rather than taken on trust: the two
    // cookies can disagree, and a hint that outlives its session would otherwise
    // leave this convinced it is signed in while every request is refused.
    if (hasSessionFor(address)) {
      setAuthState({ isAuthenticated: true, isLoading: false, error: null });

      // A session that was already here is still news to whoever is waiting to
      // route on one. Only performAuth used to announce this, so a returning
      // user skipped the announcement and left the redirect waiting forever.
      globalThis.dispatchEvent(new CustomEvent(AUTH_COMPLETED_EVENT));

      let live = true;
      void fetchSessionProfile().then((profile) => {
        // `fetchSessionProfile` clears the hint on a 401, so by here the state
        // is already corrected and signing in is the right next move.
        if (!live || profile || hasSessionFor(address)) return;

        setAuthState({ isAuthenticated: false, isLoading: false, error: null });
        void performAuth(address);
      });

      return () => {
        live = false;
      };
    }

    // No session for this wallet, so sign in
    performAuth(address);
  }, [account?.address, performAuth]);

  /**
   * Sign in again when a session lapses under a wallet that stayed connected.
   *
   * The effect above keys on the address, and the address does not change when
   * a session expires, so nothing re-ran and reloading the page was the only
   * way back in. The hint cookie carries its own expiry, so this waits for that
   * moment rather than polling, and re-checks on focus as well since a device
   * that slept through the timer would otherwise never notice.
   */
  useEffect(() => {
    const address = account?.address;
    if (!address) return;

    let timer: ReturnType<typeof globalThis.setTimeout> | undefined;

    const schedule = () => {
      globalThis.clearTimeout(timer);
      const hint = readSessionHint();

      // A second past the expiry, so the cookie has genuinely gone by the time
      // this looks. setTimeout overflows past a 32 bit delay and fires at once.
      const wait = hint
        ? Math.min(Math.max(hint.expiresAt - Date.now() + 1000, 1000), 0x7fffffff)
        : 60_000;

      timer = globalThis.setTimeout(revalidate, wait);
    };

    const revalidate = () => {
      // Never raise a signing prompt at a tab nobody is looking at. Becoming
      // visible fires this again.
      if (document.visibilityState !== "visible") return;
      if (inProgressRef.current) return;

      if (hasSessionFor(address)) {
        schedule();
        return;
      }

      // A failure from the previous session would otherwise refuse this one.
      attemptedRef.current.delete(address);
      void performAuth(address);
    };

    schedule();
    globalThis.addEventListener("focus", revalidate);
    document.addEventListener("visibilitychange", revalidate);

    return () => {
      globalThis.clearTimeout(timer);
      globalThis.removeEventListener("focus", revalidate);
      document.removeEventListener("visibilitychange", revalidate);
    };
  }, [account?.address, performAuth]);

  // Published on every change so a component that is not this hook's single
  // instance, such as the sign-in card, can see whether it is genuinely stuck
  // and offer a real retry rather than a spinner with nothing behind it.
  useEffect(() => {
    publishAuthState(authState, retry);
  }, [authState, retry]);

  return {
    ...authState,
    retry,
  };
}

/**
 * Read-only view of the single AutoAuthenticate instance's state, for
 * anywhere that needs to know whether sign-in is stuck without mounting a
 * second copy of the hook and double-prompting the wallet.
 */
export function useSharedAuthState() {
  const [state, setState] = useState(sharedAuthState);

  useEffect(() => {
    const onUpdate = () => setState(sharedAuthState);
    onUpdate();
    globalThis.addEventListener(AUTH_STATE_EVENT, onUpdate);
    return () => globalThis.removeEventListener(AUTH_STATE_EVENT, onUpdate);
  }, []);

  return state;
}

/**
 * Retries the one AutoAuthenticate instance's flow for whichever address it
 * is currently watching. A no-op before that instance has mounted or once the
 * wallet has disconnected, both of which mean there is nothing to retry.
 */
export function retryAutoAuthenticate() {
  sharedRetry?.();
}

/**
 * Hook to listen for authentication completion events
 * Use this to trigger retries in data-fetching hooks
 */
export function useAuthCompleted(callback: () => void) {
  useEffect(() => {
    const handleAuthCompleted = () => {
      callback();
    };
    
    globalThis.addEventListener(AUTH_COMPLETED_EVENT, handleAuthCompleted);
    return () => {
      globalThis.removeEventListener(AUTH_COMPLETED_EVENT, handleAuthCompleted);
    };
  }, [callback]);
}

export default useAutoAuthenticate;
