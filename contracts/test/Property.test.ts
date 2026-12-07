import { expect } from "chai";
import { ethers } from "hardhat";

/**
 * Randomized property tests (a deterministic PRNG, so failures reproduce). Each round builds a random
 * crowd of holders and non-holders and throws random, repeated attempts at the contracts, then checks the
 * invariants FairSeat promises:
 *   - one Agent ID, one seat: an address enters or votes at most once;
 *   - only Agent ID holders are ever counted or paid;
 *   - the distributor pays holders and refunds the rest, to the wei.
 */
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

const ROUNDS = 12;

describe("property: one Agent ID, one seat, under random traffic", function () {
  this.timeout(240_000);

  async function setup() {
    const signers = await ethers.getSigners();
    const [host, operator] = signers;
    const crowd = signers.slice(2, 16);
    const reg = await (await ethers.getContractFactory("MockAgentIdRegistry")).deploy();
    const vault = await (await ethers.getContractFactory("GiveawayVault")).deploy(await reg.getAddress(), operator.address);
    const poll = await (await ethers.getContractFactory("Poll")).deploy(await reg.getAddress(), operator.address);
    const dist = await (await ethers.getContractFactory("BatchDistributor")).deploy(await reg.getAddress());
    return { host, operator, crowd, reg, vault, poll, dist };
  }

  it("giveaways: random repeated entries never give anyone two seats, and only holders get in", async () => {
    const { host, crowd, reg, vault } = await setup();
    const rand = prng(42);
    const holders = new Set<string>();
    for (const s of crowd) if (rand() < 0.6) {
      await (await reg.assign(s.address)).wait();
      holders.add(s.address);
    }
    for (let round = 1; round <= ROUNDS; round++) {
      const drawBlock = (await ethers.provider.getBlockNumber()) + 500;
      const prize = ethers.parseEther("0.001");
      await (await vault.connect(host).createGiveaway(ethers.ZeroAddress, prize, 3, 1, 1, drawBlock, { value: prize })).wait();
      const id = round;
      const accepted = new Set<string>();
      for (let i = 0; i < 25; i++) {
        const who = crowd[Math.floor(rand() * crowd.length)];
        try {
          await (await vault.connect(who).enter(id)).wait();
          expect(accepted.has(who.address), "entered twice").to.equal(false);
          accepted.add(who.address);
        } catch {
          // refused: either not a holder or already entered, both are fine
        }
      }
      const entrants: string[] = await vault.getEntrants(id);
      expect(new Set(entrants).size).to.equal(entrants.length, "no duplicate entrants");
      for (const e of entrants) expect(holders.has(e), `${e} is not a holder`).to.equal(true);
      expect(entrants.length).to.equal(accepted.size);
    }
  });

  it("polls: random repeated votes are counted once per holder; the tally adds up", async () => {
    const { host, crowd, reg, poll } = await setup();
    const rand = prng(7);
    const holders = new Set<string>();
    for (const s of crowd) if (rand() < 0.5) {
      await (await reg.assign(s.address)).wait();
      holders.add(s.address);
    }
    for (let round = 1; round <= ROUNDS; round++) {
      const options = 2 + Math.floor(rand() * 3);
      const closeBlock = (await ethers.provider.getBlockNumber()) + 500;
      await (await poll.connect(host).createPoll(options, closeBlock, 0)).wait();
      const voted = new Set<string>();
      for (let i = 0; i < 20; i++) {
        const who = crowd[Math.floor(rand() * crowd.length)];
        try {
          await (await poll.connect(who).vote(round, Math.floor(rand() * options))).wait();
          expect(voted.has(who.address), "voted twice").to.equal(false);
          expect(holders.has(who.address), "a non-holder voted").to.equal(true);
          voted.add(who.address);
        } catch {
          // refused: not a holder, or already voted
        }
      }
      const tally: bigint[] = await poll.getTally(round);
      expect(tally.reduce((a, b) => a + b, 0n)).to.equal(BigInt(voted.size));
    }
  });

  it("distributor: random lists (with duplicates and non-holders) pay holders and refund the rest exactly", async () => {
    const { host, crowd, reg, dist } = await setup();
    const rand = prng(1234);
    const holders = new Set<string>();
    for (const s of crowd) if (rand() < 0.5) {
      await (await reg.assign(s.address)).wait();
      holders.add(s.address);
    }
    for (let round = 0; round < ROUNDS; round++) {
      const n = 1 + Math.floor(rand() * 10);
      const recipients = Array.from({ length: n }, () => crowd[Math.floor(rand() * crowd.length)].address);
      const amounts = recipients.map(() => BigInt(1 + Math.floor(rand() * 1000)) * 10n ** 12n);
      const total = amounts.reduce((a, b) => a + b, 0n);
      const expectedPaid = recipients.reduce((sum, r, i) => (holders.has(r) ? sum + amounts[i] : sum), 0n);
      const before = new Map(await Promise.all(recipients.map(async (r) => [r, await ethers.provider.getBalance(r)] as const)));
      const tx = await dist.connect(host).distribute(ethers.ZeroAddress, recipients, amounts, { value: total });
      const rc = await tx.wait();
      const ev = rc!.logs.map((l) => { try { return dist.interface.parseLog(l); } catch { return null; } }).find((e) => e?.name === "Distributed");
      expect(ev!.args.totalPaid).to.equal(expectedPaid);
      expect(ev!.args.refunded).to.equal(total - expectedPaid);
      for (const r of new Set(recipients)) {
        const gained = (await ethers.provider.getBalance(r)) - before.get(r)!;
        const owed = recipients.reduce((s, x, i) => (x === r && holders.has(r) ? s + amounts[i] : s), 0n);
        expect(gained).to.equal(owed, `recipient ${r}`);
      }
      expect(await ethers.provider.getBalance(await dist.getAddress())).to.equal(0n, "the distributor keeps nothing");
    }
  });
});
