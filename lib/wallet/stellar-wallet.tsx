"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { connectFreighter, restoreFreighter, watchFreighter } from "./freighter";

export type WalletStatus = "unknown" | "connecting" | "connected" | "disconnected";

type StellarWallet = {
  address: string | null;
  status: WalletStatus;
  /** The reason the last connect attempt failed, for showing the user. */
  error: string | null;
  connect: () => Promise<void>;
  disconnect: () => void;
};

const Context = createContext<StellarWallet | null>(null);

// Freighter has no call to revoke a site's access, so a logout that only
// forgot the address in memory would be undone by the next reload restoring it.
// This remembers that the user chose to leave.
const LEFT_KEY = "dz_stellar_left";

const hasLeft = () => {
  try {
    return localStorage.getItem(LEFT_KEY) === "1";
  } catch {
    return false;
  }
};
const setLeft = (left: boolean) => {
  try {
    if (left) localStorage.setItem(LEFT_KEY, "1");
    else localStorage.removeItem(LEFT_KEY);
  } catch {
    // Private mode. Logging out still works, it just does not stick across reloads.
  }
};

/**
 * Holds the Freighter connection for the whole app, standing in for
 * thirdweb's provider when the build is for Stellar.
 */
export function StellarWalletProvider({ children }: Readonly<{ children: ReactNode }>) {
  const [address, setAddress] = useState<string | null>(null);
  const [status, setStatus] = useState<WalletStatus>("unknown");
  const [error, setError] = useState<string | null>(null);

  // Restore without a prompt, so a reload keeps a returning user connected.
  useEffect(() => {
    if (hasLeft()) {
      setStatus("disconnected");
      return;
    }

    let live = true;
    setStatus("connecting");
    void restoreFreighter().then((restored) => {
      if (!live) return;
      setAddress(restored);
      setStatus(restored ? "connected" : "disconnected");
    });
    return () => {
      live = false;
    };
  }, []);

  // Follow an account switch made inside the extension.
  useEffect(() => {
    if (!address) return;
    return watchFreighter((next) => {
      if (next !== address) setAddress(next);
    });
  }, [address]);

  const connect = useCallback(async () => {
    setStatus("connecting");
    setError(null);
    try {
      const next = await connectFreighter();
      setLeft(false);
      setAddress(next);
      setStatus("connected");
    } catch (e) {
      setStatus("disconnected");
      setError(e instanceof Error ? e.message : "Could not connect to Freighter");
    }
  }, []);

  const disconnect = useCallback(() => {
    setLeft(true);
    setAddress(null);
    setStatus("disconnected");
  }, []);

  const value = useMemo(
    () => ({ address, status, error, connect, disconnect }),
    [address, status, error, connect, disconnect]
  );

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useStellarWallet(): StellarWallet {
  const value = useContext(Context);
  if (!value) throw new Error("StellarWalletProvider is not mounted");
  return value;
}
