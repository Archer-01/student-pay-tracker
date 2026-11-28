"""The teacher's to-do list (decision 0018).

A task is a reminder: a short text, done or not, about no student, one or several. Nothing here
reads or writes payments, drift, prices or groups.

Tasks can be created and ticked on the phone without a connection and sent later, so:

- a task created with an ``idempotency_key`` already stored is the same task sent again: the
  stored one comes back, whatever changed since;
- ticking says "done on this day" or "not done", so sending it twice changes nothing more. The
  last change to reach the server wins (accepted with the developer);
- a task created offline can carry its tick (``done_on``), since it has no id to tick yet.
"""

from collections.abc import Sequence
from datetime import date, timedelta
from typing import Final
from uuid import UUID

from sqlalchemy.orm import Session

from app.models import Student, Task
from app.repos import StudentRepo, TaskRepo
from app.services.exceptions import InvalidTaskError, StudentNotFoundError, TaskNotFoundError

TASK_TEXT_MAX: Final = 500

Tasks = list[Task]


class _Unset:
    """Sentinel distinguishing "field omitted" from a value."""


_UNSET: Final = _Unset()


def _clean_text(text: str) -> str:
    cleaned = text.strip()
    if not cleaned:
        raise InvalidTaskError("task_text_empty")
    if len(cleaned) > TASK_TEXT_MAX:
        raise InvalidTaskError("task_text_too_long", maximum=TASK_TEXT_MAX)
    return cleaned


def _check_done_on(done_on: date, today: date | None) -> None:
    """Not after tomorrow: the date is the phone's, and a tick just after midnight in Morocco can
    reach a server on UTC that is still on the day before. A to-do list doesn't need more."""
    if done_on > (today or date.today()) + timedelta(days=1):
        raise InvalidTaskError("task_done_in_future", done_on=done_on)


class TaskService:
    def __init__(self, session: Session) -> None:
        self.session = session
        self.tasks = TaskRepo(session)
        self.students = StudentRepo(session)

    def everything(self) -> Tasks:
        """Every task: those to do first, newest first, then those done, latest done first.

        One list for every screen (the tab, a student's page, Accueil's count), so the phone keeps
        one stored copy and filters it, offline too.
        """
        tasks = self.tasks.everything()
        to_do = sorted((t for t in tasks if t.done_on is None), key=lambda t: t.id, reverse=True)
        done = sorted(
            (t for t in tasks if t.done_on is not None),
            key=lambda t: (t.done_on, t.id),
            reverse=True,
        )
        return [*to_do, *done]

    def get(self, task_id: int) -> Task:
        task = self.tasks.get(task_id)
        if task is None:
            raise TaskNotFoundError(task_id)
        return task

    def _require_students(self, student_ids: Sequence[int]) -> list[Student]:
        """Every student, each once, in the order given; a 404 before anything changes."""
        students = []
        for student_id in dict.fromkeys(student_ids):
            student = self.students.get(student_id)
            if student is None:
                raise StudentNotFoundError(student_id)
            students.append(student)
        return students

    def create(
        self,
        *,
        text: str,
        student_ids: Sequence[int] = (),
        done_on: date | None = None,
        idempotency_key: str | None = None,
        today: date | None = None,
    ) -> Task:
        if idempotency_key is not None:
            idempotency_key = str(UUID(idempotency_key))
            # Before every other rule: the first sending was accepted, and the task may have been
            # edited, ticked or its students changed since. Deleted since, it is created again;
            # the phone only resends what it never heard back about.
            sent_before = self.tasks.get_by_idempotency_key(idempotency_key)
            if sent_before is not None:
                return sent_before
        cleaned = _clean_text(text)
        if done_on is not None:
            _check_done_on(done_on, today)
        students = self._require_students(student_ids)
        task = Task(
            text=cleaned, done_on=done_on, idempotency_key=idempotency_key, students=students
        )
        self.tasks.create(task)
        self.session.commit()
        return task

    def set_done(
        self, task_id: int, *, done: bool, on: date | None = None, today: date | None = None
    ) -> Task:
        """Tick (on ``on``, the phone's day, else today) or untick. Last change wins."""
        task = self.get(task_id)
        if done:
            done_on = on or today or date.today()
            _check_done_on(done_on, today)
            task.done_on = done_on
        else:
            task.done_on = None
        self.session.commit()
        return task

    def update(
        self,
        task_id: int,
        *,
        text: str | _Unset = _UNSET,
        student_ids: Sequence[int] | _Unset = _UNSET,
    ) -> Task:
        """Change the text and/or which students it is about (online only)."""
        task = self.get(task_id)
        new_text = task.text if isinstance(text, _Unset) else _clean_text(text)
        new_students = (
            task.students
            if isinstance(student_ids, _Unset)
            else self._require_students(student_ids)
        )
        task.text = new_text
        task.students = new_students
        self.session.commit()
        return task

    def delete(self, task_id: int) -> None:
        self.tasks.delete(self.get(task_id))
        self.session.commit()
