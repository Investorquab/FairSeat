/**
 * Public proof: what has really happened on BNB Chain, read from the chain itself.
 *
 * The hackathon ranks projects by Agent ID holder addresses that interact with their contracts, and the
 * Innovation award needs at least 30 of them. This indexer counts exactly that, and shows it to anyone:
 *
 *   - holder-signed: the Agent ID holder sent the transaction themselves (a verification send, an
 *     on-chain `enter`, an on-chain `vote`). Every FairSeat contract checks `registry.balanceOf > 0`, so an
 *     address that appears here holds an Agent ID by construction.
 *   - tap: the holder entered or voted with one tap, and FairSeat's operator wrote the entry on-chain in a
 *     batch (`commitEntrants` / `commitVotes`). The holder is real, but did not send the transaction.
 *
 * It finds the deployment block once (by block timestamp), scans forward in chunks, and keeps a small JSON
 * cache next to the database so a restart never rescans. Only public chain data is stored.
 */
import { ethers } from "ethers";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const EVENTS = [
  "event Verified(address indexed account, uint256 amount)",
  "event GiveawayCreated(uint256 indexed id, address indexed host, address token, uint256 prize, uint32 winnerCount, uint8 rule, uint8 entryMode, uint64 drawBlock)",
  "event Entered(uint256 indexed id, address indexed account)",
  "event Resolved(uint256 indexed id, bytes32 seed, address[] winners, uint256 perWinner, uint256 leftoverToHost)",
  "event PollCreated(uint256 indexed id, address indexed host, uint8 numOptions, uint64 closeBlock, uint8 mode)",
  "event Voted(uint256 indexed id, address indexed voter, uint8 option)",
  "event Distributed(address indexed sender, address token, uint256 paidCount, uint256 totalPaid, uint256 refunded)",
];
const iface = new ethers.Interface(EVENTS);

export interface ProofAddresses {
  verifier: string;
  vault: string;
  poll: string;
  distributor?: string;
}

interface Cache {
  version: 1;
  fromBlock: number;
  lastBlock: number;
  holderSigned: Record<string, { verify: number; enter: number; vote: number; firstBlock: number; lastTx: string }>;
  tapped: Record<string, number>;
  counts: {
    verifications: number;
    giveawaysCreated: number;
    giveawaysResolved: number;
    onchainEntries: number;
    tapEntries: number;
    pollsCreated: number;
    onchainVotes: number;
    tapVotes: number;
    distributions: number;
    paidRecipients: number;
  };
  recent: { kind: string; account?: string; id?: number; tx: string; block: number }[];
}

export interface ProofStats {
  network: { chainId: number };
  scanned: { fromBlock: number; toBlock: number; complete: boolean };
  agentIdHolders: { holderSigned: number; tapOnly: number; total: number; innovationThreshold: number };
  counts: Cache["counts"];
  recent: Cache["recent"];
  updatedAt: number;
}

const CHUNK = 2000;
const POLL_MS = 30_000;

export class ProofIndexer {
  private cache: Cache;
  private txFrom = new Map<string, string>();
  private complete = false;
  private running = false;
  private updatedAt = 0;

  constructor(
    private provider: ethers.JsonRpcProvider,
    private chainId: number,
    private addrs: ProofAddresses,
    private cachePath: string,
    /** When the contracts were deployed (ISO time); the scan starts a little before it. */
    private deployedAt: string,
  ) {
    this.cache = this.load();
  }

  private load(): Cache {
    if (existsSync(this.cachePath)) {
      try {
        const c = JSON.parse(readFileSync(this.cachePath, "utf8")) as Cache;
        if (c.version === 1) return c;
      } catch {
        // fall through to a fresh cache
      }
    }
    return {
      version: 1,
      fromBlock: 0,
      lastBlock: 0,
      holderSigned: {},
      tapped: {},
      counts: {
        verifications: 0, giveawaysCreated: 0, giveawaysResolved: 0, onchainEntries: 0, tapEntries: 0,
        pollsCreated: 0, onchainVotes: 0, tapVotes: 0, distributions: 0, paidRecipients: 0,
      },
      recent: [],
    };
  }

  private save() {
    writeFileSync(this.cachePath, JSON.stringify(this.cache));
  }

