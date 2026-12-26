"use server";

import { join } from "node:path";
import { headers } from "next/headers";
import { runConfigTest, type Check } from "@/lib/config-test";
import { saveEnv, type EnvSaveResult } from "@/lib/env-save";

// Local development only: in production the action does nothing. Never logs or returns values.
export async function testConfiguration(): Promise<{ available: false } | { available: true; checks: Check[] }> {
  if (process.env.NODE_ENV === "production") return { available: false };
  return { available: true, checks: await runConfigTest(process.env) };
}

// "Save to .env.local" (lib/env-save.ts). Production is refused before anything else, even
// before reading the headers. The answer is ok + checks or an error code: never a value.
export async function saveEnvLocal(input: unknown): Promise<EnvSaveResult> {
  if (process.env.NODE_ENV === "production") return { ok: false, code: "env-save-unavailable" };
  try {
    const root = process.cwd();
    const result = await saveEnv(input, {
      nodeEnv: process.env.NODE_ENV,
      headers: await headers(),
      envPath: join(root, ".env.local"),
      examplePath: join(root, ".env.example"),
    });
    // only the code, so the terminal shows why a save was refused
    if (!result.ok) console.warn(`[setup] .env.local not saved: ${result.code}`);
    return result;
  } catch {
    return { ok: false, code: "env-save-write" };
  }
}
