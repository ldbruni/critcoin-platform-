// Home: the coin in your own wallet, read from the blockchain, and a form that
// sends it to any address. Everywhere else a balance comes from the ledger; this
// is the one page that reads the token itself (CLAUDE.md, "Related rules").
import React, { useState } from "react";
import { ethers } from "ethers";
import TokenArtifact from "../../contracts/Token.json";
import contractAddress from "../../contracts/contract-address.json";
import { useCritiqueSend } from "../../components/CritiqueLimit";
import { connectAccount } from "../../utils/session";
import { Connect, Page } from "../common";
import { After, Allowance, Budget, Message, Sends } from "../SendForm";

const ERROR_CODE_TX_REJECTED_BY_USER = 4001;
const FORM_ID = "home";
const POLL_MS = 1000;
const READ_MS = 10 * 1000;

function Transfer({ limit, transferTokens, symbol }) {
  const [last, setLast] = useState({ to: "", amount: "" }); // what was last submitted
  const [typed, setTyped] = useState("");

  const send = (to, amount) => {
    setLast({ to, amount });
    // MetaMask opens only if the critique limit allows it (utils/critiqueSend.js).
    transferTokens((onSubmitted) => limit.send(FORM_ID, { to, toName: `${to.slice(0, 6)}...${to.slice(-4)}`, amount, onSubmitted }));
  };
  const submit = (event) => {
    event.preventDefault();
    const formData = new FormData(event.target);
    const to = formData.get("to").trim();
    const amount = formData.get("amount").trim();
    if (!to || !ethers.utils.isAddress(to)) {
      alert("❌ Please enter a valid Ethereum address.");
      return;
    }
    if (!amount || isNaN(amount) || Number(amount) <= 0) {
      alert("❌ Please enter a valid amount greater than 0.");
      return;
    }
    send(to, amount);
  };

  return (
    <form className="own-form send" onSubmit={submit}>
      <Allowance limit={limit} />
      <label>
        <span>Amount of {symbol}</span>
        <input className="field" type="number" inputMode="numeric" step="1" name="amount" placeholder="1" required onChange={(e) => setTyped(e.target.value)} />
      </label>
      <label>
        <span>Recipient address</span>
        <input className="field" type="text" name="to" placeholder="0x..." autoComplete="off" autoCapitalize="off" spellCheck="false" required />
      </label>
      <div>
        <input className="btn btn-move" type="submit" value={limit.isSending(FORM_ID) ? "Sending…" : "Send CritCoin"} disabled={Boolean(limit.sending)} />
        {!limit.sending && <After status={limit.status} amount={typed} />}
        <Message limit={limit} formId={FORM_ID} recipient="this address" onRetry={() => send(last.to, last.amount)} />
        <Sends limit={limit} />
      </div>
    </form>
  );
}

function Wallet({ address, token, balance, stale, waitingFor, error, onDismissError, transferTokens }) {
  const limit = useCritiqueSend(address);
  return (
    <Page title={token.name} before={<Budget limit={limit} />}>
      <section className="holding">
        <p className="amount">{Number(balance.toString()).toLocaleString()}</p>
        <p>{token.symbol} in your wallet</p>
        <p className="small soft address-line">{address}</p>
      </section>

      {stale && (
        <div className="blank flag" role="status">
          <p>The blockchain can't be reached right now, so this balance may be out of date.</p>
          {stale}
        </div>
      )}

      {waitingFor && <p className="blank flag" role="status"><span>Waiting for transaction <strong>{waitingFor}</strong> to be mined.</span></p>}
      {error && (
        <div className="blank flag" role="alert">
          <p>Error sending transaction: {error.substring(0, 100)}</p>
          <div><button type="button" className="btn" onClick={onDismissError}>Close</button></div>
        </div>
      )}

      <div className="two">
        <section className="round">
          <h2 className="section">Send CritCoin</h2>
          {balance.eq(0)
            ? <p className="blank">You don't have any {token.symbol} to send yet. Your instructor sends it to you before each critique.</p>
            : <Transfer limit={limit} transferTokens={transferTokens} symbol={token.symbol} />}
        </section>
        <section className="round">
          <h2 className="section">Gas</h2>
          <div className="blank">
            <p>Every send costs a little Sepolia ETH. If you run out, get more from the faucet. It's test money, so it's free.</p>
            <div><a className="btn" href="https://sepoliafaucet.com/" target="_blank" rel="noopener noreferrer">Get Sepolia ETH</a></div>
          </div>
        </section>
      </div>
    </Page>
  );
}

