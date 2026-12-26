// Spotify access-token refresh, used by the jwt callback in auth.ts. Kept apart from Auth.js so
// it can be tested with a mocked fetch. On failure only a short error code is logged, never
// the response body, the tokens or the credentials.

import type { JWT } from "@auth/core/jwt";

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

// Spotify OAuth errors look like {"error":"invalid_grant","error_description":"..."}. Only the
// standard code is kept, and only when it looks like one (lowercase letters and underscores),
// so nothing else from the body can reach the log.
export function refreshErrorCode(status: number | null, body: unknown): string {
  const error = (body as { error?: unknown } | null)?.error;
  const oauth = typeof error === "string" && /^[a-z_]{1,40}$/.test(error) ? error : null;
  if (status === null) return "network";
  return oauth ? `${oauth} (HTTP ${status})` : `HTTP ${status}`;
}

export async function refreshAccessToken(
  token: JWT,
  credentials: { clientId?: string; clientSecret?: string },
  fetchFn: Fetch = fetch,
): Promise<JWT> {
  if (!token.refresh_token) return { ...token, error: "RefreshTokenError" };

  const fail = (code: string): JWT => {
    console.error(`[auth] Spotify token refresh failed: ${code}`);
    return { ...token, error: "RefreshTokenError" };
  };

  const basic = Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64");
  let res: Response;
  try {
    res = await fetchFn("https://accounts.spotify.com/api/token", {
      method: "POST",
      headers: {
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: token.refresh_token,
      }),
    });
  } catch {
    return fail(refreshErrorCode(null, null));
  }

  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    refresh_token?: string;
  } | null;
  if (!res.ok || !data?.access_token || typeof data.expires_in !== "number") {
    return fail(res.ok ? `invalid response (HTTP ${res.status})` : refreshErrorCode(res.status, data));
  }

  return {
    ...token,
    access_token: data.access_token,
    expires_at: Math.floor(Date.now() / 1000) + data.expires_in,
    // Spotify may omit refresh_token on refresh; keep the old one
    refresh_token: data.refresh_token ?? token.refresh_token,
    error: undefined,
  };
}
