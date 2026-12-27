// The one way a page sends CritCoin from a student's wallet.
//
// Before MetaMask opens: the student is signed in for long enough, and the
// server checks the critique limit and sets the amount aside
// (backend/lib/critique.js). If either can't be done, MetaMask doesn't open: a
// transfer can't be taken back.
//
// After it: the server is told the hash straight away and checks the blockchain
// itself (backend/lib/sends.js). From here on nothing may ask the student to
// sign in or send again.
import { ethers } from "ethers";
import deployed from "../contracts/sepolia.json";
import { authorizedFetch, ensureSignedIn, quietFetch, sessionHeaders, SignInStopped } from "./session";

const API = `${process.env.REACT_APP_API_URL || "http://localhost:3001"}/api/critique`;
const ADMIN_WALLET = process.env.REACT_APP_ADMIN_WALLET?.toLowerCase() || "0xc69c361d300aeaad0aee95bd1c753e62298f92e9";
const TIMEOUT_MS = 10000;
// Long enough to finish in MetaMask and report the result.
const SIGN_IN_LASTS_MS = 15 * 60 * 1000;

// Stopped before MetaMask opened. `reason`: over | elsewhere | cancelled | unavailable | signin | wallet | amount
export class SendStopped extends Error {
  constructor(reason, message, status) {
    super(message);
    this.reason = reason;
    this.status = status; // the limit figures, when the server sent them
  }
}

async function request(send, path, body) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await send(`${API}${path}`, {
      signal: controller.signal,
      ...(body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    });
  } finally {
    clearTimeout(timer);
  }
}

// Signed in: { signedIn: true, open, project, limit figures, sends }. Otherwise
// only whether a critique is open.
export async function fetchCritiqueStatus() {
  const res = await request((url, options) => fetch(url, { ...options, headers: sessionHeaders() }), "/status");
  if (!res.ok) throw new Error(`Critique status: HTTP ${res.status}`);
  const status = await res.json();
  if (typeof status.open !== "boolean") throw new Error("Critique status: unexpected answer");
  return status;
}

// Reports about a send (its hash, or that it was cancelled) are kept here until
// the server has them, so a dropped connection, a closed page or an expired
// sign-in only delays them. One entry per send: the latest report wins.
const OUTBOX_KEY = "critcoin.holdReports";
let outboxMemory = {}; // when localStorage is unavailable
const readOutbox = () => {
  try { return JSON.parse(localStorage.getItem(OUTBOX_KEY)) || {}; } catch { return outboxMemory; }
};
const writeOutbox = (entries) => {
  outboxMemory = entries;
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(entries)); } catch { /* kept in memory */ }
};
const discard = (id, report) => {
  const entries = readOutbox();
  if (JSON.stringify(entries[id]) !== JSON.stringify(report)) return false; // a newer one arrived meanwhile
  delete entries[id];
  writeOutbox(entries);
  return true;
};

async function deliver(id, attempts) {
  for (let attempt = 1; attempt <= attempts; attempt++) {
    const report = readOutbox()[id];
    if (!report) return;
    try {
      // Names the sender, so the server refuses it for any other account.
      const res = await request(quietFetch, report.path, report.body);
      if (!res) return; // not signed in; kept for the next sign-in
      const otherAccount = res.status === 403;
      if (otherAccount) return;
      // 400/404: the server doesn't know this send, so retrying can't help.
      if (res.ok || res.status === 400 || res.status === 404) {
        if (discard(id, report)) return;
        attempt--;
        continue;
      }
    } catch { /* retried below */ }
    if (attempt < attempts) await new Promise((r) => setTimeout(r, attempt * 2000));
  }
}

const report = (id, path, body) => {
  writeOutbox({ ...readOutbox(), [id]: { path, body } });
  return deliver(id, 4);
};

export const flushReports = () => Promise.all(Object.keys(readOutbox()).map((id) => deliver(id, 1)));