export default class Home extends React.Component {
  constructor(props) {
    super(props);
    this.initialState = {
      tokenData: undefined,
      selectedAddress: undefined,
      balance: undefined,
      txBeingSent: undefined,
      transactionError: undefined,
      networkError: undefined,
      readFailed: false,
    };
    this.state = this.initialState;
  }

  render() {
    const { selectedAddress, tokenData, balance, txBeingSent, transactionError, networkError, readFailed } = this.state;
    if (window.ethereum === undefined) {
      return (
        <Page title="CritCoin">
          <div className="blank">
            <p>No Ethereum wallet was detected.</p>
            <p>
              Please install <a href="https://metamask.io" target="_blank" rel="noopener noreferrer">MetaMask</a> or{" "}
              <a href="https://www.coinbase.com/wallet" target="_blank" rel="noopener noreferrer">Coinbase Wallet</a>.
              On a phone, open this page in the wallet app's own browser.
            </p>
          </div>
        </Page>
      );
    }
    if (!selectedAddress) {
      return (
        <Page title="CritCoin">
          {networkError && (
            <div className="blank flag" role="alert">
              <p>{networkError}</p>
              <div><button type="button" className="btn" onClick={() => this._dismissNetworkError()}>Close</button></div>
            </div>
          )}
          <Connect onConnect={(event) => this._connectWallet(event)}>Our class runs its critiques on its own currency. Connect your wallet to see your CritCoin and send it.</Connect>
        </Page>
      );
    }
    const retry = <div><button type="button" className="btn" onClick={() => { this.setState({ readFailed: false }); this._read(); }}>Retry</button></div>;
    if (!tokenData || !balance) {
      if (readFailed) {
        return (
          <Page title="CritCoin">
            <div className="blank flag" role="alert">
              <p>Couldn't read your balance from the blockchain, so it isn't shown. Your CritCoin is still in your wallet. Check your connection, and that MetaMask is on Sepolia.</p>
              {retry}
            </div>
          </Page>
        );
      }
      return <Page title="CritCoin"><p className="blank" role="status">Reading your balance from the blockchain…</p></Page>;
    }
    return (
      <Wallet
        address={selectedAddress} token={tokenData} balance={balance} waitingFor={txBeingSent}
        error={transactionError && this._getRpcErrorMessage(transactionError)}
        stale={readFailed && retry}
        onDismissError={() => this._dismissTransactionError()}
        transferTokens={(send) => this._transferTokens(send)}
      />
    );
  }

  componentWillUnmount() {
    this._stopPollingData();
    if (this._onAccounts) window.ethereum.removeListener?.("accountsChanged", this._onAccounts);
  }

