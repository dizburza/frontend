"use client";

import { useCallback } from "react";
import { getContract, prepareContractCall } from "thirdweb";
import { thirdwebClient } from "@/app/client";
import { activeChain } from "@/constants/chain";
import { CHAIN_KIND } from "@/lib/wallet/chain";
import { useActiveAccount } from "@/lib/wallet/react";
import { useSponsoredTransaction } from "@/hooks/useSponsoredTransaction";
import { describeNotReady, fetchBatchNotReady } from "@/lib/api/organization";
import { getTokenConfig } from "@/lib/token";

export type PayrollTxResult = { transactionHash: string };

type Batch = { contractAddress: string; name: string };

/**
 * The organization's payroll writes, on whichever chain this build is for.
 *
 * Each action returns the transaction hash as soon as it is submitted, not when
 * it is mined, so the caller applies its optimistic effect and closes. The
 * signing prompt is the only wait.
 *
 * evm sends the call through the sponsored smart account. Stellar signs with
 * Freighter and the account pays its own network fee, since nothing sponsors it
 * yet. The Stellar side is imported on demand so an evm build does not carry
 * the Stellar SDK.
 */
export function usePayrollTransaction() {
  const account = useActiveAccount();
  const evm = useSponsoredTransaction();

  const stellar = useCallback(
    async (
      contractAddress: string,
      build: (payroll: typeof import("@/lib/wallet/payroll-calls").payrollCalls, signer: string) => import("@/lib/wallet/payroll-calls").PayrollCall
    ): Promise<PayrollTxResult> => {
      if (!account?.address) throw new Error("Wallet not connected");
      const [{ payrollCalls }, { submitPayrollCall }] = await Promise.all([
        import("@/lib/wallet/payroll-calls"),
        import("@/lib/wallet/stellar-payroll"),
      ]);
      return submitPayrollCall(contractAddress, build(payrollCalls, account.address), account.address);
    },
    [account?.address]
  );

  const evmContract = (contractAddress: string) =>
    getContract({ client: thirdwebClient, address: contractAddress, chain: activeChain });

  const createBatch = useCallback(
    async (input: Batch & { recipients: string[]; amounts: bigint[] }): Promise<PayrollTxResult> => {
      if (CHAIN_KIND === "stellar") {
        return stellar(input.contractAddress, (p, signer) =>
          p.createBatch(signer, input.name, input.recipients, input.amounts)
        );
      }
      const tx = prepareContractCall({
        contract: evmContract(input.contractAddress),
        method:
          "function createBatchPayroll(string batchName, address[] recipients, uint256[] amounts)",
        params: [input.name, input.recipients, input.amounts],
      });
      return evm.send(tx);
    },
    [stellar, evm]
  );

  const approveBatch = useCallback(
    async (input: Batch): Promise<PayrollTxResult> => {
      if (CHAIN_KIND === "stellar") {
        return stellar(input.contractAddress, (p, signer) => p.approveBatch(signer, input.name));
      }
      const tx = prepareContractCall({
        contract: evmContract(input.contractAddress),
        method: "function approveBatch(string batchName)",
        params: [input.name],
      });
      return evm.send(tx);
    },
    [stellar, evm]
  );

  const revokeApproval = useCallback(
    async (input: Batch): Promise<PayrollTxResult> => {
      if (CHAIN_KIND === "stellar") {
        return stellar(input.contractAddress, (p, signer) => p.revokeApproval(signer, input.name));
      }
      const tx = prepareContractCall({
        contract: evmContract(input.contractAddress),
        method: "function revokeBatchApproval(string batchName)",
        params: [input.name],
      });
      return evm.send(tx);
    },
    [stellar, evm]
  );

  const executeBatch = useCallback(
    async (input: Batch): Promise<PayrollTxResult> => {
      if (CHAIN_KIND === "stellar") {
        // The chain reports a missing trustline and a short treasury with the
        // same code, so ask the backend who cannot be paid and say it plainly.
        const notReady = await fetchBatchNotReady(input.name).catch(() => []);
        if (notReady.length > 0) {
          throw new Error(describeNotReady(notReady, (await getTokenConfig()).symbol));
        }
        return stellar(input.contractAddress, (p) => p.executeBatch(input.name));
      }
      const tx = prepareContractCall({
        contract: evmContract(input.contractAddress),
        method: "function executeBatchPayroll(string batchName)",
        params: [input.name],
      });
      return evm.send(tx);
    },
    [stellar, evm]
  );

  const cancelBatch = useCallback(
    async (input: Batch): Promise<PayrollTxResult> => {
      if (CHAIN_KIND === "stellar") {
        return stellar(input.contractAddress, (p, signer) => p.cancelBatch(signer, input.name));
      }
      const tx = prepareContractCall({
        contract: evmContract(input.contractAddress),
        method: "function cancelBatch(string batchName)",
        params: [input.name],
      });
      return evm.send(tx);
    },
    [stellar, evm]
  );

  return {
    createBatch,
    approveBatch,
    revokeApproval,
    executeBatch,
    cancelBatch,
    /** True once there is an account that can sign. */
    canSign: CHAIN_KIND === "stellar" ? Boolean(account?.address) : evm.canSign,
  };
}
