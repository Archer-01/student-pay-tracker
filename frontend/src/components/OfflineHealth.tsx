import { useContext, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { AuthContext } from "../lib/authContext";
import { lastWarmup, WARMED_EVENT } from "../lib/offlineWarmup";
import { deviceKind, isInstalled, lastSend, useStorageHealth, workerActive, type LastSend } from "../lib/offlineHealth";
import { outboxDamaged, resendSent, sentOf, useOutbox, type SentEntry } from "../lib/outbox";
import { useReadOnly } from "../lib/connectivity";
import { formatMoney } from "../lib/money";
import { formatMonthTitle } from "../lib/dates";
import { sendOutbox } from "../lib/outboxSender";
import { Button } from "./ui";
import { formatDate, localIso } from "../lib/dates";
import { CheckIcon } from "./icons";

type Check = {
  key: string;
  ok: boolean;
  title: string;
  hint: string;
  /** Something the teacher can do about it, right there. */
  action?: { label: string; run: () => void };
  /** Worth knowing, nothing to fix: shown grey, never the summary. */
  neutral?: boolean;
};

/**
 * The order a problem is told in the one-line summary: what can cost money first (payments the
 * server refused), then what can lose kept payments, then what stops reading offline.
 */
const PRIORITY = ["payments", "damaged", "installed", "storage", "worker", "copy"];

/**
 * Réglages › Hors ligne (decision 0017). The teacher sees one line: « Prêt pour le hors ligne »,
 * or the one thing to fix first and how. Everything else is behind « Voir les détails », for the
 * developer, with « Envoyer ces détails » to share it as text (no student names, only counts).
 */
export function OfflineHealth() {
  const { t, i18n } = useTranslation();
  const user = useContext(AuthContext)?.user;
  const outbox = useOutbox().filter((e) => user && e.account === user.id);
  const waiting = outbox.filter((e) => !e.refused);
  const refused = outbox.filter((e) => e.refused);
  const storage = useStorageHealth();
  const [warmup, setWarmup] = useState(lastWarmup);
  const account = user ? user.id : null;
  const [send, setSend] = useState(() => lastSend(account));
  const [details, setDetails] = useState(false);
  const [shared, setShared] = useState<string | null>(null);
  const [askingResend, setAskingResend] = useState(false);
  const [resent, setResent] = useState<string | null>(null);
  const [protectAnswer, setProtectAnswer] = useState<string | null>(null);
  const sent = account === null ? [] : sentOf(account);
  const readOnly = useReadOnly();
  useEffect(() => {
    // Read again when the queue changes (a sending just ran) and after each copy.
    setSend(lastSend(account));
    const refresh = () => {
      setWarmup(lastWarmup());
      setSend(lastSend(account));
    };
    window.addEventListener(WARMED_EVENT, refresh);
    return () => window.removeEventListener(WARMED_EVENT, refresh);
  }, [outbox.length, account]);

  const when = (iso: string) => ({
    date: formatDate(localIso(new Date(iso))),
    time: new Intl.DateTimeFormat(i18n.language, { hour: "2-digit", minute: "2-digit" }).format(new Date(iso)),
  });
  const oldest = waiting.map((e) => e.queuedAt).sort()[0];
  const installed = isInstalled();
  const device = deviceKind();
  const worker = workerActive();
  const nothingKept = waiting.length === 0 && refused.length === 0;

  const checks: Check[] = [
    installed
      ? { key: "installed", ok: true, title: t("health.installed"), hint: "" }
      : device === "computer"
        ? {
            // Not a fault on a computer: class happens on the phone. A grey fact, no « ! ».
            key: "installed",
            ok: true,
            neutral: true,
            title: t("health.notInstalledComputer"),
            hint: t("health.notInstalledComputerHint"),
          }
        : {
            key: "installed",
            ok: false,
            title: t("health.notInstalled"),
            // How to install, for this device. On an iPhone the installed app doesn't see what
            // Safari kept: send it before moving. On Android it shares the browser's storage.
            hint: t(
              device === "android"
                ? "health.notInstalledHintAndroid"
                : waiting.length > 0
                  ? "health.notInstalledWaitingHint"
                  : "health.notInstalledHint",
            ),
          },
    {
      key: "worker",
      ok: worker,
      title: t(worker ? "health.workerOn" : "health.workerOff"),
      hint: worker ? "" : t("health.workerOffHint"),
    },
    ...(storage.persisted === null
      ? []
      : storage.brave && !storage.persisted
        ? [
            {
              // Brave can't protect it on a `.code.run` address, whatever is done (decision 0019).
              key: "storage",
              ok: true,
              neutral: true,
              title: t("health.storageBrave"),
              hint: [
                t("health.storageBraveHint"),
                storage.usedBytes !== null && t("health.storageUsed", { size: formatSize(storage.usedBytes, i18n.language) }),
              ]
                .filter(Boolean)
                .join(" "),
            },
          ]
        : [
          {
            key: "storage",
            ok: storage.persisted || device === "computer",
            // On a computer it is a fact, not a fault (class happens on the phone): grey, never
            // the summary, and no home-screen advice (decision 0021).
            neutral: !storage.persisted && device === "computer",
            title: t(storage.persisted ? "health.storageKept" : "health.storageNotKept"),
            hint: [
              !storage.persisted &&
                t(
                  device === "computer"
                    ? "health.storageNotKeptComputerHint"
                    : installed
                      ? "health.storageNotKeptHint"
                      : "health.storageNotKeptInstallHint",
                ),
              storage.usedBytes !== null && t("health.storageUsed", { size: formatSize(storage.usedBytes, i18n.language) }),
              protectAnswer,
            ]
              .filter(Boolean)
              .join(" "),
            // Asked again from a tap: some browsers only answer yes (or ask) right after one.
            ...(storage.persisted
              ? {}
              : {
                  action: {
                    label: t("health.protect"),
                    run: () =>
                      void storage.protect().then((granted) => setProtectAnswer(granted ? null : t("health.protectRefused"))),
                  },
                }),
          },
        ]),
    {
      key: "copy",
      ok: warmup !== null,
      title: t(warmup ? "offlineCopy.ready" : "offlineCopy.notYet"),
      hint: warmup
        ? t("offlineCopy.madeAt", when(warmup.at))
        : t(device === "computer" ? "offlineCopy.notYetHintComputer" : "offlineCopy.notYetHint"),
    },
    {
      key: "payments",
      // Waiting is normal; only a refused payment needs the teacher.
      ok: refused.length === 0,
      title: nothingKept
        ? t("health.nothingWaiting")
        : waiting.length === 0
          ? t("outbox.refusedTitle", { count: refused.length })
          : [
              t("health.waiting", { count: waiting.length }),
              refused.length > 0 && t("health.refused", { count: refused.length }),
            ]
              .filter(Boolean)
              .join(" · "),
      hint: [
        oldest && t("health.waitingSince", { count: waiting.length, ...when(oldest) }),
        refused.length > 0 && t("health.refusedHint"),
      ]
        .filter(Boolean)
        .join(" "),
    },
    // An unreadable list of kept payments, set aside rather than lost: only the developer can
    // look into it, so the teacher is asked to send the details.
    ...(outboxDamaged() ? [{ key: "damaged", ok: false, title: t("health.damaged"), hint: t("health.damagedHint") }] : []),
    ...(send
      ? [
          {
            key: "send",
            ok: !send.stopped && send.refused === 0,
            title: t("health.lastSend", when(send.at)),
            hint: sendOutcome(send, t),
          },
        ]
      : []),
  ];

  const first = PRIORITY.map((key) => checks.find((c) => c.key === key && !c.ok)).find(Boolean);
  const summary: Check = first ?? {
    key: "ready",
    ok: true,
    title: t("health.ready"),
    hint: warmup ? t("offlineCopy.madeAt", when(warmup.at)) : "",
  };

  function resend(keys: string[]) {
    if (account === null) return;
    setAskingResend(false);
    try {
      const count = resendSent(account, keys);
      setResent(t("health.resent", { count }));
      void sendOutbox(account);
    } catch {
      setResent(t("outbox.notKept"));
    }
  }

  async function shareDetails() {
    setShared(null);
    const now = new Date().toISOString();
    const report = [
      t("health.reportTitle", when(now)),
      ...checks.map((c) => `${c.neutral ? "i" : c.ok ? "✓" : "!"} ${c.title}${c.hint ? ` — ${c.hint}` : ""}`),
      `Version ${__ARDOISE_BUILT_AT__}`,
      `persistent-storage: ${storage.permission ?? "?"}`,
      navigator.userAgent,
    ].join("\n");
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ text: report });
        return;
      }
      await navigator.clipboard.writeText(report);
      setShared(t("health.copied"));
    } catch (err) {
      // Closing the share sheet is not a failure.
      if (err instanceof DOMException && err.name === "AbortError") return;
      setShared(t("health.notShared"));
    }
  }

  return (
    <div>
      {/* The summary would repeat the first detail: shown only while they are folded. */}
      {!details && (
        <ul>
          <Line check={summary} />
        </ul>
      )}
      <div className={`px-4 py-1 ${details ? "" : "border-t border-line"}`}>
        <button
          type="button"
          onClick={() => setDetails(!details)}
          aria-expanded={details}
          className="min-h-11 font-bold text-brand"
        >
          {t(details ? "health.hideDetails" : "health.showDetails")}
        </button>
      </div>
      {details && (
        <div className="border-t border-line">
          <ul className="divide-y divide-line" aria-label={t("health.detailsTitle")}>
            {checks.map((c) => (
              <Line key={c.key} check={c} />
            ))}
          </ul>
          {/* Online only: sent offline it would only pile up as « en attente ». */}
          {sent.length > 0 && !readOnly && (
            <div className="flex flex-col gap-2 border-t border-line p-4">
              <p className="text-sm text-muted">{t("health.sentKept", { count: sent.length })}</p>
              {askingResend ? (
                <ResendList sent={sent} onResend={resend} onCancel={() => setAskingResend(false)} />
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setResent(null);
                    setAskingResend(true);
                  }}
                  className="flex min-h-11 items-center justify-center rounded-xl border-2 border-line px-4 font-bold text-brand hover:bg-brand-soft"
                >
                  {t("health.resend")}
                </button>
              )}
            </div>
          )}
          {resent && (
            <p role="status" className="border-t border-line p-4 text-sm font-bold text-ink">
              {resent}
            </p>
          )}
          <div className="flex flex-col gap-2 border-t border-line p-4">
            <p className="text-sm text-muted">{t("health.shareHint")}</p>
            <button
              type="button"
              onClick={() => void shareDetails()}
              className="flex min-h-11 items-center justify-center rounded-xl border-2 border-line px-4 font-bold text-brand hover:bg-brand-soft"
            >
              {t("health.share")}
            </button>
            {shared && (
              <p role="status" className="text-sm font-bold text-ink">
                {shared}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * What « Renvoyer » would send, every one ticked: a payment deleted on purpose from another device
 * since would come back, so the developer unticks those first (decision 0017).
 */
function ResendList({
  sent,
  onResend,
  onCancel,
}: {
  sent: SentEntry[];
  onResend: (keys: string[]) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(sent.map((e) => e.key)));
  const toggle = (key: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  return (
    <div className="flex flex-col gap-3 rounded-2xl bg-warn-soft p-4">
      <p className="font-bold text-ink">{t("health.resendWarning")}</p>
      <ul className="flex flex-col">
        {sent.map((e) => (
          <li key={e.key}>
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={ticked.has(e.key)}
                onChange={() => toggle(e.key)}
                className="h-5 w-5 shrink-0 accent-brand"
              />
              <span className="min-w-0 flex-1 text-sm">
                <span className="font-bold">{e.studentName}</span> · {formatMonthTitle(e.forMonth)} ·{" "}
                {formatMoney(e.amount)}
              </span>
            </label>
          </li>
        ))}
      </ul>
      {/* The same order as every question (decision 0021): the answer that acts, then « Non, revenir ». */}
      <div className="flex flex-col gap-2">
        <Button type="button" disabled={ticked.size === 0} onClick={() => onResend([...ticked])} className="min-h-12 w-full">
          {t("health.resendYes", { count: ticked.size })}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} className="w-full">
          {t("common.noGoBack")}
        </Button>
      </div>
    </div>
  );
}

function sendOutcome(send: LastSend, t: (key: string, options?: Record<string, unknown>) => string): string {
  const counts = [
    send.sent > 0 && t("health.sendSent", { count: send.sent }),
    send.refused > 0 && t("health.sendRefused", { count: send.refused }),
  ]
    .filter(Boolean)
    .join(" · ");
  // The stop is a sentence of its own, after the counts' full stop.
  const stopped = send.stopped ? t(`health.stopped.${send.stopped}`) : "";
  return [counts && `${counts}.`, stopped].filter(Boolean).join(" ");
}

/** "1,2 Mo" in French, "1.2 MB" in English. */
function formatSize(bytes: number, locale: string): string {
  const mb = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(bytes / (1024 * 1024));
  return locale.startsWith("fr") ? `${mb}\u00a0Mo` : `${mb} MB`;
}

function Line({ check }: { check: Check }) {
  return (
    <li className="flex gap-3 p-4">
      <span
        aria-hidden="true"
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
          check.neutral ? "bg-off-soft text-off" : check.ok ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn"
        }`}
      >
        {check.neutral ? (
          <span className="text-sm font-extrabold">i</span>
        ) : check.ok ? (
          <CheckIcon className="h-4 w-4" />
        ) : (
          <span className="text-sm font-extrabold">!</span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block font-bold">{check.title}</span>
        {check.hint && <span className="block text-sm text-muted">{check.hint}</span>}
        {check.action && (
          <button
            type="button"
            onClick={check.action.run}
            className="mt-2 flex min-h-11 items-center justify-center rounded-xl border-2 border-line px-4 font-bold text-brand hover:bg-brand-soft"
          >
            {check.action.label}
          </button>
        )}
      </span>
    </li>
  );
}
