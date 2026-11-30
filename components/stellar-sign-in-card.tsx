"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { retryAutoAuthenticate, useSharedAuthState } from "@/hooks/useAutoAuthenticate";
import { isFreighterAvailable } from "@/lib/wallet/freighter";
import { useActiveAccount } from "@/lib/wallet/react";
import { useStellarWallet } from "@/lib/wallet/stellar-wallet";

const FREIGHTER_URL = "https://www.freighter.app";

/**
 * Sign-in for a Stellar build. There is one way in, the Freighter extension,
 * which holds the user's key and signs the sign-in message.
 *
 * It behaves like the card it stands in for: connecting is followed by signing
 * in and a redirect that this card does not see, so it stays locked until the
 * one AutoAuthenticate at the root reports, and offers a real retry if that
 * stalls.
 */
export default function StellarSignInCard() {
  const router = useRouter();
  const { connect, status, error } = useStellarWallet();
  const account = useActiveAccount();
  const auth = useSharedAuthState();
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [timedOut, setTimedOut] = useState(false);

  useEffect(() => {
    let live = true;
    void isFreighterAvailable().then((ok) => live && setInstalled(ok));
    return () => {
      live = false;
    };
  }, []);

  const stuck =
    Boolean(account?.address) && !auth.isLoading && !auth.isAuthenticated && Boolean(auth.error);

  useEffect(() => {
    if (!account?.address || auth.isAuthenticated) {
      setTimedOut(false);
      return;
    }
    const timer = setTimeout(() => setTimedOut(true), 15_000);
    return () => clearTimeout(timer);
  }, [account?.address, auth.isAuthenticated]);

  useEffect(() => {
    if (stuck) toast.error(auth.error || "Could not sign you in. Please try again.");
    else if (timedOut) toast.error("Sign-in is taking longer than expected. Please try again.");
  }, [stuck, timedOut, auth.error]);

  useEffect(() => {
    if (error) toast.error(error);
  }, [error]);

  const canRetry = stuck || timedOut;
  const connecting = status === "connecting";
  const busy = connecting || (Boolean(account?.address) && !canRetry);

  return (
    <div
      aria-busy={busy}
      className={`relative w-full max-w-[532px] rounded-[40px] p-6 shadow-[0px_4px_78px_31px_rgba(69,74,222,0.08)] outline outline-[0.5px] outline-offset-[-0.5px] outline-brand-indigo-50 sm:p-10 ${
        busy ? "cursor-wait [&_*]:pointer-events-none" : ""
      }`}
    >
      {busy ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-[40px] bg-white/70 backdrop-blur-[1px]">
          <div className="flex flex-col items-center gap-3">
            <span className="size-8 animate-spin rounded-full border-2 border-brand-indigo-100 border-t-brand-indigo" />
            <span className="font-inter text-sm text-gray-600">
              {account?.address ? "Signing you in..." : "Waiting for Freighter..."}
            </span>
          </div>
        </div>
      ) : null}

      {canRetry && account?.address ? (
        <div className="absolute inset-0 z-10 flex items-center justify-center rounded-[40px] bg-white/90 backdrop-blur-[1px]">
          <div className="flex flex-col items-center gap-3 px-6 text-center">
            <span className="font-inter text-sm text-gray-600">
              {auth.error || "Sign-in did not go through."}
            </span>
            <button
              type="button"
              onClick={() => {
                setTimedOut(false);
                retryAutoAuthenticate();
              }}
              className="rounded-full bg-brand-indigo px-6 py-2 font-inter text-sm font-medium text-white transition-colors hover:opacity-90"
            >
              Try again
            </button>
          </div>
        </div>
      ) : null}

      <div className="flex flex-col items-center gap-8">
        <div className="flex w-full items-center justify-between">
          <span className="font-nohemi text-3xl text-zinc-800">Sign In</span>
          <button
            type="button"
            onClick={() => router.push("/")}
            aria-label="Close and return to the homepage"
            className="flex h-14 w-14 items-center justify-center rounded-full border-[0.5px] border-brand-indigo-100 bg-brand-indigo-50 transition-colors hover:bg-brand-indigo-100"
          >
            <Image src="/icons/close-circle.svg" alt="" width={24} height={24} aria-hidden />
          </button>
        </div>

        <div className="flex w-full flex-col gap-4">
          <button
            type="button"
            disabled={busy || installed === false}
            onClick={() => void connect()}
            className="flex h-14 w-full items-center justify-center rounded-lg bg-brand-indigo px-6 font-inter text-base font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            Continue with Freighter
          </button>

          {installed === false ? (
            <p className="font-inter text-sm text-gray-600">
              Freighter was not found in this browser.{" "}
              <a
                href={FREIGHTER_URL}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-brand-indigo underline"
              >
                Install it
              </a>{" "}
              and reload this page.
            </p>
          ) : (
            <p className="font-inter text-sm text-gray-500">
              You will be asked to approve the connection, then to sign a message that proves the
              account is yours. It does not cost anything.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
