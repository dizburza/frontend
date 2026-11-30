// Creates an organization through the real factory on Stellar testnet with the
// app's own code, a local key standing in for Freighter. Testnet only.
//
//   S1_SECRET=... S2_SECRET=... FACTORY=C... TOKEN=C... npx tsx scripts/stellar-factory-smoke.ts
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
import { STELLAR_NETWORK_PASSPHRASE } from "../lib/wallet/chain";
import { createStellarOrganization } from "../lib/wallet/stellar-factory";

const need = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};

const s1 = Keypair.fromSecret(need("S1_SECRET"));
const s2 = Keypair.fromSecret(need("S2_SECRET"));

const sign = async (transactionXdr: string, address: string) => {
  if (address !== s1.publicKey()) throw new Error(`no key for ${address}`);
  const tx = TransactionBuilder.fromXDR(transactionXdr, STELLAR_NETWORK_PASSPHRASE);
  tx.sign(s1);
  return tx.toXDR();
};

async function main() {
  const address = await createStellarOrganization(
    {
      factoryId: need("FACTORY"),
      creator: s1.publicKey(),
      token: need("TOKEN"),
      signers: [s1.publicKey(), s2.publicKey()],
      quorum: 2,
    },
    { sign }
  );
  console.log("organization contract", address);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
