import React from "react";
import { ethers } from "ethers";
import TokenArtifact from "../contracts/Token.json";
import contractAddress from "../contracts/contract-address.json";
import { NoWalletDetected } from "./NoWalletDetected";
import { ConnectWallet } from "./ConnectWallet";
import { Loading } from "./Loading";
import { Transfer } from "./Transfer";
import { TransactionErrorMessage } from "./TransactionErrorMessage";
import { WaitingForTransactionMessage } from "./WaitingForTransactionMessage";
import { NoTokensMessage } from "./NoTokensMessage";
import { connectAccount } from "../utils/session";

const SEPOLIA_CHAIN_ID = '11155111';
const ERROR_CODE_TX_REJECTED_BY_USER = 4001;

export class Dapp extends React.Component {
  constructor(props) {
    super(props);
    this.initialState = {
      tokenData: undefined,
      selectedAddress: undefined,
      balance: undefined,
      txBeingSent: undefined,
      transactionError: undefined,
      networkError: undefined,
    };
    this.state = this.initialState;
  }

  render() {
    if (window.ethereum === undefined) {
      return <NoWalletDetected />;
    }

    if (!this.state.selectedAddress) {
      return (
        <ConnectWallet 
          connectWallet={(event) => this._connectWallet(event)} 
          networkError={this.state.networkError}
          dismiss={() => this._dismissNetworkError()}
        />
      );
    }

    if (!this.state.tokenData || !this.state.balance) {
      return <Loading />;
    }

    return (
      <div style={{ padding: "2rem", maxWidth: "1200px", margin: "0 auto" }}>
        <div className="artistic-card">
          <h1 className="gothic-title gothic-text">
            {this.state.tokenData.name} ({this.state.tokenData.symbol})
          </h1>
          <div style={{ 
            background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.1), rgba(220, 38, 38, 0.05))', 
            border: '2px solid var(--accent-orange)', 
            borderRadius: '8px', 
            padding: '1.5rem',
            margin: '1rem 0'
          }}>
            <p style={{ fontSize: '1.1rem', fontFamily: 'var(--font-body)' }}>
              <span className="sage-text" style={{ fontWeight: '600' }}>Connected:</span> <code style={{ fontFamily: 'var(--font-mono)', background: 'rgba(0,0,0,0.3)', padding: '0.2rem 0.5rem', borderRadius: '4px' }}>{this.state.selectedAddress}</code>
            </p>
            <p style={{ fontSize: '1.3rem', fontFamily: 'var(--font-body)' }}>
              <span className="ember-text" style={{ fontWeight: '600' }}>Balance:</span> <span className="gothic-text ledger-num" style={{ fontSize: '1.8rem', fontWeight: 'bold' }}>{this.state.balance.toString()}</span> <span className="copper-text">{this.state.tokenData.symbol}</span>
            </p>
          </div>
          
          {/* Artistic Faucet Button */}
          <div style={{ margin: "2rem 0", textAlign: "center" }}>
            <a
              href="https://sepoliafaucet.com/"
              target="_blank"
              rel="noopener noreferrer"
              className="artistic-btn"
              style={{ 
                textDecoration: "none",
                display: "inline-block",
                margin: "1rem"
              }}
            >
              GET SEPOLIA ETH
            </a>
            <p style={{ 
              color: "rgba(255, 255, 255, 0.6)", 
              fontFamily: 'var(--font-body)',
              fontSize: '0.9rem',
              fontStyle: 'italic'
            }}>
              Need test ETH for gas fees? Access the Sepolia faucet
            </p>
          </div>
        </div>

        <div className="row">
          <div className="col-12">
            {this.state.txBeingSent && (
              <WaitingForTransactionMessage txHash={this.state.txBeingSent} />
            )}
            {this.state.transactionError && (
              <TransactionErrorMessage
                message={this._getRpcErrorMessage(this.state.transactionError)}
                dismiss={() => this._dismissTransactionError()}
              />
            )}
          </div>
        </div>

        <div className="row">
          <div className="col-12">
            {this.state.balance.eq(0) && (
              <NoTokensMessage selectedAddress={this.state.selectedAddress} />
            )}
            {this.state.balance.gt(0) && (
              <Transfer
                wallet={this.state.selectedAddress}
                transferTokens={(send) => this._transferTokens(send)}
                tokenSymbol={this.state.tokenData?.symbol || "CRT"}
              />
            )}
          </div>
        </div>
      </div>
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
      
      console.log("Current chain ID:", chainId);
      console.log("Expected chain ID:", sepoliaChainId);
      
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
            this._getTokenData();
            this._updateBalance();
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
    this._getTokenData();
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
    this._pollDataInterval = setInterval(() => this._updateBalance(), 1000);
    this._updateBalance();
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

  async _updateBalance() {
    if (!this.state.selectedAddress || !ethers.utils.isAddress(this.state.selectedAddress)) return;
    const balance = await this._token.balanceOf(this.state.selectedAddress);
    this.setState({ balance });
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
      if (hash) await this._updateBalance();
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
