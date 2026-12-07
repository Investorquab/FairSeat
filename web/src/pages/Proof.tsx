import { useEffect, useState } from "react";
import { api, type ProofResponse } from "../api";
import { useConfig } from "../App";

/**
 * Public proof: what has really happened on BNB Chain, read from the chain by FairSeat's indexer and
 * checkable on BscScan. Open to everyone; no Agent ID or wallet needed.
 */
export function Proof() {
  const config = useConfig();
  const [p, setP] = useState<ProofResponse | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    const load = () => api.proof().then(setP).catch((e) => setErr((e as Error).message));
    load();
    const i = setInterval(load, 15000);
    return () => clearInterval(i);
  }, []);

  const explorer = config?.explorer ?? "https://bscscan.com";
  const on = p?.onchain;
  const holders = on?.agentIdHolders;
  const target = holders?.innovationThreshold ?? 30;
  const pct = holders ? Math.min(100, Math.round((holders.total / target) * 100)) : 0;
  const c = on?.counts ?? {};

  const contracts: [string, string | undefined][] = [
    ["FairSeatVerifier", config?.verifier],
    ["GiveawayVault", config?.vault],
    ["Poll", config?.poll],
    ["BatchDistributor", config?.distributor],
    ["Agent ID registry (Binance / SPACE ID)", config?.registry],
  ];

  return (
    <div style={{ padding: "28px 0", maxWidth: 860, margin: "0 auto" }} className="stack">
      <h1 className="page-title">Proof, from the chain</h1>
      <p className="muted">
        Everything below is read from BNB Chain, not from FairSeat's database, and every line links to BscScan.
        Every FairSeat contract checks <span className="mono">registry.balanceOf(address) &gt; 0</span>, so each
        address counted here holds a Binance Agent ID.
      </p>
      {err && <div className="err">{err}</div>}

      <div className="card stack">
        <strong>Agent ID holders who used FairSeat</strong>
        {holders ? (
          <>
            <div className="prize" style={{ fontSize: 40 }}>{holders.total}</div>
            <div className="small muted">
              {holders.holderSigned} sent a transaction themselves (verify, on-chain entry or on-chain vote) ·{" "}
              {holders.tapOnly} entered or voted with one tap, written on-chain in a FairSeat batch
            </div>
            <div style={{ background: "var(--panel-2)", borderRadius: 8, height: 10, overflow: "hidden" }}>
              <div style={{ width: `${pct}%`, height: "100%", background: "var(--accent)" }} />
            </div>
            <div className="small muted">{holders.total} of {target} Agent ID addresses (the Application Innovation award threshold)</div>
          </>
        ) : (
          <div className="muted">Reading the chain…</div>
        )}
        {on && !on.scanned.complete && (
          <div className="small muted">Still catching up with the chain (block {on.scanned.toBlock}); numbers will grow until it finishes.</div>
        )}
      </div>

      <div className="grid">
        {[
          ["Verifications", c.verifications],
          ["Giveaways created", c.giveawaysCreated],
          ["Giveaways paid out", c.giveawaysResolved],
          ["On-chain entries", c.onchainEntries],
          ["Tap entries", c.tapEntries],
          ["Polls created", c.pollsCreated],
          ["On-chain votes", c.onchainVotes],
          ["Tap votes", c.tapVotes],
          ["Batch payouts", c.distributions],
        ].map(([k, v]) => (
          <div key={String(k)} className="card">
            <div className="small muted">{k}</div>
            <div className="prize" style={{ fontSize: 26 }}>{v ?? "-"}</div>
          </div>
        ))}
      </div>

      <div className="card stack">
        <strong>Latest on-chain activity</strong>
        {(on?.recent ?? []).length === 0 ? (
          <div className="muted small">Nothing yet in the scanned range.</div>
        ) : (
          on!.recent.map((r) => (
            <div key={r.tx + r.kind + (r.account ?? "")} className="row small" style={{ justifyContent: "space-between" }}>
              <span>{r.kind}{r.id !== undefined ? ` #${r.id}` : ""}{r.account ? ` · ${r.account}` : ""}</span>
              <a className="link mono" href={`${explorer}/tx/${r.tx}`} target="_blank" rel="noreferrer">{r.tx.slice(0, 10)}… →</a>
            </div>
          ))
        )}
      </div>

      <div className="card stack">
        <strong>Contracts (open source, verified on BscScan)</strong>
        {contracts.filter(([, a]) => a).map(([name, a]) => (
          <div key={name} className="row small" style={{ justifyContent: "space-between" }}>
            <span>{name}</span>
            <a className="link mono" href={`${explorer}/address/${a}#code`} target="_blank" rel="noreferrer">{a}</a>
          </div>
        ))}
        <div className="small muted">
          No owner can move user funds. The only privileged role is an immutable operator that can submit tap
          entries and votes, nothing else. Check any draw yourself on the <a className="link" href="#/check">Check a draw</a> page.
        </div>
      </div>

      {p && (
        <div className="small muted">
          FairSeat's own records (for comparison): {p.offchain.seats} verified seat(s), {p.offchain.giveaways} giveaway(s),{" "}
          {p.offchain.entries} entr{p.offchain.entries === 1 ? "y" : "ies"}, {p.offchain.polls} poll(s), {p.offchain.votes} vote(s).
        </div>
      )}
    </div>
  );
}
