// Drives the app's own wallet code against a real payroll contract on Stellar
// testnet, with a local key standing in for Freighter. Testnet only.
//
// Secrets come from the environment and are never printed:
//   S1_SECRET S2_SECRET S3_SECRET  signers of the payroll contract
//   PAYROLL TOKEN ALICE BOB        contract ids and two funded recipients
//
//   npx tsx scripts/stellar-smoke.ts
//
// A .ts file on purpose: mixing an .mts entry with the app's .ts modules loads
// two copies of the Stellar SDK and `instanceof Transaction` then fails.
import { Keypair, rpc, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR_NETWORK_PASSPHRASE, STELLAR_RPC_URL } from "../lib/wallet/chain";
import { payrollCalls } from "../lib/wallet/payroll-calls";
import { submitPayrollCall } from "../lib/wallet/stellar-payroll";

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const keys = {
  s1: Keypair.fromSecret(need("S1_SECRET")),
  s2: Keypair.fromSecret(need("S2_SECRET")),
  s3: Keypair.fromSecret(need("S3_SECRET")),
};
const payroll = need("PAYROLL");
const alice = need("ALICE");
const bob = need("BOB");

// Stands in for Freighter: signs the envelope with whichever key owns `address`.
const byAddress = new Map(Object.values(keys).map((k) => [k.publicKey(), k]));
const sign = async (transactionXdr: string, address: string) => {
  const key = byAddress.get(address);
  if (!key) throw new Error(`no key for ${address}`);
  const tx = TransactionBuilder.fromXDR(transactionXdr, STELLAR_NETWORK_PASSPHRASE);
  tx.sign(key);
  return tx.toXDR();
};

const server = new rpc.Server(STELLAR_RPC_URL);
const submit = (call: Parameters<typeof submitPayrollCall>[1], who: Keypair) =>
  submitPayrollCall(payroll, call, who.publicKey(), { server, sign });

async function confirmed(hash: string) {
  for (let i = 0; i < 30; i++) {
    const res = await server.getTransaction(hash);
    if (res.status === rpc.Api.GetTransactionStatus.SUCCESS) return;
    if (res.status === rpc.Api.GetTransactionStatus.FAILED) throw new Error(`${hash} failed on chain`);
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`${hash} did not confirm in time`);
}

async function main() {
  const name = `smoke-${Date.now()}`;
  const unit = BigInt(10_000_000);
  const step = (text: string) => console.log(`\n== ${text}`);

  step(`s1 creates batch ${name}: alice 1, bob 1 (auto-approved by the creator)`);
  const created = await submit(payrollCalls.createBatch(keys.s1.publicKey(), name, [alice, bob], [unit, unit]), keys.s1);
  await confirmed(created.transactionHash);
  console.log("hash", created.transactionHash);

  step("s3 tries to execute on one approval of two: must be refused, in plain words");
  try {
    await submit(payrollCalls.executeBatch(name), keys.s3);
    throw new Error("UNEXPECTED: executed below quorum");
  } catch (error) {
    console.log(">>", (error as Error).message);
    if ((error as Error).message.startsWith("UNEXPECTED")) process.exit(1);
  }

  step("s2 approves");
  const approved = await submit(payrollCalls.approveBatch(keys.s2.publicKey(), name), keys.s2);
  await confirmed(approved.transactionHash);
  console.log("hash", approved.transactionHash);

  step("s3 executes");
  const executed = await submit(payrollCalls.executeBatch(name), keys.s3);
  await confirmed(executed.transactionHash);
  console.log("hash", executed.transactionHash);

  step("executing again must be refused");
  try {
    await submit(payrollCalls.executeBatch(name), keys.s3);
    throw new Error("UNEXPECTED: executed twice");
  } catch (error) {
    console.log(">>", (error as Error).message);
    if ((error as Error).message.startsWith("UNEXPECTED")) process.exit(1);
  }

  console.log(`\nexecute hash for the backend adapter check: ${executed.transactionHash}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
