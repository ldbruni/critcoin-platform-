// Who is here, for the pages that show it: the wallet MetaMask already shares with
// the site (nobody who is signed in is asked to connect again), its profile, and
// its balance from the ledger (never from the chain).
//
// "Couldn't be read" is kept apart from "there isn't one", so a dropped
// connection never shows 0 CritCoin or asks someone to create a profile they have.
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchBalance } from "../utils/balance";
import { connectAccount, useSession } from "../utils/session";
import { BASE } from "./common";

// balance: a number, or null. profile: theirs, or null. Each has its state:
// "loading" | "ready" | "failed". Only "ready" makes a null profile mean "none".
const UNKNOWN = { balance: null, balanceState: "loading", profile: null, profileState: "loading" };

export default function useAccount() {
  const { wallet } = useSession();
  const [account, setAccount] = useState(UNKNOWN);
  const latest = useRef(null);
  latest.current = wallet;

  const loadBalance = useCallback(async () => {
    setAccount((a) => (a.balanceState === "failed" ? { ...a, balanceState: "loading" } : a));
    const balance = await fetchBalance(wallet);
    if (latest.current === wallet) setAccount((a) => ({ ...a, balance, balanceState: balance === null ? "failed" : "ready" }));
  }, [wallet]);

  const loadProfile = useCallback(async () => {
    setAccount((a) => ({ ...a, profileState: a.profile ? a.profileState : "loading" }));
    let next;
    try {
      const res = await fetch(`${BASE}/profiles/${wallet}`);
      if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
      next = { profile: res.ok ? await res.json() : null, profileState: "ready" };
    } catch (err) {
      console.error("Profile fetch error:", err);
      next = { profile: null, profileState: "failed" };
    }
    if (latest.current === wallet) setAccount((a) => ({ ...a, ...next }));
  }, [wallet]);

  useEffect(() => {
    setAccount(UNKNOWN);
    if (!wallet) return;
    loadBalance();
    loadProfile();
  }, [wallet, loadBalance, loadProfile]);

  const connect = async (event) => {
    try {
      await connectAccount(event);
    } catch (err) {
      console.error("Wallet connect error:", err);
    }
  };
  return { ...account, wallet, connect, loadBalance, loadProfile };
}
