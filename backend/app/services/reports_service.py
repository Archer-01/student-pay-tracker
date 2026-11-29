"""Report aggregation for the teacher: one month in detail, or a year at a glance.

Data only — no formatting (rendering lives in the API layer). Totals are the sums of the rows they
head, so "total == sum of rows" holds by construction rather than by agreement.
"""

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy.orm import Session

from app.models import StudentStatus
from app.repos import PaymentRepo, StudentRepo
from app.services.ledger_service import LedgerService
from app.services.pricing_service import PriceStatus, PricingService
from app.services.schedule import add_months
from app.services.school_share import ShareSplit, split, split_months
from app.services.school_year import months_of


@dataclass(frozen=True)
class MonthlyReportRow:
    student_id: int
    name: str
    status: StudentStatus
    fee: Decimal
    collected: Decimal
    cumulative_drift: int
    # Everything the student owes at the month's end (not only that month's fee), and how many
    # months that is: the screen colours it by the count, like everywhere else.
    outstanding: Decimal
    months_overdue: int
    # Free on purpose or not priced yet: the PDF says which (decision 0011). Not in the API.
    price_status: PriceStatus


@dataclass(frozen=True)
class AnnualMonth:
    """One month of a school year, present even when nothing came in."""

    year: int
    month: int
    collected: Decimal
    payments_count: int
    share: ShareSplit


@dataclass(frozen=True)
class AnnualReport:
    """A school year, September of `school_year` to August of the next (decision 0022)."""

    school_year: int
    months: list[AnnualMonth]
    total_collected: Decimal
    payments_count: int
    share: ShareSplit


@dataclass(frozen=True)
class MonthlyReport:
    year: int
    month: int
    as_of: date
    total_collected: Decimal
    total_outstanding: Decimal
    rows: list[MonthlyReportRow]
    share: ShareSplit


class ReportsService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.students = StudentRepo(session)
        self.payments = PaymentRepo(session)
        self.ledger = LedgerService(session)
        self.pricing = PricingService(session)

    def monthly_report(
        self, year: int, month: int, *, share_percent: Decimal = Decimal("0")
    ) -> MonthlyReport:
        """The month's money, per student. ``share_percent`` is the school's cut (see
        ``school_share``); the caller passes the configured value, the default keeps it all."""
        month_start = date(year, month, 1)
        next_month_start = add_months(month_start, 1)
        as_of = next_month_start - timedelta(days=1)  # last day of the month

        collected_by_student: dict[int, Decimal] = {}
        for payment in self.payments.list_paid_between(month_start, next_month_start):
            collected_by_student[payment.student_id] = (
                collected_by_student.get(payment.student_id, Decimal("0")) + payment.amount
            )

        # Current students, plus anyone who has since left but paid this month: money that came
        # in stays counted in the month it came in, whatever happened to the student afterwards.
        listed = [
            student
            for student in self.students.list()
            if student.status is StudentStatus.ACTIVE or student.id in collected_by_student
        ]
        rows: list[MonthlyReportRow] = []
        for student in listed:
            entries = self.ledger.get_ledger(student.id, as_of)
            drift = entries[-1].cumulative_drift if entries else 0
            unpaid_due = self.ledger.unpaid_due_dates(student, entries)
            rows.append(
                MonthlyReportRow(
                    student_id=student.id,
                    name=student.full_name,
                    status=student.status,
                    fee=self.pricing.price_of(student),
                    collected=collected_by_student.get(student.id, Decimal("0")),
                    cumulative_drift=drift,
                    outstanding=self.pricing.amount_for_cycles(student, unpaid_due),
                    months_overdue=len(unpaid_due),
                    price_status=self.pricing.price_status(student),
                )
            )

        total_collected = sum(collected_by_student.values(), Decimal("0"))
        return MonthlyReport(
            year=year,
            month=month,
            as_of=as_of,
            # Every payment received in the month: the same count Accueil and the year make.
            total_collected=total_collected,
            total_outstanding=sum((row.outstanding for row in rows), Decimal("0")),
            rows=rows,
            share=split(total_collected, share_percent),
        )

    def annual_report(
        self, school_year: int, *, share_percent: Decimal = Decimal("0")
    ) -> AnnualReport:
        """What came in over a school year, month by month, September to August (decision 0022):
        the year the teacher thinks in, as Bilan › Mois and the student page show it.

        Every month is returned, in school order, including empty ones, so callers can chart or
        tabulate a year without filling gaps themselves. Counts money by the date it was *paid*,
        not the cycle it settled: this answers "how much did I take this year", not "what was
        owed for it".
        """
        # The same months, in the same order, as the student PDF's tiles (`school_year`).
        firsts = months_of(school_year)
        order = [(first.year, first.month) for first in firsts]
        position = {ym: index for index, ym in enumerate(order)}
        collected = [Decimal("0")] * 12
        counts = [0] * 12
        start, next_start = firsts[0], months_of(school_year + 1)[0]
        for payment in self.payments.list_paid_between(start, next_start):
            index = position[(payment.paid_date.year, payment.paid_date.month)]
            collected[index] += payment.amount
            counts[index] += 1

        # Split month by month: the year's share is the sum of the months' (see school_share).
        shares, year_share = split_months(collected, share_percent)
        months = [
            AnnualMonth(
                year=year,
                month=month,
                collected=collected[index],
                payments_count=counts[index],
                share=shares[index],
            )
            for index, (year, month) in enumerate(order)
        ]
        return AnnualReport(
            school_year=school_year,
            months=months,
            total_collected=sum(collected, Decimal("0")),
            payments_count=sum(counts),
            share=year_share,
        )
