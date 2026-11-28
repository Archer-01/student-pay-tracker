"""Integration tests for PaymentService.record_payment."""

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy.orm import Session

from app.services.exceptions import (
    DuplicatePaymentError,
    InvalidPaymentError,
    PaymentKeyMismatchError,
    PaymentNotFoundError,
    StudentNotFoundError,
)
from app.services.override_service import OverrideService
from app.services.payment_service import PaymentService
from app.services.student_service import StudentService


def _student(db_session: Session, join_date: date = date(2023, 3, 5)) -> int:
    student = StudentService(db_session).enroll(
        first_name="Amina", phone=None, join_date=join_date, custom_price=Decimal("300.00")
    )
    return student.id


def test_record_on_time_payment(db_session: Session) -> None:
    sid = _student(db_session)
    payment = PaymentService(db_session).record_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 5), amount=Decimal("300.00")
    )
    assert payment.expected_due_date == date(2023, 4, 5)
    assert payment.days_late == 0


def test_record_late_payment_freezes_days_late(db_session: Session) -> None:
    sid = _student(db_session)
    payment = PaymentService(db_session).record_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 10), amount=Decimal("300.00")
    )
    assert payment.expected_due_date == date(2023, 4, 5)
    assert payment.days_late == 5


def test_record_early_payment_has_negative_days_late(db_session: Session) -> None:
    sid = _student(db_session)
    payment = PaymentService(db_session).record_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 1), amount=Decimal("300.00")
    )
    assert payment.days_late == -4


def test_record_for_unknown_student_raises(db_session: Session) -> None:
    with pytest.raises(StudentNotFoundError):
        PaymentService(db_session).record_payment(
            student_id=999, cycle_number=0, paid_date=date(2023, 3, 5), amount=Decimal("1")
        )


def test_duplicate_payment_rejected(db_session: Session) -> None:
    sid = _student(db_session)
    svc = PaymentService(db_session)
    svc.record_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 5), amount=Decimal("300.00")
    )
    with pytest.raises(DuplicatePaymentError):
        svc.record_payment(
            student_id=sid, cycle_number=1, paid_date=date(2023, 4, 20), amount=Decimal("300.00")
        )


def test_cycle_for_month_resolves_override_aware(db_session: Session) -> None:
    sid = _student(db_session)
    svc = PaymentService(db_session)
    assert svc.cycle_for_month(sid, 2023, 4) == 1  # join March -> April is cycle 1
    OverrideService(db_session).create_override(
        student_id=sid, new_due_date=date(2023, 7, 20), reason="shift"
    )
    assert svc.cycle_for_month(sid, 2023, 7) == 4


def test_cycle_for_month_unknown_student_raises(db_session: Session) -> None:
    with pytest.raises(StudentNotFoundError):
        PaymentService(db_session).cycle_for_month(999, 2023, 4)


def test_record_payment_is_override_aware(db_session: Session) -> None:
    # Override moves July's due date to the 20th; cycle 4 (July) is judged against Jul 20.
    sid = _student(db_session)
    OverrideService(db_session).create_override(
        student_id=sid, new_due_date=date(2023, 7, 20), reason="agreed to shift to the 20th"
    )
    payment = PaymentService(db_session).record_payment(
        student_id=sid, cycle_number=4, paid_date=date(2023, 7, 25), amount=Decimal("300.00")
    )
    assert payment.expected_due_date == date(2023, 7, 20)
    assert payment.days_late == 5


# --------------------------------------------------------------------------- #
# The amount cap: a payment is never more than the student's monthly price
# --------------------------------------------------------------------------- #


def test_a_payment_above_the_monthly_price_is_rejected(db_session: Session) -> None:
    # The slip this exists for: 250 typed for a student whose agreed price is 200.
    sid = (
        StudentService(db_session)
        .enroll(
            first_name="Aymen", phone=None, join_date=date(2026, 9, 10), custom_price=Decimal("200")
        )
        .id
    )
    with pytest.raises(InvalidPaymentError) as exc:
        PaymentService(db_session).record_payment(
            student_id=sid, cycle_number=1, paid_date=date(2026, 10, 10), amount=Decimal("250")
        )
    assert exc.value.code == "payment_exceeds_price"
    assert exc.value.params == {"amount": Decimal("250.00"), "price": Decimal("200.00")}


