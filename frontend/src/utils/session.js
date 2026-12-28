// Which wallet is connected, and whether it has signed in.
//
// Signing in is one free signature that lasts about 12 hours
// (backend/lib/session.js). The token goes in the Authorization header: the
// site and the API are on different domains, and phone browsers drop such
// cookies. It is kept in localStorage because phones close background tabs.
//
//   authorizedFetch  a request as the signed-in wallet. Asks for a signature
//                    first if there isn't a current one, then carries on, so
//                    whatever was typed is still there
//   quietFetch       the same, but never asks
//   sessionHeaders   for reads that show more to a signed-in student
//
// components/SignInBar.js shows every step and every failure. Never let a
// sign-in that can't start fail silently: the old attempt at this did, and all
// anyone saw was that MetaMask never opened.
import { useSyncExternalStore } from "react";
import { ethers } from "ethers";

const API = `${process.env.REACT_APP_API_URL || "http://localhost:3001"}/api/auth`;
const KEY = "critcoin.session";
const TIMEOUT_MS = 15000;
const CHECK_MS = 4000;
const LOOK_MS = 1000;
// A sign-in about to run out counts as over.
const MARGIN_MS = 60 * 1000;

// The signature was refused, or couldn't be asked for. SignInBar shows why, so
// a page only has to stop.
export class SignInStopped extends Error {}

let memory = null; // when localStorage is unavailable
function read() {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY));
    return stored?.token && stored.wallet && stored.until ? stored : null;
  } catch { return memory; }
}
function write(session) {
  memory = session;
  try {
    if (session) localStorage.setItem(KEY, JSON.stringify(session));
    else localStorage.removeItem(KEY);
  } catch { /* kept in memory */ }
}

// step: null | "starting" | "waiting" (MetaMask should be asking)
// checked: MetaMask has said which account it already shares, if any, or isn't
// there. Until then nobody is asked to connect.
// hasWallet: this browser has MetaMask. Its own phone browser can add it a moment
// after the page loads, so it is looked for, not just read once.
let state = { checked: false, hasWallet: Boolean(window.ethereum), wallet: null, session: null, step: null, problem: null, accountChanges: 0 };
const listeners = new Set();
function set(changes) {
  state = { ...state, ...changes };
  listeners.forEach((l) => l());
}
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };
export const useSession = () => useSyncExternalStore(subscribe, () => state);

// This wallet's sign-in, if it lasts at least `ms` more.
function current(ms = MARGIN_MS) {
  const session = read();
  return session && session.wallet === state.wallet && session.until - Date.now() > ms ? session : null;
}
const sync = () => {
  const session = current();
  if (session?.token !== state.session?.token) set({ session });
};

