"""tasks

Adds the teacher's to-do list (decision 0018): ``task`` (a text, the day it was done, and the
key a phone sends with a task created offline) and ``task_student``, which students a task is
about (none, one or several). New tables only: nothing existing changes.

The downgrade drops both tables, and every task with them: it is lossy.

Revision ID: 0014
Revises: 0013
Create Date: 2026-11-28 16:58:16.413808

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0014'
down_revision: Union[str, Sequence[str], None] = '0013'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table('task',
    sa.Column('id', sa.Integer(), nullable=False),
    sa.Column('text', sa.String(), nullable=False),
    sa.Column('done_on', sa.Date(), nullable=True),
    sa.Column('created_at', sa.DateTime(), server_default=sa.text('(CURRENT_TIMESTAMP)'), nullable=False),
    sa.Column('idempotency_key', sa.String(length=36), nullable=True),
    sa.CheckConstraint('length(trim(text)) > 0', name='ck_task_text_nonempty'),
    sa.PrimaryKeyConstraint('id'),
    # AUTOINCREMENT: a deleted task's id is never given to another, so a tick queued offline
    # for it is refused rather than landing on a new task.
    sqlite_autoincrement=True,
    )
    with op.batch_alter_table('task', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_task_idempotency_key'), ['idempotency_key'], unique=True)

    op.create_table('task_student',
    sa.Column('task_id', sa.Integer(), nullable=False),
    sa.Column('student_id', sa.Integer(), nullable=False),
    sa.ForeignKeyConstraint(['student_id'], ['student.id'], ondelete='CASCADE'),
    sa.ForeignKeyConstraint(['task_id'], ['task.id'], ondelete='CASCADE'),
    sa.PrimaryKeyConstraint('task_id', 'student_id')
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table('task_student')
    with op.batch_alter_table('task', schema=None) as batch_op:
        batch_op.drop_index(batch_op.f('ix_task_idempotency_key'))

    op.drop_table('task')