  async _connectWallet(event) {
    try {
      const selectedAddress = await connectAccount(event);
      
      // Check network using chainId (more reliable for mobile)
      const chainId = await window.ethereum.request({ method: 'eth_chainId' });
      const sepoliaChainId = '0xaa36a7'; // Sepolia chain ID in hex
      
      if (chainId !== sepoliaChainId) {
        // Try to switch to Sepolia automatically
        try {
          await window.ethereum.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: sepoliaChainId }],
          });
        } catch (switchError) {
          console.error("Failed to switch network:", switchError);
          alert("Please switch to the Sepolia test network in MetaMask.");
          return;
        }
      }
      
      this._initialize(selectedAddress);
      
      // Listen for account changes
      if (!this._onAccounts) {
        this._onAccounts = ([newAddress]) => {
          this._stopPollingData();
          if (newAddress === undefined) return this._resetState();
          this._initialize(newAddress);
        };
        window.ethereum.on("accountsChanged", this._onAccounts);
      }
      
      // Listen for network changes
      window.ethereum.on("chainChanged", (chainId) => {
        console.log("Network changed to:", chainId);
        if (chainId !== sepoliaChainId) {
          alert("Please switch back to Sepolia network");
          this._resetState();
        } else {
          // Reload data when back on Sepolia
          if (this.state.selectedAddress) {
            this._read();
          }
        }
      });
      
    } catch (error) {
      console.error("Wallet connection error:", error);
    }
  }

  _initialize(userAddress) {
    this.setState({ selectedAddress: userAddress });
    this._initializeEthers();
    this._startPollingData();
  }

  async _initializeEthers() {
    this._provider = new ethers.providers.Web3Provider(window.ethereum);
    this._token = new ethers.Contract(
      contractAddress.Token,
      TokenArtifact.abi,
      this._provider.getSigner(0)
    );
  }

  _startPollingData() {
    this._pollDataInterval = setInterval(() => this._read(), POLL_MS);
    this._read();
  }

  _stopPollingData() {
    clearInterval(this._pollDataInterval);
    this._pollDataInterval = undefined;
  }

  async _getTokenData() {
    const name = await this._token.name();
    const symbol = await this._token.symbol();
    this.setState({ tokenData: { name, symbol } });
  }

  // The coin's name and your balance. One read at a time; one that gets no answer
  // is given up on. The page keeps trying by itself either way.
  async _read() {
    if (this._reading) return;
    this._reading = true;
    let timer;
    try {
      const work = async () => { if (!this.state.tokenData) await this._getTokenData(); await this._updateBalance(); };
      await Promise.race([work(), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("The blockchain didn't answer")), READ_MS); })]);
      this._misses = 0;
      this.setState({ readFailed: false });
    } catch (err) {
      console.error("Reading the blockchain failed:", err);
      this._misses = (this._misses || 0) + 1;
      // With a balance on screen, one missed read in a row of many isn't news.
      if (!this.state.balance || this._misses >= 3) this.setState({ readFailed: true });
    } finally {
      clearTimeout(timer);
      this._reading = false;
    }
  }

  async _updateBalance() {
    if (!this.state.selectedAddress || !ethers.utils.isAddress(this.state.selectedAddress)) return;
    const address = this.state.selectedAddress;
    const balance = await this._token.balanceOf(address);
    if (address === this.state.selectedAddress) this.setState({ balance });
  }

  // `send` comes from the Transfer form. It checks the critique limit, opens
  // MetaMask, and resolves to the hash once mined, or null if it was stopped.
  async _transferTokens(send) {
    let submitted;
    try {
      this._dismissTransactionError();
      const hash = await send((txHash) => {
        submitted = txHash;
        this.setState({ txBeingSent: txHash });
      });
      if (hash) await this._read();
    } catch (error) {
      if (error.code === ERROR_CODE_TX_REJECTED_BY_USER || error.cancelled) return;
      console.error("Transfer failed:", error);
      if (error.submittedHash) return; // it was sent; the form shows it as confirming
      this.setState({ transactionError: error });
    } finally {
      // A later send may be showing its own message by now.
      this.setState((s) => (s.txBeingSent === submitted ? { txBeingSent: undefined } : null));
    }
  }

  _dismissTransactionError() {
    this.setState({ transactionError: undefined });
  }

  _dismissNetworkError() {
    this.setState({ networkError: undefined });
  }

  _getRpcErrorMessage(error) {
    return error?.data?.message || error.message;
  }

  _resetState() {
    this.setState(this.initialState);
  }
}
