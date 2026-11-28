"""Thin CRUD access for :class:`Task`. No business logic."""

from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.models import Task

Tasks = list[Task]


class TaskRepo:
    def __init__(self, session: Session) -> None:
        self.session = session

    def get(self, task_id: int) -> Task | None:
        return self.session.get(Task, task_id)

    def get_by_idempotency_key(self, key: str) -> Task | None:
        stmt = select(Task).where(Task.idempotency_key == key)
        return self.session.scalars(stmt).one_or_none()

    def everything(self) -> Tasks:
        # Students in one extra query rather than one per task.
        stmt = select(Task).options(selectinload(Task.students))
        return list(self.session.scalars(stmt))

    def create(self, task: Task) -> Task:
        self.session.add(task)
        self.session.flush()
        return task

    def delete(self, task: Task) -> None:
        self.session.delete(task)
        self.session.flush()
