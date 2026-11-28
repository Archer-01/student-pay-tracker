import { useContext, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { getLedger, getStudent, recordPayment } from "../../api/endpoints";
import type { LedgerOut, StudentDetailOut } from "../../api/types";
import { useApi } from "../../lib/useApi";
import { useMutation } from "../../lib/useMutation";
import { fieldErrors, resolveErrorMessage } from "../../lib/errors";
import { formatMoney } from "../../lib/money";
import { formatMonthTitle, todayIso } from "../../lib/dates";
import { defaultAmount, payableMonths } from "../../lib/paymentDefaults";
import { connectivity, useConnectivity } from "../../lib/connectivity";
import { AuthContext } from "../../lib/authContext";
import { newPaymentKey, queuePayment, useWaitingMonths } from "../../lib/outbox";
import { unreachable } from "../../lib/outboxSender";
import { ApiError } from "../../api/client";
import { AsyncView, Button, DateField, MoneyField } from "../ui";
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
  onSuccess: (amount: string, studentName: string, cycleNumber: number) => void;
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
  const months = payableMonths(ledger.entries, student.next_expected_date).filter((m) => !held.has(m.month));
  const hasPaidBefore = ledger.entries.some((e) => e.paid_date !== null);
  const price = student.monthly_price;
  const cap = Number(price) > 0 ? Number(price) : null;

  const [forMonth, setForMonth] = useState(
    months.some((m) => m.month === initialMonth) ? initialMonth! : (months[0]?.month ?? ""),
  );
  const [amount, setAmount] = useState(() => defaultAmount(ledger.entries, price));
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
    if (normalized === "" || Number.isNaN(Number(normalized)) || Number(normalized) <= 0) {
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
    if (Object.keys(clientErrors).length > 0) return;
    // A new key for each try: one refused here is shown and never sent, so the next is a new one.
    const key = newPaymentKey();
    // Known to be offline: kept straight away, rather than waiting on a request that can't go.
    if (connectivity().mode !== "live") return keep(key, false);
    try {
      const payment = await create.mutate(student.id, {
        paid_date: paidDate,
        amount: normalized,
        for_month: forMonth,
        idempotency_key: key,
      });
      onSuccess(normalized, student.full_name, payment.cycle_number);
    } catch (err) {
      // Lost on the way, or the server is down: kept with the same key, so if it did arrive,
      // sending it again returns that one instead of a second payment.
      // Tried: the server may have it, so it can't be taken back on the phone alone.
      if (unreachable(err)) return keep(key, true);
      // Signed out meanwhile: not recorded, and the app is about to ask to sign in. Kept, so
      // what was typed isn't lost; sent once signed back in.
      if (err instanceof ApiError && err.status === 401) return keep(key, false);
      const fields = fieldErrors(err);
      if (Object.keys(fields).length > 0) setErrors(fields);
      else setFormError(resolveErrorMessage(err, t));
    }
  }

  function keep(key: string, attempted: boolean) {
    if (!user) {
      setFormError(t("errors.network"));
      return;
    }
    try {
      queuePayment({
        key,
        account: user.id,
        studentId: student.id,
        studentName: student.full_name,
        forMonth,
        amount: normalized,
        paidDate,
      }, { attempted });
    } catch {
      // Storage blocked or full: it is not kept, so it must not be said to be.
      setFormError(t("outbox.notKept"));
      return;
    }
    onKept(normalized, student.full_name, key);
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

  const amountHint =
    cap === null
      ? undefined
      : hasPaidBefore
        ? t("pay.amountHintRepeat", { price: formatMoney(price) })
        : t("pay.amountHintFirst", { price: formatMoney(price) });

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5" noValidate>
      <div className="flex items-center gap-3 rounded-2xl border border-line p-3">
        <Avatar name={student.full_name} />
        <div className="min-w-0 flex-1">
          <p className="truncate font-bold">{student.full_name}</p>
          <p className="truncate text-sm text-muted">
            {student.months_overdue > 0
              ? t("pay.owes", { count: student.months_overdue, amount: formatMoney(student.amount_owed) })
              : t("pay.upToDate")}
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

      <MoneyField
        id="payment-amount"
        label={t("payment.fields.amount")}
        value={amount}
        onChange={setAmount}
        hint={amountHint}
        error={errors.amount}
        placeholder="200"
      />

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
      {/* Said before the button, not only after: this one won't reach the server yet. */}
      {offline && <p className="rounded-xl bg-brand-soft p-3 text-sm text-ink">{t("outbox.formOffline")}</p>}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" pending={create.status === "pending"} className="min-h-12 text-lg sm:min-w-48">
          {normalized && !Number.isNaN(Number(normalized)) && Number(normalized) > 0
            ? t("pay.submit", { amount: formatMoney(normalized) })
            : t("pay.submitEmpty")}
        </Button>
      </div>
    </form>
  );
}
