import "dotenv/config";

// Defaults to BNB Chain mainnet (56); set CHAIN_ID=97 + a testnet RPC in .env to run on testnet.
const chainId = Number(process.env.CHAIN_ID ?? "56");

export const config = {
  botToken: process.env.BOT_TOKEN ?? "",
  chainId,
  // Backend default is publicnode: the watcher relies on eth_getLogs (bsc-dataseed throttles it),
  // and unlike the deploy step the backend never creates contracts, so publicnode's contract-creation
  // `to:""` quirk never applies here. Override with RPC_URL. (Hardhat deploy uses dataseed instead.)
  rpcUrl: process.env.RPC_URL ?? (chainId === 56 ? "https://bsc-rpc.publicnode.com" : "https://bsc-testnet-rpc.publicnode.com"),
  registryAddress: process.env.REGISTRY_ADDRESS ?? "",
  verifierAddress: process.env.VERIFIER_ADDRESS ?? "",
  vaultAddress: process.env.VAULT_ADDRESS ?? "",
  pollAddress: process.env.POLL_ADDRESS ?? "",
  distributorAddress: process.env.DISTRIBUTOR_ADDRESS ?? "",
  // When the contracts were deployed (ISO time). The public proof indexer starts scanning just before it.
  deployedAt: process.env.DEPLOYED_AT ?? "2026-11-26T21:45:14Z",
  operatorKey: process.env.OPERATOR_KEY ?? "",
  dbPath: process.env.DB_PATH ?? "./fairseat.db",
  explorer: chainId === 56 ? "https://bscscan.com" : "https://testnet.bscscan.com",
  nativeSymbol: chainId === 56 ? "BNB" : "tBNB",
  // Average seconds per block for this network, used to place the draw block safely after
  // the (wall-clock) entry window. BSC testnet ~0.45s; mainnet ~0.75s. Override per network.
  blockTimeSec: Number(process.env.BLOCK_TIME_SEC ?? (chainId === 56 ? "0.75" : "0.45")),
};

export function assertChainConfig(): void {
  for (const k of ["verifierAddress", "vaultAddress", "registryAddress", "rpcUrl"] as const) {
    if (!config[k]) throw new Error(`Missing chain config: ${k}`);
  }
}
