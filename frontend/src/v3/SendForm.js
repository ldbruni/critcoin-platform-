// Sending CritCoin, from a project or from Home. The rules and the wording come from
// components/CritiqueLimit.js; this is only how v3 shows them.
import React from "react";
import { sendText } from "../components/CritiqueLimit";
import { signIn } from "../utils/session";

const n = (value) => value.toLocaleString();

// Stays on screen for the whole critique: what this student has invested, out of
// how much, and what's left. Each send form repeats it in a line.
export function Budget({ limit: { status, sending } }) {
  if (!status?.open || status.exempt || !status.signedIn) return null;
  const { invested, remaining, limit, unconfirmed, project } = status;
  return (
    <section className="budget" aria-label="Your critique budget">
      <div className="wrap">
        <p className="budget-used"><span>Invested in the Project {project} critique</span><b>{n(invested)}</b> of {n(limit)}</p>
        <p className="budget-left"><span>Left to invest</span><b>{n(remaining)}</b></p>
        <span className="gauge" aria-hidden="true"><i style={{ width: `${Math.min(100, (invested / limit) * 100)}%` }} /></span>
        {unconfirmed > 0 && !sending && <p className="budget-note">Includes {n(unconfirmed)} you started sending but didn't finish.</p>}
      </div>
    </section>
  );
}

// What sending the typed amount would leave.
export function After({ status, amount }) {
  const typed = Number(amount);
  if (!status?.open || status.exempt || !status.signedIn || !(typed > 0)) return null;
  const left = status.remaining - typed;
  return (
    <p className="after" aria-live="polite">
      {left >= 0
        ? <>You'll have <strong>{n(left)}</strong> left after this.</>
        : <><strong>{n(-left)} too much.</strong> You have {n(status.remaining)} left to invest.</>}
    </p>
  );
}

export function Allowance({ limit }) {
  const { status, failed, sending, notice, refresh } = limit;
  if (failed) {
    if (notice?.retry) return null; // the stopped send says so, with its own Retry
    return (
      <p role="status" className="row allowance">
        Couldn't check your critique limit.
        <button type="button" className="btn" onClick={refresh}>Retry</button>
      </p>
    );
  }
  if (!status?.open || status.exempt) return null;
  if (!status.signedIn) {
    return (
      <p className="allowance">
        <button type="button" className="btn-plain" onClick={() => signIn().catch(() => {})}>Sign in</button>{" "}
        to see how much you have left to invest this critique.
      </p>
    );
  }
  return (
    <div className="allowance">
      <p>{status.invested.toLocaleString()} invested this critique, <strong>{status.remaining.toLocaleString()} left</strong></p>
      {status.unconfirmed > 0 && !sending && (
        <p className="small soft">
          Includes {status.unconfirmed.toLocaleString()} for a send that was started but not finished. If you didn't
          confirm it in MetaMask, it frees up within 10 minutes.
        </p>
      )}
    </div>
  );
}

export function Message({ limit, formId, recipient, onRetry }) {
  const { notice, repeat } = limit;
  if (repeat?.formId === formId) {
    const amount = repeat.amount.toLocaleString();
    return (
      <div role="alertdialog" aria-label="Send again?" className="flag">
        <p>
          {repeat.inMetaMask
            ? `You already started sending ${amount} CritCoin to ${recipient}. It may still be waiting in MetaMask.`
            : `You already sent ${amount} CritCoin to ${recipient} in the last 5 minutes.`}{" "}
          Send it again?
        </p>
        <div className="row">
          <button type="button" className="btn" onClick={() => repeat.answer(false)}>Don't send</button>
          <button type="button" className="btn btn-move" onClick={() => repeat.answer(true)}>Send again</button>
        </div>
      </div>
    );
  }
  if (notice?.formId !== formId) return null;
  return (
    <div role="alert" className="flag">
      <p>{notice.text}</p>
      {notice.retry && <button type="button" className="btn" onClick={onRetry}>Retry</button>}
    </div>
  );
}

// This form's sends, until the blockchain confirms them.
export function Sends({ limit, projectId = null }) {
  const sends = limit.sends.filter((s) => (s.projectId || null) === projectId);
  if (!sends.length) return null;
  return (
    <ul className="sends" role="status">
      {sends.map((s) => <li key={s.txHash} className={s.status}>{sendText(s)}</li>)}
    </ul>
  );
}

// While a critique is open, only its own project takes sends.
export const closedFor = (status, projectNumber) => Boolean(status?.open) && status.project !== projectNumber;

export default function SendForm({ limit, project, max, amount, onAmount, onSend }) {
  if (closedFor(limit.status, project.projectNumber)) {
    return (
      <div className="send">
        <p className="soft">Closed to sends: this critique is for Project {limit.status.project}.</p>
        <Sends limit={limit} projectId={project._id} />
      </div>
    );
  }
  return (
    <div className="send">
      <Allowance limit={limit} />
      <div className="send-row">
        <input
          className="field" type="number" inputMode="numeric" placeholder="Amount" min="1" max={max}
          aria-label={`Amount of CritCoin to send to ${project.authorName}`}
          value={amount} onChange={(e) => onAmount(e.target.value)}
        />
        <button type="button" className="btn btn-move" onClick={onSend} disabled={Boolean(limit.sending)}>
          {limit.isSending(project._id) ? "Sending…" : "Send CritCoin"}
        </button>
      </div>
      {!limit.sending && <After status={limit.status} amount={amount} />}
      <Message limit={limit} formId={project._id} recipient={project.authorName} onRetry={onSend} />
      <Sends limit={limit} projectId={project._id} />
    </div>
  );
}
