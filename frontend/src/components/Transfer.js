import React, { useState } from "react";
import { utils as ethersUtils } from "ethers";
import { CritiqueAllowance, CritiqueSendMessage, SendProgress, useCritiqueSend } from "./CritiqueLimit";

const FORM_ID = "home";

export function Transfer({ wallet, transferTokens, tokenSymbol }) {
  const limit = useCritiqueSend(wallet);
  const [last, setLast] = useState({ to: "", amount: "" }); // what was last submitted

  const submit = (to, amount) => {
    setLast({ to, amount });
    // MetaMask opens only if the critique limit allows it (utils/critiqueSend.js).
    transferTokens((onSubmitted) => limit.send(FORM_ID, { to, toName: `${to.slice(0, 6)}...${to.slice(-4)}`, amount, onSubmitted }));
  };

  return (
    <div>
      <h4>Transfer</h4>
      <CritiqueAllowance limit={limit} />
      <form
        onSubmit={(event) => {
          event.preventDefault();

          const formData = new FormData(event.target);
          const to = formData.get("to").trim();
          const amount = formData.get("amount").trim();

          // ✅ Address validation
          if (!to || !ethersUtils.isAddress(to)) {
            alert("❌ Please enter a valid Ethereum address.");
            return;
          }

          // ✅ Amount validation
          if (!amount || isNaN(amount) || Number(amount) <= 0) {
            alert("❌ Please enter a valid amount greater than 0.");
            return;
          }

          submit(to, amount);
        }}
      >
        <div className="form-group">
          <label>Amount of {tokenSymbol}</label>
          <input
            className="form-control"
            type="number"
            step="1"
            name="amount"
            placeholder="1"
            required
          />
        </div>
        <div className="form-group">
          <label>Recipient address</label>
          <input
            className="form-control"
            type="text"
            name="to"
            placeholder="0x..."
            required
          />
        </div>
        <div className="form-group">
          <input
            className="btn btn-primary"
            type="submit"
            value={limit.isSending(FORM_ID) ? "Sending…" : "Transfer"}
            disabled={Boolean(limit.sending)}
          />
          <CritiqueSendMessage
            limit={limit}
            formId={FORM_ID}
            recipient="this address"
            onRetry={() => submit(last.to, last.amount)}
          />
          <SendProgress limit={limit} />
        </div>
      </form>
    </div>
  );
}