def test_paying_exactly_the_price_or_less_is_fine(db_session: Session) -> None:
    # Less is normal: some students pay part of the month and owe the rest.
    sid = _student(db_session)  # price 300
    payments = PaymentService(db_session)
    payments.record_payment(
        student_id=sid, cycle_number=0, paid_date=date(2023, 3, 5), amount=Decimal("300")
    )
    payments.record_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 5), amount=Decimal("200")
    )


def test_a_student_without_a_price_has_no_cap(db_session: Session) -> None:
    # No pack and no agreed price: there is nothing to compare against.
    sid = (
        StudentService(db_session)
        .enroll(first_name="Omar", phone=None, join_date=date(2023, 3, 5))
        .id
    )
    payment = PaymentService(db_session).record_payment(
        student_id=sid, cycle_number=0, paid_date=date(2023, 3, 5), amount=Decimal("450")
    )
    assert payment.amount == Decimal("450")


@pytest.mark.parametrize("amount", [Decimal("0"), Decimal("-50")])
def test_a_payment_must_be_positive(db_session: Session, amount: Decimal) -> None:
    # The API schema already says so; the CLI goes straight to the service.
    sid = _student(db_session)
    with pytest.raises(InvalidPaymentError) as exc:
        PaymentService(db_session).record_payment(
            student_id=sid, cycle_number=0, paid_date=date(2023, 3, 5), amount=amount
        )
    assert exc.value.code == "payment_amount_not_positive"


# --------------------------------------------------------------------------- #
# Corrections
# --------------------------------------------------------------------------- #


def _paid(db_session: Session) -> int:
    """A price-300 student whose April (cycle 1, due Apr 5) was paid 5 days late."""
    sid = _student(db_session)
    PaymentService(db_session).record_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 10), amount=Decimal("300")
    )
    return sid


def test_correcting_the_amount_keeps_the_dates(db_session: Session) -> None:
    sid = _paid(db_session)
    payment = PaymentService(db_session).update_payment(
        student_id=sid, cycle_number=1, amount=Decimal("250")
    )
    assert payment.amount == Decimal("250")
    assert payment.paid_date == date(2023, 4, 10)
    assert payment.days_late == 5


def test_correcting_the_paid_date_re_derives_lateness_from_the_frozen_due_date(
    db_session: Session,
) -> None:
    # An override recorded after the payment moves the live schedule, but the payment's own due
    # date stays frozen: a corrected paid date is measured against what was due *then*.
    sid = _paid(db_session)
    OverrideService(db_session).create_override(
        student_id=sid, new_due_date=date(2023, 5, 20), reason="moved"
    )
    payment = PaymentService(db_session).update_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 7)
    )
    assert payment.expected_due_date == date(2023, 4, 5)
    assert payment.days_late == 2
    assert payment.amount == Decimal("300")


def test_a_correction_obeys_the_same_cap(db_session: Session) -> None:
    sid = _paid(db_session)
    with pytest.raises(InvalidPaymentError) as exc:
        PaymentService(db_session).update_payment(
            student_id=sid, cycle_number=1, amount=Decimal("350")
        )
    assert exc.value.code == "payment_exceeds_price"


def test_correcting_only_the_date_does_not_recheck_an_old_amount(db_session: Session) -> None:
    # Pricing is current, not historical: if the price later drops below what was genuinely
    # paid, fixing that payment's date must not be blocked by an amount nobody is changing.
    sid = _paid(db_session)
    StudentService(db_session).update(sid, custom_price=Decimal("200"))
    payment = PaymentService(db_session).update_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 6)
    )
    assert payment.amount == Decimal("300")


