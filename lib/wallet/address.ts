import { CHAIN_KIND, type ChainKind } from "./chain";

/**
 * The form the backend stores and compares an address in. It must agree with the
 * backend's `normalizeAddress`, because the session hint cookie holds that form
 * and is compared against what is computed here.
 *
 * evm is lowercase. A Stellar strkey is case sensitive base32 and only valid in
 * upper case, so lowercasing one, which this code used to do everywhere, makes
 * it invalid and the backend refuses it.
 */
export function normalizeAddress(address: string, kind?: ChainKind): string;
export function normalizeAddress(
  address: string | null | undefined,
  kind?: ChainKind
): string | undefined;
export function normalizeAddress(
  address: string | null | undefined,
  kind: ChainKind = CHAIN_KIND
): string | undefined {
  if (address === null || address === undefined) return undefined;
  return kind === "stellar" ? address.toUpperCase() : address.toLowerCase();
}

/** Same address whatever case each side arrived in. */
export const sameAddress = (
  a: string | null | undefined,
  b: string | null | undefined,
  kind: ChainKind = CHAIN_KIND
): boolean => {
  const left = normalizeAddress(a, kind);
  return left !== undefined && left === normalizeAddress(b, kind);
};
