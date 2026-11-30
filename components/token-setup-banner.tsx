"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { PillButton } from "@/components/ui/pill-button"
import { useActiveAccount } from "@/lib/wallet/react"
import { CHAIN_KIND } from "@/lib/wallet/chain"
import { getTokenConfig } from "@/lib/token"

/**
 * Shown only on Stellar, to an account that cannot hold the payroll token yet.
 * Until it opts in, a payment to it fails and takes the rest of the batch with
 * it. Only that account can sign the opt-in, so this asks for exactly one
 * wallet approval.
 */
export default function TokenSetupBanner() {
  const account = useActiveAccount()
  const address = account?.address
  const [needsSetup, setNeedsSetup] = useState(false)
  const [symbol, setSymbol] = useState("")
  const [busy, setBusy] = useState(false)

  const check = useCallback(async () => {
    if (CHAIN_KIND !== "stellar" || !address) return false
    try {
      const res = await fetch("/api/token/setup", { credentials: "include" })
      if (!res.ok) return false
      const payload = await res.json()
      return (payload.data ?? payload).ready === false
    } catch {
      return false
    }
  }, [address])

  useEffect(() => {
    let cancelled = false
    check().then((missing) => {
      if (!cancelled) setNeedsSetup(missing)
    })
    getTokenConfig()
      .then((t) => !cancelled && setSymbol(t.symbol))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [check])

  if (CHAIN_KIND !== "stellar" || !needsSetup) return null

  const handleSetup = async () => {
    if (!address) return
    setBusy(true)
    try {
      const [token, { addTrustline, issuerOf }] = await Promise.all([
        getTokenConfig(),
        import("@/lib/wallet/trustline"),
      ])
      const issuer = issuerOf(token.name)
      if (!issuer) throw new Error("This token cannot be set up from here.")

      await addTrustline({ code: token.symbol, issuer, source: address })
      toast.success(`${token.symbol} is set up on your wallet`)
      setNeedsSetup(await check())
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not set up the token")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mb-4 flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-amber-900">
        Your wallet can&apos;t receive {symbol || "the payroll token"} yet. Set it up once so
        payments to you go through.
      </p>
      <PillButton tone="primary" onClick={handleSetup} disabled={busy}>
        {busy ? <Loader2 size={16} className="animate-spin" /> : null}
        {busy ? "Waiting for your wallet..." : `Set up ${symbol || "token"}`}
      </PillButton>
    </div>
  )
}
