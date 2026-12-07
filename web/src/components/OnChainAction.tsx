import { useEffect, useState } from "react";
import { type AgentPlan } from "../api";
import { useConfig } from "../App";
import { shortAddr } from "../lib";
import { connectWallet, sendTx } from "../wallet";

/**
 * A holder-signed action (an on-chain enter or vote). Your Agent ID lives in your Binance Agentic Wallet,
 * which cannot connect to websites, so FairSeat never asks it to. Two ways to send the transaction yourself:
 *   1. Your agent: FairSeat gives the exact, unsigned `baw contract-call preview` command for your wallet.
 *      Your agent shows you the preview and sends it only after you say yes.
 *   2. A browser wallet that holds the same Agent ID wallet (for example a dApp browser), if you have one.
 * Nothing here ever asks for a key, seed phrase, QR login or pairing code.
 */
export function OnChainAction({
  label,
  wallet,
  loadPlan,
  onDone,
}: {
  label: string;
  wallet: string;
  loadPlan: () => Promise<AgentPlan>;
  onDone: (txHash?: string) => void;
}) {
  const config = useConfig();
  const [plan, setPlan] = useState<AgentPlan | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [tx, setTx] = useState<string | null>(null);

  useEffect(() => {
    loadPlan().then(setPlan).catch((e) => setErr((e as Error).message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet]);

  async function copy(text: string) {
    await navigator.clipboard?.writeText(text).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function sendFromBrowser() {
    if (!plan?.ok) return;
    setErr("");
    setBusy(true);
    try {
      const w = await connectWallet();
      if (w.address.toLowerCase() !== wallet.toLowerCase()) {
        throw new Error(`This browser wallet is ${shortAddr(w.address)}, but your verified Agent ID wallet is ${shortAddr(wallet)}. Use your agent instead.`);
      }
      if (config && w.chainId !== config.chainId) throw new Error("Switch the browser wallet to BNB Chain first.");
      const sent = await sendTx(w.signer, { to: plan.to, value: plan.value, data: plan.inputData });
      setTx(sent.hash);
      await sent.wait();
      onDone(sent.hash);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!plan) return <div className="card center muted">{err || "Preparing your transaction…"}</div>;
  if (!plan.ok) return <div className="card center"><div className="err">{plan.detail}</div></div>;

  return (
    <div className="card stack">
      <strong>{label}: send it from your Agent ID wallet</strong>
      <div className="small muted">
        This giveaway is fully on-chain: the entry is a transaction you send yourself, so it counts on BNB Chain as
        your own Agent ID activity. FairSeat never signs for you and never asks for a key, QR login or pairing code.
      </div>

      <div className="callout stack">
        <div className="small"><strong>Option 1. With your agent (Binance Agentic Wallet)</strong></div>
        <div className="small muted">Paste this to your agent. It previews the call, shows you what it does, and sends it only after you say yes. Contract calls need Developer Mode on in the Binance App.</div>
        <div className="mono small" style={{ wordBreak: "break-all" }}>{plan.preview}</div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => copy(plan.preview)}>{copied ? "Copied" : "Copy command"}</button>
        </div>
        <div className="small muted">Then: <span className="mono">{plan.execute}</span></div>
      </div>

      <div className="callout stack">
        <div className="small"><strong>Option 2. With a browser wallet</strong></div>
        <div className="small muted">Only if this browser has a wallet for the same address as your Agent ID ({shortAddr(wallet)}).</div>
        <button className="btn btn-primary" onClick={sendFromBrowser} disabled={busy}>
          {busy ? <span className="spinner" /> : "Send with browser wallet"}
        </button>
      </div>

      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
        <button className="btn btn-ghost" onClick={() => onDone()}>I sent it with my agent</button>
      </div>
      {tx && config && (
        <a className="link small" href={`${config.explorer}/tx/${tx}`} target="_blank" rel="noreferrer">View transaction →</a>
      )}
      {err && <div className="err">{err}</div>}
    </div>
  );
}
