// The one way a page sends CritCoin from a student's wallet.
//
// Before MetaMask opens, the server checks the critique limit and sets the
// amount aside (backend/lib/critique.js). If that check can't be made, MetaMask
// doesn't open: a transfer can't be taken back. Used by the Projects page and
// the homepage, so both count toward the same limit.
import { ethers } from "ethers";
import deployed from "../contracts/sepolia.json";

const API = `${process.env.REACT_APP_API_URL || "http://localhost:3001"}/api/critique`;
const ADMIN_WALLET = process.env.REACT_APP_ADMIN_WALLET?.toLowerCase() || "0xc69c361d300aeaad0aee95bd1c753e62298f92e9";
const TIMEOUT_MS = 10000;

// Stopped before MetaMask opened. `reason`: over | cancelled | unavailable | wallet | amount
export class SendStopped extends Error {
  constructor(reason, message, status) {
    super(message);
    this.reason = reason;
    this.status = status; // the limit figures, when the server sent them
  }
}

async function request(path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${API}${path}`, {
      signal: controller.signal,
      ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCritiqueStatus(wallet) {
  const res = await request(`/status/${wallet}`);
  if (!res.ok) throw new Error(`Critique status: HTTP ${res.status}`);
  const status = await res.json();
  if (typeof status.open !== "boolean") throw new Error("Critique status: unexpected answer");
  return status;
}

// Reports about a hold (its hash, or that it was cancelled) are kept here until
// the server has them, so a dropped connection or a closed page doesn't leave
// the limit wrong. One entry per hold: the latest report wins.
const OUTBOX_KEY = "critcoin.holdReports";
let outboxMemory = {}; // when localStorage is unavailable
const readOutbox = () => {
  try { return JSON.parse(localStorage.getItem(OUTBOX_KEY)) || {}; } catch { return outboxMemory; }
};
const writeOutbox = (entries) => {
  outboxMemory = entries;
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(entries)); } catch { /* kept in memory */ }
};

async function deliver(holdId, attempts) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const report = readOutbox()[holdId];
    if (!report) return;
    try {
      const res = await request(report.path, { holdId, ...report.body });
      // 400/404: the server doesn't know this hold, so retrying can't help.
      if (res.ok || res.status === 400 || res.status === 404) {
        const entries = readOutbox();
        if (JSON.stringify(entries[holdId]) === JSON.stringify(report)) {
          delete entries[holdId];
          writeOutbox(entries);
          return;
        }
        attempt--; // a newer report arrived meanwhile; send that one
        continue;
      }
    } catch { /* retried below */ }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, attempt * 2000));
  }
}

const report = (holdId, path, body = {}) => {
  writeOutbox({ ...readOutbox(), [holdId]: { path, body } });
  return deliver(holdId, 4);
};

export const flushReports = () => Promise.all(Object.keys(readOutbox()).map((holdId) => deliver(holdId, 1)));

// Asks the server whether MetaMask may open. Resolves to a hold id, or null when
// no limit applies. Throws SendStopped otherwise.
async function reserve({ from, to, amount, askRepeat }) {
  await flushReports();
  let confirmRepeat = false;
  for (;;) {
    const holdId = ethers.utils.hexlify(ethers.utils.randomBytes(16)).slice(2);
    let answer;
    try {
      const res = await request("/reserve", { holdId, fromWallet: from, toWallet: to, amount, confirmRepeat });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      answer = await res.json();
      if (!["ok", "exempt", "over", "repeat"].includes(answer.status)) throw new Error("unexpected answer");
    } catch (err) {
      console.error("Critique limit check failed:", err);
      report(holdId, "/release"); // in case it was held but the answer got lost
      throw new SendStopped("unavailable", "Couldn't check your critique limit, so nothing was sent. Check your connection and try again.");
    }

    if (answer.status === "exempt") return null;
    if (answer.status === "ok") return holdId;
    if (answer.status === "over") {
      const left = answer.remaining.toLocaleString();
      throw new SendStopped("over", answer.remaining > 0
        ? `That's more than you have left. You can invest up to ${left} more CritCoin this critique.`
        : "You have 0 left to invest this critique.", answer);
    }
    if (!(await askRepeat(answer))) throw new SendStopped("cancelled", "");
    confirmRepeat = true;
  }
}

// Sends `amount` CritCoin and waits for it to be mined. Resolves to the real
// transaction hash. `onSubmitted` runs as soon as the network has the transfer,
// `onReported` whenever the server has been told what became of it.
//
// Throws SendStopped if MetaMask never opened. Any other error is the wallet's
// or the network's; `err.submittedHash` is set when the transfer went out but
// its result isn't known.
export async function sendCritCoin({ wallet, to, amount, askRepeat, onSubmitted, onReported }) {
  const value = Number(amount);
  if (!Number.isSafeInteger(value) || value <= 0) throw new SendStopped("amount", "Enter a whole number of CritCoin greater than 0.");

  // Check the account MetaMask will really send from: it may have been switched
  // since the page loaded.
  const provider = new ethers.providers.Web3Provider(window.ethereum);
  const from = await provider.getSigner().getAddress();
  if (from.toLowerCase() !== wallet.toLowerCase()) {
    throw new SendStopped("wallet", "MetaMask has switched to a different account. Reload this page, then send again.");
  }

  const holdId = from.toLowerCase() === ADMIN_WALLET ? null : await reserve({ from, to, amount: value, askRepeat });
  const tell = (path, body) => { if (holdId) report(holdId, path, body).then(onReported); };

  // Report the hash the moment MetaMask returns it, before ethers looks it up.
  const signer = provider.getSigner(from);
  const send = signer.sendUncheckedTransaction.bind(signer);
  let hash = null;
  signer.sendUncheckedTransaction = async (transaction) => {
    hash = await send(transaction);
    tell("/submitted", { txHash: hash });
    onSubmitted?.(hash);
    return hash;
  };

  try {
    const contract = new ethers.Contract(deployed.address, deployed.abi, signer);
    const tx = await contract.transfer(to, value);
    await tx.wait();
    return hash;
  } catch (err) {
    if (!hash) {
      tell("/release"); // rejected, or failed before it was sent
      throw err;
    }
    if (err.code === "TRANSACTION_REPLACED") {
      // "Speed up" in MetaMask: same transfer, new hash.
      if (!err.cancelled && err.receipt?.status !== 0) {
        tell("/submitted", { txHash: err.replacement.hash });
        return err.replacement.hash;
      }
      tell("/release");
      throw Object.assign(new Error("The transaction was cancelled. No CritCoin moved."), { cancelled: err.cancelled });
    }
    if (err.code === "CALL_EXCEPTION") {
      tell("/release");
      throw new Error("The transfer failed on chain. No CritCoin moved.");
    }
    err.submittedHash = hash; // still counted; the chain sync settles it
    throw err;
  }
}
