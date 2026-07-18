import type { DemoState } from "./types";

const EXPLORER_BASE = "https://explorer.solana.com";
const CUSTOM_URL = "http%3A%2F%2Flocalhost%3A8899";

export function txUrl(sig: string): string {
  return `${EXPLORER_BASE}/tx/${sig}?cluster=custom&customUrl=${CUSTOM_URL}`;
}

export function addressUrl(pubkey: string): string {
  return `${EXPLORER_BASE}/address/${pubkey}?cluster=custom&customUrl=${CUSTOM_URL}`;
}

export function isAnchor(state: Pick<DemoState, "chainMode">): boolean {
  return state.chainMode === "anchor";
}
