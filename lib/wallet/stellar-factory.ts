import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { STELLAR_NETWORK_PASSPHRASE, STELLAR_RPC_URL } from "./chain";
import { factoryCalls } from "./factory-calls";
import { signTransactionWithFreighter } from "./freighter";
import { describePayrollError } from "./payroll-calls";
import {
  invokeContract,
  waitForReturnValue,
  type SignTransaction,
  type SorobanReadServer,
  type SorobanWriteServer,
} from "./soroban";

type Deps = {
  server?: SorobanWriteServer & SorobanReadServer;
  sign?: SignTransaction;
  waitMs?: number;
};

export type CreateOrganizationParams = {
  factoryId: string;
  creator: string;
  token: string;
  signers: string[];
  quorum: number;
};

/**
 * Deploy an organization's payroll contract through the factory and return its
 * address.
 *
 * Unlike a payroll write this waits for the ledger to close, because the
 * address is only known once it has. It happens once per organization, behind
 * the setup screen's own progress message.
 */
export async function createStellarOrganization(
  params: CreateOrganizationParams,
  deps: Deps = {}
): Promise<string> {
  const server = deps.server ?? new rpc.Server(STELLAR_RPC_URL, { allowHttp: STELLAR_RPC_URL.startsWith("http://") });
  const call = factoryCalls.createOrg(params.creator, params.token, params.signers, params.quorum);
  try {
    const { hash } = await invokeContract({
      server,
      networkPassphrase: STELLAR_NETWORK_PASSPHRASE,
      contractId: params.factoryId,
      method: call.method,
      args: call.args,
      source: params.creator,
      sign:
        deps.sign ??
        ((transactionXdr, address) =>
          signTransactionWithFreighter(transactionXdr, address, STELLAR_NETWORK_PASSPHRASE)),
    });
    const returned = await waitForReturnValue(server, hash, deps.waitMs ? { timeoutMs: deps.waitMs } : {});
    return String(scValToNative(returned));
  } catch (error) {
    throw new Error(describePayrollError(error));
  }
}
