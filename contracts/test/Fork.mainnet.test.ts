import { expect } from "chai";
import { ethers, network } from "hardhat";

/**
 * Runs FairSeat's contracts against the REAL Binance Agent ID registry on a fork of BNB Chain mainnet,
 * with a real holder found from the registry's own mint events. Skipped in the normal test run; run it
 * with `pnpm test:fork` (sets FORK=1; optional FORK_RPC).
 */
const REGISTRY = "0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F";
const MINT_TOPIC = ethers.id("Transfer(address,address,uint256)");
const ZERO_TOPIC = ethers.zeroPadValue("0x", 32);

const maybe = process.env.FORK ? describe : describe.skip;

maybe("mainnet fork: FairSeat against the real Agent ID registry", function () {
  this.timeout(180_000);

  async function realHolder(): Promise<string> {
    const head = await ethers.provider.getBlockNumber();
    for (let to = head; to > head - 20_000; to -= 2_000) {
      const logs = await ethers.provider.getLogs({
        address: REGISTRY,
        topics: [MINT_TOPIC, ZERO_TOPIC],
        fromBlock: to - 1_999,
        toBlock: to,
      });
      if (logs.length) return ethers.getAddress("0x" + logs[logs.length - 1].topics[2].slice(26));
    }
    throw new Error("no recent Agent ID mint found on the fork");
  }

  async function impersonate(addr: string) {
    await network.provider.request({ method: "hardhat_impersonateAccount", params: [addr] });
    await network.provider.request({ method: "hardhat_setBalance", params: [addr, "0x56BC75E2D63100000"] }); // 100 BNB
    return ethers.getSigner(addr);
  }

  it("the registry is the real one and the holder really holds an Agent ID", async () => {
    const reg = new ethers.Contract(REGISTRY, ["function balanceOf(address) view returns (uint256)", "function name() view returns (string)"], ethers.provider);
    expect(await reg.name()).to.equal("SPACE ID Agent ID");
    const holder = await realHolder();
    expect(await reg.balanceOf(holder)).to.be.greaterThan(0n);
  });

  it("FairSeatVerifier: a real holder verifies and is refunded; a non-holder is turned away", async () => {
    const holder = await impersonate(await realHolder());
    const [, outsider] = await ethers.getSigners();
    const verifier = await (await ethers.getContractFactory("FairSeatVerifier")).deploy(REGISTRY);
    await verifier.waitForDeployment();

    const dust = 12_345n;
    await expect(verifier.connect(holder).verify({ value: dust }))
      .to.emit(verifier, "Verified")
      .withArgs(await holder.getAddress(), dust);
    expect(await ethers.provider.getBalance(await verifier.getAddress())).to.equal(0n, "the dust was refunded");

    await expect(verifier.connect(outsider).verify({ value: dust })).to.be.revertedWithCustomError(verifier, "NotAgentIdHolder");
  });

  it("GiveawayVault: one seat per real Agent ID on an on-chain-entry giveaway", async () => {
    const holder = await impersonate(await realHolder());
    const [host, operator, outsider] = await ethers.getSigners();
    const vault = await (await ethers.getContractFactory("GiveawayVault")).deploy(REGISTRY, operator.address);
    await vault.waitForDeployment();

    const drawBlock = (await ethers.provider.getBlockNumber()) + 100;
    const prize = ethers.parseEther("0.01");
    await (await vault.connect(host).createGiveaway(ethers.ZeroAddress, prize, 1, 0, 1, drawBlock, { value: prize })).wait();

    await expect(vault.connect(holder).enter(1)).to.emit(vault, "Entered").withArgs(1n, await holder.getAddress());
    await expect(vault.connect(holder).enter(1)).to.be.revertedWithCustomError(vault, "AlreadyEntered");
    await expect(vault.connect(outsider).enter(1)).to.be.revertedWithCustomError(vault, "NotAgentIdHolder");
  });
});
