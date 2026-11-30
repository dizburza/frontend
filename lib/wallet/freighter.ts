import * as freighter from "@stellar/freighter-api";

export class WalletError extends Error {
  constructor(
    message: string,
    readonly code?: number | string
  ) {
    super(message);
    this.name = "WalletError";
  }
}

// Freighter reports failure in an `error` field, not by throwing, so every call
// is unwrapped here or a refusal would look like a success with no address.
function unwrap<T extends { error?: { message?: string; code?: number | string } }>(
  response: T,
  fallback: string
): T {
  if (response.error) {
    throw new WalletError(response.error.message || fallback, response.error.code);
  }
  return response;
}

/** True when the Freighter extension is installed and answering. */
export async function isFreighterAvailable(): Promise<boolean> {
  try {
    const res = await freighter.isConnected();
    return !res.error && res.isConnected;
  } catch {
    return false;
  }
}

/** Asks the user to let this site see their address. Prompts if not yet allowed. */
export async function connectFreighter(): Promise<string> {
  const { address } = unwrap(await freighter.requestAccess(), "Freighter refused access");
  if (!address) throw new WalletError("Freighter did not return an address");
  return address;
}

/**
 * The address if this site was already allowed, with no prompt. Null otherwise,
 * including when the extension is missing, so a reload never raises a popup.
 */
export async function restoreFreighter(): Promise<string | null> {
  try {
    const allowed = await freighter.isAllowed();
    if (allowed.error || !allowed.isAllowed) return null;
    const { address, error } = await freighter.getAddress();
    return error || !address ? null : address;
  } catch {
    return null;
  }
}

const BASE64_SIGNATURE = /^[A-Za-z0-9+/]{86}==$/;
const HEX_SIGNATURE = /^[0-9a-fA-F]{128}$/;

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const hexToBytes = (hex: string): Uint8Array => {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
};

/**
 * The 64 byte signature as base64, which is what the backend verifies. Older
 * Freighter versions return a Buffer and newer ones a string, so both are
 * accepted. Anything else is refused rather than guessed at, since sending the
 * backend something it cannot verify only produces a vague "login failed".
 */
export function toBase64Signature(signed: string | Uint8Array | null | undefined): string {
  if (!signed) throw new WalletError("Freighter returned no signature");

  if (typeof signed !== "string") {
    if (signed.length !== 64) throw new WalletError("Freighter returned an unexpected signature");
    return bytesToBase64(signed);
  }
  if (BASE64_SIGNATURE.test(signed)) return signed;
  if (HEX_SIGNATURE.test(signed)) return bytesToBase64(hexToBytes(signed));
  throw new WalletError("Freighter returned a signature in an unrecognised format");
}

/** SEP-53 signed message, as base64. The prompt shows the user the message. */
export async function signMessageWithFreighter(message: string, address: string): Promise<string> {
  const res = unwrap(
    await freighter.signMessage(message, { address }),
    "Freighter did not sign the message"
  );
  return toBase64Signature(res.signedMessage as string | Uint8Array | null);
}

export async function signTransactionWithFreighter(
  transactionXdr: string,
  address: string,
  networkPassphrase: string
): Promise<string> {
  const res = unwrap(
    await freighter.signTransaction(transactionXdr, { address, networkPassphrase }),
    "Freighter did not sign the transaction"
  );
  if (!res.signedTxXdr) throw new WalletError("Freighter returned no signed transaction");
  return res.signedTxXdr;
}

/**
 * Calls back when the user switches account in the extension. Freighter does
 * this by polling its own state, which is the wallet's doing and not a poll of
 * our data. Returns a stop function.
 */
export function watchFreighter(
  onChange: (address: string) => void,
  intervalMs = 3000
): () => void {
  const watcher = new freighter.WatchWalletChanges(intervalMs);
  watcher.watch((next: { address: string }) => {
    if (next?.address) onChange(next.address);
  });
  return () => watcher.stop();
}
