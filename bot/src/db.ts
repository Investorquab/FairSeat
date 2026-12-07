import { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";

// Minimal typed wrapper around the local SQLite store.
// A "user" is keyed by a generic IDENTITY string so the same engine serves multiple surfaces:
//   - Telegram:  "tg:<telegram_id>"
//   - Website:   "web:<random session token>"
// The money truth lives on-chain; this DB is operational state + what we publish for audit.
// It never holds any private key.

export interface UserRow {
  identity: string;
  wallet: string;
  verified_at: number;
}

export interface VerifySessionRow {
  id: number;
  identity: string;
  amount_wei: string;
  status: "pending" | "verified" | "expired";
  created_at: number;
}

export interface GiveawayRow {
  id: number; // on-chain giveaway id
  chat_id: number; // Telegram chat to announce in (0 for web-only giveaways)
  creator_identity: string;
  token: string;
  prize_wei: string;
  winner_count: number;
  rule: number; // 0 FirstN, 1 Random, 2 SplitEqually
  entry_mode: number; // 0 OffChainTap, 1 OnChainEnter
  scope: "members" | "public" | "private";
  access_key: string | null;
  entries_close_at: number; // wall-clock ms; entries accepted until then
  draw_block: number;
  status: "open" | "resolved" | "cancelled";
  committed: number; // 0/1 - off-chain-tap entrants pushed on-chain before the draw
  seed: string | null; // block-hash seed used for the draw
  resolve_tx: string | null;
  per_winner_wei: string | null;
  winners_json: string | null; // JSON array of winner addresses
  announce_chat_id: number | null;
  announce_message_id: number | null;
  created_at: number;
}

export interface EntryRow {
  giveaway_id: number;
  identity: string;
  wallet: string;
  created_at: number;
}

// A giveaway configured but not yet funded on-chain. When the host signs the createGiveaway
// tx, the watcher matches the GiveawayCreated event back to one of these.
export interface PendingCreationRow {
  id: number;
  creator_identity: string;
  host_wallet: string;
  chat_id: number;
  token: string;
  prize_wei: string;
  winner_count: number;
  rule: number;
  entry_mode: number;
  scope: "members" | "public" | "private";
  access_key: string | null;
  entries_close_at: number;
  draw_block: number;
  matched: number;
  created_at: number;
}

export interface PollRow {
  id: number;
  chat_id: number;
  creator_identity: string;
  question: string;
  options_json: string;
  mode: number; // 0 OnChainVote, 1 OffChainTap
  close_block: number;
  entries_close_at: number;
  status: "open" | "closed";
  committed: number;
  created_at: number;
}
export interface PendingPollRow {
  id: number;
  creator_identity: string;
  host_wallet: string;
  chat_id: number;
  question: string;
  options_json: string;
  num_options: number;
  mode: number;
  close_block: number;
  entries_close_at: number;
  matched: number;
  created_at: number;
}
export interface PollVoteRow {
  poll_id: number;
  identity: string;
  option: number;
  wallet: string;
  created_at: number;
}

export class FairSeatDB {
  private db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.migrate();
    this.migrateIdentityModel();
  }

  // One seat (wallet) may now carry several identities (web + Telegram). Databases created under the
  // old schema had UNIQUE(wallet) and re-pointed; rebuild the table without that constraint, and give
  // every existing wallet a stable seat key. Runs once (guarded by PRAGMA user_version).
  private migrateIdentityModel(): void {
    const row = this.db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined;
    if (Number(row?.user_version ?? 0) < 2) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS users_v2 (
          identity TEXT PRIMARY KEY, wallet TEXT NOT NULL, verified_at INTEGER NOT NULL
        );
        INSERT OR IGNORE INTO users_v2 (identity, wallet, verified_at)
          SELECT identity, wallet, verified_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_v2 RENAME TO users;
        CREATE INDEX IF NOT EXISTS idx_users_wallet ON users(wallet);
        PRAGMA user_version = 2;
      `);
    }
    const now = Date.now();
    const missing = this.db
      .prepare("SELECT DISTINCT wallet FROM users WHERE wallet NOT IN (SELECT wallet FROM seats)")
      .all() as unknown as { wallet: string }[];
    for (const r of missing) {
      this.db
        .prepare("INSERT OR IGNORE INTO seats (wallet, seat_key, created_at) VALUES (?, ?, ?)")
        .run(r.wallet, randomBytes(12).toString("hex"), now);
    }
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        identity    TEXT PRIMARY KEY,
        wallet      TEXT NOT NULL,
        verified_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_users_wallet ON users(wallet);
      CREATE TABLE IF NOT EXISTS seats (
        wallet     TEXT PRIMARY KEY,
        seat_key   TEXT NOT NULL UNIQUE,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS verify_sessions (
        id          INTEGER PRIMARY KEY AUTOINCREMENT,
        identity    TEXT NOT NULL,
        amount_wei  TEXT NOT NULL,
        status      TEXT NOT NULL DEFAULT 'pending',
        created_at  INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_verify_amount ON verify_sessions(amount_wei);
      CREATE TABLE IF NOT EXISTS giveaways (
        id                  INTEGER PRIMARY KEY,
        chat_id             INTEGER NOT NULL,
        creator_identity    TEXT NOT NULL,
        token               TEXT NOT NULL,
        prize_wei           TEXT NOT NULL,
        winner_count        INTEGER NOT NULL,
        rule                INTEGER NOT NULL,
        entry_mode          INTEGER NOT NULL,
        scope               TEXT NOT NULL,
        access_key          TEXT,
        entries_close_at    INTEGER NOT NULL,
        draw_block          INTEGER NOT NULL,
        status              TEXT NOT NULL DEFAULT 'open',
        committed           INTEGER NOT NULL DEFAULT 0,
        seed                TEXT,
        resolve_tx          TEXT,
        per_winner_wei      TEXT,
        winners_json        TEXT,
        announce_chat_id    INTEGER,
        announce_message_id INTEGER,
        created_at          INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS entries (
        giveaway_id INTEGER NOT NULL,
        identity    TEXT NOT NULL,
        wallet      TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        PRIMARY KEY (giveaway_id, identity)
      );
      CREATE TABLE IF NOT EXISTS pending_creations (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        creator_identity    TEXT NOT NULL,
        host_wallet         TEXT NOT NULL,
        chat_id             INTEGER NOT NULL,
        token               TEXT NOT NULL,
        prize_wei           TEXT NOT NULL,
        winner_count        INTEGER NOT NULL,
        rule                INTEGER NOT NULL,
        entry_mode          INTEGER NOT NULL,
        scope               TEXT NOT NULL,
        access_key          TEXT,
        entries_close_at    INTEGER NOT NULL,
        draw_block          INTEGER NOT NULL,
        matched             INTEGER NOT NULL DEFAULT 0,
        created_at          INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS polls (
        id                  INTEGER PRIMARY KEY,
        chat_id             INTEGER NOT NULL,
        creator_identity    TEXT NOT NULL,
        question            TEXT NOT NULL,
        options_json        TEXT NOT NULL,
        mode                INTEGER NOT NULL,
        close_block         INTEGER NOT NULL,
        entries_close_at    INTEGER NOT NULL,
        status              TEXT NOT NULL DEFAULT 'open',
        committed           INTEGER NOT NULL DEFAULT 0,
        created_at          INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pending_polls (
        id                  INTEGER PRIMARY KEY AUTOINCREMENT,
        creator_identity    TEXT NOT NULL,
        host_wallet         TEXT NOT NULL,
        chat_id             INTEGER NOT NULL,
        question            TEXT NOT NULL,
        options_json        TEXT NOT NULL,
        num_options         INTEGER NOT NULL,
        mode                INTEGER NOT NULL,
        close_block         INTEGER NOT NULL,
        entries_close_at    INTEGER NOT NULL,
        matched             INTEGER NOT NULL DEFAULT 0,
        created_at          INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS poll_votes (
        poll_id     INTEGER NOT NULL,
        identity    TEXT NOT NULL,
        option      INTEGER NOT NULL,
        wallet      TEXT NOT NULL,
        created_at  INTEGER NOT NULL,
        PRIMARY KEY (poll_id, identity)
      );
    `);
  }

  // ---- users ----
  /** Aggregate counts for the public proof page (no identities, wallets or keys). */
  counts(): { seats: number; identities: number; giveaways: number; entries: number; polls: number; votes: number } {
    const n = (sql: string) => Number((this.db.prepare(sql).get() as { c: number }).c);
    return {
      seats: n("SELECT COUNT(*) AS c FROM seats"),
      identities: n("SELECT COUNT(*) AS c FROM users"),
      giveaways: n("SELECT COUNT(*) AS c FROM giveaways"),
      entries: n("SELECT COUNT(*) AS c FROM entries"),
      polls: n("SELECT COUNT(*) AS c FROM polls"),
      votes: n("SELECT COUNT(*) AS c FROM poll_votes"),
    };
  }

  getUser(identity: string): UserRow | undefined {
    return this.db.prepare("SELECT * FROM users WHERE identity = ?").get(identity) as unknown as UserRow | undefined;
  }
  getUserByWallet(wallet: string): UserRow | undefined {
    return this.db
      .prepare("SELECT * FROM users WHERE wallet = ? COLLATE NOCASE")
      .get(wallet) as unknown as UserRow | undefined;
  }
  // One seat (wallet) can carry several identities (the same person on web and Telegram). Binding is
  // additive; "one Agent ID, one seat" is enforced per wallet at entry/vote time. Every wallet gets a
  // stable seat key used to restore the seat on another device or surface.
  bindUser(identity: string, wallet: string, verifiedAt: number): void {
    this.db
      .prepare(
        `INSERT INTO users (identity, wallet, verified_at) VALUES (?, ?, ?)
         ON CONFLICT(identity) DO UPDATE SET wallet = excluded.wallet, verified_at = excluded.verified_at`
      )
      .run(identity, wallet, verifiedAt);
    this.ensureSeat(wallet, verifiedAt);
  }
  ensureSeat(wallet: string, now: number): string {
    const existing = this.seatKeyOf(wallet);
    if (existing) return existing;
    const key = randomBytes(12).toString("hex");
    this.db.prepare("INSERT OR IGNORE INTO seats (wallet, seat_key, created_at) VALUES (?, ?, ?)").run(wallet, key, now);
    return this.seatKeyOf(wallet) ?? key;
  }
  seatKeyOf(wallet: string): string | undefined {
    const r = this.db.prepare("SELECT seat_key FROM seats WHERE wallet = ? COLLATE NOCASE").get(wallet) as
      | { seat_key: string }
      | undefined;
    return r?.seat_key;
  }
  walletBySeatKey(seatKey: string): string | undefined {
    const r = this.db.prepare("SELECT wallet FROM seats WHERE seat_key = ?").get(seatKey) as
      | { wallet: string }
      | undefined;
    return r?.wallet;
  }

  // ---- verify sessions ----
  createVerifySession(identity: string, amountWei: string, createdAt: number): VerifySessionRow {
    const info = this.db
      .prepare("INSERT INTO verify_sessions (identity, amount_wei, created_at) VALUES (?, ?, ?)")
      .run(identity, amountWei, createdAt);
    return this.db
      .prepare("SELECT * FROM verify_sessions WHERE id = ?")
      .get(Number(info.lastInsertRowid)) as unknown as VerifySessionRow;
  }
  getPendingSessionByAmount(amountWei: string): VerifySessionRow | undefined {
    return this.db
      .prepare("SELECT * FROM verify_sessions WHERE amount_wei = ? AND status = 'pending'")
      .get(amountWei) as unknown as VerifySessionRow | undefined;
  }
  amountInUse(amountWei: string): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM verify_sessions WHERE amount_wei = ? AND status = 'pending'")
      .get(amountWei);
  }
  markSessionVerified(id: number): void {
    this.db.prepare("UPDATE verify_sessions SET status = 'verified' WHERE id = ?").run(id);
  }
  markSessionExpired(id: number): void {
    this.db.prepare("UPDATE verify_sessions SET status = 'expired' WHERE id = ?").run(id);
  }

  // ---- giveaways ----
  insertGiveaway(
    g: Omit<
      GiveawayRow,
      "status" | "committed" | "seed" | "resolve_tx" | "per_winner_wei" | "winners_json" | "announce_chat_id" | "announce_message_id"
    >
  ): void {
    this.db
      .prepare(
        `INSERT INTO giveaways
         (id, chat_id, creator_identity, token, prize_wei, winner_count, rule, entry_mode, scope, access_key, entries_close_at, draw_block, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
      )
      .run(
        g.id, g.chat_id, g.creator_identity, g.token, g.prize_wei, g.winner_count,
        g.rule, g.entry_mode, g.scope, g.access_key, g.entries_close_at, g.draw_block, g.created_at
      );
  }
  getGiveaway(id: number): GiveawayRow | undefined {
    return this.db.prepare("SELECT * FROM giveaways WHERE id = ?").get(id) as unknown as GiveawayRow | undefined;
  }
  setGiveawayStatus(id: number, status: GiveawayRow["status"]): void {
    this.db.prepare("UPDATE giveaways SET status = ? WHERE id = ?").run(status, id);
  }
  setCommitted(id: number): void {
    this.db.prepare("UPDATE giveaways SET committed = 1 WHERE id = ?").run(id);
  }
  setResolvedInfo(id: number, seed: string, resolveTx: string, perWinnerWei: string, winnersJson: string): void {
    this.db
      .prepare("UPDATE giveaways SET status='resolved', seed=?, resolve_tx=?, per_winner_wei=?, winners_json=? WHERE id=?")
      .run(seed, resolveTx, perWinnerWei, winnersJson, id);
  }
  setAnnounce(id: number, chatId: number, messageId: number): void {
    this.db
      .prepare("UPDATE giveaways SET announce_chat_id = ?, announce_message_id = ? WHERE id = ?")
      .run(chatId, messageId, id);
  }
  listOpenGiveaways(): GiveawayRow[] {
    return this.db.prepare("SELECT * FROM giveaways WHERE status = 'open'").all() as unknown as GiveawayRow[];
  }
  listPublicGiveaways(): GiveawayRow[] {
    return this.db
      .prepare("SELECT * FROM giveaways WHERE scope = 'public' ORDER BY id DESC")
      .all() as unknown as GiveawayRow[];
  }

  // ---- entries ----
  addEntry(giveawayId: number, identity: string, wallet: string, createdAt: number): boolean {
    try {
      this.db
        .prepare("INSERT INTO entries (giveaway_id, identity, wallet, created_at) VALUES (?, ?, ?, ?)")
        .run(giveawayId, identity, wallet, createdAt);
      return true;
    } catch {
      return false; // already entered (PK conflict)
    }
  }
  hasEntered(giveawayId: number, identity: string): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM entries WHERE giveaway_id = ? AND identity = ?")
      .get(giveawayId, identity);
  }
  hasEnteredWallet(giveawayId: number, wallet: string): boolean {
    return !!this.db
      .prepare("SELECT 1 FROM entries WHERE giveaway_id = ? AND wallet = ? COLLATE NOCASE")
      .get(giveawayId, wallet);
  }
  getEntries(giveawayId: number): EntryRow[] {
    return this.db
      .prepare("SELECT * FROM entries WHERE giveaway_id = ? ORDER BY created_at ASC, rowid ASC")
      .all(giveawayId) as unknown as EntryRow[];
  }
  countEntries(giveawayId: number): number {
    return (this.db.prepare("SELECT COUNT(*) c FROM entries WHERE giveaway_id = ?").get(giveawayId) as any).c as number;
  }

  // ---- pending creations ----
  insertPendingCreation(p: Omit<PendingCreationRow, "id" | "matched">): number {
    const info = this.db
      .prepare(
        `INSERT INTO pending_creations
         (creator_identity, host_wallet, chat_id, token, prize_wei, winner_count, rule, entry_mode, scope, access_key, entries_close_at, draw_block, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        p.creator_identity, p.host_wallet, p.chat_id, p.token, p.prize_wei, p.winner_count,
        p.rule, p.entry_mode, p.scope, p.access_key, p.entries_close_at, p.draw_block, p.created_at
      );
    return Number(info.lastInsertRowid);
  }
  findMatchingPendingCreation(
    hostWallet: string, token: string, prizeWei: string, winnerCount: number,
    rule: number, entryMode: number, drawBlock: number
  ): PendingCreationRow | undefined {
    return this.db
      .prepare(
        `SELECT * FROM pending_creations
         WHERE matched = 0 AND host_wallet = ? COLLATE NOCASE AND token = ? COLLATE NOCASE
           AND prize_wei = ? AND winner_count = ? AND rule = ? AND entry_mode = ? AND draw_block = ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(hostWallet, token, prizeWei, winnerCount, rule, entryMode, drawBlock) as unknown as PendingCreationRow | undefined;
  }
  markPendingMatched(id: number): void {
    this.db.prepare("UPDATE pending_creations SET matched = 1 WHERE id = ?").run(id);
  }

  // ---- polls ----
  insertPendingPoll(p: Omit<PendingPollRow, "id" | "matched">): number {
    const info = this.db
      .prepare(
        `INSERT INTO pending_polls
         (creator_identity, host_wallet, chat_id, question, options_json, num_options, mode, close_block, entries_close_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(p.creator_identity, p.host_wallet, p.chat_id, p.question, p.options_json, p.num_options, p.mode, p.close_block, p.entries_close_at, p.created_at);
    return Number(info.lastInsertRowid);
  }
  findMatchingPendingPoll(hostWallet: string, numOptions: number, closeBlock: number, mode: number): PendingPollRow | undefined {
    return this.db
      .prepare(
        `SELECT * FROM pending_polls WHERE matched = 0 AND host_wallet = ? COLLATE NOCASE
           AND num_options = ? AND close_block = ? AND mode = ? ORDER BY created_at DESC LIMIT 1`
      )
      .get(hostWallet, numOptions, closeBlock, mode) as unknown as PendingPollRow | undefined;
  }
  markPendingPollMatched(id: number): void {
    this.db.prepare("UPDATE pending_polls SET matched = 1 WHERE id = ?").run(id);
  }
  insertPoll(p: Omit<PollRow, "status" | "committed">): void {
    this.db
      .prepare(
        `INSERT INTO polls (id, chat_id, creator_identity, question, options_json, mode, close_block, entries_close_at, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)`
      )
      .run(p.id, p.chat_id, p.creator_identity, p.question, p.options_json, p.mode, p.close_block, p.entries_close_at, p.created_at);
  }
  getPoll(id: number): PollRow | undefined {
    return this.db.prepare("SELECT * FROM polls WHERE id = ?").get(id) as unknown as PollRow | undefined;
  }
  listOpenPolls(): PollRow[] {
    return this.db.prepare("SELECT * FROM polls WHERE status = 'open'").all() as unknown as PollRow[];
  }
  listPolls(): PollRow[] {
    return this.db.prepare("SELECT * FROM polls ORDER BY id DESC").all() as unknown as PollRow[];
  }
  setPollCommitted(id: number): void {
    this.db.prepare("UPDATE polls SET committed = 1 WHERE id = ?").run(id);
  }
  setPollStatus(id: number, status: PollRow["status"]): void {
    this.db.prepare("UPDATE polls SET status = ? WHERE id = ?").run(status, id);
  }
  addVote(pollId: number, identity: string, option: number, wallet: string, createdAt: number): boolean {
    try {
      this.db
        .prepare("INSERT INTO poll_votes (poll_id, identity, option, wallet, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(pollId, identity, option, wallet, createdAt);
      return true;
    } catch {
      return false;
    }
  }
  hasVoted(pollId: number, identity: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM poll_votes WHERE poll_id = ? AND identity = ?").get(pollId, identity);
  }
  hasVotedWallet(pollId: number, wallet: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM poll_votes WHERE poll_id = ? AND wallet = ? COLLATE NOCASE").get(pollId, wallet);
  }
  getVotes(pollId: number): PollVoteRow[] {
    return this.db.prepare("SELECT * FROM poll_votes WHERE poll_id = ? ORDER BY created_at ASC, rowid ASC").all(pollId) as unknown as PollVoteRow[];
  }
  tallyFromDb(pollId: number, numOptions: number): number[] {
    const counts = new Array(numOptions).fill(0);
    for (const v of this.getVotes(pollId)) if (v.option < numOptions) counts[v.option]++;
    return counts;
  }

  close(): void {
    this.db.close();
  }
}
