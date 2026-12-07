---
name: fairseat
description: Take part in FairSeat giveaways and votes on BNB Chain for a user who holds a Binance Agent ID, using their Binance Agentic Wallet. One Agent ID, one seat. FairSeat returns unsigned transactions; the agent previews them in the user's wallet and sends only after the user confirms.
---

# FairSeat skill

FairSeat runs fair giveaways, votes and batch payouts on BNB Chain (chain 56) where every Binance Agent ID counts exactly once. Every contract checks `registry.balanceOf(address) > 0` against the Agent ID registry `0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F`, so only holders can enter, vote or be paid.

Base URL: `https://fairseat.185-7-81-139.sslip.io`

## Rules for the agent

- **Never** ask the user for a private key, seed phrase, API secret, QR login or pairing code. FairSeat never needs one.
- FairSeat never signs. It returns an unsigned plan. Preview it in the user's wallet, show the user what it does, and send **only after the user says yes**.
- Use the user's own Agentic Wallet address as `from` (`baw wallet address --json`, chain 56).
- Contract calls need **Developer Mode** on in the Binance App (Agentic Wallet > Settings). A plain send does not.

## 1. Verify the Agent ID once

```
GET /api/agent/verify
```

Returns `token`, `verifier`, `amount` and `steps`. Do the steps:

1. The user adds `verifier` to their address book: Binance App > Wallet > Settings > Address Book, BNB Chain. (`baw wallet send` only sends to saved addresses.)
2. Send the **exact** amount (it identifies the user; it expires in 60 minutes):
   ```
   baw wallet send --amount <amount> --recipient <verifier> --binanceChainId 56 --tokenAddress 0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE --json
   ```
   The verifier contract refunds the amount in the same transaction, and reverts if the sender has no Agent ID.
3. Poll `GET /api/verify/status?token=<token>` until `verified` is `true`.

Keep `token`: it is the agent's FairSeat session for tap entries and votes. It is FairSeat's own session, not a Binance pairing code, and it can never move funds.

## 2. Find giveaways and votes

```
GET /api/giveaways          public giveaways
GET /api/giveaways/<id>     one giveaway (entryMode 1 = on-chain entry, 0 = tap entry)
GET /api/polls              public polls (mode 0 = on-chain vote, 1 = tap vote)
GET /api/polls/<id>
```

## 3a. Enter or vote on-chain (entryMode 1 / poll mode 0)

```
GET /api/agent/plan/enter/<giveawayId>?from=<wallet>
GET /api/agent/plan/vote/<pollId>?option=<n>&from=<wallet>
```

A successful plan has `to`, `value` (always `0`), `inputData`, and a ready `preview` command:

```
baw contract-call preview --binanceChainId 56 --from <wallet> --to <contract> --value 0 --inputData <hex> --json
```

Show the user the preview. After they confirm:

```
baw contract-call execute --requestId <requestId> --json
```

If the preview says `requireConfirmation=true`, the user also approves in the Binance App. If the preview has expired, run it again. A plan is checked against the chain first (open, before the draw or close block, holds an Agent ID, not already entered or voted), so a refused plan returns `ok: false` with a `reason` and `detail` instead of a transaction that would revert.

## 3b. Enter or vote with a tap (entryMode 0 / poll mode 1)

```
POST /api/giveaways/<id>/enter   {"token": "<token>", "key": "<access key, private giveaways only>"}
POST /api/polls/<id>/vote        {"token": "<token>", "option": <n>}
```

No transaction for the user to send; FairSeat writes tap entries and votes on-chain in a batch, and the contracts check every entrant again.

## 4. Check results

```
GET /api/proof           on-chain activity: Agent ID holders, entries, votes, payouts (read from the chain)
GET /api/proof/<id>      a giveaway's draw data (seed, entrants, winners) to recompute it
```

Winners come from the block hash of the draw block, fixed before that block existed. Anyone can recompute them at `/#/check`.
