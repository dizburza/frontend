import { Asset, BASE_FEE, Operation, rpc, StrKey, TransactionBuilder, type Transaction } from "@stellar/stellar-sdk";
import { STELLAR_NETWORK_PASSPHRASE, STELLAR_RPC_URL } from "./chain";
import { signTransactionWithFreighter } from "./freighter";
import type { SignTransaction } from "./soroban";

type TrustlineServer = Pick<rpc.Server, "getAccount" | "sendTransaction" | "getTransaction">;

type Deps = { server?: TrustlineServer; sign?: SignTransaction; intervalMs?: number; timeoutMs?: number };

/**
 * The issuer is the part of a Stellar asset that makes it this token and not
 * another with the same code. The token contract names itself `CODE:ISSUER`,
 * so it is read from there rather than configured a second time.
 */
export function issuerOf(tokenName: string | null | undefined): string | null {
  const issuer = tokenName?.split(":")[1];
  return issuer && StrKey.isValidEd25519PublicKey(issuer) ? issuer : null;
}

/**
 * Let `source` hold the payroll token. A Stellar account cannot receive a token
 * until it opts in, and only that account can sign the opt-in.
 *
 * Waits for the ledger to close, unlike the payroll writes: the next thing the
 * caller does is check whether the account can now be paid.
 */
export async function addTrustline(
  input: { code: string; issuer: string; source: string },
  deps: Deps = {}
): Promise<{ hash: string }> {
  const server =
    deps.server ?? new rpc.Server(STELLAR_RPC_URL, { allowHttp: STELLAR_RPC_URL.startsWith("http://") });
  const sign =
    deps.sign ??
    ((xdr, address) => signTransactionWithFreighter(xdr, address, STELLAR_NETWORK_PASSPHRASE));

  const account = await server.getAccount(input.source);
  const transaction = new TransactionBuilder(account, {
    fee: BASE_FEE,
    networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
  })
    .addOperation(Operation.changeTrust({ asset: new Asset(input.code, input.issuer) }))
    .setTimeout(60)
    .build();

  const signed = TransactionBuilder.fromXDR(
    await sign(transaction.toXDR(), input.source),
    STELLAR_NETWORK_PASSPHRASE
  ) as Transaction;

  const sent = await server.sendTransaction(signed);
  if (sent.status === "ERROR" || sent.status === "TRY_AGAIN_LATER") {
    throw new Error(
      sent.status === "TRY_AGAIN_LATER"
        ? "The network is busy. Please try again in a moment."
        : "The network rejected the request. The account may not have enough XLM to hold a new token."
    );
  }

  const { intervalMs = 1_500, timeoutMs = 60_000 } = deps;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await server.getTransaction(sent.hash);
    if (result.status === "SUCCESS") return { hash: sent.hash };
    if (result.status === "FAILED") throw new Error("The network could not complete the setup.");
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("The setup was submitted but has not been confirmed yet. Check again in a moment.");
}
