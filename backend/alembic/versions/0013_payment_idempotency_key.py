"""payment idempotency key

Adds ``payment.idempotency_key``: the UUID a phone sends with a payment recorded offline, so
sending it again (the first answer was lost) returns the stored payment instead of a duplicate
refusal (decision 0017). Older payments have none; SQLite lets several NULLs share a unique index.

SQLite can't add a column with a UNIQUE constraint, hence a column then a unique index. The
downgrade drops both with a plain ``DROP COLUMN`` (SQLite 3.35+), not a batch rebuild of
``payment``, which keeps its foreign key rule inline. It loses only the keys: a payment still
waiting on a phone would then be refused as a duplicate month when sent again, not recorded twice.

Revision ID: 0013
Revises: 0012
Create Date: 2026-11-28 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision: str = '0013'
down_revision: Union[str, Sequence[str], None] = '0012'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    """Upgrade schema."""
    op.add_column('payment', sa.Column('idempotency_key', sa.String(length=36), nullable=True))
    op.create_index('ix_payment_idempotency_key', 'payment', ['idempotency_key'], unique=True)


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index('ix_payment_idempotency_key', table_name='payment')
    op.drop_column('payment', 'idempotency_key')
