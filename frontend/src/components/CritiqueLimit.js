// What both send forms show: what's left of the critique limit, why a send was
// stopped, the "send again?" question, and sends the blockchain hasn't confirmed
// yet. Rules live in backend/lib/critique.js and backend/lib/sends.js.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { fetchCritiqueStatus, flushReports, sendCritCoin, SendStopped } from "../utils/critiqueSend";
import { signIn, signOut, useSession } from "../utils/session";

const REFRESH_MS = 60 * 1000;
const CONFIRMING_REFRESH_MS = 5 * 1000;
const SLOW_MS = 2 * 60 * 1000;

// `formId` says which form on the page a message belongs to.
export function useCritiqueSend(wallet) {
  const { session } = useSession();
  const token = session?.token;
  const [status, setStatus] = useState(null); // null until known
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(null); // formId while a send is being started
  const [notice, setNotice] = useState(null); // { formId, text, retry }
  const [repeat, setRepeat] = useState(null); // { formId, amount, inMetaMask, answer }
  const [own, setOwn] = useState([]); // sends made from this page, shown before the server lists them
  const busy = useRef(false); // set synchronously, so a double click can't get past it
  const latest = useRef(0); // the newest status request; older answers are ignored
  const watched = useRef(new Set()); // sends this page has shown as confirming

  const refresh = useCallback(async () => {
    if (!wallet) return;
    const request = ++latest.current;
    try {
      const current = await fetchCritiqueStatus();
      if (request !== latest.current) return;
      if (token && !current.signedIn) signOut(); // the server says it's over
      setStatus(current);
      setFailed(false);
    } catch (err) {
      console.error("Critique status error:", err);
      if (request === latest.current) setFailed(true);
    }
  }, [wallet, token]);

  // The server's list, plus any of this page's sends it doesn't have yet.
  const listed = status?.sends || [];
  const sends = [...own.filter((s) => !listed.some((l) => l.txHash === s.txHash)), ...listed];
  sends.forEach((s) => { if (s.status === "confirming") watched.current.add(s.txHash); });
  const confirming = sends.some((s) => s.status === "confirming");

  // Kept current, so a critique that opens while the page is up shows its limit.
  useEffect(() => {
    if (!wallet) return undefined;
    flushReports().then(refresh);
    const refreshIfVisible = () => { if (!document.hidden) refresh(); };
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => document.removeEventListener("visibilitychange", refreshIfVisible);
  }, [wallet, refresh]);
  useEffect(() => {
    if (!wallet) return undefined;
    const timer = setInterval(() => { if (!document.hidden) flushReports().then(refresh); }, confirming ? CONFIRMING_REFRESH_MS : REFRESH_MS);
    return () => clearInterval(timer);
  }, [wallet, refresh, confirming]);

  // Resolves to the transaction hash, or null when the send was stopped and the
  // form already says why. Wallet and network errors are thrown to the page.
  const send = async (formId, { to, toName, amount, projectId, onSubmitted }) => {
    if (busy.current) return null;
    busy.current = true;
    setSending(formId);
    setNotice(null);
    const free = () => { busy.current = false; setSending(null); };
    const without = (hash) => (list) => list.filter((s) => s.txHash !== hash);
    try {
      return await sendCritCoin({
        wallet, to, amount, projectId,
        askRepeat: ({ inMetaMask }) => new Promise((answer) => setRepeat({ formId, amount: Number(amount), inMetaMask, answer }))
          .finally(() => setRepeat(null)),
        onSubmitted: (hash, replaced) => {
          free(); // the next send can start while this one is mined
          setOwn((list) => [
            { txHash: hash, toName, amount: Number(amount), projectId: projectId || null, status: "confirming", createdAt: Date.now() },
            ...without(replaced)(list)
          ]);
          refresh();
          onSubmitted?.(hash);
        },
        onFailed: (hash) => setOwn(without(hash)),
        onReported: refresh
      });
    } catch (err) {
      if (!(err instanceof SendStopped)) throw err;
      if (err.message) setNotice({ formId, text: err.message, retry: err.reason === "unavailable" || err.reason === "signin" });
      return null;
    } finally {
      if (busy.current) free();
      refresh();
    }
  };

  // For the button: started and not waiting on the student's own answer.
  const isSending = (formId) => sending === formId && !repeat;
  // Changes each time one of this page's sends is confirmed.
  const confirmed = sends.filter((s) => s.status === "confirmed" && watched.current.has(s.txHash));

  return {
    status, failed, sending, isSending, notice, repeat, refresh, send,
    sends: sends.filter((s) => s.status !== "confirmed" || watched.current.has(s.txHash)),
    confirmedKey: confirmed.map((s) => s.txHash).join()
  };
}

