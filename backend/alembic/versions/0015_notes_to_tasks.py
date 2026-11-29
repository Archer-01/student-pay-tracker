"""notes to tasks

Turns every student's note into a task about that student, then drops ``student.note``
(decision 0023). The teacher's eight notes were all things to do (« Demander son numéro »,
« Vérifier la date d'entrée »), which is what tasks are for (decision 0018).

- Each non-blank note becomes one task, its text exactly as written (trimmed), not done, linked
  to its student through ``task_student``, dated now (UTC, like every ``created_at``).
- A student without a note gets nothing; payments, drift and every other table are untouched.
- ``student.note`` is dropped with a plain ``DROP COLUMN`` (SQLite 3.35+), not a batch rebuild of
  ``student``, which would lose the inline ``ON DELETE`` rules of its ``class_id`` and ``pack_id``
  (see 0012).

The downgrade is lossy: it brings back an empty ``note`` column, and leaves the tasks as they are
(by then they may have been edited, ticked or deleted, so they can't be turned back into notes).
A copy of the notes as they were is kept outside the repo (``backend/local-prod/``, gitignored).

Revision ID: 0015
Revises: 0014
Create Date: 2026-11-29 17:00:00.000000

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0015'
down_revision: Union[str, Sequence[str], None] = '0014'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

# The task text's limit (backend `TASK_TEXT_MAX`); a note's was the same 500.
TASK_TEXT_MAX = 500


def upgrade() -> None:
    """Upgrade schema."""
    conn = op.get_bind()
    notes = conn.execute(
        sa.text("SELECT id, note FROM student WHERE note IS NOT NULL ORDER BY id")
    ).fetchall()
    for student_id, raw in notes:
        # Python's strip, as TaskService cleans a task (SQLite's trim() only removes spaces).
        note = raw.strip()[:TASK_TEXT_MAX].strip()
        if not note:
            continue
        # A run that failed after these inserts (at the drop) is retried on the next start,
        # with its inserts committed (env.py commits in `finally`): never a second copy.
        already = conn.execute(
            sa.text(
                "SELECT 1 FROM task JOIN task_student ON task_student.task_id = task.id"
                " WHERE task_student.student_id = :student AND task.text = :text"
            ),
            {"student": student_id, "text": note},
        ).first()
        if already:
            continue
        task_id = conn.execute(
            sa.text("INSERT INTO task (text, created_at) VALUES (:text, CURRENT_TIMESTAMP)"),
            {"text": note},
        ).lastrowid
        conn.execute(
            sa.text("INSERT INTO task_student (task_id, student_id) VALUES (:task, :student)"),
            {"task": task_id, "student": student_id},
        )
    op.drop_column('student', 'note')


def downgrade() -> None:
    """Downgrade schema: an empty note column again; the tasks stay (lossy, see above)."""
    op.add_column('student', sa.Column('note', sa.Text(), nullable=True))
