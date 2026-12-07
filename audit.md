# FairSeat - internal security audit

**Date:** 2026-11-26 · **Scope:** this repository, first against the BNB **testnet** deployment (2026-11-26), then reviewed
again on 2026-12-07 against the **mainnet** deployment (F-7, F-8 and the added tests below). **Method:** attacker-minded review of the contracts and
backend in the order identity/ownership → money → external trust, with each confirmed issue fixed and
covered by a regression test that fails before the fix and passes after. Single-reviewer (this
assistant); no third-party audit - treat as **internally audited**, not independently audited.

## Summary

| # | Severity | Area | Status |
| --- | --- | --- | --- |
| F-1 | Medium | GiveawayVault - payout DoS / fund-lock | **Fixed** + regression test |
| F-2 | Medium | BatchDistributor - batch DoS | **Fixed** + regression test |
| F-3 | Medium | Backend - verification availability / seat integrity | **Fixed** + regression test |
| F-4 | Low | Backend - verification binding uses a user-private amount | Mitigated (TTL); residual low |
| F-5 | Low | GiveawayVault - late-resolve seed grinding | Documented; primary path avoids |
| F-6 | Low | API - no rate limiting | **Fixed** (per-IP limit) + proxy guidance |
| F-7 | Medium | Website - on-chain entries and votes were never sent | **Fixed** (2026-12-07) |
| F-8 | Low | Wording - "seat key" could be read as a pairing code (a hackathon red line) | **Fixed** (2026-12-07) |

No Critical or High findings. No way was found to steal locked funds, to withdraw as a non-host, to
get more than one seat per Agent ID, or to make the bot sign for a user.

## What was checked
- **Identity / ownership:** verify-once binding, the one-wallet-one-seat invariant, the `operator`
  role, Telegram callback authenticity, API session tokens, `/api/*/prepare` authorization.
- **Money:** `GiveawayVault` (lock, resolve, cancel, refund, randomness, reentrancy),
  `BatchDistributor`, `FairSeatVerifier` refund, token (BEP-20) handling.
- **External trust:** on-chain event matching in the watcher, client input to the API, SQL access.

## Findings

### F-1 · Medium · GiveawayVault payout DoS → fund-lock
`resolve` pushed the prize to each winner and **reverted** on any failed transfer. A winner whose
wallet rejects native funds (a contract with a reverting `receive`) would make `resolve` revert
forever; since the winner set is fixed by the draw-block seed, the giveaway's funds could never be
paid out or recovered - a griefing / denial-of-service that locks funds (not theft).
**Fix:** best-effort payouts - a winner transfer that fails is skipped (its share returns to the host
as leftover) instead of reverting the whole resolution.
**Re-verified:** test *"a winner that rejects funds is skipped, not a DoS"* (a `RejectingReceiver`
Agent-ID holder is a winner; `resolve` succeeds, the other winner is paid, the skipped share returns
to the host, the vault empties).

### F-2 · Medium · BatchDistributor batch DoS
`distribute` paid each recipient and reverted on any failed transfer, so a single recipient that
rejects funds would fail the entire batch.
**Fix:** best-effort per recipient - a failed transfer is skipped and its share refunded to the
sender with everything else.
**Re-verified:** test *"a recipient that rejects funds is skipped + refunded, not a DoS"*.

### F-3 · Medium · Verification availability & seat integrity
Two backend issues: (a) `verify_sessions.amount_wei` had a **global UNIQUE** constraint while the
dust amount is drawn from a bounded range and only pending reuse was checked - so as verifications
accumulate, `startVerification` could throw on an amount equal to a past (verified) session, a growing
availability failure; (b) `bindUser` upserted on identity while `users.wallet` is UNIQUE, so
re-verifying a wallet under a new identity threw **inside the watcher** (unhandled).
**Fix:** pending-only uniqueness (dropped the global UNIQUE, added a lookup index), and a safe
`bindUser` that re-points a wallet to the latest identity (preserving one-wallet-one-seat) without
ever violating the unique constraint.
**Re-verified:** tests *"re-binding a wallet to a new identity never throws"* and that reusing a past
amount across sessions no longer throws.

### F-4 · Low · Verification binding uses a user-private amount
The backend matches the on-chain `Verified` event to a session by the unique dust **amount**, which is
a per-session value shown only to that user. Anyone who learned a pending amount could send it first
and bind the victim's session to their own wallet. In normal use the amount is private, so this is
low risk.
**Mitigation:** pending sessions now expire after 60 minutes (shrinking the live window); the amount
remains a per-user secret. **Residual:** a leaked pending amount within the window.

