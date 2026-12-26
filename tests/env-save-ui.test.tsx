// @vitest-environment jsdom
// "Save to .env.local" on /setup: shown only on the development server, password fields that the
// browser can't submit or remember, cleared after saving, restart instructions afterwards.
// The server action is a mock: nothing is written.

import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REQUIRED_ENV } from "@/lib/env-check";

const saveEnvLocal = vi.fn();
vi.mock("@/app/setup/actions", () => ({ saveEnvLocal: (v: unknown) => saveEnvLocal(v), testConfiguration: vi.fn() }));

const { SetupGuide } = await import("@/app/setup/guide");

const NONE = Object.fromEntries(REQUIRED_ENV.map((n) => [n, false])) as Record<(typeof REQUIRED_ENV)[number], boolean>;
const ID = "0123456789abcdef0123456789abcdef";

afterEach(() => {
  cleanup();
  saveEnvLocal.mockReset();
  localStorage.clear();
});

const inputs = () => Array.from(document.querySelectorAll<HTMLInputElement>("#env input:not([type=checkbox])"));

describe("Save to .env.local", () => {
  it("isn't rendered in production; the manual step stays", () => {
    render(<SetupGuide present={NONE} devServer={false} />);
    expect(screen.queryByRole("button", { name: "Salvar no .env.local" })).toBeNull();
    expect(inputs()).toHaveLength(0);
    expect(screen.getByText("Modelo do .env.local")).toBeTruthy();
  });

  it("uses password fields without name or autocomplete, inside a form that can't submit by itself", () => {
    render(<SetupGuide present={NONE} devServer />);
    expect(inputs()).toHaveLength(3);
    for (const input of inputs()) {
      expect(input.type).toBe("password");
      expect(input.getAttribute("autocomplete")).toBe("off");
      expect(input.hasAttribute("name")).toBe(false);
    }
    expect(inputs()[0].form?.getAttribute("method")).toBe("post");
  });

  it("sends the typed values, clears them after saving and shows the restart instructions", async () => {
    saveEnvLocal.mockResolvedValue({
      ok: true,
      created: false,
      secretGenerated: true,
      checks: [{ id: "spotify", ok: true }],
    });
    render(<SetupGuide present={NONE} devServer />);
    const [id, secret, lastfm] = inputs();
    await userEvent.type(id, ID);
    await userEvent.type(secret, "fedcba9876543210fedcba9876543210");
    await userEvent.type(lastfm, "a1b2c3d4e5f60718293a4b5c6d7e8f90");
    await userEvent.click(screen.getByRole("button", { name: "Salvar no .env.local" }));

    expect(saveEnvLocal).toHaveBeenCalledWith({
      AUTH_SPOTIFY_ID: ID,
      AUTH_SPOTIFY_SECRET: "fedcba9876543210fedcba9876543210",
      LASTFM_API_KEY: "a1b2c3d4e5f60718293a4b5c6d7e8f90",
    });
    expect(await screen.findByText("Falta reiniciar o servidor")).toBeTruthy();
    expect(screen.getByText(/AUTH_SECRET estava vazio/)).toBeTruthy();
    expect(screen.getByText(/Spotify aceita o Client ID/)).toBeTruthy();
    for (const input of inputs()) expect(input.value).toBe("");
    // nothing kept in the browser
    expect(JSON.stringify({ ...localStorage })).not.toContain(ID);
    expect(window.location.href).not.toContain(ID);
  });

  it("shows the refusal by code, naming the field and keeping what was typed", async () => {
    saveEnvLocal.mockResolvedValue({ ok: false, code: "env-save-format", field: "AUTH_SPOTIFY_ID" });
    render(<SetupGuide present={NONE} devServer />);
    await userEvent.type(inputs()[0], "abc");
    await userEvent.click(screen.getByRole("button", { name: "Salvar no .env.local" }));
    expect(await screen.findByText(/AUTH_SPOTIFY_ID não parece válido/)).toBeTruthy();
    expect(inputs()[0].value).toBe("abc");
    expect(inputs()[0].getAttribute("aria-invalid")).toBe("true");
  });
});
