import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import type { PayrollCall } from "./payroll-calls";

/**
 * Arguments for `create_org` on the Soroban factory, in the order it declares
 * them (stellar-contract/contracts/factory). The factory deploys the payroll
 * contract and sets its signers in one transaction, so they cannot change later.
 */
export const factoryCalls = {
  createOrg: (creator: string, token: string, signers: string[], quorum: number): PayrollCall => ({
    method: "create_org",
    args: [
      new Address(creator).toScVal(),
      new Address(token).toScVal(),
      xdr.ScVal.scvVec(signers.map((signer) => new Address(signer).toScVal())),
      nativeToScVal(quorum, { type: "u32" }),
    ],
  }),
};
