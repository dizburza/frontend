import { rpc } from "@stellar/stellar-sdk";
import { STELLAR_NETWORK_PASSPHRASE, STELLAR_RPC_URL } from "./chain";
import { signTransactionWithFreighter } from "./freighter";
import { describePayrollError, type PayrollCall } from "./payroll-calls";
import { invokeContract, type SignTransaction, type SorobanWriteServer } from "./soroban";

type Deps = { server?: SorobanWriteServer; sign?: SignTransaction };

let shared: rpc.Server | null = null;
const defaultServer = (): rpc.Server => {
  shared ??= new rpc.Server(STELLAR_RPC_URL, { allowHttp: STELLAR_RPC_URL.startsWith("http://") });
  return shared;
};

/**
 * Submit one payroll call from the connected account and return its hash.
 *
 * This is a write, so the browser reaches the RPC here and only here: it needs
 * the account's sequence number and a simulation to build the transaction.
 * Reads still come from the backend. Failures are turned into a sentence the
 * user can act on.
 */
export async function submitPayrollCall(
  contractId: string,
  call: PayrollCall,
  source: string,
  deps: Deps = {}
): Promise<{ transactionHash: string }> {
  try {
    const { hash } = await invokeContract({
      server: deps.server ?? defaultServer(),
      networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
      contractId,
      method: call.method,
      args: call.args,
      source,
      sign:
        deps.sign ??
        ((transactionXdr, address) =>
          signTransactionWithFreighter(transactionXdr, address, STELLAR_NETWORK_PASSPHRASE)),
    });
    return { transactionHash: hash };
  } catch (error) {
    throw new Error(describePayrollError(error));
  }
}
