/**
 * Minimal TxLINE devnet auth helper for scripts/txline/capture.ts.
 *
 * TxLINE's data endpoints require two credentials on every request
 * (documentation/examples/troubleshooting.mdx in github.com/txodds/tx-on-chain):
 *
 *   Authorization: Bearer <guest JWT>   -- short-lived, from POST /auth/guest/start
 *   X-Api-Token: <activated API token>  -- long-lived, obtained once via the
 *                                          on-chain `subscribe` + `/token/activate`
 *                                          flow (see examples/devnet/common/users.ts
 *                                          in that repo). That flow needs an
 *                                          Anchor program call and a funded devnet
 *                                          wallet, so it is NOT reproduced here —
 *                                          it was run once out-of-band to obtain
 *                                          TXLINE_API_TOKEN below. This helper only
 *                                          renews the short-lived JWT half.
 *
 * Both values are read from .env (see .env.example for the TXLINE_* placeholders).
 * Never commit a populated .env.
 */

export interface TxlineAuthConfig {
  apiBaseUrl: string; // e.g. https://txline-dev.txodds.com/api
  guestJwtUrl: string; // e.g. https://txline-dev.txodds.com/auth/guest/start
  apiToken: string; // long-lived X-Api-Token, obtained out-of-band via on-chain subscribe + activate
}

export function loadAuthConfigFromEnv(): TxlineAuthConfig {
  const apiBaseUrl = process.env.TXLINE_API_BASE_URL;
  const guestJwtUrl = process.env.TXLINE_GUEST_JWT_URL;
  const apiToken = process.env.TXLINE_API_TOKEN;

  if (!apiBaseUrl)
    throw new Error("TXLINE_API_BASE_URL is not set (see .env.example)");
  if (!guestJwtUrl)
    throw new Error("TXLINE_GUEST_JWT_URL is not set (see .env.example)");
  if (!apiToken)
    throw new Error("TXLINE_API_TOKEN is not set (see .env.example)");

  return { apiBaseUrl, guestJwtUrl, apiToken };
}

/** POST /auth/guest/start -> { token: <jwt> }. Renewed per-run; JWTs are short-lived. */
export async function fetchGuestJwt(guestJwtUrl: string): Promise<string> {
  const res = await fetch(guestJwtUrl, { method: "POST" });
  if (!res.ok) {
    throw new Error(
      `guest JWT request failed: ${res.status} ${await res.text()}`
    );
  }
  const body = (await res.json()) as { token: string };
  return body.token;
}

/**
 * Thin authenticated GET helper returning the raw response body as text.
 * Renews the JWT once and retries on a single 401/403, mirroring the
 * interceptor in tx-on-chain's examples/devnet/common/users.ts (minus the
 * multi-user bookkeeping, which MatchPulse's single-fixture capture script
 * does not need).
 *
 * Returns text rather than parsed JSON because at least one TxLINE endpoint
 * (`/scores/historical/{fixtureId}`) responds with a body of concatenated
 * Server-Sent-Events frames rather than a JSON document — callers that
 * expect plain JSON should `JSON.parse` the result themselves.
 */
export async function txlineGetRaw(
  config: TxlineAuthConfig,
  path: string,
  jwtRef: { current: string }
): Promise<string> {
  const url = `${config.apiBaseUrl}${path}`;

  const attempt = async (): Promise<Response> =>
    fetch(url, {
      headers: {
        Authorization: `Bearer ${jwtRef.current}`,
        "X-Api-Token": config.apiToken,
      },
    });

  let res = await attempt();
  if (res.status === 401 || res.status === 403) {
    jwtRef.current = await fetchGuestJwt(config.guestJwtUrl);
    res = await attempt();
  }

  if (!res.ok) {
    throw new Error(`GET ${path} failed: ${res.status} ${await res.text()}`);
  }
  return res.text();
}
