# Claims and evidence

Every claim FairSeat makes maps to something you can check. Numbers about usage are **not written here** on purpose, because they change: read them live on the [proof page](https://fairseat.185-7-81-139.sslip.io/#/proof) or `GET /api/proof`, which reads them from BNB Chain, not from FairSeat's database.

| Claim | Evidence |
| --- | --- |
| Live on BNB Chain mainnet (chain 56) | `/api/config`; `npm run judge` reads every contract's code from a public RPC |
| Only Agent ID holders take part | Every contract calls `registry.balanceOf(address) > 0` on `0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F` (the official Binance / SPACE ID registry). `npm run judge` shows the live verifier reverting `NotAgentIdHolder` for a non-holder. `pnpm test:fork` proves it against the real registry with a real holder. |
| One Agent ID, one seat | `hasEntered` / `hasVoted` on-chain; randomized property tests in `contracts/test/Property.test.ts`; the fork test |
| Draws cannot be re-rolled | Winners come from the hash of a future block, fixed before that block exists; recompute any draw at `/#/check` or `GET /api/proof/<id>` |
| No owner can take funds | [`docs/OWNER-PERMISSIONS.md`](docs/OWNER-PERMISSIONS.md); the verified source on BscScan |
| FairSeat never signs and never asks for keys or pairing codes | The verify step is a plain send from the user's wallet; agent plans are unsigned (`/api/agent/*`); see [`skill.md`](web/public/skill.md) |
| Usage counts are real | The proof page separates **holder-signed** activity (the holder sent the transaction) from **tap** entries and votes (FairSeat's operator wrote them on-chain in a batch). Each counted address holds an Agent ID by construction, because the contracts reject everyone else. |

## Who is the team

The deployer `0x5B0b72162c38660Ce120ae0F9F561174e7350B31` and the operator `0x7c4Cf2df14c8aA6d79CD6311f847a114fCe41EaB` are FairSeat's own wallets. Any activity from them is the team's, not outside use. Early verifications during the build were the team testing the flow.
