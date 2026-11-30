import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair, Networks, scValToNative, Transaction, TransactionBuilder } from "@stellar/stellar-sdk";
import { normalizeAddress, sameAddress } from "../lib/wallet/address";
import { toBase64Signature, WalletError } from "../lib/wallet/freighter";
import { describePayrollError, payrollCalls } from "../lib/wallet/payroll-calls";
import { invokeContract, type SorobanWriteServer } from "../lib/wallet/soroban";
import { submitPayrollCall } from "../lib/wallet/stellar-payroll";

/**
 * Nothing here needs the Freighter extension or a network. The wallet and the
 * RPC are replaced with fakes, and the transaction that reaches them is a real
 * one built by the same code the app runs.
 */

const PASSPHRASE = Networks.TESTNET;
const signer = Keypair.random().publicKey();
const alice = Keypair.random().publicKey();
const bob = Keypair.random().publicKey();
const CONTRACT = "CDQTUT4MADXTC46G2NHQSPNF44O24XI5BIXRXJAUP4AIMSD7B5AAYALF";

describe("address normalisation", () => {
  it("lowercases evm and upper-cases Stellar, as the backend does", () => {
    assert.equal(normalizeAddress("0xAbC", "evm"), "0xabc");
    assert.equal(normalizeAddress(signer.toLowerCase(), "stellar"), signer);
    assert.equal(normalizeAddress(undefined, "stellar"), undefined);
  });

  it("matches one address however each side was cased, and never two missing ones", () => {
    assert.equal(sameAddress(signer, signer.toLowerCase(), "stellar"), true);
    assert.equal(sameAddress(signer, alice, "stellar"), false);
    assert.equal(sameAddress(undefined, undefined, "stellar"), false);
  });

  it("never lowercases a Stellar address into something invalid", () => {
    // The old code lowercased everywhere. A strkey is only valid in upper case.
    assert.notEqual(signer.toLowerCase(), signer);
    assert.equal(normalizeAddress(signer, "stellar"), signer);
  });
});

describe("Freighter signatures", () => {
  const bytes = new Uint8Array(64).map((_, i) => i);
  const base64 = Buffer.from(bytes).toString("base64");
  const hex = Buffer.from(bytes).toString("hex");

  it("accepts the Buffer older versions return and the string newer ones return", () => {
    assert.equal(toBase64Signature(Buffer.from(bytes)), base64);
    assert.equal(toBase64Signature(bytes), base64);
    assert.equal(toBase64Signature(base64), base64);
  });

  it("converts a hex signature to the base64 the backend verifies", () => {
    assert.equal(toBase64Signature(hex), base64);
  });

  it("refuses anything it cannot recognise instead of guessing", () => {
    assert.throws(() => toBase64Signature(null), WalletError);
    assert.throws(() => toBase64Signature(""), WalletError);
    assert.throws(() => toBase64Signature("not a signature"), WalletError);
    assert.throws(() => toBase64Signature(new Uint8Array(10)), WalletError);
  });
});

describe("payroll call encoding", () => {
  it("encodes create_batch in the order the contract declares its arguments", () => {
    const call = payrollCalls.createBatch(signer, "march", [alice, bob], [BigInt(400), BigInt(600)]);
    assert.equal(call.method, "create_batch");
    const [s, name, recipients, amounts] = call.args.map((a) => scValToNative(a));
    assert.equal(s, signer);
    assert.equal(name, "march");
    assert.deepEqual(recipients, [alice, bob]);
    assert.deepEqual(amounts, [BigInt(400), BigInt(600)]);
  });

  it("keeps amounts as bigint, so a large payroll cannot lose precision", () => {
    const huge = BigInt(2) ** BigInt(100) + BigInt(1);
    const [, , , amounts] = payrollCalls.createBatch(signer, "x", [alice], [huge]).args.map((a) => scValToNative(a));
    assert.deepEqual(amounts, [huge]);
  });

  it("encodes the signer actions and the signerless execute", () => {
    assert.deepEqual(payrollCalls.approveBatch(signer, "m").args.map((a) => scValToNative(a)), [signer, "m"]);
    assert.deepEqual(payrollCalls.revokeApproval(signer, "m").args.map((a) => scValToNative(a)), [signer, "m"]);
    assert.deepEqual(payrollCalls.cancelBatch(signer, "m").args.map((a) => scValToNative(a)), [signer, "m"]);
    const execute = payrollCalls.executeBatch("m");
    assert.equal(execute.method, "execute_batch");
    assert.deepEqual(execute.args.map((a) => scValToNative(a)), ["m"]);
  });

  it("turns a contract rejection into a sentence, and never shows the raw RPC text", () => {
    assert.equal(
      describePayrollError(new Error("HostError: Error(Contract, #16) with a very long diagnostic trail")),
      "This batch does not have enough approvals yet."
    );
    assert.equal(describePayrollError(new Error("Error(Contract, #18)")), "This batch has already been paid.");
    assert.match(describePayrollError(new Error("User declined access")), /declined/);
    assert.equal(
      describePayrollError(new Error("x".repeat(500))),
      "Something went wrong submitting the transaction."
    );
  });
});

