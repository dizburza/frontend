import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Account, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR_NETWORK_PASSPHRASE } from "../lib/wallet/chain";
import { addTrustline, issuerOf } from "../lib/wallet/trustline";

const issuer = Keypair.random().publicKey();
const source = Keypair.random().publicKey();

describe("issuerOf", () => {
  it("reads the issuer off the token's own name", () => {
    assert.equal(issuerOf(`tNGN:${issuer}`), issuer);
    assert.equal(issuerOf("tNGN"), null);
    assert.equal(issuerOf("tNGN:not-an-address"), null);
    assert.equal(issuerOf(null), null);
  });
});

describe("addTrustline", () => {
  const fake = (statuses: string[]) => {
    const sent: string[] = [];
    let polled = 0;
    return {
      sent,
      server: {
        getAccount: async (a: string) => new Account(a, "100"),
        sendTransaction: async (tx: { toXDR(): string }) => {
          sent.push(tx.toXDR());
          return { status: "PENDING", hash: "ab".repeat(32) } as never;
        },
        getTransaction: async () => ({ status: statuses[Math.min(polled++, statuses.length - 1)] }) as never,
      },
    };
  };
  const sign = async (xdr: string) => xdr;

  it("asks for a trustline to this asset from this account, then waits for the ledger", async () => {
    const { server, sent } = fake(["NOT_FOUND", "SUCCESS"]);
    const result = await addTrustline({ code: "tNGN", issuer, source }, { server, sign, intervalMs: 1 });

    assert.equal(result.hash, "ab".repeat(32));
    const tx = TransactionBuilder.fromXDR(sent[0], STELLAR_NETWORK_PASSPHRASE);
    assert.equal(tx.operations.length, 1);
    const op = tx.operations[0] as Operation.ChangeTrust;
    assert.equal(op.type, "changeTrust");
    assert.equal((op.line as { code: string; issuer: string }).code, "tNGN");
    assert.equal((op.line as { code: string; issuer: string }).issuer, issuer);
  });

  it("reports a ledger failure in plain words", async () => {
    const { server } = fake(["FAILED"]);
    await assert.rejects(
      () => addTrustline({ code: "tNGN", issuer, source }, { server, sign, intervalMs: 1 }),
      /could not complete the setup/
    );
  });
});
