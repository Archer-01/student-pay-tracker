"""The to-do list (decision 0018): what a task is about, ticking, and sending twice."""

from datetime import date
from decimal import Decimal

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models import Task
from app.services.exceptions import InvalidTaskError, StudentNotFoundError, TaskNotFoundError
from app.services.ledger_service import LedgerService
from app.services.payment_service import PaymentService
from app.services.student_service import StudentService
from app.services.task_service import TASK_TEXT_MAX, TaskService

TODAY = date(2026, 11, 28)
KEY = "0b7e2f4c-9d1a-4c3e-8f5b-2a6d7c8e9f01"


def _student(session: Session, name: str) -> int:
    return (
        StudentService(session)
        .enroll(
            first_name=name, phone=None, join_date=date(2026, 9, 5), custom_price=Decimal("300")
        )
        .id
    )


def _count(session: Session) -> int:
    return session.scalar(select(func.count()).select_from(Task)) or 0


def test_a_task_about_no_one_one_or_several_students(db_session: Session) -> None:
    service = TaskService(db_session)
    amina, karim = _student(db_session, "Amina"), _student(db_session, "Karim")
    general = service.create(text="  Appeler le propriétaire  ")
    one = service.create(text="Vérifier le numéro", student_ids=[amina])
    several = service.create(
        text="Vérifier avec le propriétaire", student_ids=[karim, amina, karim]
    )
    assert general.text == "Appeler le propriétaire"  # trimmed
    assert general.students == []
    assert [s.id for s in one.students] == [amina]
    assert sorted(s.id for s in several.students) == sorted([karim, amina])  # each once


def test_an_unknown_student_refuses_the_task(db_session: Session) -> None:
    amina = _student(db_session, "Amina")
    with pytest.raises(StudentNotFoundError):
        TaskService(db_session).create(text="Vérifier", student_ids=[amina, 999])
    assert _count(db_session) == 0


@pytest.mark.parametrize(
    ("text", "code"), [("   ", "task_text_empty"), ("x" * 501, "task_text_too_long")]
)
def test_the_text_is_needed_and_short(db_session: Session, text: str, code: str) -> None:
    with pytest.raises(InvalidTaskError) as exc:
        TaskService(db_session).create(text=text)
    assert exc.value.code == code
    assert TASK_TEXT_MAX == 500


def test_to_do_first_newest_first_then_done_latest_first(db_session: Session) -> None:
    service = TaskService(db_session)
    a = service.create(text="A")
    service.create(text="B")
    c = service.create(text="C")
    d = service.create(text="D")
    service.set_done(a.id, done=True, on=date(2026, 11, 20), today=TODAY)
    service.set_done(c.id, done=True, on=date(2026, 11, 25), today=TODAY)
    assert [t.text for t in service.everything()] == ["D", "B", "C", "A"]
    assert d.done_on is None


def test_ticking_keeps_the_phones_day_and_unticking_clears_it(db_session: Session) -> None:
    service = TaskService(db_session)
    task = service.create(text="Vérifier")
    service.set_done(task.id, done=True, on=date(2026, 11, 26), today=TODAY)
    assert task.done_on == date(2026, 11, 26)
    # Sent twice: nothing more changes.
    service.set_done(task.id, done=True, on=date(2026, 11, 26), today=TODAY)
    assert task.done_on == date(2026, 11, 26)
    service.set_done(task.id, done=False, today=TODAY)
    assert task.done_on is None
    service.set_done(task.id, done=True, today=TODAY)  # no day given: today
    assert task.done_on == TODAY


def test_a_tick_dated_tomorrow_is_accepted_but_not_later(db_session: Session) -> None:
    # The phone's day can be ahead of a server on UTC just after midnight in Morocco.
    service = TaskService(db_session)
    task = service.create(text="Vérifier")
    service.set_done(task.id, done=True, on=date(2026, 11, 29), today=TODAY)
    with pytest.raises(InvalidTaskError) as exc:
        service.set_done(task.id, done=True, on=date(2026, 11, 30), today=TODAY)
    assert exc.value.code == "task_done_in_future"
    with pytest.raises(InvalidTaskError):
        service.create(text="Vérifier", done_on=date(2026, 12, 1), today=TODAY)


def test_a_task_created_offline_can_come_already_ticked(db_session: Session) -> None:
    task = TaskService(db_session).create(text="Vérifier", done_on=date(2026, 11, 27), today=TODAY)
    assert task.done_on == date(2026, 11, 27)


def test_sent_again_with_its_key_returns_the_stored_task(db_session: Session) -> None:
    service = TaskService(db_session)
    first = service.create(text="Vérifier", idempotency_key=KEY)
    # Edited and ticked since; the resend (in other letter case) still returns it, untouched.
    service.update(first.id, text="Vérifier le numéro")
    service.set_done(first.id, done=True, today=TODAY)
    again = service.create(text="Vérifier", idempotency_key=KEY.upper())
    assert again.id == first.id
    assert again.text == "Vérifier le numéro"
    assert _count(db_session) == 1


def test_editing_the_text_and_the_students(db_session: Session) -> None:
    service = TaskService(db_session)
    amina, karim = _student(db_session, "Amina"), _student(db_session, "Karim")
    task = service.create(text="Vérifier", student_ids=[amina])
    service.update(task.id, student_ids=[karim])
    assert [s.id for s in task.students] == [karim]
    assert task.text == "Vérifier"
    service.update(task.id, text=" Appeler ")
    assert task.text == "Appeler"
    assert [s.id for s in task.students] == [karim]
    service.update(task.id, student_ids=[])
    assert task.students == []
    with pytest.raises(InvalidTaskError):
        service.update(task.id, text="")


def test_deleting_and_unknown_tasks(db_session: Session) -> None:
    service = TaskService(db_session)
    amina = _student(db_session, "Amina")
    task = service.create(text="Vérifier", student_ids=[amina])
    service.delete(task.id)
    assert _count(db_session) == 0
    assert StudentService(db_session).get(amina).id == amina  # the student stays
    for call in (
        lambda: service.delete(task.id),
        lambda: service.set_done(task.id, done=True),
        lambda: service.update(task.id, text="x"),
    ):
        with pytest.raises(TaskNotFoundError):
            call()


def test_a_task_changes_no_figure_of_its_students(db_session: Session) -> None:
    service = TaskService(db_session)
    amina = _student(db_session, "Amina")
    PaymentService(db_session).record_payment(
        student_id=amina, cycle_number=1, paid_date=date(2026, 10, 9), amount=Decimal("300")
    )
    ledger = LedgerService(db_session)
    before = ledger.get_ledger(amina, TODAY)
    task = service.create(text="Vérifier", student_ids=[amina])
    service.set_done(task.id, done=True, today=TODAY)
    service.delete(task.id)
    assert ledger.get_ledger(amina, TODAY) == before