export function sendText({ status, amount, toName, reason, createdAt }) {
  const what = `${amount.toLocaleString()} CritCoin to ${toName}`;
  switch (status) {
    case "confirmed": return `${what}: confirmed.`;
    case "uncounted": return `${what}: arrived, but isn't counted as an investment (${reason}).`;
    case "refused": return `${what}: doesn't match the blockchain (${reason}), so it isn't counted here. Don't send it again. Tell your instructor.`;
    case "missing": return `${what}: we can't find it on the blockchain. Check your activity in MetaMask before sending anything again.`;
    default: return Date.now() - new Date(createdAt) > SLOW_MS
      ? `${what}: still confirming. It's taking longer than usual, but your coins were sent and we're still checking. Don't send them again.`
      : `${what}: confirming. Your coins were sent, so don't send them again.`;
  }
}

// This form's sends, until the blockchain confirms them.
export function SendProgress({ limit, projectId = null }) {
  const sends = limit.sends.filter((s) => (s.projectId || null) === projectId);
  if (!sends.length) return null;
  return (
    <div role="status" style={{ margin: "0.75rem 0 0", fontSize: "0.9rem", overflowWrap: "anywhere" }}>
      {sends.map((s) => (
        <p key={s.txHash} style={{
          margin: "0 0 0.4rem",
          paddingLeft: "0.6rem",
          borderLeft: `3px solid var(${s.status === "confirmed" ? "--status-positive" : "--status-warning"})`
        }}>
          {sendText(s)}
        </p>
      ))}
    </div>
  );
}

// "2,500 invested this critique, 7,500 left". Nothing outside a critique.
export function CritiqueAllowance({ limit }) {
  const { status, failed, sending, notice, refresh } = limit;
  if (failed) {
    if (notice?.retry) return null; // the stopped send says so, with its own Retry
    return (
      <p role="status" style={{ margin: "0 0 0.75rem" }}>
        Couldn't check your critique limit.{" "}
        <button type="button" className="artistic-btn" onClick={refresh} style={{ padding: "0.4rem 0.9rem" }}>Retry</button>
      </p>
    );
  }
  if (!status?.open || status.exempt) return null;
  if (!status.signedIn) {
    return (
      <p style={{ margin: "0 0 0.75rem" }}>
        <button type="button" onClick={() => signIn().catch(() => {})} style={{ background: "none", border: "none", padding: 0, color: "inherit", font: "inherit", textDecoration: "underline", cursor: "pointer" }}>
          Sign in
        </button>{" "}to see how much you have left to invest this critique.
      </p>
    );
  }
  return (
    <div style={{ margin: "0 0 0.75rem" }}>
      <p style={{ margin: 0 }}>
        <span className="ledger-num">{status.invested.toLocaleString()}</span> invested this critique,{" "}
        <strong><span className="ledger-num">{status.remaining.toLocaleString()}</span> left</strong>
      </p>
      {status.unconfirmed > 0 && !sending && (
        <p style={{ margin: "0.25rem 0 0", fontSize: "0.85rem", color: "var(--text-muted)" }}>
          Includes {status.unconfirmed.toLocaleString()} for a send that was started but not finished. If you didn't
          confirm it in MetaMask, it frees up within 10 minutes.
        </p>
      )}
    </div>
  );
}

// Why the last send from this form was stopped, or the repeat question.
export function CritiqueSendMessage({ limit, formId, recipient, onRetry }) {
  const { notice, repeat } = limit;
  const box = {
    margin: "0.75rem 0 0",
    padding: "0.75rem",
    border: "1px solid var(--status-warning)",
    borderRadius: "6px",
    background: "var(--surface-muted)",
    overflowWrap: "anywhere"
  };
  const button = { padding: "0.5rem 1rem", margin: "0.5rem 0.5rem 0 0" };

  if (repeat?.formId === formId) {
    return (
      <div role="alertdialog" aria-label="Send again?" style={box}>
        {repeat.inMetaMask
          ? `You already started sending ${repeat.amount.toLocaleString()} CritCoin to ${recipient}. It may still be waiting in MetaMask.`
          : `You already sent ${repeat.amount.toLocaleString()} CritCoin to ${recipient} in the last 5 minutes.`}{" "}
        Send it again?
        <div>
          <button type="button" className="artistic-btn" style={button} onClick={() => repeat.answer(false)}>Don't send</button>
          <button type="button" className="artistic-btn" style={button} onClick={() => repeat.answer(true)}>Send again</button>
        </div>
      </div>
    );
  }
  if (notice?.formId !== formId) return null;
  return (
    <div role="alert" style={box}>
      {notice.text}
      {notice.retry && (
        <div><button type="button" className="artistic-btn" style={button} onClick={onRetry}>Retry</button></div>
      )}
    </div>
  );
}
