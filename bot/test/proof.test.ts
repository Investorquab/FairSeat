import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ethers } from "ethers";
import { ProofIndexer } from "../src/proof.js";

const iface = new ethers.Interface([
  "event Verified(address indexed account, uint256 amount)",
  "event Entered(uint256 indexed id, address indexed account)",
  "event Voted(uint256 indexed id, address indexed voter, uint8 option)",
  "event GiveawayCreated(uint256 indexed id, address indexed host, address token, uint256 prize, uint32 winnerCount, uint8 rule, uint8 entryMode, uint64 drawBlock)",
]);
const A = ethers.getAddress("0x00000000000000000000000000000000000000a1");
const B = ethers.getAddress("0x00000000000000000000000000000000000000b2");
const C = ethers.getAddress("0x00000000000000000000000000000000000000c3");
const OPERATOR = ethers.getAddress("0x00000000000000000000000000000000000000ff");

function log(name: string, args: unknown[], tx: string, block = 100): ethers.Log {
  const e = iface.encodeEventLog(name, args);
  return { topics: e.topics, data: e.data, transactionHash: tx, blockNumber: block } as unknown as ethers.Log;
}

// Who sent each transaction: holders send their own verify/enter/vote; the operator sends tap batches.
const senders: Record<string, string> = { "0x01": A, "0x02": A, "0x03": OPERATOR, "0x04": B, "0x05": C, "0x06": OPERATOR };
const fakeProvider = { getTransaction: async (h: string) => ({ from: senders[h] }) } as unknown as ethers.JsonRpcProvider;

test("proof indexer separates holder-signed activity from operator tap batches", async () => {
  const p = new ProofIndexer(fakeProvider, 56, { verifier: "0x1", vault: "0x2", poll: "0x3" }, join(tmpdir(), `proof-${Date.now()}.json`), "2026-11-26T21:45:14Z");
  await p.ingest([
    log("Verified", [A, 1234n], "0x01"), //            A verifies (holder-signed)
    log("Entered", [1n, A], "0x02"), //                A enters on-chain (holder-signed)
    log("Entered", [2n, B], "0x03"), //                B tapped; operator committed it
    log("Verified", [B, 5678n], "0x04"), //            B verifies (holder-signed)
    log("Voted", [1n, C, 1], "0x05"), //               C votes on-chain (holder-signed)
    log("Voted", [2n, C, 0], "0x06"), //               C tapped another poll (operator batch)
    log("GiveawayCreated", [1n, A, ethers.ZeroAddress, 10n, 1, 1, 1, 999n], "0x07"),
  ]);
  const s = p.stats();
  assert.equal(s.agentIdHolders.holderSigned, 3, "A, B and C each sent at least one transaction themselves");
  assert.equal(s.agentIdHolders.tapOnly, 0, "B and C also have holder-signed activity, so nobody is tap-only");
  assert.equal(s.agentIdHolders.innovationThreshold, 30);
  assert.equal(s.counts.verifications, 2);
  assert.equal(s.counts.onchainEntries, 1);
  assert.equal(s.counts.tapEntries, 1);
  assert.equal(s.counts.onchainVotes, 1);
  assert.equal(s.counts.tapVotes, 1);
  assert.equal(s.counts.giveawaysCreated, 1);
  assert.ok(s.recent.every((r) => !r.account || r.account.includes("…")), "the feed shows shortened addresses only");
});

test("a holder who only tapped counts as tap-only, not holder-signed", async () => {
  const p = new ProofIndexer(fakeProvider, 56, { verifier: "0x1", vault: "0x2", poll: "0x3" }, join(tmpdir(), `proof2-${Date.now()}.json`), "2026-11-26T21:45:14Z");
  await p.ingest([log("Entered", [2n, B], "0x03")]);
  const s = p.stats();
  assert.equal(s.agentIdHolders.holderSigned, 0);
  assert.equal(s.agentIdHolders.tapOnly, 1);
});
