import { Address, nativeToScVal, xdr } from "@stellar/stellar-sdk";

export type PayrollCall = { method: string; args: xdr.ScVal[] };

const address = (value: string) => new Address(value).toScVal();
const text = (value: string) => nativeToScVal(value, { type: "string" });
const amount = (value: bigint) => nativeToScVal(value, { type: "i128" });

/**
 * Arguments for the Soroban payroll contract, in the order it declares them.
 * Method names and order are the contract's, in stellar-contract/contracts/payroll.
 */
export const payrollCalls = {
  createBatch: (
    signer: string,
    name: string,
    recipients: string[],
    amounts: bigint[]
  ): PayrollCall => ({
    method: "create_batch",
    args: [
      address(signer),
      text(name),
      xdr.ScVal.scvVec(recipients.map(address)),
      xdr.ScVal.scvVec(amounts.map(amount)),
    ],
  }),
  approveBatch: (signer: string, name: string): PayrollCall => ({
    method: "approve_batch",
    args: [address(signer), text(name)],
  }),
  revokeApproval: (signer: string, name: string): PayrollCall => ({
    method: "revoke_approval",
    args: [address(signer), text(name)],
  }),
  // Anyone may execute once quorum is met, so it takes no signer.
  executeBatch: (name: string): PayrollCall => ({
    method: "execute_batch",
    args: [text(name)],
  }),
  cancelBatch: (signer: string, name: string): PayrollCall => ({
    method: "cancel_batch",
    args: [address(signer), text(name)],
  }),
};

// The contract's error codes, as declared in the Rust `Error` enum.
const PAYROLL_ERRORS: Record<number, string> = {
  1: "This organization is already set up.",
  2: "This organization is not set up yet.",
  3: "The signers are not valid.",
  4: "A signer is listed twice.",
  5: "The approval quorum is not valid.",
  6: "Only a signer of this organization can do that.",
  7: "Amounts must be above zero.",
  8: "Give the batch a name.",
  9: "A batch with that name already exists.",
  10: "That batch was not found.",
  11: "Recipients and amounts do not match.",
  12: "A batch needs between 1 and 100 recipients.",
  13: "The treasury is short, or someone being paid has not set up the token on their wallet yet.",
  14: "You have already approved this batch.",
  15: "You have not approved this batch.",
  16: "This batch does not have enough approvals yet.",
  17: "This batch has expired.",
  18: "This batch has already been paid.",
  19: "This batch was cancelled.",
};

/**
 * A readable reason for a failed call. The RPC reports a contract rejection as
 * `Error(Contract, #n)` inside a long message nobody should be shown.
 */
export function describePayrollError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const code = /Error\(Contract, #(\d+)\)/.exec(raw)?.[1];
  if (code && PAYROLL_ERRORS[Number(code)]) return PAYROLL_ERRORS[Number(code)];
  if (/User declined|rejected|denied/i.test(raw)) return "You declined the request in Freighter.";
  return raw.length > 160 ? "Something went wrong submitting the transaction." : raw;
}
