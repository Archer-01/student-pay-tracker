import { useContext, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";
import { getLedger, getStudent, recordPayment } from "../../api/endpoints";
import type { LedgerOut, StudentDetailOut } from "../../api/types";
import { useApi } from "../../lib/useApi";
import { useMutation } from "../../lib/useMutation";
import { fieldErrors, resolveErrorMessage } from "../../lib/errors";
import { formatMoney, isPlainDecimal } from "../../lib/money";
import { formatMonthTitle, todayIso } from "../../lib/dates";
import { defaultAmount, payableMonths } from "../../lib/paymentDefaults";
import { connectivity, useConnectivity } from "../../lib/connectivity";
import { AuthContext } from "../../lib/authContext";
import {
  holdWhileSending,
  markNotAttempted,
  newPaymentKey,
  queuePayment,
  markSent,
  releaseHold,
  removeEntry,
  useWaitingMonths,
} from "../../lib/outbox";
import { later } from "../../lib/outboxSender";
import { ApiError } from "../../api/client";
import { ActionBar, AsyncView, Button, DateField, MoneyField } from "../ui";
import { Avatar } from "../people";
import { Chip } from "./Chip";

type Props = {
  studentId: number;
  /** Preselect this month (`YYYY-MM`) instead of the oldest owed, if it can be paid. */
  initialMonth?: string;
  /**
   * Called with the amount actually sent and the student's name, for the confirmation, and the
   * cycle the payment was recorded against, so it can be undone.
   */
  onSuccess: (amount: string, studentName: string, cycleNumber: number, key: string) => void;
  /**
   * The server couldn't be reached, so the payment was kept on the phone, to be sent later
   * (decision 0017). With its key, so it can be taken back while never sent.
   */
  onKept: (amount: string, studentName: string, key: string) => void;
  onCancel: () => void;
  /** Offered when the sheet started from the student picker: go back and pick someone else. */
  onChangeStudent?: () => void;
};

export function RecordPaymentForm({ studentId, initialMonth, onSuccess, onKept, onCancel, onChangeStudent }: Props) {
  const state = useApi(() => Promise.all([getStudent(studentId), getLedger(studentId)]), [studentId]);
  return (
    <AsyncView state={state} onRetry={state.reload}>
      {([student, ledger]) => (
        <PaymentFields
          student={student}
          ledger={ledger}
          initialMonth={initialMonth}
          onSuccess={onSuccess}
          onKept={onKept}
          onCancel={onCancel}
          onChangeStudent={onChangeStudent}
        />
      )}
    </AsyncView>
  );
}

/**
 * Opens filled in: the oldest month still owed, the amount paid last time (never above the
 * price), and today. In the usual case the teacher checks it and presses one button.
 */
function PaymentFields({
  student,
  ledger,
  initialMonth,
  onSuccess,
  onKept,
  onCancel,
  onChangeStudent,
}: {
  student: StudentDetailOut;
  ledger: LedgerOut;
} & Omit<Props, "studentId">) {
  const { t } = useTranslation();
  const create = useMutation(recordPayment);
  const user = useContext(AuthContext)?.user;
  const offline = useConnectivity().mode !== "live";
  // A month with a payment still waiting on the phone can't be paid twice.
  const held = useWaitingMonths(student.id);
  // The payment this form is sending right now is kept on the phone too (written ahead): its
  // month stays on offer until the answer, rather than the sheet changing under the button.
  const [sendingKey, setSendingKey] = useState<string | null>(null);
  const months = payableMonths(ledger.entries, student.next_expected_date).filter(
    (m) => !held.has(m.month) || held.get(m.month)?.key === sendingKey,
  );
  const price = student.monthly_price;
  const cap = Number(price) > 0 ? Number(price) : null;

  const [forMonth, setForMonth] = useState(
    months.some((m) => m.month === initialMonth) ? initialMonth! : (months[0]?.month ?? ""),
  );
  // What the sheet offers, once: it doesn't follow the month. With no price to cap it,
  // `defaultAmount` is just the last payment, which tells that apart from the price being offered
  // (a first payment, or a last one above the price).
  const [offered] = useState(() => {
    const first = defaultAmount(ledger.entries, price);
    return { amount: first, fromLast: first !== "" && first === defaultAmount(ledger.entries, "0.00") };
  });
  const [amount, setAmount] = useState(offered.amount);
  // The usual amount is shown as a line, so the keyboard stays shut; only « Modifier le montant »
  // turns it into the field. With nothing usable to offer (no price and no payment, or a stored
  // payment of 0) there is nothing to confirm: the field shows.
  const [editing, setEditing] = useState(!(Number(offered.amount) > 0));
  const [paidToday, setPaidToday] = useState(true);
  const [otherDate, setOtherDate] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  // A French keyboard types "200,50"; the API reads decimal points. A string edit, not a parse.
  const normalized = amount.trim().replace(",", ".");
  const paidDate = paidToday ? todayIso() : otherDate;

  function validate(): Record<string, string> {
    const next: Record<string, string> = {};
    if (!paidDate) next.paid_date = t("payment.validation.paidDateRequired");
    // The server refuses this too, but with an English validation message.
    else if (paidDate > todayIso()) next.paid_date = t("payment.validation.paidDateFuture");
    if (!isPlainDecimal(normalized) || Number(normalized) <= 0) {
      next.amount = t("payment.validation.amountInvalid");
    } else if (/\.\d{3,}$/.test(normalized)) {
      // The server keeps two decimals and refuses more, which offline would only show later.
      next.amount = t("payment.validation.amountPrecision");
    } else if (cap !== null && Number(normalized) > cap) {
      next.amount = t("payment.validation.amountAbovePrice", { price: formatMoney(price) });
    }
    return next;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setFormError(null);
    const clientErrors = validate();
    setErrors(clientErrors);
    if (clientErrors.amount) {
      // The amount is what to fix: shown, and focused with its text selected, so it is retyped
      // rather than looked for (the button she pressed would keep focus otherwise).
      flushSync(() => setEditing(true));
      const field = document.getElementById("payment-amount") as HTMLInputElement | null;
      field?.focus();
      field?.select();
    }
    if (Object.keys(clientErrors).length > 0) return;
    // A new key for each try: one refused here is shown and never sent, so the next is a new one.
    const key = newPaymentKey();
    // Known to be offline: kept straight away, rather than waiting on a request that can't go.
    if (connectivity().mode !== "live") {
      if (store(key, false)) onKept(normalized, student.full_name, key);
      return;
    }
    // Online: kept on the phone *before* sending (attempted: the server may get it), so a request
    // cut off by iOS killing the app leaves the payment on the phone, never nowhere.
    const keptAhead = store(key, true, { quiet: true });
    if (keptAhead) {
      holdWhileSending(key);
      setSendingKey(key);
    }
    const forget = () => {
      try {
        removeEntry(key);
      } catch {
        // storage blocked: the entry stays, and sending it again returns this same payment
      }
    };
    try {
      const payment = await create.mutate(student.id, {
        paid_date: paidDate,
        amount: normalized,
        for_month: forMonth,
        idempotency_key: key,
        // The server refuses it under another account (another tab) or for another student who
        // took this number since (decision 0017).
        ...(user ? { account_id: user.id } : {}),
        student_created_at: student.created_at,
      });
      if (keptAhead) {
        try {
          // Kept 30 more days, in case a server backup is restored (« Renvoyer » in Réglages).
          markSent(key);
        } catch {
          // storage blocked: the entry stays, and sending it again returns this same payment
        }
      }
      onSuccess(normalized, student.full_name, payment.cycle_number, key);
    } catch (err) {
      // Whatever the sender would send again later (lost on the way, the server down or busy,
      // signed out, another account signed in): kept with the same key, so if it did arrive,
      // sending it again returns that one instead of a second payment.
      if (later(err)) {
        // Refused at the door (signed out, another account): surely not recorded, so it can be
        // taken back on the phone. Otherwise the server may have it.
        const notRecorded =
          err instanceof ApiError && (err.status === 401 || err.code === "payment_for_another_account");
        if (keptAhead) {
          if (notRecorded) {
            try {
              markNotAttempted(key);
            } catch {
              // storage blocked: it stays marked tried, the safe side
            }
          }
          onKept(normalized, student.full_name, key);
        } else if (store(key, !notRecorded)) {
          onKept(normalized, student.full_name, key);
        }
        return;
      }
      // Refused here, and shown here: nothing to keep.
      if (keptAhead) forget();
      const fields = fieldErrors(err);
      if (Object.keys(fields).length > 0) {
        setErrors(fields);
        if (fields.amount) setEditing(true);
      }
      else setFormError(resolveErrorMessage(err, t));
    } finally {
      releaseHold(key);
      setSendingKey(null);
    }
  }

  /** Keep this payment on the phone; false (and said, unless `quiet`) if it couldn't be. */
  function store(key: string, attempted: boolean, { quiet = false } = {}): boolean {
    if (!user) {
      if (!quiet) setFormError(t("errors.network"));
      return false;
    }
    try {
      queuePayment(
        {
          key,
          account: user.id,
          studentId: student.id,
          studentName: student.full_name,
          forMonth,
          amount: normalized,
          paidDate,
          studentCreatedAt: student.created_at,
        },
        { attempted },
      );
      return true;
    } catch {
      // Storage blocked or full: it is not kept, so it must not be said to be.
      if (!quiet) setFormError(t("outbox.notKept"));
      return false;
    }
  }

  if (months.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <p>{t("outbox.allHeld", { name: student.full_name })}</p>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {onChangeStudent && (
            <Button type="button" variant="ghost" onClick={onChangeStudent}>
              {t("pay.change")}
            </Button>
          )}
          <Button type="button" variant="secondary" onClick={onCancel}>
            {t("common.close")}
          </Button>
        </div>
      </div>
    );
  }

  /** Inside the tap itself: iOS only opens the keyboard for a focus made during the gesture. */
  function editAmount() {
    flushSync(() => setEditing(true));
    const field = document.getElementById("payment-amount") as HTMLInputElement | null;
    field?.focus();
    // Selected, so the new amount is typed over the old one.
    field?.select();
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
      <div className="flex items-center gap-3 rounded-2xl border border-line p-3">
        <Avatar name={student.full_name} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{student.full_name}</p>
          <p className="truncate text-sm text-muted">
            {student.months_overdue > 0
              ? t("pay.owes", { count: student.months_overdue, amount: formatMoney(student.amount_owed) })
              : // Not « À jour » for someone whose price isn't known (or who pays nothing).
                student.price_status === "priced"
                ? t("pay.upToDate")
                : t(student.price_status === "free" ? "owed.free" : "owed.noPrice")}
          </p>
        </div>
        {onChangeStudent && (
          <button type="button" onClick={onChangeStudent} className="min-h-11 px-2 font-bold text-brand">
            {t("pay.change")}
          </button>
        )}
      </div>

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-bold">{t("pay.month")}</legend>
        <div className="flex flex-wrap gap-2">
          {months.map((m) => (
            <Chip key={m.month} name="for_month" checked={forMonth === m.month} onChange={() => setForMonth(m.month)}>
              {formatMonthTitle(m.month)}
              {!m.overdue && <span className="ml-1.5 font-normal opacity-80">· {t("pay.inAdvance")}</span>}
            </Chip>
          ))}
        </div>
      </fieldset>

      {editing ? (
        <MoneyField
          id="payment-amount"
          label={t("payment.fields.amount")}
          value={amount}
          onChange={setAmount}
          hint={cap === null ? undefined : t("pay.amountMax", { price: formatMoney(price) })}
          error={errors.amount}
          placeholder="200"
        />
      ) : (
        <div role="group" aria-labelledby="payment-amount-label">
          <p id="payment-amount-label" className="mb-1.5 text-sm font-bold text-ink">
            {t("payment.fields.amount")}
          </p>
          {/* Stacked, not side by side: « comme la dernière fois » plus the button don't fit in a
              row on a 390px phone, and a row that wraps only with some amounts is worse. */}
          <div className="flex flex-col items-start">
            <p className="font-bold">
              {t(offered.fromLast ? "pay.amountSameAsLast" : "pay.amountAtPrice", { amount: formatMoney(amount) })}
            </p>
            <button type="button" onClick={editAmount} className="-mb-1 min-h-11 font-bold text-brand">
              {t("pay.editAmount")}
            </button>
          </div>
        </div>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-bold">{t("pay.paidOn")}</legend>
        <div className="flex flex-wrap gap-2">
          <Chip name="paid_on" checked={paidToday} onChange={() => setPaidToday(true)}>
            {t("pay.today")}
          </Chip>
          <Chip name="paid_on" checked={!paidToday} onChange={() => setPaidToday(false)}>
            {t("pay.otherDate")}
          </Chip>
        </div>
        {!paidToday && (
          <DateField
            id="payment-paid-date"
            label={t("payment.fields.paidDate")}
            value={otherDate}
            onChange={setOtherDate}
            error={errors.paid_date}
          />
        )}
        {paidToday && errors.paid_date && <p className="text-sm font-bold text-bad">{errors.paid_date}</p>}
      </fieldset>

      {formError && <p className="text-sm font-bold text-bad">{formError}</p>}

      <ActionBar>
        {/* Said before the button, not only after: this one won't reach the server yet. In the
            bar, so it is read right above the button it is about. */}
        {offline && <p className="rounded-xl bg-brand-soft p-3 text-sm text-ink">{t("outbox.formOffline")}</p>}
        <Button type="submit" pending={create.status === "pending"} className="min-h-12 w-full text-lg">
          {normalized && !Number.isNaN(Number(normalized)) && Number(normalized) > 0
            ? t("pay.submit", { amount: formatMoney(normalized) })
            : t("pay.submitEmpty")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} className="w-full">
          {t("common.cancel")}
        </Button>
      </ActionBar>
    </form>
  );
}
