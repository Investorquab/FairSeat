import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";
import * as dotenv from "dotenv";

dotenv.config();

const DEPLOYER_KEY = process.env.DEPLOYER_KEY;
const accounts = DEPLOYER_KEY ? [DEPLOYER_KEY] : [];

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
    },
  },
  networks: {
    // Local in-memory network for unit tests (default). With FORK=1 it forks BNB Chain mainnet, so
    // test/Fork.mainnet.test.ts runs against the real Binance Agent ID registry and real holders.
    hardhat: process.env.FORK
      ? {
          forking: { url: process.env.FORK_RPC || "https://bsc-rpc.publicnode.com" },
          chainId: 56,
          // Hardhat needs a hardfork for reads at the fork block itself; BSC runs Cancun-level rules.
          chains: { 56: { hardforkHistory: { cancun: 0 } } },
        }
      : {},
    bscTestnet: {
      url: process.env.BSC_TESTNET_RPC || "https://bsc-testnet-rpc.publicnode.com",
      chainId: 97,
      accounts,
    },
    bscMainnet: {
      // Default to the official BNB Chain dataseed. Some public nodes (e.g. publicnode)
      // return a contract-creation tx's `to` as "" instead of null, which makes
      // ethers v6 / hardhat-ethers throw BAD_DATA ("invalid value for value.to") while
      // reading back the deploy tx. Override with BSC_MAINNET_RPC if needed.
      url: process.env.BSC_MAINNET_RPC || "https://bsc-dataseed.bnbchain.org",
      chainId: 56,
      accounts,
    },
  },
  // Used by `hardhat verify` to publish source on BscScan.
  // Etherscan v2 unified API: a single key routes to every chain (incl. BSC 56 / 97).
  // The old per-network { bsc, bscTestnet } form hits the deprecated v1 endpoint, which
  // now returns an HTML error page ("Unexpected token '<'").
  etherscan: {
    apiKey: process.env.BSCSCAN_API_KEY || "",
  },
  sourcify: {
    enabled: false,
  },
};

export default config;