def test_resending_the_same_amount_with_a_new_date_is_not_rechecked(db_session: Session) -> None:
    # A caller that sends every field (the CLI, a script) repeats the amount unchanged: that is
    # not "changing" it, so a later price cut must not block the date fix either.
    sid = _paid(db_session)
    StudentService(db_session).update(sid, custom_price=Decimal("200"))
    payment = PaymentService(db_session).update_payment(
        student_id=sid, cycle_number=1, amount=Decimal("300.00"), paid_date=date(2023, 4, 6)
    )
    assert payment.amount == Decimal("300")
    assert payment.paid_date == date(2023, 4, 6)


def test_correcting_a_missing_payment_errors(db_session: Session) -> None:
    sid = _student(db_session)
    with pytest.raises(PaymentNotFoundError):
        PaymentService(db_session).update_payment(
            student_id=sid, cycle_number=4, amount=Decimal("100")
        )


def test_correcting_for_an_unknown_student_errors(db_session: Session) -> None:
    with pytest.raises(StudentNotFoundError):
        PaymentService(db_session).update_payment(
            student_id=999, cycle_number=0, amount=Decimal("100")
        )


def test_deleting_a_payment_frees_its_cycle(db_session: Session) -> None:
    # The way to move a payment recorded against the wrong month: delete, then record again.
    sid = _paid(db_session)
    payments = PaymentService(db_session)
    payments.delete_payment(student_id=sid, cycle_number=1)
    with pytest.raises(PaymentNotFoundError):
        payments.get_payment(student_id=sid, cycle_number=1)
    payments.record_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 5), amount=Decimal("300")
    )


def test_deleting_a_missing_payment_errors(db_session: Session) -> None:
    sid = _student(db_session)
    with pytest.raises(PaymentNotFoundError):
        PaymentService(db_session).delete_payment(student_id=sid, cycle_number=0)


# --------------------------------------------------------------------------- #
# Rules every caller gets (the API, and anything else that reaches the service)
# --------------------------------------------------------------------------- #


def test_a_payment_cannot_be_dated_in_the_future(db_session: Session) -> None:
    sid = _student(db_session)
    with pytest.raises(InvalidPaymentError) as exc:
        PaymentService(db_session).record_payment(
            student_id=sid,
            cycle_number=1,
            paid_date=date(2023, 4, 12),
            amount=Decimal("300"),
            today=date(2023, 4, 10),
        )
    assert exc.value.code == "payment_date_in_future"


def test_a_payment_dated_tomorrow_on_the_servers_clock_is_accepted(db_session: Session) -> None:
    # Just after midnight in Morocco, a server on UTC is still on the day before.
    sid = _student(db_session)
    payment = PaymentService(db_session).record_payment(
        student_id=sid,
        cycle_number=1,
        paid_date=date(2023, 4, 11),
        amount=Decimal("300"),
        today=date(2023, 4, 10),
    )
    assert payment.paid_date == date(2023, 4, 11)


def test_a_payment_dated_today_is_fine(db_session: Session) -> None:
    sid = _student(db_session)
    payment = PaymentService(db_session).record_payment(
        student_id=sid,
        cycle_number=1,
        paid_date=date(2023, 4, 10),
        amount=Decimal("300"),
        today=date(2023, 4, 10),
    )
    assert payment.days_late == 5


def test_a_correction_cannot_move_the_date_into_the_future(db_session: Session) -> None:
    # Such a date would count as hundreds of days late and inflate drift (decision 0008).
    sid = _paid(db_session)
    with pytest.raises(InvalidPaymentError) as exc:
        PaymentService(db_session).update_payment(
            student_id=sid, cycle_number=1, paid_date=date(2024, 1, 1), today=date(2023, 6, 1)
        )
    assert exc.value.code == "payment_date_in_future"


@pytest.mark.parametrize("amount", ["0.004", "199.999", "250.5001"])
def test_an_amount_has_at_most_two_decimals(db_session: Session, amount: str) -> None:
    # The column keeps two decimals and would round silently: "0.004" stored as a 0.00 payment.
    sid = _student(db_session)
    with pytest.raises(InvalidPaymentError) as exc:
        PaymentService(db_session).record_payment(
            student_id=sid, cycle_number=1, paid_date=date(2023, 4, 10), amount=Decimal(amount)
        )
    assert exc.value.code == "payment_amount_precision"