async function post(path, body, token) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${API}${path}`, {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify(body)
    });
  } finally { clearTimeout(timer); }
}

function forget() {
  const session = read();
  write(null);
  set({ session: null });
  return session;
}
export function signOut() {
  const session = forget();
  set({ problem: null });
  if (session) post("/sign-out", {}, session.token).catch(() => {});
}

let asking = null; // { wallet, promise, resolve, reject, attempt, open: requests MetaMask hasn't answered }

async function attempt(request) {
  let mine = ++request.attempt;
  const stop = (message) => {
    if (asking !== request || mine !== request.attempt) return; // a newer try is running
    asking = null;
    set({ step: null, problem: message });
    request.reject(new SignInStopped(message));
  };

  set({ step: "starting", problem: null });
  let start;
  try {
    const res = await post("/nonce", { wallet: request.wallet });
    start = await res.json().catch(() => ({}));
    if (!res.ok || !start.message) return stop(start.error || "Sign-in isn't available right now. The site may be updating. Try again in a minute.");
  } catch {
    return stop("Couldn't reach CritCoin to start signing in. Check your connection and try again.");
  }

  if (asking === request) set({ step: "waiting" });
  let signature;
  request.open++;
  try {
    signature = await window.ethereum.request({
      method: "personal_sign",
      params: [ethers.utils.hexlify(ethers.utils.toUtf8Bytes(start.message)), request.wallet]
    });
    request.open--;
  } catch (err) {
    request.open--;
    if (request.open) return; // an earlier request is still in MetaMask, and signing that one works too
    mine = request.attempt;
    if (err?.code === 4001) return stop("You're not signed in, because the signature was declined. Signing is free and moves no coins.");
    if (err?.code === -32002) return stop("MetaMask already has a request waiting. Open MetaMask, finish or close it, then try again.");
    console.error("Signature error:", err);
    return stop(`MetaMask couldn't sign${err?.message ? `: ${err.message}` : ""}. Open MetaMask, check it's unlocked, then try again.`);
  }

  try {
    const res = await post("/verify", { nonce: start.nonce, signature });
    const session = await res.json().catch(() => ({}));
    if (!res.ok || !session.token) return stop(session.error || "Sign-in didn't finish. Try again.");
    if (asking !== request) return; // the account changed, or another try finished
    // Timed on this device's own clock, which may be wrong.
    write({ token: session.token, wallet: session.wallet, until: Date.now() + session.lasts });
    asking = null;
    set({ step: null, problem: null, session: current() });
    request.resolve(session.token);
  } catch {
    stop("Couldn't reach CritCoin to finish signing in. Check your connection and try again.");
  }
}

// Resolves to a token, or throws SignInStopped. Everything that needs a sign-in
// at the same moment shares one request.
export function signIn() {
  if (!state.wallet) return Promise.reject(new SignInStopped("Connect your wallet first."));
  if (asking) return asking.promise;
  const request = { wallet: state.wallet, attempt: 0, open: 0 };
  request.promise = new Promise((resolve, reject) => Object.assign(request, { resolve, reject }));
  request.promise.catch(() => {}); // shown by SignInBar even if nobody waits for it
  asking = request;
  attempt(request);
  return request.promise;
}
// MetaMask sometimes hides a request. Asks again for the same thing.
export const askAgain = () => (asking ? attempt(asking) : signIn().catch(() => {}));

// `lasting`: how much longer the sign-in must be good for.
export async function ensureSignedIn(lasting) {
  const session = current(lasting);
  return session ? session.token : signIn();
}

export function sessionHeaders(headers = {}) {
  const session = current();
  return session ? { ...headers, Authorization: `Bearer ${session.token}` } : headers;
}

const withToken = (url, options, token) =>
  fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } });
// Only drops the sign-in that was refused, not a newer one.
const expired = (token) => { if (read()?.token === token) forget(); };

export async function authorizedFetch(url, options = {}) {
  const token = await ensureSignedIn();
  const res = await withToken(url, options, token);
  if (res.status !== 401) return res;
  // Refused before anything was done, so it's safe to repeat.
  expired(token);
  return withToken(url, options, await signIn());
}

export async function quietFetch(url, options = {}) {
  const session = current();
  if (!session) return null;
  const res = await withToken(url, options, session.token);
  if (res.status === 401) { expired(session.token); return null; }
  return res;
}

// The connected accounts, whoever reported them. A different account signs the
// old one out and asks the new one to sign in.
let lastWallet = null;
function accounts(list) {
  const wallet = list?.[0]?.toLowerCase() || null;
  if (wallet === state.wallet) return sync();
  if (asking && asking.wallet !== wallet) {
    const request = asking;
    asking = null;
    request.reject(new SignInStopped("MetaMask switched to a different account."));
    set({ step: null, problem: null });
  }
  if (!wallet) return set({ wallet: null, session: null }); // locked, not switched
  const switched = Boolean(lastWallet) && lastWallet !== wallet;
  if (read() && read().wallet !== wallet) signOut();
  lastWallet = wallet;
  state = { ...state, wallet };
  set({ session: current(), problem: null, accountChanges: state.accountChanges + (switched ? 1 : 0) });
  if (switched && !current()) signIn().catch(() => {});
}

// Asks MetaMask for the account. From a button (`event`), goes on to sign in.
export async function connectAccount(event) {
  if (!window.ethereum) throw new Error("No wallet in this browser");
  const list = await window.ethereum.request({ method: "eth_requestAccounts" });
  accounts(list);
  if (event && !current()) signIn().catch(() => {});
  return list[0];
}

let watching = false;
let looking = false;
export function watchWallet() {
  if (watching) return;
  if (!window.ethereum) {
    if (looking) return;
    looking = true;
    window.addEventListener("ethereum#initialized", watchWallet, { once: true });
    setTimeout(() => { watchWallet(); if (!window.ethereum) set({ checked: true }); }, LOOK_MS);
    return;
  }
  watching = true;
  set({ hasWallet: true, checked: false });
  const checked = () => { if (!state.checked) set({ checked: true }); };
  window.ethereum.request({ method: "eth_accounts" }).then(accounts)
    .catch((err) => console.error("Error checking wallet:", err)).finally(checked);
  setTimeout(checked, CHECK_MS); // MetaMask isn't answering: offer the button
  window.ethereum.on?.("accountsChanged", accounts);
  window.addEventListener("storage", (e) => { if (e.key === KEY) sync(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) sync(); });
}