### F-5 · Low · Late-resolve seed grinding
If `resolve` runs more than 256 blocks after the draw block (its primary block hash gone), it falls
back to a recent block hash so funds never get stuck - but a permissionless caller could then grind
the timing. The backend resolves promptly, so the primary (un-grindable) path is the norm. Documented
in the contract; residual risk only when resolution is very late.

### F-6 · Low · No API rate limiting
The HTTP API had no built-in rate limiting, so write endpoints (`verify/start`, `prepare`, `vote`,
`enter`) could be spammed (junk rows, resource use). No funds or integrity at risk.
**Fix:** a per-IP sliding-window limit (40 write requests/minute) on POST endpoints, returning 429.
Production should also rate-limit at the reverse proxy (see `docs/DEPLOY.md`).

### F-7 · Medium · On-chain entries and votes were never sent (website)
For a giveaway created with on-chain entry (or a poll with on-chain voting), the backend correctly
returned the transaction the holder must send, but the website ignored it and showed "You're in" /
"Vote counted". Nothing was sent, so the holder was not entered on-chain. Not a funds risk, but a broken
promise in the core flow. Found in the 2026-12-07 review.
**Fix:** the giveaway and poll pages now show the transaction to send from the holder's own Agent ID
wallet: the exact `baw contract-call preview` command for their agent (unsigned, sent only after the user
confirms), or a browser wallet whose address must match the verified Agent ID wallet. The agent planner
(`/api/agent/plan/*`) checks the same conditions the contract enforces first, so a plan that would revert
is refused. **Re-verified:** `bot/test/agent.test.ts` (every refusal case) and the live `npm run judge`.

### F-8 · Low · "Seat key" wording
The hackathon disqualifies projects that collect pairing codes. FairSeat's "seat key" is FairSeat's own
credential (entries and votes only, never funds), but the name invited that reading.
**Fix:** user-facing text now calls it a "FairSeat device code" and says plainly that it is not a Binance
pairing code and can never move funds. No behaviour changed.

## Added in the 2026-12-07 review
- **Tests against the real registry:** `contracts/test/Fork.mainnet.test.ts` (`pnpm test:fork`) forks BNB
  Chain mainnet, finds a real Agent ID holder from the registry's mint events, and shows that holder
  verifying (refunded) and entering exactly once while a non-holder is turned away.
- **Randomized property tests:** `contracts/test/Property.test.ts` throws random, repeated entries, votes
  and payout lists at the contracts and checks one seat per Agent ID, holders only, exact tallies and
  exact refunds.
- **Public proof and judge harness:** `/api/proof` reads activity from the chain (holder-signed vs tap);
  `npm run judge` checks the live deployment, including the verifier reverting for a non-holder.

## Hardening also applied
- `createGiveaway` marked `nonReentrant` (defensive; `resolve`/`cancel`/`distribute` already were).
- Identity model (post-audit change): a seat (wallet) may now carry several identities (web +
  Telegram) so a verified user works across devices and surfaces. The F-3 re-point was replaced by
  additive binding, and "one Agent ID, one seat" is now enforced **per wallet** at entry and vote
  (`hasEnteredWallet` / `hasVotedWallet`), covered by a regression test ("seat key restores a seat on
  another identity, and one wallet still gets one seat"). A per-wallet seat key lets a user restore
  their seat on another device without re-verifying; it authorizes entries and votes only, never
  funds. The DB migration that drops the old `UNIQUE(wallet)` is guarded by `PRAGMA user_version`.

## Not tested / residual
- No third-party/independent audit; no formal verification; no fuzzing campaign.
- Randomness is block-hash based (not a VRF) - acceptable for community giveaways and documented;
  a block producer can bias a single block hash.
- Sybil-resistance equals Binance's KYC (one Agent ID per account), which is off-chain - FairSeat
  does not claim to prove personhood.
- The mainnet contracts (deployed 2026-11-26) include the F-1 and F-2 fixes. F-7 and F-8 were in the
  website and wording only; no contract changed in the 2026-12-07 review.

## Re-run the audit's tests
```bash
cd contracts && pnpm test           # includes F-1, F-2 regression tests and property tests (27 passing)
cd contracts && pnpm test:fork      # real Agent ID registry on a mainnet fork (3 passing)
cd ../bot && pnpm test              # includes F-3, F-4 and F-7 tests (16 passing)
npm run judge                       # live checks against the deployment
```
