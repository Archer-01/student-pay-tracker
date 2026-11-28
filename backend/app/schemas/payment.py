"""Request/response schemas for payments."""

from datetime import date, datetime
from decimal import Decimal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.money import Money
from app.services.payment_service import latest_paid_date


class PaymentCreate(BaseModel):
    paid_date: date
    amount: Money = Field(gt=0)  # a recorded payment is real money
    cycle_number: int | None = Field(default=None, ge=0)
    for_month: str | None = Field(default=None, description="Which month it settles, YYYY-MM")
    idempotency_key: UUID | None = Field(
        default=None,
        description=(
            "Chosen by the phone for a payment recorded offline. Sent again with the same key, "
            "for the same student and month, it returns the stored payment (decision 0017)."
        ),
    )
    student_created_at: datetime | None = Field(
        default=None,
        description="When the student the phone took it for was created; refused (409) when this "
        "student was created at another time (the number reused after a delete).",
    )
    account_id: int | None = Field(
        default=None,
        description=(
            "The user who took a payment kept on the phone. Refused (409) when another user is "
            "signed in, so it never lands in another teacher's file (decision 0017)."
        ),
    )

    @field_validator("paid_date")
    @classmethod
    def _not_in_future(cls, value: date) -> date:
        # The teacher's day, a day ahead of a server on UTC just after midnight in Morocco.
        if value > latest_paid_date():
            raise ValueError("paid_date must not be in the future")
        return value

    @field_validator("for_month")
    @classmethod
    def _valid_month(cls, value: str | None) -> str | None:
        if value is None:
            return None
        parts = value.split("-")
        try:
            if len(parts) != 2:
                raise ValueError
            date(int(parts[0]), int(parts[1]), 1)
        except ValueError as exc:
            raise ValueError("for_month must be YYYY-MM") from exc
        return value

    @model_validator(mode="after")
    def _exactly_one_selector(self) -> "PaymentCreate":
        if (self.cycle_number is None) == (self.for_month is None):
            raise ValueError("provide exactly one of cycle_number or for_month")
        return self


class PaymentUpdate(BaseModel):
    """Correct a recorded payment's amount and/or paid date — a typo, not a recomputation.

    The month it settles is not here on purpose: moving a payment to another month is delete +
    record. ``extra="forbid"`` makes an attempt to send ``cycle_number`` a 422, not a no-op.
    """

    model_config = ConfigDict(extra="forbid")

    amount: Money | None = Field(default=None, gt=0)
    paid_date: date | None = None

    @field_validator("paid_date")
    @classmethod
    def _not_in_future(cls, value: date | None) -> date | None:
        if value is not None and value > latest_paid_date():
            raise ValueError("paid_date must not be in the future")
        return value

    @model_validator(mode="after")
    def _something_to_change(self) -> "PaymentUpdate":
        if self.amount is None and self.paid_date is None:
            raise ValueError("provide amount and/or paid_date")
        return self


class PaymentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    student_id: int
    cycle_number: int
    paid_date: date
    expected_due_date: date
    days_late: int
    amount: Decimal
    created_at: datetime
