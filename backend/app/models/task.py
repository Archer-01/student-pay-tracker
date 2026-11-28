"""The ``Task`` model: something the teacher has to do (decision 0018).

« Vérifier le paiement avec le propriétaire », « Demander le bon numéro »: a short text, done or
not, about no student, one, or several (``task_student``). Purely a reminder: a task never
touches payments, drift, prices or groups, and never appears on a PDF.

``idempotency_key`` is the UUID a phone sends with a task created offline, so a task sent twice
(the first answer was lost) is created once (as for payments, decision 0017).
"""

from datetime import date, datetime
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, Column, ForeignKey, String, Table, func
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.db import Base

if TYPE_CHECKING:
    from app.models.student import Student

# Which students a task is about. Plain Table: it carries no data of its own. The link rows go
# with their task, and with their student (the admin CLI can delete one; the task then stays,
# about no one).
task_student = Table(
    "task_student",
    Base.metadata,
    Column("task_id", ForeignKey("task.id", ondelete="CASCADE"), primary_key=True),
    Column("student_id", ForeignKey("student.id", ondelete="CASCADE"), primary_key=True),
)


class Task(Base):
    __tablename__ = "task"
    __table_args__ = (
        CheckConstraint("length(trim(text)) > 0", name="ck_task_text_nonempty"),
        # Never reuse a deleted task's id: a tick queued offline for a task deleted meanwhile
        # must be a 404, not a tick on whichever task took its number.
        {"sqlite_autoincrement": True},
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    text: Mapped[str] = mapped_column(nullable=False)
    # The day it was ticked, on the teacher's phone; None while it is still to do.
    done_on: Mapped[date | None] = mapped_column(nullable=True)
    created_at: Mapped[datetime] = mapped_column(nullable=False, server_default=func.now())
    idempotency_key: Mapped[str | None] = mapped_column(
        String(36), unique=True, index=True, nullable=True
    )

    students: Mapped[list["Student"]] = relationship(secondary=task_student)
