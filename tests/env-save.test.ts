// "Save to .env.local" (lib/env-save.ts). Every test writes in its own temporary directory:
// the real .env.local is never read or written, and fetch is always a mock.

import { mkdtempSync, readdirSync, readFileSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LOCAL_URL } from "@/lib/env-check";
import { cleanValue, isLocalRequest, saveEnv, type EnvSaveContext } from "@/lib/env-save";
import { parseEnv } from "../scripts/env-file.mjs";

// fake values in the right format; none of them may show up in an answer or a log
const VALUES = {
  AUTH_SPOTIFY_ID: "0123456789abcdef0123456789abcdef",
  AUTH_SPOTIFY_SECRET: "fedcba9876543210fedcba9876543210",
  LASTFM_API_KEY: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
};
const EXISTING_SECRET = "existing-secret-0123456789abcdefghijklmnop";

const EXAMPLE = `# Copy to .env.local
# Spotify app credentials
AUTH_SPOTIFY_ID=
AUTH_SPOTIFY_SECRET=

# Random string (32+ characters)
AUTH_SECRET=

AUTH_URL=http://127.0.0.1:3000
# Last.fm API key
LASTFM_API_KEY=
`;

const LOCAL_HEADERS = { origin: LOCAL_URL, host: "127.0.0.1:3000" };

let dir: string;
let fetchFn: ReturnType<typeof vi.fn>;
let logs: ReturnType<typeof vi.spyOn>[];

const envPath = () => join(dir, ".env.local");
const ctx = (over: Partial<EnvSaveContext> = {}, headers: Record<string, string> = LOCAL_HEADERS): EnvSaveContext => ({
  nodeEnv: "development",
  headers: new Headers(headers),
  envPath: envPath(),
  examplePath: join(dir, ".env.example"),
  fetchFn,
  ...over,
});

// what any log call printed, joined
const logged = () =>
  logs
    .flatMap((s) => s.mock.calls.flat())
    .map(String)
    .join("\n");

function expectNoValues(text: string, extra: string[] = []) {
  for (const v of [...Object.values(VALUES), EXISTING_SECRET, ...extra]) expect(text).not.toContain(v);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "env-save-"));
  writeFileSync(join(dir, ".env.example"), EXAMPLE);
  fetchFn = vi.fn(async (url: string) =>
    url.startsWith("https://accounts.spotify.com")
      ? new Response(JSON.stringify({ access_token: "tok-SHOULD-NOT-LEAK" }))
      : new Response(JSON.stringify({ tag: { name: "rock" } })),
  );
  logs = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
    vi.spyOn(console, m).mockImplementation(() => {}),
  );
});

afterEach(() => {
  for (const s of logs) s.mockRestore();
  for (const f of readdirSync(dir)) unlinkSync(join(dir, f));
  rmdirSync(dir);
});