def test_a_corrected_amount_has_at_most_two_decimals(db_session: Session) -> None:
    sid = _paid(db_session)
    with pytest.raises(InvalidPaymentError) as exc:
        PaymentService(db_session).update_payment(
            student_id=sid, cycle_number=1, amount=Decimal("250.555")
        )
    assert exc.value.code == "payment_amount_precision"


def test_cents_are_fine(db_session: Session) -> None:
    sid = _student(db_session)
    payment = PaymentService(db_session).record_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 10), amount=Decimal("199.50")
    )
    assert payment.amount == Decimal("199.50")


def test_a_free_student_cannot_be_sent_a_payment(db_session: Session) -> None:
    # Decision 0013: their cap is their price, 0. To take money, give them a price first.
    sid = (
        StudentService(db_session)
        .enroll(first_name="Imrane", join_date=date(2023, 3, 5), custom_price=Decimal("0"))
        .id
    )
    with pytest.raises(InvalidPaymentError) as exc:
        PaymentService(db_session).record_payment(
            student_id=sid, cycle_number=0, paid_date=date(2023, 3, 5), amount=Decimal("300")
        )
    assert exc.value.code == "payment_student_free"


def test_a_payment_already_taken_from_a_student_now_free_can_still_be_corrected(
    db_session: Session,
) -> None:
    # Only new money is refused; fixing the date of one taken before stays possible.
    sid = _paid(db_session)
    StudentService(db_session).update(sid, custom_price=Decimal("0"))
    payment = PaymentService(db_session).update_payment(
        student_id=sid, cycle_number=1, paid_date=date(2023, 4, 6)
    )
    assert payment.days_late == 1


# --------------------------------------------------------------------------- #
# Sent again from the phone's queue (decision 0017)
# --------------------------------------------------------------------------- #

KEY = "0b7e2f4c-9d1a-4c3e-8f5b-2a6d7c8e9f01"


def _send(db_session: Session, sid: int, cycle: int = 1, amount: str = "300.00", **kw: object):
    return PaymentService(db_session).record_payment(
        student_id=sid,
        cycle_number=cycle,
        paid_date=date(2023, 4, 10),
        amount=Decimal(amount),
        idempotency_key=KEY,
        **kw,  # type: ignore[arg-type]
    )


def _payment_count(db_session: Session) -> int:
    from sqlalchemy import func, select

    from app.models import Payment

    return db_session.scalar(select(func.count()).select_from(Payment)) or 0


def test_sent_again_returns_the_stored_payment(db_session: Session) -> None:
    sid = _student(db_session)
    first = _send(db_session, sid)
    again = _send(db_session, sid)
    assert again.id == first.id
    assert first.idempotency_key == KEY
    assert _payment_count(db_session) == 1


def test_sent_again_after_the_student_became_free(db_session: Session) -> None:
    # Accepted the first time; the price changed before the answer arrived.
    sid = _student(db_session)
    first = _send(db_session, sid)
    StudentService(db_session).update(sid, custom_price=Decimal("0"))
    assert _send(db_session, sid).id == first.id


def test_sent_again_after_the_price_dropped_below_it(db_session: Session) -> None:
    sid = _student(db_session)
    first = _send(db_session, sid)
    StudentService(db_session).update(sid, custom_price=Decimal("200.00"))
    assert _send(db_session, sid).id == first.id


def test_sent_again_after_a_correction_returns_the_corrected_payment(db_session: Session) -> None:
    sid = _student(db_session)
    first = _send(db_session, sid)
    PaymentService(db_session).update_payment(
        student_id=sid, cycle_number=1, amount=Decimal("250.00")
    )
    again = _send(db_session, sid)
    assert again.id == first.id
    assert again.amount == Decimal("250.00")


def test_sent_again_after_a_delete_records_it_again(db_session: Session) -> None:
    # Known and accepted (decision 0017): a delete forgets the key with the payment.
    sid = _student(db_session)
    _send(db_session, sid)
    PaymentService(db_session).delete_payment(student_id=sid, cycle_number=1)
    _send(db_session, sid)
    assert _payment_count(db_session) == 1


