// Home: the coin in your own wallet, read from the blockchain, and a form that
// sends it to any address. Everywhere else a balance comes from the ledger; this
// is the one page that reads the token itself (CLAUDE.md, "Related rules").
import React, { useState } from "react";
import { ethers } from "ethers";
import TokenArtifact from "../../contracts/Token.json";
import contractAddress from "../../contracts/contract-address.json";
import { useCritiqueSend } from "../../components/CritiqueLimit";
import { connectAccount, useSession } from "../../utils/session";
import { Connect, Page } from "../common";
import { After, Allowance, Budget, Message, Sends } from "../SendForm";

const ERROR_CODE_TX_REJECTED_BY_USER = 4001;
const FORM_ID = "home";
const SEPOLIA = "0xaa36a7";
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

class HomePage extends React.Component {
  constructor(props) {
    super(props);
    this.initialState = {
      tokenData: undefined,
      selectedAddress: undefined,
      balance: undefined,
      txBeingSent: undefined,
      transactionError: undefined,
      wrongNetwork: false,
      readFailed: false,
    };
    this.state = this.initialState;
  }

  render() {
    const { selectedAddress, tokenData, balance, txBeingSent, transactionError, wrongNetwork, readFailed } = this.state;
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
    if (wrongNetwork) {
      return (
        <Page title="CritCoin">
          <div className="blank flag" role="alert">
            <p>MetaMask is on a different network. CritCoin is on the Sepolia test network, so your balance can't be read until you switch.</p>
            <div><button type="button" className="btn" onClick={() => this._connectWallet()}>Switch to Sepolia</button></div>
          </div>
        </Page>
      );
    }
    if (!selectedAddress) {
      return (
        <Page title="CritCoin">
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

  // `known`: the account MetaMask already shares with the site (utils/session.js),
  // which also follows a switch to another account.
  componentDidMount() {
    if (this.props.known) this._follow(this.props.known);
  }

  componentDidUpdate(previous) {
    const { known } = this.props;
    if (known === previous.known) return;
    if (known) return this._follow(known);
    this._stopPollingData();
    this._resetState();
  }

  componentWillUnmount() {
    this._stopPollingData();
    if (this._onChain) window.ethereum.removeListener?.("chainChanged", this._onChain);
    this._onChain = undefined;
  }

  // Asks MetaMask for an account, and to change to Sepolia. Only from a button.
  async _connectWallet(event) {
    try {
      const address = await connectAccount(event);
      if (!await this._onSepolia()) {
        try {
          await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: SEPOLIA }] });
        } catch (switchError) {
          console.error("Failed to switch network:", switchError);
          return this.setState({ wrongNetwork: true });
        }
      }
      await this._follow(address);
    } catch (error) {
      console.error("Wallet connection error:", error);
    }
  }

  async _onSepolia() {
    // chainId is more reliable on phones than net_version.
    return await window.ethereum.request({ method: "eth_chainId" }) === SEPOLIA;
  }

  // Shows this account, without opening MetaMask.
  async _follow(address) {
    if (!this._onChain) {
      this._onChain = () => { if (this.props.known) this._follow(this.props.known); };
      window.ethereum.on("chainChanged", this._onChain);
    }
    const right = await this._onSepolia().catch((err) => { console.error("Network check failed:", err); return true; }); // the read will say
    if (this.props.known && this.props.known !== address.toLowerCase()) return; // switched meanwhile
    if (!right) {
      this._stopPollingData();
      return this.setState({ ...this.initialState, wrongNetwork: true });
    }
    if (this._pollDataInterval && this.state.selectedAddress?.toLowerCase() === address.toLowerCase()) return;
    this._stopPollingData();
    this.setState({ ...this.initialState, selectedAddress: address }, () => {
      this._initializeEthers();
      this._startPollingData();
    });
  }

  _initializeEthers() {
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

  _getRpcErrorMessage(error) {
    return error?.data?.message || error.message;
  }

  _resetState() {
    this.setState(this.initialState);
  }
}

export default function Home() {
  const { wallet } = useSession();
  return <HomePage known={wallet} />;
}
