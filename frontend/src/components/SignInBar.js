// Signing in, on every page: what to do, what MetaMask is waiting for, and what
// went wrong. While something needs attention it stays in view at the bottom of
// the screen, because on a phone the page is usually scrolled.
import React from "react";
import { askAgain, signIn, signOut, useSession } from "../utils/session";

const button = { padding: "0.5rem 1rem", whiteSpace: "nowrap" };
const row = {
  display: "flex", flexWrap: "wrap", gap: "0.5rem 1rem", alignItems: "center", justifyContent: "space-between",
  maxWidth: "1200px", margin: "0 auto", padding: "0.6rem 1rem", fontSize: "0.9rem"
};
const pinned = {
  position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 1200,
  background: "var(--surface-card)", borderTop: "2px solid var(--status-warning)", color: "var(--text)",
  paddingBottom: "env(safe-area-inset-bottom)"
};
const ask = () => { signIn().catch(() => {}); };

export default function SignInBar() {
  const { wallet, session, step, problem } = useSession();
  if (!wallet) return null;
  const short = `${wallet.slice(0, 6)}...${wallet.slice(-4)}`;

  if (step || problem) {
    return (
      <div style={pinned} role={problem ? "alert" : "status"}>
        <div style={row}>
          <span style={{ flex: "1 1 14rem", overflowWrap: "anywhere" }}>
            {problem || (step === "starting" ? "Starting sign-in…" : (
              <>
                <strong>Open MetaMask and sign</strong> to sign in to CritCoin. It's free and moves no coins.
              </>
            ))}
          </span>
          {step !== "starting" && (
            <button type="button" className="artistic-btn" style={button} onClick={problem ? ask : askAgain}>
              {problem ? "Try again" : "Don't see it? Ask again"}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ borderBottom: "1px solid var(--surface-card-border)", color: "var(--text-muted)" }}>
      <div style={row}>
        {session ? (
          <>
            <span>Signed in as <span className="ledger-num">{short}</span></span>
            <button type="button" onClick={signOut} style={{ background: "none", border: "none", padding: "0.5rem 0", color: "inherit", textDecoration: "underline", cursor: "pointer" }}>
              Sign out
            </button>
          </>
        ) : (
          <>
            <span style={{ flex: "1 1 14rem" }}>
              Sign in to post, vote and invest. One free signature lasts about 12 hours and moves no coins.
            </span>
            <button type="button" className="artistic-btn" style={button} onClick={ask}>Sign in</button>
          </>
        )}
      </div>
    </div>
  );
}
