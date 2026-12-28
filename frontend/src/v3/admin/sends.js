// Sending CritCoin and gas from the admin's MetaMask, one student at a time.
// Kept above the Admin screens, so a run carries on while you look at another one.
import { useEffect, useRef, useState } from "react";
import { ethers } from "ethers";
import deployed from "../../contracts/sepolia.json";
import { ADMIN_WALLET } from "../Shell";
import { get, post } from "./parts";

const SEPOLIA_CHAIN_ID = 11155111;
// Token.sol has no decimals: one on-chain unit is one CritCoin. The Etherscan
// import divides by 10^tokenDecimal, so sending parseUnits(amount, 0) shows up
// on the site as exactly `amount`.
const TOKEN_DECIMALS = 0;

// Gas (Sepolia ETH) for students. A CritCoin transfer costs ~50k gas; at a busy
// 20 gwei that's ~0.001 ETH, so 0.005 ETH covers about five transfers and the
// 0.01 ETH top-up target about ten. Faucet ETH is scarce, so keep these small.
const DEFAULT_GAS_LOW = "0.005";
const DEFAULT_GAS_TARGET = "0.01";
const ETH_TRANSFER_GAS = 21000;
export const parseEthOrNull = (value) => {
  try {
    const wei = ethers.utils.parseEther(String(value).trim());
    return wei.gt(0) ? wei : null;
  } catch {
    return null;
  }
};
export const formatEth = (wei) => Number(ethers.utils.formatEther(wei)).toFixed(4);

// MetaMask rejections arrive as EIP-1193 code 4001, or ACTION_REJECTED from
// newer ethers v5 releases.
const isUserRejection = (err) =>
  err?.code === 4001 || err?.code === "ACTION_REJECTED" || err?.error?.code === 4001;

// wallet -> txHash for every transfer sent in this page session.
const sentWallets = (status) =>
  new Map(Object.keys(status).filter((w) => status[w].state === "sent").map((w) => [w, status[w].hash]));

const DEFAULT_DEPLOY_AMOUNT = 10000;

