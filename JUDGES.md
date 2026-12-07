# For judges: check FairSeat in a few minutes

**FairSeat: one Agent ID, one seat.** Fair giveaways, votes and batch payouts on BNB Chain where every Binance Agent ID counts exactly once.

Site: **https://fairseat.185-7-81-139.sslip.io** · Telegram: **https://t.me/getfairseat_bot** · Source: **https://github.com/Investorquab/FairSeat**

## 1. No wallet needed

- **Browse:** giveaways and votes are public. Only taking part asks you to verify an Agent ID.
- **Proof:** https://fairseat.185-7-81-139.sslip.io/#/proof shows, read live from BNB Chain: how many Agent ID holders verified, entered or voted (split into transactions holders sent themselves and one-tap entries FairSeat wrote in a batch), giveaways created and paid, and the latest transactions with BscScan links.
- **Check a draw:** https://fairseat.185-7-81-139.sslip.io/#/check recomputes any random draw in your browser from the public entrant list and block hash.

## 2. One command

```bash
npm run judge
```

Runs 13 live checks using only public URLs and a public BNB Chain RPC, and exits non-zero if any fails. It confirms chain 56 and the official Agent ID registry, that all four contracts are deployed, that the verifier **reverts `NotAgentIdHolder` for an address without an Agent ID**, the on-chain activity counters, the proof API, the agent planner refusing what the chain would refuse, and the published agent skill.

## 3. Tests

```bash
cd contracts && pnpm test        # 27 tests, including randomized property tests
cd contracts && pnpm test:fork   # 3 tests against the REAL Agent ID registry, on a BNB mainnet fork
cd bot && pnpm test              # 16 tests (service, agent planner, proof indexer)
```

The fork test finds a real Agent ID holder from the registry's own mint events, then shows that holder verifying (and being refunded) and entering exactly once, while an address without an Agent ID is turned away.

## How Agent ID is used

| Where | What the Agent ID decides |
| --- | --- |
| `FairSeatVerifier` | Verifying is a plain send from your Agent ID wallet; the contract checks `registry.balanceOf(sender) > 0`, refunds the dust, and reverts for non-holders. |
| `GiveawayVault` | Every entrant and every winner is checked against the registry; one entry per Agent ID wallet. |
| `Poll` | One Agent ID, one vote; the tally is on-chain. |
| `BatchDistributor` | Pays only Agent ID holders in a list; everyone else is skipped and refunded in the same transaction. |
| Agent path | Because an Agent ID names a Binance Agentic Wallet, FairSeat returns unsigned transactions an agent previews with `baw contract-call preview` and sends only after the user confirms (`/api/agent/*`, [`skill.md`](web/public/skill.md)). |

## The hackathon's red lines

- No QR or pairing-code login, ever. The FairSeat "device code" is FairSeat's own credential for entries and votes, not a Binance pairing code, and it can never move funds.
- No transaction is sent without the user's own confirmation; FairSeat never signs.
- No owner can move user funds. The only privileged role is an immutable operator that can submit tap entries and votes. See [`docs/OWNER-PERMISSIONS.md`](docs/OWNER-PERMISSIONS.md).
- All contracts are open source and verified on BscScan.
- FairSeat does not look up anyone's wallet by name.

Honest numbers: [`CLAIMS.md`](CLAIMS.md). Security review: [`audit.md`](audit.md).
