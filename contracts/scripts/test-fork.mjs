// Runs the mainnet-fork test (test/Fork.mainnet.test.ts) with FORK=1, on any OS.
import { spawnSync } from "node:child_process";
const r = spawnSync("npx", ["hardhat", "test", "test/Fork.mainnet.test.ts"], {
  stdio: "inherit",
  shell: true,
  env: { ...process.env, FORK: "1" },
});
process.exit(r.status ?? 1);
