"use client";

import { activeChain } from "@/constants/chain";
import { useActiveAccount } from "@/lib/wallet/react";
import { getContract, prepareContractCall, readContract } from "thirdweb";
import { thirdwebClient } from "@/app/client";
import { useSponsoredTransaction } from "@/hooks/useSponsoredTransaction";
import { CHAIN_KIND } from "@/lib/wallet/chain";
import { getTokenConfig } from "@/lib/token";

const DIZBURZA_FACTORY_ABI = [
  {
    inputs: [{ internalType: "address", name: "existingOrg", type: "address" }],
    name: "CreatorAlreadyHasOrganization",
    type: "error",
  },
  { inputs: [], name: "InvalidOrganizationHash", type: "error" },
  { inputs: [], name: "InvalidSigners", type: "error" },
  { inputs: [], name: "InvalidQuorum", type: "error" },
  { inputs: [], name: "OrganizationNotFound", type: "error" },
  {
    inputs: [
      { internalType: "string", name: "organizationHash", type: "string" },
      { internalType: "uint256", name: "targetSignerCount", type: "uint256" },
      { internalType: "uint256", name: "quorum", type: "uint256" },
    ],
    name: "createOrganization",
    outputs: [
      { internalType: "address", name: "organization", type: "address" },
    ],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [{ internalType: "address", name: "creator", type: "address" }],
    name: "getOrganizationByCreator",
    outputs: [{ internalType: "address", name: "", type: "address" }],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [{ internalType: "address", name: "creator", type: "address" }],
    name: "hasOrganization",
    outputs: [{ internalType: "bool", name: "", type: "bool" }],
    stateMutability: "view",
    type: "function",
  },
] as const;

type DizburzaFactoryAbi = typeof DIZBURZA_FACTORY_ABI;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const isCreatorAlreadyHasOrganizationError = (error: unknown) => {
  if (!(error instanceof Error)) return false;
  const msg = (error.message || "").toLowerCase();
  return (
    msg.includes("creatoralreadyhasorganization") ||
    msg.includes("0xaaf77194") ||
    msg.includes("encoded error signature \"0xaaf77194\"")
  );
};

const readOrganizationWithRetry = async (params: {
  contract: ReturnType<typeof getContract<DizburzaFactoryAbi>>;
  creator: string;
}) => {
  const startedAt = Date.now();
  const timeoutMs = 30_000;
  let delayMs = 600;

  while (Date.now() - startedAt < timeoutMs) {
    try {
      const deployedAddress: string = await readContract({
        contract: params.contract,
        method: "getOrganizationByCreator",
        params: [params.creator],
      });
      return deployedAddress;
    } catch {
      await sleep(delayMs);
      delayMs = Math.min(3_000, Math.floor(delayMs * 1.35));
    }
  }

  throw new Error(
    "Organization deployment was submitted, but the organization could not be fetched yet. Please wait a moment and refresh.",
  );
};

export function useCreateOrganization() {
  const account = useActiveAccount();
  const { send } = useSponsoredTransaction();

  // The creator is the sole signer on chain at creation. The rest are added
  // afterwards with addSigner, and once the declared count is reached every
  // further change needs quorum.
  const createOrganization = async (params: {
    organizationHash: string;
    targetSignerCount: bigint;
    quorum: bigint;
    // Stellar only. The signer set is fixed when the contract is created, so
    // every address is needed now rather than added later.
    signers?: string[];
  }) => {
    if (!account?.address) {
      throw new Error("Wallet not connected");
    }

    if (CHAIN_KIND === "stellar") {
      const factoryId = process.env.NEXT_PUBLIC_STELLAR_FACTORY_ADDRESS;
      if (!factoryId) throw new Error("Missing NEXT_PUBLIC_STELLAR_FACTORY_ADDRESS");
      const signers = params.signers ?? [account.address];
      const { createStellarOrganization } = await import("@/lib/wallet/stellar-factory");
      return createStellarOrganization({
        factoryId,
        creator: account.address,
        token: (await getTokenConfig()).address,
        signers,
        quorum: Number(params.quorum),
      });
    }

    const factoryAddress = process.env.NEXT_PUBLIC_DIZBURZA_FACTORY_ADDRESS;
    if (!factoryAddress) {
      throw new Error("Missing NEXT_PUBLIC_DIZBURZA_FACTORY_ADDRESS");
    }

    const contract = getContract({
      client: thirdwebClient,
      address: factoryAddress,
      chain: activeChain,
      abi: DIZBURZA_FACTORY_ABI,
    });

    const alreadyHasOrg = await readContract({
      contract,
      method: "hasOrganization",
      params: [account.address],
    });
    if (alreadyHasOrg) {
      return await readOrganizationWithRetry({
        contract,
        creator: account.address,
      });
    }

    const tx = prepareContractCall({
      contract,
      method: "createOrganization",
      params: [params.organizationHash, params.targetSignerCount, params.quorum],
    });

    try {
      await send(tx);
    } catch (e) {
      if (!isCreatorAlreadyHasOrganizationError(e)) {
        throw e;
      }
    }

    // A sponsored send returns once submitted, so the address may not be
    // readable yet. The retry loop was already here for the same reason.
    return await readOrganizationWithRetry({
      contract,
      creator: account.address,
    });
  };

  return { createOrganization };
}
