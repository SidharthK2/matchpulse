import type { DemoState } from "./types";

const EXPLORER_BASE = "https://explorer.solana.com";
const LOCAL_CUSTOM_URL = "http%3A%2F%2Flocalhost%3A8899";

/** Explorer cluster query for the RPC url the server reports: localhost →
 * custom-cluster links, devnet/testnet → the public cluster, anything else
 * (mainnet) → no query. */
function clusterQuery(cluster?: string): string {
  if (
    !cluster ||
    cluster.includes("localhost") ||
    cluster.includes("127.0.0.1")
  ) {
    return `?cluster=custom&customUrl=${LOCAL_CUSTOM_URL}`;
  }
  if (cluster.includes("devnet")) return "?cluster=devnet";
  if (cluster.includes("testnet")) return "?cluster=testnet";
  return "";
}

export function txUrl(sig: string, cluster?: string): string {
  return `${EXPLORER_BASE}/tx/${sig}${clusterQuery(cluster)}`;
}

export function addressUrl(pubkey: string, cluster?: string): string {
  return `${EXPLORER_BASE}/address/${pubkey}${clusterQuery(cluster)}`;
}

export function isAnchor(state: Pick<DemoState, "chainMode">): boolean {
  return state.chainMode === "anchor";
}
