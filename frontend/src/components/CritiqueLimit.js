// The critique limit as both send forms show it: what's left, why a send was
// stopped, and the "send again?" question. Rules live in backend/lib/critique.js.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { fetchCritiqueStatus, flushReports, sendCritCoin, SendStopped } from "../utils/critiqueSend";

const REFRESH_MS = 60 * 1000;

// `formId` says which form on the page a message belongs to.
export function useCritiqueSend(wallet) {
  const [status, setStatus] = useState(null); // null until known
  const [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(null); // formId while a send is being started
  const [notice, setNotice] = useState(null); // { formId, text, retry }
  const [repeat, setRepeat] = useState(null); // { formId, amount, inMetaMask, answer }
  const busy = useRef(false); // set synchronously, so a double click can't get past it
  const latest = useRef(0); // the newest status request; older answers are ignored

  const refresh = useCallback(async () => {
    if (!wallet) return;
    const request = ++latest.current;
    try {
      const current = await fetchCritiqueStatus(wallet);
      if (request !== latest.current) return;
      setStatus(current);
      setFailed(false);
    } catch (err) {
      console.error("Critique status error:", err);
      if (request === latest.current) setFailed(true);
    }
  }, [wallet]);

  // Kept current, so a critique that opens while the page is up shows its limit.
  useEffect(() => {
    if (!wallet) return undefined;
    setStatus(null);
    flushReports().then(refresh);
    const refreshIfVisible = () => { if (!document.hidden) refresh(); };
    const timer = setInterval(refreshIfVisible, REFRESH_MS);
    document.addEventListener("visibilitychange", refreshIfVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshIfVisible);
    };
  }, [wallet, refresh]);

  // Resolves to the transaction hash, or null when the send was stopped and the
  // form already says why. Wallet and network errors are thrown to the page.
  const send = async (formId, { to, amount, onSubmitted }) => {
    if (busy.current) return null;
    busy.current = true;
    setSending(formId);
    setNotice(null);
    const free = () => { busy.current = false; setSending(null); };
    try {
      return await sendCritCoin({
        wallet, to, amount,
        askRepeat: ({ inMetaMask }) => new Promise((answer) => setRepeat({ formId, amount: Number(amount), inMetaMask, answer }))
          .finally(() => setRepeat(null)),
        onSubmitted: (hash) => {
          free(); // the next send can start while this one is mined
          refresh();
          onSubmitted?.(hash);
        },
        onReported: refresh
      });
    } catch (err) {
      if (!(err instanceof SendStopped)) throw err;
      if (err.message) setNotice({ formId, text: err.message, retry: err.reason === "unavailable" });
      return null;
    } finally {
      if (busy.current) free();
      refresh();
    }
  };

  // For the button: started and not waiting on the student's own answer.
  const isSending = (formId) => sending === formId && !repeat;

  return { status, failed, sending, isSending, notice, repeat, refresh, send };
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
