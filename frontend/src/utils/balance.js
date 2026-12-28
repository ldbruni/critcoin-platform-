// The single way the app reads a CritCoin balance.
//
// Balances come from the database ledger, never from the chain. Students verify
// on-chain state on Sepolia Etherscan via the links in components/ChainLink.js.
// See ARCHITECTURE.md, "Balance authority".
//
// Do not reintroduce contract.balanceOf() here or in any page.

const API_BASE = process.env.REACT_APP_API_URL || "http://localhost:3001";

// The balance, or null when it couldn't be read. Never 0 for a failed read: that
// tells a student their CritCoin is gone.
export async function fetchBalance(wallet) {
  if (!wallet) return null;

  try {
    const res = await fetch(`${API_BASE}/api/explorer/balance/${wallet}`);
    if (!res.ok) {
      console.error("Balance fetch failed:", res.status);
      return null;
    }
    const data = await res.json();
    const balance = Number(data.balance ?? NaN);
    return Number.isFinite(balance) ? balance : null;
  } catch (err) {
    console.error("Balance fetch error:", err);
    return null;
  }
}