// Asks the server whether MetaMask may open. Resolves to a hold id, or null when
// no limit applies. Throws SendStopped otherwise.
async function reserve({ from, to, amount, projectId, askRepeat }) {
  try {
    await ensureSignedIn(SIGN_IN_LASTS_MS);
    await flushReports();
  } catch (err) {
    if (err instanceof SignInStopped) throw new SendStopped("signin", "You need to sign in before sending, so nothing was sent.");
    throw err;
  }
  let confirmRepeat = false;
  for (;;) {
    const holdId = ethers.utils.hexlify(ethers.utils.randomBytes(16)).slice(2);
    let answer;
    try {
      const body = { holdId, fromWallet: from, toWallet: to, amount, projectId, confirmRepeat };
      let res = await request(quietFetch, "/reserve", body);
      // The server no longer accepts the sign-in: ask for a new one now, before
      // any coins move. (Not timed: the student may take a while to sign.)
      if (!res) res = await authorizedFetch(`${API}/reserve`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      answer = await res.json();
      if (!["ok", "exempt", "over", "repeat", "elsewhere"].includes(answer.status)) throw new Error("unexpected answer");
    } catch (err) {
      if (err instanceof SignInStopped) throw new SendStopped("signin", "You need to sign in before sending, so nothing was sent.");
      console.error("Critique limit check failed:", err);
      report(holdId, "/release", { holdId, fromWallet: from }); // in case it was held but the answer got lost
      throw new SendStopped("unavailable", "Couldn't check your critique limit, so nothing was sent. Check your connection and try again.");
    }

    if (answer.status === "exempt") return null;
    if (answer.status === "ok") return holdId;
    if (answer.status === "elsewhere") {
      throw new SendStopped("elsewhere", `Nothing was sent. The critique is for Project ${answer.project}, so you can only send CritCoin to Project ${answer.project} works until it ends.`);
    }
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
// transaction hash. `onSubmitted(hash, replaced)` runs as soon as the network
// has the transfer, and again if "Speed up" gives it a new hash; `onFailed(hash)`
// if it was cancelled or failed after all; `onReported` whenever the server has
// been told what became of it.
//
// Throws SendStopped if MetaMask never opened. Any other error is the wallet's
// or the network's; `err.submittedHash` is set when the transfer went out but
// its result isn't known.
export async function sendCritCoin({ wallet, to, amount, projectId, askRepeat, onSubmitted, onFailed, onReported }) {
  const value = Number(amount);
  if (!Number.isSafeInteger(value) || value <= 0) throw new SendStopped("amount", "Enter a whole number of CritCoin greater than 0.");

  // Check the account MetaMask will really send from: it may have been switched
  // since the page loaded.
  const provider = new ethers.providers.Web3Provider(window.ethereum);
  const from = await provider.getSigner().getAddress();
  if (from.toLowerCase() !== wallet.toLowerCase()) {
    throw new SendStopped("wallet", "MetaMask has switched to a different account. Reload this page, then send again.");
  }

  const holdId = from.toLowerCase() === ADMIN_WALLET ? null : await reserve({ from, to, amount: value, projectId, askRepeat });
  let hash = null;
  let reportId = holdId;
  const tell = (path, body) => {
    reportId = reportId || body.txHash;
    if (reportId) report(reportId, path, { ...body, fromWallet: from, ...(holdId && { holdId }) }).then(onReported);
  };
  const sent = (txHash, replaces) => {
    tell("/submitted", { txHash, toWallet: to, amount: value, projectId, replaces });
    onSubmitted?.(txHash, replaces);
  };

  // Report the hash the moment MetaMask returns it, before ethers looks it up.
  const signer = provider.getSigner(from);
  const send = signer.sendUncheckedTransaction.bind(signer);
  signer.sendUncheckedTransaction = async (transaction) => {
    hash = await send(transaction);
    sent(hash);
    return hash;
  };

  try {
    const contract = new ethers.Contract(deployed.address, deployed.abi, signer);
    const tx = await contract.transfer(to, value);
    await tx.wait();
    return hash;
  } catch (err) {
    if (!hash) {
      tell("/release", {}); // rejected, or failed before it was sent
      throw err;
    }
    if (err.code === "TRANSACTION_REPLACED") {
      // "Speed up" in MetaMask: same transfer, new hash.
      if (!err.cancelled && err.receipt?.status !== 0) {
        sent(err.replacement.hash, hash);
        return err.replacement.hash;
      }
      tell("/release", { txHash: hash });
      onFailed?.(hash);
      throw Object.assign(new Error("The transaction was cancelled. No CritCoin moved."), { cancelled: err.cancelled });
    }
    if (err.code === "CALL_EXCEPTION") {
      tell("/release", { txHash: hash });
      onFailed?.(hash);
      throw new Error("The transfer failed on chain. No CritCoin moved.");
    }
    err.submittedHash = hash; // still counted; the server keeps checking
    throw err;
  }
}
