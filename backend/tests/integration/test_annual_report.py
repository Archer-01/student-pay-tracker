"""Annual revenue: how much came in, month by month, across a school year (decision 0022):
September of one year to August of the next, the year the teacher thinks in."""

from datetime import date
from decimal import Decimal

from sqlalchemy.orm import Session

from app.services.payment_service import PaymentService
from app.services.reports_service import ReportsService
from app.services.student_service import StudentService


def _student(session: Session, name: str = "Amina", join: date = date(2023, 9, 5)):
    return StudentService(session).enroll(
        first_name=name, join_date=join, custom_price=Decimal("300")
    )


def test_a_school_year_always_has_twelve_months_september_first(db_session: Session) -> None:
    """Every month is present even with no payments, so a chart has no gaps; in school order."""
    report = ReportsService(db_session).annual_report(2023)
    assert report.school_year == 2023
    assert [(row.year, row.month) for row in report.months] == [
        (2023, 9), (2023, 10), (2023, 11), (2023, 12),
        (2024, 1), (2024, 2), (2024, 3), (2024, 4), (2024, 5), (2024, 6), (2024, 7), (2024, 8),
    ]  # fmt: skip
    assert report.total_collected == Decimal("0")
    assert all(row.collected == Decimal("0") for row in report.months)


def test_collected_lands_in_the_month_it_was_paid(db_session: Session) -> None:
    student = _student(db_session)
    payments = PaymentService(db_session)
    payments.record_payment(
        student_id=student.id, cycle_number=0, paid_date=date(2023, 9, 5), amount=Decimal("300")
    )
    payments.record_payment(
        student_id=student.id, cycle_number=1, paid_date=date(2023, 11, 20), amount=Decimal("250")
    )
    report = ReportsService(db_session).annual_report(2023)
    by_month = {(row.year, row.month): row for row in report.months}
    assert by_month[(2023, 9)].collected == Decimal("300")
    assert by_month[(2023, 10)].collected == Decimal("0")
    assert by_month[(2023, 11)].collected == Decimal("250")


def test_total_is_the_sum_of_the_months(db_session: Session) -> None:
    """Holds by construction, so the headline can never disagree with the breakdown."""
    student = _student(db_session)
    payments = PaymentService(db_session)
    for cycle, day in ((0, date(2023, 9, 5)), (1, date(2023, 10, 5)), (2, date(2024, 2, 5))):
        payments.record_payment(
            student_id=student.id, cycle_number=cycle, paid_date=day, amount=Decimal("300")
        )
    report = ReportsService(db_session).annual_report(2023)
    assert report.total_collected == sum(row.collected for row in report.months)
    assert report.total_collected == Decimal("900")


def test_payments_are_counted_per_month(db_session: Session) -> None:
    student = _student(db_session)
    payments = PaymentService(db_session)
    payments.record_payment(
        student_id=student.id, cycle_number=0, paid_date=date(2023, 9, 3), amount=Decimal("300")
    )
    payments.record_payment(
        student_id=student.id, cycle_number=1, paid_date=date(2023, 9, 28), amount=Decimal("300")
    )
    report = ReportsService(db_session).annual_report(2023)
    by_month = {(row.year, row.month): row for row in report.months}
    assert (by_month[(2023, 9)].payments_count, by_month[(2023, 9)].collected) == (
        2,
        Decimal("600"),
    )
    assert by_month[(2023, 10)].payments_count == 0
    assert report.payments_count == 2


def test_the_school_year_turns_on_the_first_of_september(db_session: Session) -> None:
    """31 August closes one school year and 1 September opens the next: the obvious place to be
    off by one. January stays in the school year that began the September before."""
    student = _student(db_session, join=date(2024, 6, 1))
    payments = PaymentService(db_session)
    for cycle, day in ((0, date(2024, 6, 1)), (1, date(2024, 8, 31)), (2, date(2024, 9, 1))):
        payments.record_payment(
            student_id=student.id, cycle_number=cycle, paid_date=day, amount=Decimal("300")
        )
    reports = ReportsService(db_session)
    assert reports.annual_report(2023).total_collected == Decimal("600")  # June and 31 August
    assert reports.annual_report(2024).total_collected == Decimal("300")  # 1 September
    last = reports.annual_report(2023).months[-1]
    assert (last.year, last.month, last.collected) == (2024, 8, Decimal("300"))