def test_a_key_already_used_for_another_student_is_refused(db_session: Session) -> None:
    sid = _student(db_session)
    other = _student(db_session)
    _send(db_session, sid)
    with pytest.raises(PaymentKeyMismatchError):
        _send(db_session, other)
    assert _payment_count(db_session) == 1


def test_a_key_already_used_for_another_month_is_refused(db_session: Session) -> None:
    # Never answered with October's payment for November: the phone would drop November.
    sid = _student(db_session)
    _send(db_session, sid, cycle=1)
    with pytest.raises(PaymentKeyMismatchError):
        _send(db_session, sid, cycle=2)
    assert _payment_count(db_session) == 1


def test_the_key_matches_in_any_letter_case(db_session: Session) -> None:
    sid = _student(db_session)
    _send(db_session, sid, cycle=1)
    with pytest.raises(PaymentKeyMismatchError):
        PaymentService(db_session).record_payment(
            student_id=sid,
            cycle_number=2,
            paid_date=date(2023, 5, 10),
            amount=Decimal("300"),
            idempotency_key=KEY.upper(),
        )


def test_without_a_key_a_second_payment_for_the_month_is_still_a_duplicate(
    db_session: Session,
) -> None:
    sid = _student(db_session)
    _send(db_session, sid)
    with pytest.raises(DuplicatePaymentError):
        PaymentService(db_session).record_payment(
            student_id=sid, cycle_number=1, paid_date=date(2023, 4, 10), amount=Decimal("300")
        )


def test_another_key_for_a_paid_month_is_still_a_duplicate(db_session: Session) -> None:
    sid = _student(db_session)
    _send(db_session, sid)
    with pytest.raises(DuplicatePaymentError):
        PaymentService(db_session).record_payment(
            student_id=sid,
            cycle_number=1,
            paid_date=date(2023, 4, 10),
            amount=Decimal("300"),
            idempotency_key="11111111-2222-4333-8444-555555555555",
        )


# --------------------------------------------------------------------------- #
# The student it was taken for (numbers reused after a delete, decision 0017)
# --------------------------------------------------------------------------- #


def test_a_payment_for_a_deleted_students_number_is_refused(db_session: Session) -> None:
    from datetime import datetime

    from app.services.exceptions import PaymentStudentChangedError

    students = StudentService(db_session)
    taken_for = students.enroll(
        first_name="Doublon", phone=None, join_date=date(2023, 3, 5), custom_price=Decimal("300")
    )
    taken_for.created_at = datetime(2023, 3, 5, 9, 0)
    db_session.commit()
    created_at, number = taken_for.created_at, taken_for.id
    students.delete(number)
    newcomer = students.enroll(
        first_name="Yasmine", phone=None, join_date=date(2023, 3, 5), custom_price=Decimal("300")
    )
    newcomer.created_at = datetime(2023, 4, 1, 9, 0)
    db_session.commit()
    assert newcomer.id == number  # SQLite gave the number again

    with pytest.raises(PaymentStudentChangedError):
        _send(db_session, number, student_created_at=created_at)
    assert _payment_count(db_session) == 0
    # The same student it was taken for: recorded; no time given (older phones): unchecked.
    _send(db_session, number, student_created_at=newcomer.created_at)
    assert _payment_count(db_session) == 1


def test_the_key_is_still_checked_first(db_session: Session) -> None:
    from datetime import datetime

    sid = _student(db_session)
    first = _send(db_session, sid)
    # A resend whose student time no longer matches still returns the stored payment.
    assert _send(db_session, sid, student_created_at=datetime(2000, 1, 1)).id == first.id


def test_a_resend_is_never_refused_for_its_student_before_its_key_is_seen(
    db_session: Session,
) -> None:
    from datetime import datetime

    sid = _student(db_session)
    _send(db_session, sid)
    # The route checks the student before resolving the month: a payment already stored passes.
    PaymentService(db_session).check_same_student(
        sid, student_created_at=datetime(2000, 1, 1), idempotency_key=KEY
    )
