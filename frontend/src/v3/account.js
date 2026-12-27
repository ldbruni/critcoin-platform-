// Connecting the wallet for pages that show who you are: your profile, if you
// have one, and your balance from the ledger (never from the chain).
import { useEffect, useState } from "react";
import { fetchBalance } from "../utils/balance";
import { connectAccount } from "../utils/session";
import { BASE } from "./common";

export default function useAccount() {
  const [account, setAccount] = useState({ wallet: null, profile: null, balance: 0, ready: false });

  const connect = async (event) => {
    try {
      const wallet = await connectAccount(event);
      setAccount((a) => ({ ...a, wallet }));
      const balance = await fetchBalance(wallet);
      setAccount((a) => ({ ...a, balance }));
      try {
        const res = await fetch(`${BASE}/profiles/${wallet}`);
        const profile = res.ok ? await res.json() : null;
        // `ready`: the server answered, so no profile means there isn't one.
        setAccount((a) => ({ ...a, profile, ready: res.ok || res.status === 404 }));
      } catch (err) {
        console.error("Profile fetch error:", err);
      }
    } catch (err) {
      console.error("Wallet connect error:", err);
    }
  };
  return { ...account, connect };
}
