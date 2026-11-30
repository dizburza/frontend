"use client";

import { useMemo } from "react";
import {
  useActiveAccount as useThirdwebAccount,
  useActiveWallet as useThirdwebWallet,
  useActiveWalletConnectionStatus as useThirdwebStatus,
  useDisconnect as useThirdwebDisconnect,
} from "thirdweb/react";
import { CHAIN_KIND } from "./chain";
import { signMessageWithFreighter } from "./freighter";
import { useStellarWallet, type WalletStatus } from "./stellar-wallet";

/**
 * The same hooks the app already uses, answering for whichever chain this build
 * is for. Call sites keep their names and change only where they import from.
 *
 * Each is chosen once, at module load, from a build-time constant, so a
 * component always calls the same hook and the rules of hooks hold.
 *
 * Only what the call sites use is promised: an address, and signing a message.
 * Anything needing the rest of thirdweb's account, such as typed data for
 * CashLink, imports from thirdweb directly and is evm only.
 */
export type WalletAccount = {
  address: string;
  signMessage: (args: { message: string }) => Promise<string>;
};

export type ActiveWallet = { id: string };

function useStellarAccount(): WalletAccount | undefined {
  const { address } = useStellarWallet();
  return useMemo(
    () =>
      address
        ? {
            address,
            signMessage: ({ message }) => signMessageWithFreighter(message, address),
          }
        : undefined,
    [address]
  );
}

function useStellarActiveWallet(): ActiveWallet | undefined {
  const { address } = useStellarWallet();
  return useMemo(() => (address ? { id: "freighter" } : undefined), [address]);
}

function useStellarStatus(): WalletStatus {
  return useStellarWallet().status;
}

function useStellarDisconnect() {
  const { disconnect } = useStellarWallet();
  return { disconnect: (wallet?: unknown) => (void wallet, disconnect()) };
}

const stellar = CHAIN_KIND === "stellar";

export const useActiveAccount: () => WalletAccount | undefined = stellar
  ? useStellarAccount
  : (useThirdwebAccount as unknown as () => WalletAccount | undefined);

export const useActiveWallet: () => ActiveWallet | undefined = stellar
  ? useStellarActiveWallet
  : (useThirdwebWallet as unknown as () => ActiveWallet | undefined);

export const useActiveWalletConnectionStatus: () => WalletStatus = stellar
  ? useStellarStatus
  : (useThirdwebStatus as unknown as () => WalletStatus);

export const useDisconnect: () => { disconnect: (wallet?: unknown) => unknown } = stellar
  ? useStellarDisconnect
  : (useThirdwebDisconnect as unknown as () => { disconnect: (wallet?: unknown) => unknown });
