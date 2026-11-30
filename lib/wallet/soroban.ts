import {
  BASE_FEE,
  Contract,
  rpc,
  TransactionBuilder,
  type Transaction,
  type xdr,
} from "@stellar/stellar-sdk";

/** The part of the RPC server a write needs. An interface so tests can fake it. */
export type SorobanWriteServer = Pick<
  rpc.Server,
  "getAccount" | "prepareTransaction" | "sendTransaction"
>;

/** Signs a transaction envelope for `address` and returns the signed XDR. */
export type SignTransaction = (transactionXdr: string, address: string) => Promise<string>;

export type InvokeOptions = {
  server: SorobanWriteServer;
  networkPassphrase: string;
  contractId: string;
  method: string;
  args: xdr.ScVal[];
  /** The account that signs and pays the network fee. */
  source: string;
  sign: SignTransaction;
};

/**
 * Submit a contract call and return its hash as soon as the network accepts it.
 *
 * It does not wait for the ledger to close. The caller applies its optimistic
 * effect and hands the hash to the backend to confirm, so the signing prompt is
 * the only wait, as everywhere else in the app.
 *
 * Simulation runs first, inside `prepareTransaction`. A call the contract would
 * reject fails there with the contract's own error, before anything is signed,
 * so the user is never asked to sign something that cannot succeed.
 */
export async function invokeContract(options: InvokeOptions): Promise<{ hash: string }> {
  const { server, networkPassphrase, contractId, method, args, source, sign } = options;

  const account = await server.getAccount(source);
  const transaction = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(60)
    .build();

  const prepared = await server.prepareTransaction(transaction);
  const signedXdr = await sign(prepared.toXDR(), source);
  const signed = TransactionBuilder.fromXDR(signedXdr, networkPassphrase) as Transaction;

  const response = await server.sendTransaction(signed);

  // PENDING is the normal answer, DUPLICATE means the same envelope is already
  // in. Both have a hash worth watching. The other two did not get in.
  if (response.status === "ERROR" || response.status === "TRY_AGAIN_LATER") {
    throw new Error(
      response.status === "TRY_AGAIN_LATER"
        ? "The network is busy. Please try again in a moment."
        : "The network rejected the transaction."
    );
  }
  return { hash: response.hash };
}

/** The part of the RPC server needed to read a submitted transaction back. */
export type SorobanReadServer = Pick<rpc.Server, "getTransaction">;

type WaitOptions = { timeoutMs?: number; intervalMs?: number };

/**
 * Wait for a submitted transaction to close and return what the contract
 * returned. Used only where the caller needs the answer to carry on, such as the
 * address of a contract that was just created. Everything else hands the hash to
 * the backend and moves on.
 */
export async function waitForReturnValue(
  server: SorobanReadServer,
  hash: string,
  { timeoutMs = 60_000, intervalMs = 1_500 }: WaitOptions = {}
): Promise<xdr.ScVal> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await server.getTransaction(hash);
    if (result.status === "SUCCESS") {
      if (!result.returnValue) throw new Error("The transaction succeeded but returned nothing.");
      return result.returnValue;
    }
    if (result.status === "FAILED") throw new Error("The network could not complete the transaction.");
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("The transaction was submitted but has not been confirmed yet. Check again in a moment.");
}
