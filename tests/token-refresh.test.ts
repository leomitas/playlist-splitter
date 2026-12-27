// Spotify token refresh (lib/token-refresh.ts): fetch is a mock, nothing reaches Spotify.
// On failure only an error code may be logged: never the body, the tokens or the credentials.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refreshAccessToken, refreshErrorCode } from "@/lib/token-refresh";

const CREDENTIALS = { clientId: "client-id-SHOULD-NOT-LEAK", clientSecret: "client-secret-SHOULD-NOT-LEAK" };
const TOKEN = { access_token: "old-access-SHOULD-NOT-LEAK", refresh_token: "refresh-SHOULD-NOT-LEAK", expires_at: 1 };
const SECRETS = [...Object.values(CREDENTIALS), TOKEN.access_token, TOKEN.refresh_token];

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

let error: ReturnType<typeof vi.spyOn>;
const logged = () => error.mock.calls.flat().map(String).join("\n");

beforeEach(() => {
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => error.mockRestore());

describe("refreshAccessToken", () => {
  it("returns the new token and keeps the old refresh token when Spotify omits it", async () => {
    const fetchFn = vi.fn(async () => json({ access_token: "new-access", expires_in: 3600 }));
    const out = await refreshAccessToken(TOKEN, CREDENTIALS, fetchFn);
    expect(out).toMatchObject({ access_token: "new-access", refresh_token: TOKEN.refresh_token, error: undefined });
    expect(out.expires_at).toBeGreaterThan(Date.now() / 1000);
    expect(error).not.toHaveBeenCalled();
  });

  it("on an OAuth error logs only the code and the status, never the body", async () => {
    const body = {
      error: "invalid_grant",
      error_description: `Refresh token revoked: ${TOKEN.refresh_token}`,
      echo: CREDENTIALS.clientSecret,
    };
    const out = await refreshAccessToken(
      TOKEN,
      CREDENTIALS,
      vi.fn(async () => json(body, 400)),
    );
    expect(out.error).toBe("RefreshTokenError");
    expect(error).toHaveBeenCalledTimes(1);
    expect(logged()).toBe("[auth] Spotify token refresh failed: invalid_grant (HTTP 400)");
    for (const s of SECRETS) expect(logged()).not.toContain(s);
    expect(logged()).not.toContain("revoked");
  });

  it("a non-JSON body, an odd error field or a network failure still log only a code", async () => {
    await refreshAccessToken(
      TOKEN,
      CREDENTIALS,
      vi.fn(async () => new Response(`<html>${TOKEN.refresh_token}</html>`, { status: 502 })),
    );
    await refreshAccessToken(
      TOKEN,
      CREDENTIALS,
      vi.fn(async () => json({ error: { status: 500, message: CREDENTIALS.clientSecret } }, 500)),
    );
    await refreshAccessToken(
      TOKEN,
      CREDENTIALS,
      vi.fn(async () => json({ token_type: "Bearer" })),
    );
    await refreshAccessToken(
      TOKEN,
      CREDENTIALS,
      vi.fn(async () => Promise.reject(new Error(`offline ${CREDENTIALS.clientSecret}`))),
    );
    expect(error.mock.calls.map((c) => c.join(" "))).toEqual([
      "[auth] Spotify token refresh failed: HTTP 502",
      "[auth] Spotify token refresh failed: HTTP 500",
      "[auth] Spotify token refresh failed: invalid response (HTTP 200)",
      "[auth] Spotify token refresh failed: network",
    ]);
    for (const s of SECRETS) expect(logged()).not.toContain(s);
  });

  it("without a refresh token fails without calling Spotify or logging", async () => {
    const fetchFn = vi.fn();
    const out = await refreshAccessToken({ access_token: "x" }, CREDENTIALS, fetchFn);
    expect(out.error).toBe("RefreshTokenError");
    expect(fetchFn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });
});

describe("refreshErrorCode", () => {
  it("keeps only a well-formed OAuth code", () => {
    expect(refreshErrorCode(400, { error: "invalid_client" })).toBe("invalid_client (HTTP 400)");
    expect(refreshErrorCode(400, { error: "Bearer abc.def" })).toBe("HTTP 400");
    expect(refreshErrorCode(400, { error: "a".repeat(41) })).toBe("HTTP 400");
    expect(refreshErrorCode(null, null)).toBe("network");
  });
});