export function useSends(dashboard, setDashboard) {
  const [deployRoster, setDeployRoster] = useState(null);
  const [deploySelected, setDeploySelected] = useState({}); // wallet -> checked
  const [deployAmount, setDeployAmount] = useState(String(DEFAULT_DEPLOY_AMOUNT));
  const [deployStatus, setDeployStatus] = useState({}); // wallet -> { state, hash, error }
  const [deployRunning, setDeployRunning] = useState(false);
  const [deployMessage, setDeployMessage] = useState(null); // { tone, text }
  // "Critique for" on the deploy screen. null = not chosen: tops up the open
  // critique, or, with none open, has to be chosen. 0 = send without opening one.
  const [deployProject, setDeployProject] = useState(null);
  // Send gas: Sepolia ETH top-ups from the admin's MetaMask. Never touches the ledger.
  const [gasBalances, setGasBalances] = useState({}); // wallet -> BigNumber wei
  const [gasLow, setGasLow] = useState(DEFAULT_GAS_LOW);
  const [gasTarget, setGasTarget] = useState(DEFAULT_GAS_TARGET);
  const [gasSelected, setGasSelected] = useState({}); // wallet -> checked
  const [gasStatus, setGasStatus] = useState({}); // wallet -> { state, hash, error }
  const [gasRunning, setGasRunning] = useState(false);
  const [gasMessage, setGasMessage] = useState(null); // { tone, text }

  // Leaving the site stops a run partway, so the browser asks first.
  const busy = deployRunning || gasRunning;
  useEffect(() => {
    if (!busy) return undefined;
    const ask = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [busy]);

  // Opening a screen loads the students afresh, except while a run is using them.
  const running = useRef(false);
  running.current = busy;
  const open = async (withGas) => {
    if (running.current) return;
    const students = await fetchDeployRoster();
    if (students && withGas) fetchGasBalances(students);
  };

  // Load the checklist. Default: checked if no adminGrant yet. Students sent to
  // in this session stay unchecked even before Etherscan has indexed them.
  const fetchDeployRoster = async (alreadySent = sentWallets(deployStatus)) => {
    try {
      const res = await get(`/admin/deploy/roster/${ADMIN_WALLET}`);
      const data = await res.json();
      if (!res.ok) {
        setDeployMessage({ tone: "negative", text: data.error || "Failed to load the deploy roster" });
        return null;
      }
      setDeployRoster(data.students);
      setDeploySelected(Object.fromEntries(data.students.map((s) => [
        s.wallet,
        !s.isAdmin && s.grantCount === 0 && !alreadySent.has(s.wallet)
      ])));
      return data.students;
    } catch (err) {
      console.error("Deploy roster fetch error:", err);
      setDeployMessage({ tone: "negative", text: "Failed to load the deploy roster." });
      return null;
    }
  };
  const setDeployRow = (address, row) =>
    setDeployStatus((prev) => ({ ...prev, [address]: row }));

  // Import the admin's sends now instead of waiting for the 5-minute auto-sync,
  // then report any send from this session whose hash isn't in the ledger yet.
  const syncDeployGrants = async (sent = sentWallets(deployStatus)) => {
    setDeployMessage({ tone: "muted", text: "Importing the transfers from Etherscan…" });
    try {
      const res = await post(`/admin/chain-sync/run`);
      const data = await res.json();
      const students = await fetchDeployRoster(sent);
      if (data.overLimit) setDashboard((d) => ({ ...d, overLimit: data.overLimit }));
      if (!res.ok) {
        setDeployMessage({ tone: "negative", text: `Transfers sent, but the sync failed: ${data.error}. The auto-sync will retry within 5 minutes.` });
        return;
      }
      const imported = new Set((students || []).flatMap((s) => s.grantHashes));
      const missing = [...sent.values()].filter((hash) => !imported.has(hash.toLowerCase()));
      setDeployMessage(missing.length === 0
        ? { tone: "positive", text: `Synced: ${data.imported} transfer(s) imported. Grants are on the site.` }
        : { tone: "warning", text: `Synced, but Etherscan hasn't indexed ${missing.length} transfer(s) yet. Click "Sync now" in a minute, or the auto-sync will pick them up within 5 minutes.` });
    } catch (err) {
      console.error("Deploy sync error:", err);
      setDeployMessage({ tone: "negative", text: "Transfers sent, but the sync request failed. The auto-sync will pick them up within 5 minutes." });
    }
  };

  // What this deploy does to the critique. `current` is the open critique's
  // project, `project` the chosen one: null = still to choose, 0 = none.
  const deployCritique = () => {
    const current = dashboard.critique?.open ? dashboard.critique.project : null;
    const project = deployProject ?? current;
    return { current, project, opening: Boolean(project) && project !== current };
  };

  const runDeploy = async () => {
    const amount = Number(deployAmount);
    const recipients = (deployRoster || []).filter((s) => deploySelected[s.wallet] && !s.isAdmin);
    const stop = (text) => setDeployMessage({ tone: "negative", text });

    if (!Number.isSafeInteger(amount) || amount <= 0) return stop("Amount must be a positive whole number.");
    if (recipients.length === 0) return stop("No students are checked.");
    if (!window.ethereum) return stop("MetaMask not found.");

    const total = amount * recipients.length;
    const { current, project, opening } = deployCritique();
    if (project === null) return stop("Choose which critique this deploy is for, or \"No critique\".");
    const limit = dashboard.critiqueLimit?.toLocaleString();
    if (!window.confirm(`Deploy ${amount.toLocaleString()} to ${recipients.length} student(s) = ${total.toLocaleString()} CritCoin total?\n\n` +
      (!opening
        ? current ? `The Project ${current} critique stays open. Nobody's limit is reset.` : "No critique is opened, so students can send without a limit."
        : current
          ? `This ends the Project ${current} critique and opens Project ${project}, with a fresh ${limit} limit for everyone.`
          : `This opens the Project ${project} critique. Each student can invest up to ${limit} until you end it.`))) return;

    setDeployRunning(true);
    try {
      // --- Preflight, all through MetaMask's provider. Nothing is sent on failure.
      setDeployMessage({ tone: "muted", text: "Preflight: checking wallet, network and balance…" });
      // "any" reads the current network even if MetaMask switched since connect.
      const web3 = new ethers.providers.Web3Provider(window.ethereum, "any");
      const metaSigner = web3.getSigner();
      const from = (await metaSigner.getAddress()).toLowerCase();
      if (from !== ADMIN_WALLET) {
        return stop(`MetaMask is connected as ${from}, not the admin wallet ${ADMIN_WALLET}. Switch accounts in MetaMask. Nothing was sent.`);
      }
      const { chainId } = await web3.getNetwork();
      if (chainId !== SEPOLIA_CHAIN_ID) {
        return stop(`MetaMask is on chain ${chainId}, not Sepolia (${SEPOLIA_CHAIN_ID}). Switch networks in MetaMask. Nothing was sent.`);
      }
      const contract = new ethers.Contract(deployed.address, deployed.abi, metaSigner);
      const units = ethers.utils.parseUnits(String(amount), TOKEN_DECIMALS);
      const held = await contract.balanceOf(from);
      if (held.lt(units.mul(recipients.length))) {
        return stop(`The admin wallet holds ${ethers.utils.formatUnits(held, TOKEN_DECIMALS)} CritCoin; this run needs ${total.toLocaleString()}. Nothing was sent.`);
      }

      // --- Open the critique before the first transfer, so every investment that
      // follows is credited to the right project and counts toward the limit,
      // even if the run is stopped partway.
      if (opening) {
        setDeployMessage({ tone: "muted", text: `Opening the Project ${project} critique…` });
        const res = await post(`/admin/critique/open`, { project });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return stop(`Couldn't open the critique: ${data.error || res.status}. Nothing was sent.`);
        setDashboard((d) => ({ ...d, activeCritique: data.activeCritique, critique: data.critique, overLimit: data.overLimit }));
        setDeployProject(null);
      }

      // --- Transfers, strictly one at a time: concurrent sends from one wallet
      // collide on the nonce. A rejection or failure is marked and skipped.
      setDeployStatus((prev) => ({
        ...prev,
        ...Object.fromEntries(recipients.map((s) => [s.wallet, { state: "waiting" }]))
      }));
      const sent = sentWallets(deployStatus);

      for (const [i, s] of recipients.entries()) {
        setDeployMessage({ tone: "muted", text: `Sending ${i + 1} of ${recipients.length}: ${s.name}. Confirm in MetaMask.` });
        setDeployRow(s.wallet, { state: "sending" });
        let tx = null;
        try {
          tx = await contract.transfer(s.wallet, units);
          setDeployRow(s.wallet, { state: "sending", hash: tx.hash });
          await tx.wait();
          setDeployRow(s.wallet, { state: "sent", hash: tx.hash });
          sent.set(s.wallet, tx.hash);
        } catch (err) {
          if (err.code === "TRANSACTION_REPLACED" && !err.cancelled) {
            // Sped up in MetaMask: the replacement carries the transfer.
            setDeployRow(s.wallet, { state: "sent", hash: err.replacement.hash });
            sent.set(s.wallet, err.replacement.hash);
          } else if (isUserRejection(err)) {
            setDeployRow(s.wallet, { state: "rejected" });
          } else {
            console.error(`Deploy transfer to ${s.name} failed:`, err);
            setDeployRow(s.wallet, {
              state: "failed",
              hash: tx?.hash,
              error: String(err.reason || err.message || "Unknown error").slice(0, 160)
            });
          }
        }
      }

      if (recipients.some((s) => sent.has(s.wallet))) {
        await syncDeployGrants(sent);
      } else {
        setDeployMessage({ tone: "warning", text: "Run finished. No transfers went through." });
      }
    } catch (err) {
      console.error("Deploy error:", err);
      stop(`Deploy stopped: ${err.message}`);
    } finally {
      setDeployRunning(false);
    }
  };

  // Send gas
  //
  // Sepolia ETH, not CritCoin: balances are read and sends are signed through
  // MetaMask, nothing touches the backend, and the chain sync (tokentx only)
  // never sees these transfers, so they never enter the Transaction ledger.

  // Read every student's ETH balance via MetaMask's provider. Students below the
  // low threshold come back checked for "Send gas".
  const fetchGasBalances = async (students = deployRoster || []) => {
    if (!window.ethereum) {
      setGasMessage({ tone: "negative", text: "MetaMask not found; can't read ETH balances." });
      return;
    }
    try {
      const web3 = new ethers.providers.Web3Provider(window.ethereum, "any");
      const { chainId } = await web3.getNetwork();
      if (chainId !== SEPOLIA_CHAIN_ID) {
        setGasMessage({ tone: "negative", text: `MetaMask is on chain ${chainId}, not Sepolia. Switch networks and click "Refresh ETH".` });
        return;
      }
      const balances = await Promise.all(students.map((s) => web3.getBalance(s.wallet)));
      const byWallet = Object.fromEntries(students.map((s, i) => [s.wallet, balances[i]]));
      const low = parseEthOrNull(gasLow);
      setGasBalances(byWallet);
      setGasSelected(Object.fromEntries(students.map((s) => [
        s.wallet,
        !s.isAdmin && Boolean(low) && byWallet[s.wallet].lt(low)
      ])));
      return byWallet;
    } catch (err) {
      console.error("ETH balance read error:", err);
      setGasMessage({ tone: "negative", text: `Couldn't read ETH balances: ${err.message}` });
    }
  };

  const setGasRow = (address, row) =>
    setGasStatus((prev) => ({ ...prev, [address]: row }));

  // Top up each checked student to the target; anyone at or above it gets nothing.
  const gasTopUps = () => {
    const target = parseEthOrNull(gasTarget);
    if (!target) return [];
    return (deployRoster || [])
      .filter((s) => gasSelected[s.wallet] && !s.isAdmin && gasBalances[s.wallet])
      .map((s) => ({ ...s, topUp: target.sub(gasBalances[s.wallet]) }))
      .filter((s) => s.topUp.gt(0));
  };

  const runSendGas = async () => {
    const recipients = gasTopUps();
    const stop = (text) => setGasMessage({ tone: "negative", text });

    if (!parseEthOrNull(gasTarget)) return stop("Target must be a positive ETH amount.");
    if (recipients.length === 0) return stop("No checked student is below the target.");
    if (!window.ethereum) return stop("MetaMask not found.");

    const total = recipients.reduce((sum, s) => sum.add(s.topUp), ethers.BigNumber.from(0));
    if (!window.confirm(`Send ${ethers.utils.formatEther(total)} ETH total to ${recipients.length} student(s)?`)) return;

    setGasRunning(true);
    try {
      // --- Preflight through MetaMask. Nothing is sent on failure.
      setGasMessage({ tone: "muted", text: "Preflight: checking wallet, network and ETH balance…" });
      const web3 = new ethers.providers.Web3Provider(window.ethereum, "any");
      const metaSigner = web3.getSigner();
      const from = (await metaSigner.getAddress()).toLowerCase();
      if (from !== ADMIN_WALLET) {
        return stop(`MetaMask is connected as ${from}, not the admin wallet ${ADMIN_WALLET}. Switch accounts in MetaMask. Nothing was sent.`);
      }
      const { chainId } = await web3.getNetwork();
      if (chainId !== SEPOLIA_CHAIN_ID) {
        return stop(`MetaMask is on chain ${chainId}, not Sepolia (${SEPOLIA_CHAIN_ID}). Switch networks in MetaMask. Nothing was sent.`);
      }
      const fees = await web3.getFeeData();
      const feePerGas = fees.maxFeePerGas || fees.gasPrice;
      const gasCost = feePerGas.mul(ETH_TRANSFER_GAS).mul(recipients.length);
      const held = await web3.getBalance(from);
      if (held.lt(total.add(gasCost))) {
        return stop(`The admin wallet holds ${formatEth(held)} ETH; this run needs ${formatEth(total)} ETH plus about ${formatEth(gasCost)} ETH in gas. Nothing was sent.`);
      }

      // --- Sends, one at a time. A rejection or failure is marked and skipped.
      setGasStatus((prev) => ({
        ...prev,
        ...Object.fromEntries(recipients.map((s) => [s.wallet, { state: "waiting" }]))
      }));
      let sentCount = 0;
      for (const [i, s] of recipients.entries()) {
        setGasMessage({ tone: "muted", text: `Sending gas ${i + 1} of ${recipients.length}: ${formatEth(s.topUp)} ETH to ${s.name}. Confirm in MetaMask.` });
        setGasRow(s.wallet, { state: "sending" });
        let tx = null;
        try {
          tx = await metaSigner.sendTransaction({ to: s.wallet, value: s.topUp });
          setGasRow(s.wallet, { state: "sending", hash: tx.hash });
          await tx.wait();
          setGasRow(s.wallet, { state: "sent", hash: tx.hash });
          sentCount++;
        } catch (err) {
          if (err.code === "TRANSACTION_REPLACED" && !err.cancelled) {
            setGasRow(s.wallet, { state: "sent", hash: err.replacement.hash });
            sentCount++;
          } else if (isUserRejection(err)) {
            setGasRow(s.wallet, { state: "rejected" });
          } else {
            console.error(`Gas send to ${s.name} failed:`, err);
            setGasRow(s.wallet, {
              state: "failed",
              hash: tx?.hash,
              error: String(err.reason || err.message || "Unknown error").slice(0, 160)
            });
          }
        }
      }

      setGasMessage(sentCount > 0
        ? { tone: "positive", text: `Gas run finished: ${sentCount} of ${recipients.length} send(s) went through.` }
        : { tone: "warning", text: "Gas run finished. No sends went through." });
    } catch (err) {
      console.error("Send gas error:", err);
      stop(`Send gas stopped: ${err.message}`);
    } finally {
      setGasRunning(false);
      // Re-read every balance, not just the recipients; also re-checks who's low.
      await fetchGasBalances();
    }
  };

  return {
    busy, open, students: deployRoster,
    deploy: {
      selected: deploySelected, setSelected: setDeploySelected, amount: deployAmount, setAmount: setDeployAmount,
      status: deployStatus, running: deployRunning, message: deployMessage, setProject: setDeployProject,
      critique: deployCritique(), run: runDeploy, sync: () => syncDeployGrants()
    },
    gas: {
      balances: gasBalances, low: gasLow, setLow: setGasLow, target: gasTarget, setTarget: setGasTarget,
      selected: gasSelected, setSelected: setGasSelected, status: gasStatus, running: gasRunning, message: gasMessage,
      topUps: gasTopUps(), run: runSendGas, refresh: () => fetchGasBalances()
    }
  };
}
