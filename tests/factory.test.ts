import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair, nativeToScVal, scValToNative } from "@stellar/stellar-sdk";
import { factoryCalls } from "../lib/wallet/factory-calls";
import { waitForReturnValue, type SorobanReadServer, type SorobanWriteServer } from "../lib/wallet/soroban";
import { createStellarOrganization } from "../lib/wallet/stellar-factory";

const creator = Keypair.random().publicKey();
const other = Keypair.random().publicKey();
const token = "CDPWDR4JRCPBWIPDZU7VV6ABHFNATAYG3JWLY2YXARWW2H4GUENASSM7";
const factoryId = "CBDMZQYC35ZYYEFXJEVHTGTBRJ3N76B3I3G6KZ23CFXLRT7N7GKA3ZDR";
const created = "CCRTQG2OTCYWSHEVJVFEGJMFYZGYAYUEKRVW6GVQSENQ6E53Q7NDH2W6";

describe("create_org encoding", () => {
  it("passes creator, token, signers and quorum in the contract's order", () => {
    const call = factoryCalls.createOrg(creator, token, [creator, other], 2);
    assert.equal(call.method, "create_org");
    const [c, t, signers, quorum] = call.args.map((a) => scValToNative(a));
    assert.equal(c, creator);
    assert.equal(t, token);
    assert.deepEqual(signers, [creator, other]);
    assert.equal(quorum, 2);
  });
});

const writes = (sentHash = "ab".repeat(32)): SorobanWriteServer => ({
  getAccount: async (address) => new Account(address, "100"),
  prepareTransaction: async (tx) => tx as never,
  sendTransaction: async () => ({ status: "PENDING", hash: sentHash }) as never,
});

const reads = (...answers: object[]): SorobanReadServer => {
  let i = 0;
  return { getTransaction: async () => (answers[Math.min(i++, answers.length - 1)] as never) };
};

describe("waiting for a transaction", () => {
  it("keeps asking until the ledger closes, then returns what the contract returned", async () => {
    const value = nativeToScVal(created, { type: "address" });
    const out = await waitForReturnValue(
      reads({ status: "NOT_FOUND" }, { status: "NOT_FOUND" }, { status: "SUCCESS", returnValue: value }),
      "h",
      { intervalMs: 1 }
    );
    assert.equal(scValToNative(out), created);
  });

  it("fails when the network failed it, and gives up rather than waiting forever", async () => {
    await assert.rejects(waitForReturnValue(reads({ status: "FAILED" }), "h", { intervalMs: 1 }), /could not complete/);
    await assert.rejects(
      waitForReturnValue(reads({ status: "NOT_FOUND" }), "h", { intervalMs: 1, timeoutMs: 20 }),
      /not been confirmed/
    );
  });
});

describe("creating an organization", () => {
  const params = { factoryId, creator, token, signers: [creator, other], quorum: 2 };
  const sign = async (xdr: string) => xdr;

  it("returns the address of the contract the factory made", async () => {
    const server = {
      ...writes(),
      ...reads({ status: "SUCCESS", returnValue: nativeToScVal(created, { type: "address" }) }),
    };
    assert.equal(await createStellarOrganization(params, { server, sign }), created);
  });

  it("reports what the contract refused as a sentence", async () => {
    const server = {
      ...writes(),
      prepareTransaction: async () => {
        throw new Error("HostError: Error(Contract, #5)");
      },
      ...reads(),
    };
    await assert.rejects(createStellarOrganization(params, { server, sign }), {
      message: "The approval quorum is not valid.",
    });
  });
});

