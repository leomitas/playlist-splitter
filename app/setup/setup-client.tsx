"use client";

import { useEffect, useState, useSyncExternalStore, useTransition } from "react";
import type { Check } from "@/lib/config-test";
import { ENV_FORM_FIELDS, LOCAL_URL, type EnvFormField } from "@/lib/env-check";
import type { EnvSaveErrorCode } from "@/lib/known-errors";
import { useI18n, type I18n } from "../i18n";
import { saveEnvLocal, testConfiguration } from "./actions";

export type StepStatus = "pendente" | "ok" | "atenção";

const CHIP: Record<StepStatus, string> = {
  pendente: "border-fio text-areia",
  ok: "border-ok/50 text-ok",
  atenção: "border-alerta/60 text-alerta",
};

export function StatusChip({ status }: { status: StepStatus }) {
  const { t } = useI18n();
  return (
    <span className={`flex-none rounded-full border px-2.5 py-0.5 text-xs font-bold ${CHIP[status]}`}>
      {t(`setup.status.${status}`)}
    </span>
  );
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <button
      type="button"
      className="flex-none rounded-full border border-fio px-3 py-1 text-xs transition-colors hover:border-areia hover:bg-grafite-2"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          // clipboard blocked: the value stays visible to copy by hand
        }
      }}
    >
      {copied ? t("setup.copied") : (label ?? t("setup.copy"))}
    </button>
  );
}

// One labelled value with a copy button
export function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-areia">{label}</span>
      <div className="flex items-center gap-2 rounded-md border border-fio bg-cafe px-3 py-2">
        <code className="min-w-0 flex-1 text-sm break-all">{value}</code>
        <CopyButton value={value} />
      </div>
    </div>
  );
}

const noopSubscribe = () => () => {};

// The page must be opened on 127.0.0.1: Spotify rejects localhost as redirect URI
export function LocalhostWarning() {
  const { t, rich } = useI18n();
  const host = useSyncExternalStore(noopSubscribe, () => window.location.hostname, () => "");
  if (host !== "localhost") return null;
  const url = `http://127.0.0.1:${window.location.port || "3000"}${window.location.pathname}`;
  return (
    <div role="alert" className="rounded-lg border border-alerta/60 bg-alerta/10 p-3 text-sm">
      <p className="font-bold text-alerta">{t("setup.localhost.title")}</p>
      <p className="text-areia">
        {rich(
          "setup.localhost.body",
          { url },
          {
            link: (c) => (
              <a className="text-papel underline underline-offset-2" href={url}>
                {c}
              </a>
            ),
          },
        )}
      </p>
    </div>
  );
}

const DONE_PREFIX = "setup-done:";

function readDone(id: string) {
  try {
    return localStorage.getItem(DONE_PREFIX + id) === "1";
  } catch {
    return false;
  }
}

const doneListeners = new Set<() => void>();
const subscribeDone = (l: () => void) => {
  doneListeners.add(l);
  return () => doneListeners.delete(l);
};

// Steps the app can't verify by itself: the user marks them done (kept in this browser)
export function ManualStep({ id, warn }: { id: string; warn?: boolean }) {
  const { t } = useI18n();
  const done = useSyncExternalStore(subscribeDone, () => readDone(id), () => false);
  const host = useSyncExternalStore(noopSubscribe, () => window.location.hostname, () => "");
  const status: StepStatus = done ? "ok" : warn && host === "localhost" ? "atenção" : "pendente";
  return (
    <div className="flex items-center gap-3">
      <StatusChip status={status} />
      <label className="flex cursor-pointer items-center gap-2 text-xs text-areia">
        <input
          type="checkbox"
          className="check"
          checked={done}
          onChange={(e) => {
            try {
              if (e.target.checked) localStorage.setItem(DONE_PREFIX + id, "1");
              else localStorage.removeItem(DONE_PREFIX + id);
            } catch {
              // storage blocked: the mark just won't stick
            }
            doneListeners.forEach((l) => l());
          }}
        />
        {t("setup.manualDone")}
      </label>
    </div>
  );
}

// 32 random bytes, base64url; generated and shown only in this browser
function randomSecret() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function SecretGenerator() {
  const { t } = useI18n();
  const [secret, setSecret] = useState<string | null>(null);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          className="rounded-full bg-papel px-4 py-1.5 text-sm font-bold text-cafe transition-opacity hover:opacity-90"
          onClick={() => setSecret(randomSecret())}
        >
          {t("setup.secret.generate")}
        </button>
        <span className="text-xs text-areia">{t("setup.secret.local")}</span>
      </div>
      {secret && <CopyField label={t("setup.secret.paste")} value={secret} />}
    </div>
  );
}

// label and hint of one check, from its id and hint code
function checkText({ t }: I18n, c: Check) {
  const label =
    c.id === "auth-url" || c.id === "auth-secret" || c.id === "spotify" || c.id === "lastfm"
      ? t(`setup.check.${c.id}`, { url: LOCAL_URL })
      : t("setup.check.env", { name: c.id });
  const hint = c.hint && t(`setup.hint.${c.hint}`, { url: LOCAL_URL, status: String(c.status ?? "") });
  return { label, hint };
}