type Seen = { prepared?: Transaction; signedFor?: string; sent?: Transaction };

const fakes = (overrides: Partial<SorobanWriteServer> = {}, seen: Seen = {}) => {
  const server: SorobanWriteServer = {
    getAccount: async (address) => new Account(address, "100"),
    prepareTransaction: async (tx) => {
      seen.prepared = tx as Transaction;
      return tx as Transaction;
    },
    sendTransaction: async (tx) => {
      seen.sent = tx as Transaction;
      return { status: "PENDING", hash: "ab".repeat(32) } as never;
    },
    ...overrides,
  };
  const sign = async (xdr: string, address: string) => {
    seen.signedFor = address;
    return xdr;
  };
  return { server, sign, seen };
};

describe("invoking a contract", () => {
  it("builds the call, simulates, signs for the source, submits, and returns the hash", async () => {
    const { server, sign, seen } = fakes();
    const call = payrollCalls.approveBatch(signer, "march");

    const out = await invokeContract({
      server, sign, networkPassphrase: PASSPHRASE, contractId: CONTRACT, source: signer,
      method: call.method, args: call.args,
    });

    assert.equal(out.hash, "ab".repeat(32));
    assert.equal(seen.signedFor, signer);
    assert.ok(seen.sent, "the signed transaction was submitted");

    const tx = TransactionBuilder.fromXDR(seen.sent!.toXDR(), PASSPHRASE) as Transaction;
    assert.equal(tx.source, signer);
    assert.equal(tx.operations.length, 1);
    // In this SDK the host function is a plain object, not an accessor chain.
    const op = tx.operations[0] as unknown as {
      type: string;
      func: { invokeContract: { functionName: string | Uint8Array } };
    };
    assert.equal(op.type, "invokeHostFunction");
    assert.equal(String(op.func.invokeContract.functionName), "approve_batch");
  });

  it("never asks the user to sign a call the contract would reject", async () => {
    let signed = false;
    const { server } = fakes({
      prepareTransaction: async () => {
        throw new Error("HostError: Error(Contract, #14)");
      },
    });
    const call = payrollCalls.approveBatch(signer, "march");

    await assert.rejects(
      invokeContract({
        server, networkPassphrase: PASSPHRASE, contractId: CONTRACT, source: signer,
        method: call.method, args: call.args,
        sign: async (xdr) => {
          signed = true;
          return xdr;
        },
      }),
      /#14/
    );
    assert.equal(signed, false, "simulation failed first, so nothing was signed");
  });

  it("does not submit when the user declines to sign", async () => {
    const { server, seen } = fakes();
    const call = payrollCalls.executeBatch("march");
    await assert.rejects(
      invokeContract({
        server, networkPassphrase: PASSPHRASE, contractId: CONTRACT, source: signer,
        method: call.method, args: call.args,
        sign: async () => {
          throw new Error("User declined access");
        },
      }),
      /declined/
    );
    assert.equal(seen.sent, undefined);
  });

  it("treats a duplicate as accepted and a rejected or busy network as failure", async () => {
    const call = payrollCalls.executeBatch("march");
    const run = (status: string) => {
      const { server, sign } = fakes({
        sendTransaction: async () => ({ status, hash: "cd".repeat(32) }) as never,
      });
      return invokeContract({
        server, sign, networkPassphrase: PASSPHRASE, contractId: CONTRACT, source: signer,
        method: call.method, args: call.args,
      });
    };
    assert.equal((await run("DUPLICATE")).hash, "cd".repeat(32));
    await assert.rejects(run("ERROR"), /rejected/);
    await assert.rejects(run("TRY_AGAIN_LATER"), /busy/);
  });
});

describe("submitting a payroll call", () => {
  it("returns the hash under the name the rest of the app expects", async () => {
    const { server, sign } = fakes();
    const out = await submitPayrollCall(CONTRACT, payrollCalls.executeBatch("m"), signer, { server, sign });
    assert.deepEqual(out, { transactionHash: "ab".repeat(32) });
  });

  it("reports a contract rejection as a sentence", async () => {
    const { server, sign } = fakes({
      prepareTransaction: async () => {
        throw new Error("HostError: Error(Contract, #16)");
      },
    });
    await assert.rejects(
      submitPayrollCall(CONTRACT, payrollCalls.executeBatch("m"), signer, { server, sign }),
      { message: "This batch does not have enough approvals yet." }
    );
  });
});
