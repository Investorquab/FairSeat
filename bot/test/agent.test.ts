import { test } from "node:test";
import assert from "node:assert/strict";
import { ethers } from "ethers";
import { AgentPlanner, verifyPlan, previewCommand } from "../src/agent.js";
import type { Chain } from "../src/chain.js";

const VAULT = ethers.getAddress("0x00000000000000000000000000000000000000aa");
const POLL = ethers.getAddress("0x00000000000000000000000000000000000000bb");
const HOLDER = ethers.getAddress("0x00000000000000000000000000000000000000c1");
const NON_HOLDER = ethers.getAddress("0x00000000000000000000000000000000000000c2");
const vaultIface = new ethers.Interface(["function enter(uint256 id)"]);
const pollIface = new ethers.Interface(["function vote(uint256 id, uint8 option)"]);

// A fake chain mirroring the contract rules the planner checks.
class FakeChain {
  block = 1000;
  giveaways: Record<number, { host: string; entryMode: number; drawBlock: number; state: number }> = {
    1: { host: HOLDER, entryMode: 1, drawBlock: 2000, state: 0 }, // open, on-chain entry
    2: { host: HOLDER, entryMode: 0, drawBlock: 2000, state: 0 }, // tap entry
    3: { host: HOLDER, entryMode: 1, drawBlock: 900, state: 0 }, //  draw block passed
    4: { host: HOLDER, entryMode: 1, drawBlock: 2000, state: 1 }, // resolved
  };
  polls: Record<number, { numOptions: number; closeBlock: number; mode: number; closed: boolean }> = {
    1: { numOptions: 3, closeBlock: 2000, mode: 0, closed: false },
    2: { numOptions: 2, closeBlock: 2000, mode: 1, closed: false },
  };
  entered = new Set<string>();
  voted = new Set<string>();
  async blockNumber() {
    return this.block;
  }
  async holdsAgentId(a: string) {
    return a === HOLDER;
  }
  async giveawayOnChain(id: number) {
    const g = this.giveaways[id];
    if (!g) return { host: ethers.ZeroAddress, entryMode: 0, drawBlock: 0, state: 0, entrantCount: 0 };
    return { ...g, entrantCount: 0 };
  }
  async hasEntered(id: number, a: string) {
    return this.entered.has(`${id}:${a}`);
  }
  async pollOnChain(id: number) {
    const p = this.polls[id];
    if (!p) return { host: ethers.ZeroAddress, numOptions: 0, closeBlock: 0, mode: 0, closed: false };
    return { host: HOLDER, ...p };
  }
  async hasVoted(id: number, a: string) {
    return this.voted.has(`${id}:${a}`);
  }
  encodeEnter(id: number) {
    return { to: VAULT, value: "0", data: vaultIface.encodeFunctionData("enter", [id]) };
  }
  encodeVote(id: number, option: number) {
    return { to: POLL, value: "0", data: pollIface.encodeFunctionData("vote", [id, option]) };
  }
}

const planner = (c = new FakeChain()) => ({ c, p: new AgentPlanner(c as unknown as Chain, 56) });

test("enter plan: an eligible holder gets an unsigned enter() call and the exact baw commands", async () => {
  const { p } = planner();
  const r = await p.planEnter(1, HOLDER.toLowerCase());
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.to, VAULT);
  assert.equal(r.value, "0");
  assert.deepEqual(vaultIface.decodeFunctionData("enter", r.inputData).map(String), ["1"]);
  assert.equal(r.preview, previewCommand(HOLDER, VAULT, "0", r.inputData));
  assert.match(r.preview, /^baw contract-call preview --binanceChainId 56 --from 0x/);
  assert.match(r.execute, /^baw contract-call execute --requestId/);
  assert.ok(r.notes.some((n) => /only after they say yes/.test(n)), "the plan tells the agent to get the user's yes");
});

test("enter plan refuses everything the contract would revert on", async () => {
  const { c, p } = planner();
  assert.equal((await p.planEnter(1, NON_HOLDER) as any).reason, "no_agent_id");
  assert.equal((await p.planEnter(2, HOLDER) as any).reason, "tap_entry");
  assert.equal((await p.planEnter(3, HOLDER) as any).reason, "too_late");
  assert.equal((await p.planEnter(4, HOLDER) as any).reason, "not_open");
  assert.equal((await p.planEnter(99, HOLDER) as any).reason, "not_found");
  assert.equal((await p.planEnter(1, "not-an-address") as any).reason, "bad_from");
  c.entered.add(`1:${HOLDER}`);
  assert.equal((await p.planEnter(1, HOLDER) as any).reason, "already");
});

test("vote plan: holder gets vote(id, option); bad option, tap mode, closed and double votes are refused", async () => {
  const { c, p } = planner();
  const r = await p.planVote(1, "2", HOLDER);
  assert.equal(r.ok, true);
  if (r.ok) assert.deepEqual(pollIface.decodeFunctionData("vote", r.inputData).map(String), ["1", "2"]);
  assert.equal((await p.planVote(1, "3", HOLDER) as any).reason, "bad_option");
  assert.equal((await p.planVote(2, "0", HOLDER) as any).reason, "tap_vote");
  assert.equal((await p.planVote(1, "0", NON_HOLDER) as any).reason, "no_agent_id");
  c.voted.add(`1:${HOLDER}`);
  assert.equal((await p.planVote(1, "0", HOLDER) as any).reason, "already");
  c.block = 2000;
  assert.equal((await p.planVote(1, "0", HOLDER) as any).reason, "closed");
});

test("verify plan: a baw wallet send of the exact amount, never a key or pairing code", () => {
  const v = verifyPlan({ token: "tok123", amount: "0.00001234", verifier: VAULT });
  assert.ok(v.steps.some((s) => s.startsWith("baw wallet send --amount 0.00001234 --recipient " + VAULT + " --binanceChainId 56")));
  assert.ok(v.steps.some((s) => /not a Binance pairing code/.test(s)));
  assert.ok(!JSON.stringify(v).match(/private key|seed phrase|mnemonic/i));
});
