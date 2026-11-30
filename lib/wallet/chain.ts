export type ChainKind = "evm" | "stellar";

/**
 * Which chain family this build talks to. Read once from a build-time variable,
 * so it is a constant for the life of the bundle and hooks chosen by it never
 * change between renders. Must match the backend's CHAIN_KIND.
 */
export const CHAIN_KIND: ChainKind =
  process.env.NEXT_PUBLIC_CHAIN_KIND === "stellar" ? "stellar" : "evm";

export const STELLAR_RPC_URL =
  process.env.NEXT_PUBLIC_STELLAR_RPC_URL || "https://soroban-testnet.stellar.org";

export const STELLAR_NETWORK_PASSPHRASE =
  process.env.NEXT_PUBLIC_STELLAR_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015";
