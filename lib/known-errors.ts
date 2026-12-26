// Common setup / API errors and how to fix them. The /setup page lists them all (anchor
// #erro-<id>); error messages in the app show the matching one with a link there.

import type { ApiError } from "@/lib/spotify";

// Title, symptom and fix of each one live in the dictionaries (knownError.<id>.*)
export const KNOWN_ERROR_IDS = ["redirect-uri", "user-not-registered", "quota", "premium", "localhost", "restart", "lastfm-pro"] as const;
export type KnownErrorId = (typeof KNOWN_ERROR_IDS)[number];
export type KnownError = { id: KnownErrorId };

export const KNOWN_ERRORS: KnownError[] = KNOWN_ERROR_IDS.map((id) => ({ id }));

const byId = new Map(KNOWN_ERRORS.map((e) => [e.id, e]));
export const knownError = (id: KnownErrorId) => byId.get(id)!;
export const setupHref = (e: KnownError) => `/setup#erro-${e.id}`;

// Last.fm error 33, "Pro Required": the key or account needs a Last.fm Pro subscription
export const LASTFM_PRO_REQUIRED = 33;
const LASTFM_PRO_RAW = /"error"\s*:\s*33\b|Pro Required/i;

// Matching entry for an API error, if any
export function matchApiError(e: Pick<ApiError, "status" | "raw" | "retryAfter" | "blockedUntil">): KnownError | null {
  const raw = e.raw ?? "";
  if (e.status === 429 && (e.blockedUntil || /QUOTA_EXCEEDED/i.test(raw) || (e.retryAfter ?? 0) > 120)) return knownError("quota");
  if (e.status === 403 && /premium/i.test(raw)) return knownError("premium");
  if (e.status === 403 && /not be registered|not registered|user management/i.test(raw)) return knownError("user-not-registered");
  // Last.fm answers errors as {"error": <code>, "message": ...} with varying HTTP statuses
  if (LASTFM_PRO_RAW.test(raw)) return knownError("lastfm-pro");
  return null;
}

// Why "Save to .env.local" on /setup was refused (message: envSaveError.<code>). The answer
// carries only the code and, for a bad format, which field: never a value.
export const ENV_SAVE_ERROR_CODES = ["env-save-unavailable", "env-save-origin", "env-save-format", "env-save-write"] as const;
export type EnvSaveErrorCode = (typeof ENV_SAVE_ERROR_CODES)[number];

// Auth.js error codes that reach the home page as ?error=...
export function matchAuthError(code: string): KnownError | null {
  if (code === "Configuration" || code === "MissingSecret") return knownError("restart");
  if (code === "AccessDenied") return knownError("user-not-registered");
  if (["OAuthCallbackError", "OAuthSignin", "OAuthCallback", "CallbackRouteError", "InvalidCheck"].includes(code))
    return knownError("redirect-uri");
  return null;
}