export function ConfigTester() {
  const i18n = useI18n();
  const { t } = i18n;
  const [result, setResult] = useState<Check[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          className="rounded-full bg-papel px-5 py-2 font-bold text-cafe transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              try {
                const r = await testConfiguration();
                setFailed(false);
                if (!r.available) setUnavailable(true);
                else setResult(r.checks);
              } catch {
                setFailed(true);
              }
            })
          }
        >
          {pending ? t("setup.tester.testing") : t("setup.tester.test")}
        </button>
        <span className="text-xs text-areia">{t("setup.tester.hint")}</span>
      </div>
      {unavailable && <p className="text-sm text-areia">{t("setup.tester.unavailable")}</p>}
      {failed && <p className="text-sm text-erro">{t("setup.tester.failed")}</p>}
      {result && <CheckList checks={result} />}
    </div>
  );
}

function CheckList({ checks }: { checks: Check[] }) {
  const i18n = useI18n();
  const { t } = i18n;
  return (
    <ul className="flex flex-col gap-1.5 rounded-lg border border-fio bg-cafe p-3 text-sm" aria-live="polite">
      {checks.map((c) => {
        const { label, hint } = checkText(i18n, c);
        return (
          <li key={c.id} className="flex flex-col">
            <span className={c.ok ? "text-ok" : "text-erro"}>
              {c.ok ? "✓" : "✗"} {t(c.ok ? "setup.tester.ok" : "setup.tester.fail", { label })}
            </span>
            {hint && <span className="pl-4 text-xs text-areia">{hint}</span>}
          </li>
        );
      })}
    </ul>
  );
}

const EMPTY_FORM: Record<EnvFormField, string> = { AUTH_SPOTIFY_ID: "", AUTH_SPOTIFY_SECRET: "", LASTFM_API_KEY: "" };

type SaveOutcome =
  | { kind: "saved"; created: boolean; secretGenerated: boolean; checks: Check[] }
  | { kind: "refused"; code: EnvSaveErrorCode; field?: EnvFormField }
  | { kind: "failed" };

// "Save to .env.local" (development server only; the guide doesn't render it in production).
// The values live only in this component's state: password fields, no autocomplete, no
// localStorage, no URL (the inputs have no name and the form never submits natively), cleared
// after a successful save.
export function EnvSaver() {
  const { t, rich } = useI18n();
  const [form, setForm] = useState(EMPTY_FORM);
  const [outcome, setOutcome] = useState<SaveOutcome | null>(null);
  const [pending, startTransition] = useTransition();
  const code = { code: (c: string) => <code className="text-papel">{c}</code> };

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-fio bg-cafe/50 p-3">
      <p className="font-bold text-papel">{t("setup.save.title")}</p>
      <p className="text-areia">{rich("setup.save.intro", { url: LOCAL_URL }, code)}</p>
      <form
        method="post"
        autoComplete="off"
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const values = form;
          startTransition(async () => {
            try {
              const r = await saveEnvLocal(values);
              if (r.ok) {
                setForm(EMPTY_FORM);
                setOutcome({ kind: "saved", created: r.created, secretGenerated: r.secretGenerated, checks: r.checks });
              } else {
                setOutcome({ kind: "refused", code: r.code, field: r.field });
              }
            } catch {
              setOutcome({ kind: "failed" });
            }
          });
        }}
      >
        {ENV_FORM_FIELDS.map((field) => (
          <label key={field} className="flex flex-col gap-1">
            <code className="text-xs font-bold">{field}</code>
            <input
              type="password"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={256}
              data-1p-ignore
              data-lpignore="true"
              className="rounded-md border border-fio bg-cafe px-3 py-2 font-mono text-sm"
              value={form[field]}
              aria-invalid={outcome?.kind === "refused" && outcome.field === field}
              aria-describedby={`env-save-${field}-where`}
              onChange={(e) => setForm((f) => ({ ...f, [field]: e.target.value }))}
            />
            <span id={`env-save-${field}-where`} className="text-xs text-areia">
              {t(`setup.env.${field}.where`, { url: LOCAL_URL })}
            </span>
          </label>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="submit"
            className="rounded-full bg-papel px-5 py-2 font-bold text-cafe transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            disabled={pending}
          >
            {pending ? t("setup.save.saving") : t("setup.save.submit")}
          </button>
          <span className="text-xs text-areia">{t("setup.save.private")}</span>
        </div>
      </form>

      <div aria-live="polite" className="flex flex-col gap-2 text-sm">
        {outcome?.kind === "failed" && <p className="text-erro">{t("setup.tester.failed")}</p>}
        {outcome?.kind === "refused" && (
          <p role="alert" className="text-erro">
            {t(`envSaveError.${outcome.code}`, { url: LOCAL_URL, field: outcome.field ?? "" })}
          </p>
        )}
        {outcome?.kind === "saved" && (
          <>
            <p className="text-ok">{t(outcome.created ? "setup.save.created" : "setup.save.updated")}</p>
            {outcome.secretGenerated && <p className="text-areia">{t("setup.save.secretGenerated")}</p>}
            {outcome.checks.length > 0 && (
              <>
                <p className="text-areia">{t("setup.save.checksTitle")}</p>
                <CheckList checks={outcome.checks} />
              </>
            )}
            <div role="status" className="rounded-lg border border-alerta/60 bg-alerta/10 p-3">
              <p className="font-bold text-alerta">{t("setup.save.restartTitle")}</p>
              <p className="text-areia">
                {rich("setup.save.restartBody", undefined, {
                  ...code,
                  link: (c) => (
                    <a className="text-papel underline underline-offset-2" href="#restart">
                      {c}
                    </a>
                  ),
                })}
              </p>
              <p className="text-areia">{rich("setup.restart.windows", undefined, code)}</p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