  /** The first block at or after `ts` (unix seconds), by binary search on block timestamps. */
  async blockAtOrAfter(ts: number): Promise<number> {
    let lo = 0;
    let hi = await this.provider.getBlockNumber();
    while (lo < hi) {
      const mid = Math.floor((lo + hi) / 2);
      const b = await this.provider.getBlock(mid);
      if (!b || b.timestamp < ts) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  start() {
    if (this.running) return;
    this.running = true;
    void this.loop();
  }

  stop() {
    this.running = false;
  }

  private async loop() {
    while (this.running) {
      try {
        await this.sync();
      } catch (e) {
        console.error("[proof] sync error:", (e as Error).message);
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  async sync(maxChunks = 200): Promise<void> {
    if (!this.cache.fromBlock) {
      const start = Math.floor(new Date(this.deployedAt).getTime() / 1000) - 3600;
      this.cache.fromBlock = await this.blockAtOrAfter(start);
      this.cache.lastBlock = this.cache.fromBlock - 1;
      this.save();
    }
    const head = await this.provider.getBlockNumber();
    const addresses = [this.addrs.verifier, this.addrs.vault, this.addrs.poll, this.addrs.distributor].filter(
      (a): a is string => Boolean(a),
    );
    let chunks = 0;
    while (this.cache.lastBlock < head && chunks < maxChunks) {
      const from = this.cache.lastBlock + 1;
      const to = Math.min(head, from + CHUNK - 1);
      const logs = await this.provider.getLogs({ address: addresses, fromBlock: from, toBlock: to });
      await this.ingest(logs);
      this.cache.lastBlock = to;
      chunks++;
      if (chunks % 20 === 0) this.save();
    }
    this.complete = this.cache.lastBlock >= head;
    this.updatedAt = Date.now();
    this.save();
  }

  private async from(tx: string): Promise<string> {
    let f = this.txFrom.get(tx);
    if (!f) {
      const t = await this.provider.getTransaction(tx);
      f = (t?.from ?? "").toLowerCase();
      this.txFrom.set(tx, f);
    }
    return f;
  }

  private signed(account: string, kind: "verify" | "enter" | "vote", block: number, tx: string) {
    const a = account.toLowerCase();
    const h = (this.cache.holderSigned[a] ??= { verify: 0, enter: 0, vote: 0, firstBlock: block, lastTx: tx });
    h[kind]++;
    h.lastTx = tx;
  }

  private note(kind: string, tx: string, block: number, account?: string, id?: number) {
    this.cache.recent.unshift({ kind, account: account ? short(account) : undefined, id, tx, block });
    if (this.cache.recent.length > 30) this.cache.recent.length = 30;
  }

  /** Classify a batch of logs. Exported for tests. */
  async ingest(logs: readonly ethers.Log[]) {
    const c = this.cache.counts;
    for (const log of logs) {
      let ev: ethers.LogDescription | null = null;
      try {
        ev = iface.parseLog(log);
      } catch {
        ev = null;
      }
      if (!ev) continue;
      const tx = log.transactionHash;
      const block = log.blockNumber;
      switch (ev.name) {
        case "Verified": {
          const acct = String(ev.args.account);
          c.verifications++;
          this.signed(acct, "verify", block, tx);
          this.note("verified", tx, block, acct);
          break;
        }
        case "GiveawayCreated":
          c.giveawaysCreated++;
          this.note("giveaway created", tx, block, undefined, Number(ev.args.id));
          break;
        case "Resolved":
          c.giveawaysResolved++;
          this.note("giveaway resolved", tx, block, undefined, Number(ev.args.id));
          break;
        case "PollCreated":
          c.pollsCreated++;
          this.note("poll created", tx, block, undefined, Number(ev.args.id));
          break;
        case "Entered":
        case "Voted": {
          const acct = String(ev.name === "Entered" ? ev.args.account : ev.args.voter).toLowerCase();
          const isEnter = ev.name === "Entered";
          if ((await this.from(tx)) === acct) {
            if (isEnter) c.onchainEntries++;
            else c.onchainVotes++;
            this.signed(acct, isEnter ? "enter" : "vote", block, tx);
            this.note(isEnter ? "entered on-chain" : "voted on-chain", tx, block, acct, Number(ev.args.id));
          } else {
            if (isEnter) c.tapEntries++;
            else c.tapVotes++;
            this.cache.tapped[acct] = (this.cache.tapped[acct] ?? 0) + 1;
            this.note(isEnter ? "entered (tap)" : "voted (tap)", tx, block, acct, Number(ev.args.id));
          }
          break;
        }
        case "Distributed":
          c.distributions++;
          c.paidRecipients += Number(ev.args.paidCount);
          this.note("distribution", tx, block);
          break;
      }
    }
  }

  stats(): ProofStats {
    const signed = Object.keys(this.cache.holderSigned);
    const signedSet = new Set(signed);
    const tapOnly = Object.keys(this.cache.tapped).filter((a) => !signedSet.has(a)).length;
    return {
      network: { chainId: this.chainId },
      scanned: { fromBlock: this.cache.fromBlock, toBlock: this.cache.lastBlock, complete: this.complete },
      agentIdHolders: { holderSigned: signed.length, tapOnly, total: signed.length + tapOnly, innovationThreshold: 30 },
      counts: this.cache.counts,
      recent: this.cache.recent,
      updatedAt: this.updatedAt,
    };
  }
}

const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
