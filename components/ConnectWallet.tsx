"use client";

import { activeChain } from "@/constants/chain";
import { thirdwebClient, wallets } from "@/app/client";
import { useRouter } from "next/navigation";
import { CHAIN_KIND } from "@/lib/wallet/chain";
import { useStellarWallet } from "@/lib/wallet/stellar-wallet";
import { ConnectButton, darkTheme } from "thirdweb/react";
import { useActiveAccount } from "@/lib/wallet/react";
import {
  getDisplayName,
  useBasename,
  useConnectMetadata,
  useMounted,
  useRedirectOnFirstConnect,
} from "./connectWalletHelpers";

interface ConnectWalletProps {
  onConnect?: () => void;
  label?: string;
  connectButtonClassName?: string;
}

const EvmConnectWallet = ({
  onConnect,
  label = "Connect Wallet",
  connectButtonClassName,
}: ConnectWalletProps) => {
  const mounted = useMounted();
  const account = useActiveAccount();
  const router = useRouter();

  const metadata = useConnectMetadata();
  const { basename, isLoadingBasename } = useBasename(account?.address);

  useRedirectOnFirstConnect({ account, onConnect, router });
  const displayName = getDisplayName({
    account,
    basename,
    isLoadingBasename,
    label,
  });

  const renderConnectedDetailsButton = () => {
    return (
      <span
        className="inline-flex h-10 cursor-pointer min-w-[140px] max-w-[220px] items-center justify-center rounded-md bg-[#454ADE] px-3 text-sm font-medium text-white shadow-sm ring-1 ring-white/10 hover:bg-[#3f44d0] active:bg-[#373bba"
      >
        <span className="truncate">
          {displayName}
        </span>
      </span>
    );
  };

  if (!mounted) {
    return (
      <span
        className={
          connectButtonClassName ||
          "inline-flex h-10 min-w-[140px] items-center justify-center rounded-md bg-[#454ADE] px-3 text-sm font-medium text-white"
        }
      >
        {label}
      </span>
    );
  }

  return (
    <div>
      <ConnectButton
        client={thirdwebClient}
        appMetadata={metadata}
        connectButton={{
          label: account ? displayName : label,
          className: connectButtonClassName,
        }}
        detailsButton={{
          render: renderConnectedDetailsButton,
        }}
        wallets={wallets}
        connectModal={{ size: "compact" }}
        chain={activeChain}
        chains={[activeChain]}
        theme={darkTheme({
          colors: {
            primaryButtonBg: "#454ADE",
            primaryButtonText: "hsl(0, 0%, 100%)",
          },
        })}
      />
    </div>
  );
};

// The Stellar button has no modal: Freighter shows its own prompt. Once
// connected it shows the address, and signing in follows on its own.
const StellarConnectWallet = ({
  onConnect,
  label = "Connect Wallet",
  connectButtonClassName,
}: ConnectWalletProps) => {
  const mounted = useMounted();
  const account = useActiveAccount();
  const router = useRouter();
  const { connect, status } = useStellarWallet();

  useRedirectOnFirstConnect({ account, onConnect, router });

  const className =
    connectButtonClassName ||
    "inline-flex h-10 min-w-[140px] items-center justify-center rounded-md bg-[#454ADE] px-3 text-sm font-medium text-white";

  if (!mounted || !account?.address) {
    return (
      <button
        type="button"
        className={className}
        disabled={!mounted || status === "connecting"}
        onClick={() => void connect()}
      >
        {status === "connecting" ? "Connecting..." : label}
      </button>
    );
  }

  return (
    <span className={className}>
      <span className="truncate">{`${account.address.slice(0, 6)}...${account.address.slice(-4)}`}</span>
    </span>
  );
};

const ConnectWallet = (props: ConnectWalletProps) =>
  CHAIN_KIND === "stellar" ? <StellarConnectWallet {...props} /> : <EvmConnectWallet {...props} />;

export default ConnectWallet;
