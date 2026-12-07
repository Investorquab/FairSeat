#!/usr/bin/env node
// FairSeat judge harness: `npm run judge` (or `node scripts/judge.mjs`).
//
// Checks the live deployment using only public URLs and a public BNB Chain RPC. No keys, no wallet,
// nothing to install (Node 18+). Prints PASS/FAIL for each check and exits non-zero if any fails.
// Point it elsewhere with SITE=..., RPC=...

const SITE = (process.env.SITE || "https://fairseat.185-7-81-139.sslip.io").replace(/\/$/, "");
const RPC = process.env.RPC || "https://bsc-rpc.publicnode.com";

const REGISTRY = "0x60b9262456de011f7d15a54cdd8c48baaa8b022f"; // Binance / SPACE ID Agent ID (from the hackathon rules)
const NOT_HOLDER = "0x000000000000000000000000000000000000dEaD";
const SEL = {
  verify: "0xfc735e99",
  notAgentIdHolder: "0xea11784e",
  nextId: "0x61b8ce8c",
  holdsAgentId: "0x11213086",
  name: "0x06fdde03",
};

const results = [];
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push(true);
    console.log(`  PASS  ${name}${detail ? `: ${detail}` : ""}`);
  } catch (e) {
    results.push(false);
    console.log(`  FAIL  ${name}: ${e.message}`);
  }
}

const timeout = () => AbortSignal.timeout(15000);
async function getJson(path) {
  const r = await fetch(SITE + path, { signal: timeout() });
  const text = await r.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    // not JSON
  }
  return { status: r.status, json, text };
}
async function rpc(method, params) {
  const r = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: timeout(),
  });
  return r.json();
}
const pad = (a) => a.toLowerCase().replace(/^0x/, "").padStart(64, "0");
const decodeString = (hex) => {
  const b = Buffer.from(hex.replace(/^0x/, ""), "hex");
  const len = Number(BigInt("0x" + b.subarray(32, 64).toString("hex")));
  return b.subarray(64, 64 + len).toString("utf8");
};

async function main() {
  console.log(`FairSeat judge harness\n  site ${SITE}\n  rpc  ${RPC}\n`);
  let cfg;

  await check("Site is up", async () => {
    const r = await fetch(SITE + "/", { signal: timeout() });
    const html = await r.text();
    if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "";
    if (!/FairSeat/.test(title)) throw new Error(`unexpected title "${title}"`);
    return title;
  });

  await check("API config is BNB Chain mainnet with the official Agent ID registry", async () => {
    const r = await getJson("/api/config");
    cfg = r.json;
    if (!cfg) throw new Error(`HTTP ${r.status}`);
    if (cfg.chainId !== 56) throw new Error(`chainId ${cfg.chainId}`);
    if (String(cfg.registry).toLowerCase() !== REGISTRY) throw new Error(`registry ${cfg.registry}`);
    return `chain 56, registry ${cfg.registry}`;
  });

  for (const [label, key] of [["FairSeatVerifier", "verifier"], ["GiveawayVault", "vault"], ["Poll", "poll"], ["BatchDistributor", "distributor"]]) {
    await check(`${label} is deployed on BNB Chain`, async () => {
      const addr = cfg?.[key];
      if (!addr) throw new Error("no address in /api/config");
      const r = await rpc("eth_getCode", [addr, "latest"]);
      const bytes = (r.result?.length ?? 2) / 2 - 1;
      if (bytes <= 0) throw new Error("no code at " + addr);
      return `${addr} (${bytes} bytes)`;
    });
  }

  await check("The registry is the Binance Agent ID contract", async () => {
    const r = await rpc("eth_call", [{ to: REGISTRY, data: SEL.name }, "latest"]);
    if (!r.result) throw new Error(JSON.stringify(r.error));
    return `name "${decodeString(r.result)}"`;
  });

  await check("The verifier turns away an address without an Agent ID (reverts NotAgentIdHolder)", async () => {
    const r = await rpc("eth_call", [{ from: NOT_HOLDER, to: cfg.verifier, data: SEL.verify }, "latest"]);
    const data = String(r.error?.data ?? r.error?.message ?? "");
    if (r.result !== undefined) throw new Error("the call succeeded; it should revert");
    if (!data.includes(SEL.notAgentIdHolder.slice(2))) throw new Error(`reverted, but not with NotAgentIdHolder: ${data.slice(0, 80)}`);
    return "reverted with NotAgentIdHolder";
  });

  await check("The verifier's own holder check agrees (holdsAgentId(0x...dEaD) is false)", async () => {
    const r = await rpc("eth_call", [{ to: cfg.verifier, data: SEL.holdsAgentId + pad(NOT_HOLDER) }, "latest"]);
    if (BigInt(r.result ?? "0x1") !== 0n) throw new Error(`returned ${r.result}`);
    return "false";
  });

  await check("On-chain activity counters are readable", async () => {
    const g = await rpc("eth_call", [{ to: cfg.vault, data: SEL.nextId }, "latest"]);
    const p = await rpc("eth_call", [{ to: cfg.poll, data: SEL.nextId }, "latest"]);
    return `${Number(BigInt(g.result)) - 1} giveaway(s), ${Number(BigInt(p.result)) - 1} poll(s) created on-chain`;
  });

  await check("Public proof is live (/api/proof)", async () => {
    const r = await getJson("/api/proof");
    const h = r.json?.onchain?.agentIdHolders;
    if (!h) throw new Error(`HTTP ${r.status}, no on-chain stats`);
    const s = r.json.onchain.scanned;
    return `${h.total} Agent ID holder(s) (${h.holderSigned} holder-signed), scanned to block ${s.toBlock}${s.complete ? "" : " (still catching up)"}`;
  });

  await check("Agent plan refuses what the chain would refuse", async () => {
    const r = await getJson(`/api/agent/plan/enter/999999?from=${NOT_HOLDER}`);
    if (r.json?.ok !== false || !["not_found", "no_agent_id"].includes(r.json?.reason)) {
      throw new Error(`expected a refusal, got ${r.status} ${r.text.slice(0, 80)}`);
    }
    return `refused (${r.json.reason})`;
  });

  await check("Agent skill and llms.txt are published", async () => {
    const s = await getJson("/skill.md");
    const l = await getJson("/llms.txt");
    if (s.status !== 200 || !/baw contract-call preview/.test(s.text)) throw new Error(`/skill.md HTTP ${s.status}`);
    if (l.status !== 200 || !/FairSeat/.test(l.text)) throw new Error(`/llms.txt HTTP ${l.status}`);
    if (/pairing code/i.test(s.text) && !/never\W+ask/i.test(s.text)) throw new Error("skill.md mentions pairing codes without forbidding them");
    return "skill.md + llms.txt";
  });

  const passed = results.filter(Boolean).length;
  console.log(`\n${passed === results.length ? "ALL CHECKS PASSED" : "SOME CHECKS FAILED"}: ${passed}/${results.length}\n`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((e) => {
  console.error("judge harness crashed:", e);
  process.exit(1);
});
