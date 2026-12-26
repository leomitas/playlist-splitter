// "Save to .env.local" on /setup (development server only). The person pastes the Spotify Client
// ID and Secret and the Last.fm key; this module checks where the request came from and the
// format, then writes .env.local: created from .env.example when missing, only the needed
// variables changed (other lines and comments kept), AUTH_URL fixed, AUTH_SECRET generated
// only when empty, written atomically (temp file + rename) with mode 0600 where supported.
//
// Values are never returned, logged or put in an error: the answer is ok + check results, or a
// code (lib/known-errors.ts) and, for a bad format, the field name. Paths come from the caller,
// so tests use a temporary directory and never the real .env.local.

import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import { runConfigTest, type Check } from "@/lib/config-test";
import { ENV_FORM_FIELDS, LOCAL_URL, REQUIRED_ENV, type EnvFormField } from "@/lib/env-check";
import type { EnvSaveErrorCode } from "@/lib/known-errors";
import { newSecret, parseEnv, setVar } from "@/scripts/env-file.mjs";

export type EnvSaveResult =
  | { ok: true; created: boolean; secretGenerated: boolean; checks: Check[] }
  | { ok: false; code: EnvSaveErrorCode; field?: EnvFormField };

type HeaderGetter = { get(name: string): string | null };
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type EnvSaveContext = {
  nodeEnv: string | undefined;
  headers: HeaderGetter;
  envPath: string;
  examplePath: string;
  fetchFn?: Fetch;
};

const LOCAL_HOST = new URL(LOCAL_URL).host; // 127.0.0.1:3000
// Client ID, Client Secret and Last.fm API key are all 32 hex characters
const HEX32 = /^[0-9a-f]{32}$/i;
// anything longer is not one of the three values; checked before any other work
const MAX_INPUT = 256;

// Only a request made by a page on exactly http://127.0.0.1:3000 to that same server. Rejects
// a missing Origin, localhost, LAN addresses and other ports, and (DNS rebinding) a foreign
// Host. Next fills x-forwarded-host from Host when the client doesn't send it; when sent, it
// must match too. sec-fetch-site, when the browser sends it, must say same-origin.
export function isLocalRequest(h: HeaderGetter): boolean {
  if (h.get("origin") !== LOCAL_URL) return false;
  if (h.get("host") !== LOCAL_HOST) return false;
  const forwarded = h.get("x-forwarded-host");
  if (forwarded !== null && forwarded !== LOCAL_HOST) return false;
  const site = h.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") return false;
  return true;
}

// Trims spaces and the quotes that often come along when copying ("abc", 'abc', `abc`)
export function cleanValue(v: unknown): string | null {
  if (typeof v !== "string" || v.length > MAX_INPUT) return null;
  return v.replace(/^[\s"'`]+|[\s"'`]+$/g, "");
}

type Valid = { ok: true; values: Record<EnvFormField, string> } | { ok: false; field: EnvFormField };

export function validateEnvForm(input: unknown): Valid {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const values = {} as Record<EnvFormField, string>;
  for (const field of ENV_FORM_FIELDS) {
    const v = cleanValue(obj[field]);
    if (v === null || !HEX32.test(v)) return { ok: false, field };
    values[field] = v;
  }
  return { ok: true, values };
}

const isMissing = (err: unknown) => (err as NodeJS.ErrnoException | null)?.code === "ENOENT";

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await fs.readFile(path, "utf8");
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

// Windows can refuse a rename for a moment while another process (antivirus, indexer, the
// dev server's watcher) has the target open
async function renameWithRetry(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fs.rename(from, to);
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (attempt >= 4 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw err;
      await new Promise((r) => setTimeout(r, 50 * (attempt + 1)));
    }
  }
}

export type EnvWriteResult = { text: string; created: boolean; secretGenerated: boolean };

// Throws on failure; the caller turns any error into a code (fs errors carry paths, not values)
export async function writeEnvLocal(
  envPath: string,
  examplePath: string,
  values: Record<EnvFormField, string>,
): Promise<EnvWriteResult> {
  const current = await readOrNull(envPath);
  const created = current === null;
  let text = current ?? (await readOrNull(examplePath)) ?? "";

  for (const field of ENV_FORM_FIELDS) text = setVar(text, field, values[field]);
  text = setVar(text, "AUTH_URL", LOCAL_URL);
  const secretGenerated = !parseEnv(text).AUTH_SECRET?.trim();
  if (secretGenerated) text = setVar(text, "AUTH_SECRET", newSecret());

  // same directory, so the rename stays on one filesystem and is atomic; matches .env* in .gitignore
  const tmp = `${envPath}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    await fs.writeFile(tmp, text, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await renameWithRetry(tmp, envPath);
  } catch (err) {
    await fs.unlink(tmp).catch(() => {});
    throw err;
  }
  // the temp file was created 0600 already; this also covers a umask that did something odd.
  // Windows has no POSIX modes: skipped
  if (process.platform !== "win32") await fs.chmod(envPath, 0o600).catch(() => {});
  return { text, created, secretGenerated };
}

export async function saveEnv(input: unknown, ctx: EnvSaveContext): Promise<EnvSaveResult> {
  if (ctx.nodeEnv === "production") return { ok: false, code: "env-save-unavailable" };
  if (!isLocalRequest(ctx.headers)) return { ok: false, code: "env-save-origin" };

  const valid = validateEnvForm(input);
  if (!valid.ok) return { ok: false, code: "env-save-format", field: valid.field };

  let written: EnvWriteResult;
  try {
    written = await writeEnvLocal(ctx.envPath, ctx.examplePath, valid.values);
  } catch {
    return { ok: false, code: "env-save-write" };
  }

  // The same check as "Test configuration", on what was just written: the running server may
  // still hold the old values until it restarts
  const saved = parseEnv(written.text);
  const env = Object.fromEntries(REQUIRED_ENV.map((name) => [name, saved[name]]));
  let checks: Check[];
  try {
    checks = await runConfigTest(env, ctx.fetchFn);
  } catch {
    checks = [];
  }
  return { ok: true, created: written.created, secretGenerated: written.secretGenerated, checks };
}
