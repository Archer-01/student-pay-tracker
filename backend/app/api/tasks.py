"""The to-do list (decision 0018): one list for every screen, which the phone filters."""

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_session
from app.models import Task, User
from app.schemas.task import TaskCreate, TaskDone, TaskOut, TaskStudentOut, TaskUpdate
from app.services.exceptions import TaskForAnotherAccountError
from app.services.task_service import TaskService

router = APIRouter(prefix="/tasks", tags=["tasks"])


def _out(task: Task) -> TaskOut:
    students = sorted(task.students, key=lambda s: s.full_name)
    return TaskOut(
        id=task.id,
        text=task.text,
        done_on=task.done_on,
        created_at=task.created_at,
        students=[TaskStudentOut(id=s.id, full_name=s.full_name) for s in students],
    )


def _same_account(account_id: int | None, user: User) -> None:
    # Checked before anything is read: a task kept on a phone for another account would
    # otherwise land in this teacher's file (as for payments, decision 0017).
    if account_id is not None and account_id != user.id:
        raise TaskForAnotherAccountError()


@router.get("", response_model=list[TaskOut])
async def list_tasks(db: Session = Depends(get_db)) -> list[TaskOut]:
    """Every task, those to do first (newest first), then those done (latest first)."""
    return [_out(t) for t in TaskService(db).everything()]


@router.post("", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(
    payload: TaskCreate,
    db: Session = Depends(get_db),
    user: User = Depends(require_session),
) -> TaskOut:
    _same_account(payload.account_id, user)
    task = TaskService(db).create(
        text=payload.text,
        student_ids=payload.student_ids,
        done_on=payload.done_on,
        idempotency_key=None if payload.idempotency_key is None else str(payload.idempotency_key),
    )
    return _out(task)


@router.patch("/{task_id}", response_model=TaskOut)
async def update_task(task_id: int, payload: TaskUpdate, db: Session = Depends(get_db)) -> TaskOut:
    return _out(TaskService(db).update(task_id, **payload.model_dump(exclude_unset=True)))


@router.put("/{task_id}/done", response_model=TaskOut)
async def set_task_done(
    task_id: int,
    payload: TaskDone,
    db: Session = Depends(get_db),
    user: User = Depends(require_session),
) -> TaskOut:
    """Tick or untick. Sending it twice changes nothing more; the last change wins."""
    _same_account(payload.account_id, user)
    return _out(TaskService(db).set_done(task_id, done=payload.done, on=payload.on))


@router.delete("/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_task(task_id: int, db: Session = Depends(get_db)) -> Response:
    TaskService(db).delete(task_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