describe("saveEnv: refusals", () => {
  it("does nothing in production", async () => {
    const r = await saveEnv(VALUES, ctx({ nodeEnv: "production" }));
    expect(r).toEqual({ ok: false, code: "env-save-unavailable" });
    expect(readdirSync(dir)).toEqual([".env.example"]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each([
    ["no Origin", { host: "127.0.0.1:3000" }],
    ["Origin localhost", { origin: "http://localhost:3000", host: "127.0.0.1:3000" }],
    ["Origin and Host localhost", { origin: "http://localhost:3000", host: "localhost:3000" }],
    ["LAN address", { origin: "http://192.168.0.10:3000", host: "192.168.0.10:3000" }],
    ["another port", { origin: "http://127.0.0.1:3001", host: "127.0.0.1:3000" }],
    ["https", { origin: "https://127.0.0.1:3000", host: "127.0.0.1:3000" }],
    ['Origin "null"', { origin: "null", host: "127.0.0.1:3000" }],
    ["trailing slash", { origin: `${LOCAL_URL}/`, host: "127.0.0.1:3000" }],
    ["foreign Host (DNS rebinding)", { origin: LOCAL_URL, host: "evil.example:3000" }],
    ["foreign x-forwarded-host", { ...LOCAL_HEADERS, "x-forwarded-host": "evil.example" }],
    ["cross-site fetch", { ...LOCAL_HEADERS, "sec-fetch-site": "cross-site" }],
  ])("rejects %s", async (_, headers) => {
    const r = await saveEnv(VALUES, ctx({}, headers));
    expect(r).toEqual({ ok: false, code: "env-save-origin" });
    expect(readdirSync(dir)).toEqual([".env.example"]);
  });

  it("accepts the local origin, with or without the forwarded and fetch metadata headers", () => {
    expect(isLocalRequest(new Headers(LOCAL_HEADERS))).toBe(true);
    expect(
      isLocalRequest(
        new Headers({ ...LOCAL_HEADERS, "x-forwarded-host": "127.0.0.1:3000", "sec-fetch-site": "same-origin" }),
      ),
    ).toBe(true);
  });

  it.each([
    ["too short", { ...VALUES, AUTH_SPOTIFY_ID: "0123456789abcdef" }, "AUTH_SPOTIFY_ID"],
    ["not hex", { ...VALUES, AUTH_SPOTIFY_SECRET: "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz" }, "AUTH_SPOTIFY_SECRET"],
    [
      "missing",
      { AUTH_SPOTIFY_ID: VALUES.AUTH_SPOTIFY_ID, AUTH_SPOTIFY_SECRET: VALUES.AUTH_SPOTIFY_SECRET },
      "LASTFM_API_KEY",
    ],
    ["not a string", { ...VALUES, LASTFM_API_KEY: 123 }, "LASTFM_API_KEY"],
    ["space inside", { ...VALUES, LASTFM_API_KEY: "a1b2c3d4e5f60718 293a4b5c6d7e8f90" }, "LASTFM_API_KEY"],
    [
      "KEY=value pasted",
      { ...VALUES, AUTH_SPOTIFY_ID: `AUTH_SPOTIFY_ID=${VALUES.AUTH_SPOTIFY_ID}` },
      "AUTH_SPOTIFY_ID",
    ],
  ])("rejects a bad format (%s) naming the field, not the value", async (_, input, field) => {
    const r = await saveEnv(input, ctx());
    expect(r).toEqual({ ok: false, code: "env-save-format", field });
    expect(readdirSync(dir)).toEqual([".env.example"]);
    expectNoValues(JSON.stringify(r));
  });

  it("rejects input that isn't an object", async () => {
    expect(await saveEnv(null, ctx())).toMatchObject({ ok: false, code: "env-save-format" });
    expect(await saveEnv("x", ctx())).toMatchObject({ ok: false, code: "env-save-format" });
  });

  it("a write failure is a code, without values, and leaves no temp file", async () => {
    const r = await saveEnv(VALUES, ctx({ envPath: join(dir, "missing-folder", ".env.local") }));
    expect(r).toEqual({ ok: false, code: "env-save-write" });
    expect(readdirSync(dir)).toEqual([".env.example"]);
    expectNoValues(JSON.stringify(r) + logged());
  });
});

describe("saveEnv: writing", () => {
  it("trims spaces and pasted quotes", () => {
    expect(cleanValue(`  "${VALUES.AUTH_SPOTIFY_ID}"\n`)).toBe(VALUES.AUTH_SPOTIFY_ID);
    expect(cleanValue(`'${VALUES.LASTFM_API_KEY}'`)).toBe(VALUES.LASTFM_API_KEY);
    expect(cleanValue("x".repeat(300))).toBeNull();
  });

  it("creates .env.local from .env.example, generates AUTH_SECRET, keeps the comments", async () => {
    const input = { ...VALUES, AUTH_SPOTIFY_ID: ` "${VALUES.AUTH_SPOTIFY_ID}" ` };
    const r = await saveEnv(input, ctx());
    expect(r).toMatchObject({ ok: true, created: true, secretGenerated: true });

    const text = readFileSync(envPath(), "utf8");
    const env = parseEnv(text);
    expect(env).toMatchObject({ ...VALUES, AUTH_URL: LOCAL_URL });
    expect(env.AUTH_SECRET).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // same lines as the example, only the values filled in
    const strip = (s: string) => s.replace(/=.*$/gm, "=");
    expect(strip(text)).toBe(strip(EXAMPLE));
    // atomic write: no temp file left behind
    expect(readdirSync(dir).sort()).toEqual([".env.example", ".env.local"]);
  });

  it("updates only what it needs: other lines, comments, export, CRLF and AUTH_SECRET are kept", async () => {
    const before = [
      "# my notes",
      "OTHER_VAR=keep-me",
      "# AUTH_SPOTIFY_ID=commented-out-stays",
      `export AUTH_SPOTIFY_ID="old-id" # from the dashboard`,
      "AUTH_SPOTIFY_SECRET=old-secret",
      `AUTH_SECRET=${EXISTING_SECRET}`,
      "AUTH_URL=http://localhost:3000",
      "",
    ].join("\r\n");
    writeFileSync(envPath(), before);

    const r = await saveEnv(VALUES, ctx());
    expect(r).toMatchObject({ ok: true, created: false, secretGenerated: false });

    const after = readFileSync(envPath(), "utf8");
    expect(after.split("\r\n")).toEqual([
      "# my notes",
      "OTHER_VAR=keep-me",
      "# AUTH_SPOTIFY_ID=commented-out-stays",
      `export AUTH_SPOTIFY_ID=${VALUES.AUTH_SPOTIFY_ID} # from the dashboard`,
      `AUTH_SPOTIFY_SECRET=${VALUES.AUTH_SPOTIFY_SECRET}`,
      `AUTH_SECRET=${EXISTING_SECRET}`,
      `AUTH_URL=${LOCAL_URL}`,
      // missing before: appended with the file's own line ending
      `LASTFM_API_KEY=${VALUES.LASTFM_API_KEY}`,
      "",
    ]);
  });

  it.skipIf(process.platform === "win32")("writes the file with mode 0600", async () => {
    await saveEnv(VALUES, ctx());
    expect(statSync(envPath()).mode & 0o777).toBe(0o600);
  });

  it("runs the configuration check on the saved values", async () => {
    writeFileSync(envPath(), `AUTH_SECRET=${EXISTING_SECRET}\n`);
    const r = await saveEnv(VALUES, ctx());
    if (!r.ok) throw new Error(r.code);
    expect(r.checks.length).toBeGreaterThan(0);
    expect(r.checks.every((c) => c.ok)).toBe(true);
    const spotify = fetchFn.mock.calls.find(([url]) => String(url).startsWith("https://accounts.spotify.com"))!;
    const basic = Buffer.from(`${VALUES.AUTH_SPOTIFY_ID}:${VALUES.AUTH_SPOTIFY_SECRET}`).toString("base64");
    expect((spotify[1] as RequestInit).headers).toMatchObject({ Authorization: `Basic ${basic}` });
  });

  it("no value (nor the generated secret or the Spotify token) appears in the answer or the logs", async () => {
    const r = await saveEnv(VALUES, ctx());
    const generated = parseEnv(readFileSync(envPath(), "utf8")).AUTH_SECRET!;
    expectNoValues(JSON.stringify(r) + logged(), [generated, "tok-SHOULD-NOT-LEAK"]);
  });
});

describe("saveEnvLocal server action", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("next/headers");
    vi.resetModules();
  });

  it("refuses in production before reading headers or touching any file", async () => {
    // even if the production check failed, these headers would stop it before any write
    const headers = vi.fn(async () => new Headers({ origin: "http://evil.example", host: "evil.example" }));
    vi.doMock("next/headers", () => ({ headers }));
    vi.stubEnv("NODE_ENV", "production");
    const { saveEnvLocal } = await import("@/app/setup/actions");
    expect(await saveEnvLocal(VALUES)).toEqual({ ok: false, code: "env-save-unavailable" });
    expect(headers).not.toHaveBeenCalled();
  });
});
