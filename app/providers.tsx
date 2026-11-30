"use client"

import type React from "react"
import { Toaster } from "sonner"
import { AutoConnect } from "thirdweb/react"
import { thirdwebClient, wallets } from "@/app/client"
import { activeChain } from "@/constants/chain"
import { GlobalLoadingProvider } from "@/lib/global-loading"
import BackendSyncQueueFlusher from "@/components/BackendSyncQueueFlusher"
import WalletServiceNotice from "@/components/WalletServiceNotice"
import { useAutoAuthenticate } from "@/hooks/useAutoAuthenticate"
import { CHAIN_KIND } from "@/lib/wallet/chain"
import { StellarWalletProvider } from "@/lib/wallet/stellar-wallet"

/**
 * Signing in follows the wallet, not the route.
 *
 * Mounted once at the root because a connected wallet on a page that did not
 * mount this was a deadlock: nothing signed the user in, and the redirect that
 * would have carried them somewhere that did waits for a session that was never
 * coming. Mounting it per layout is what created that gap.
 *
 * Exactly one instance. Two would each hold their own in-progress flag and both
 * ask the wallet to sign, which is two prompts for one sign-in.
 */
function AutoAuthenticate() {
  useAutoAuthenticate()
  return null
}

// Holds the wallet for a Stellar build. An evm build keeps thirdweb's, which
// lives in the root layout, so there is nothing to mount.
function WalletRoot({ children }: Readonly<{ children: React.ReactNode }>) {
  return CHAIN_KIND === "stellar" ? <StellarWalletProvider>{children}</StellarWalletProvider> : <>{children}</>
}

export default function Providers({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <GlobalLoadingProvider>
      <WalletRoot>
      {/* ThirdwebProvider does not restore a stored wallet by itself. Without
          this, connection status never leaves "connecting" on a reload and
          every guarded page waits on a wallet that is never re-attached.

          Restoring a smart account runs close to the 15s default, and being
          cancelled drops the user at "connect your wallet" with a session they
          already hold, so the budget is raised well past it. */}
      {CHAIN_KIND === "stellar" ? null : (
        <AutoConnect
          client={thirdwebClient}
          wallets={wallets}
          chain={activeChain}
          timeout={60_000}
        />
      )}
      <WalletServiceNotice />
      <AutoAuthenticate />
      {children}
      <BackendSyncQueueFlusher />
      <Toaster richColors closeButton />
      </WalletRoot>
    </GlobalLoadingProvider>
  )
}
