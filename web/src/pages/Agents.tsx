import { useConfig } from "../App";

/** How an AI agent driving a Binance Agentic Wallet takes part in FairSeat. Public page. */
export function Agents() {
  const config = useConfig();
  const origin = typeof window !== "undefined" ? window.location.origin : "";
  return (
    <div style={{ padding: "28px 0", maxWidth: 780, margin: "0 auto" }} className="stack">
      <h1 className="page-title">For agents</h1>
      <p className="muted">
        A Binance Agent ID is the on-chain name of a Binance Agentic Wallet. FairSeat lets your agent take part on
        your behalf, safely: FairSeat returns an <strong>unsigned</strong> transaction, your agent previews it in your
        own wallet, shows you what it does, and sends it only after you say yes. FairSeat never signs, never holds a
        key, and never asks for a QR login or a pairing code.
      </p>

      <div className="card stack">
        <strong>1. Verify once (a tiny send, refunded)</strong>
        <div className="mono small">GET {origin}/api/agent/verify</div>
        <div className="small muted">
          Returns the verifier address, a unique dust amount and the exact <span className="mono">baw wallet send</span> command.
          Add the verifier to your Binance address book first (baw only sends to saved addresses).
        </div>
      </div>

      <div className="card stack">
        <strong>2. Enter a giveaway or vote (on-chain ones)</strong>
        <div className="mono small">GET {origin}/api/agent/plan/enter/&lt;giveawayId&gt;?from=&lt;your wallet&gt;</div>
        <div className="mono small">GET {origin}/api/agent/plan/vote/&lt;pollId&gt;?option=&lt;n&gt;&amp;from=&lt;your wallet&gt;</div>
        <div className="small muted">
          Each returns <span className="mono">to</span>, <span className="mono">value</span> (0) and{" "}
          <span className="mono">inputData</span>, plus the ready command:
        </div>
        <div className="mono small" style={{ wordBreak: "break-all" }}>
          baw contract-call preview --binanceChainId 56 --from &lt;wallet&gt; --to &lt;contract&gt; --value 0 --inputData &lt;hex&gt; --json
        </div>
        <div className="small muted">
          Then <span className="mono">baw contract-call execute --requestId &lt;id&gt; --json</span> after the user confirms.
          Plans are checked against the chain first (open, before the draw, holds an Agent ID, not already in), so a plan
          that would revert is refused instead of costing gas. Contract calls need Developer Mode on in the Binance App.
        </div>
      </div>

      <div className="card stack">
        <strong>3. Read everything</strong>
        <div className="small">
          <a className="link" href="/skill.md">skill.md</a> (the full skill for agents) ·{" "}
          <a className="link" href="/llms.txt">llms.txt</a> ·{" "}
          <a className="link" href="#/proof">Proof page</a> ·{" "}
          <span className="mono">GET /api/proof</span> · <span className="mono">GET /api/proof/&lt;giveawayId&gt;</span>
        </div>
        {config && <div className="small muted">Chain {config.chainId}. Vault {config.vault}. Poll {config.poll}.</div>}
      </div>
    </div>
  );
}
