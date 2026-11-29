"""Response schemas for student endpoints (Pydantic v2, separate from the ORM)."""

from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.models import StudentStatus
from app.schemas.money import Money
from app.schemas.pack import PackBriefOut
from app.schemas.school_class import ClassBriefOut
from app.services.pricing_service import PriceStatus


class StudentCreate(BaseModel):
    first_name: str = Field(min_length=1)
    # Optional: some students have no surname on record (a compound given name, say).
    last_name: str | None = None
    phone: str | None = None
    is_repeating: bool = False
    join_date: date
    status: StudentStatus = StudentStatus.ACTIVE
    class_id: int | None = None
    # The pack they're on. Optional: a student can be enrolled before being priced, and simply
    # isn't billed until they have one.
    pack_id: int | None = None
    # Set only when this student doesn't pay the pack price; `price_note` records why.
    custom_price: Money | None = Field(default=None, ge=0)
    price_note: str | None = None

    @field_validator("first_name")
    @classmethod
    def _first_name_not_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("first_name must not be blank")
        return value


class StudentUpdate(BaseModel):
    # extra="forbid": a typo in a field name is a 422, never silently ignored.
    model_config = ConfigDict(extra="forbid")

    first_name: str | None = Field(default=None, min_length=1)
    last_name: str | None = None
    phone: str | None = None
    is_repeating: bool | None = None
    status: StudentStatus | None = None
    # Explicit null clears the field; omitting the key leaves it unchanged (see the router).
    class_id: int | None = None
    pack_id: int | None = None
    custom_price: Money | None = Field(default=None, ge=0)
    price_note: str | None = None
    # A correction of a mistyped join date, refused (409) once anything recorded depends on it
    # (decision 0015). The same date as now is no change. Never null: every student has one.
    join_date: date | None = None

    @model_validator(mode="before")
    @classmethod
    def _drop_legacy_note(cls, data: object) -> object:
        """The note became a task (decision 0023). An installed app not yet reloaded may still
        send it. Empty (its edit form sends null when nothing was typed): dropped, so the save
        goes through. Typed: refused for the whole request (`loc` body, so the old form shows its
        own message), never a 200 that silently loses the text."""
        if not (isinstance(data, dict) and "note" in data):
            return data
        note = data["note"]
        if note is not None and (not isinstance(note, str) or note.strip()):
            raise ValueError("notes became tasks (decision 0023): reload the app")
        return {key: value for key, value in data.items() if key != "note"}

    @field_validator("join_date")
    @classmethod
    def _join_date(cls, value: date | None) -> date:
        if value is None:
            raise ValueError("join_date can be corrected, not removed")
        return value


class StudentOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    first_name: str
    last_name: str | None
    # Assembled by the model so every surface renders a name identically.
    full_name: str
    phone: str | None
    is_repeating: bool
    join_date: date
    status: StudentStatus
    class_id: int | None
    school_class: ClassBriefOut | None
    pack_id: int | None
    pack: PackBriefOut | None
    custom_price: Decimal | None
    price_note: str | None
    created_at: datetime


class StudentListItemOut(StudentOut):
    cumulative_drift: int
    months_overdue: int
    # What they owe, in money.
    amount_owed: Decimal
    # Average days late over their last six payments; None before their first one is due.
    average_days_late: int | None
    # The effective price: `custom_price` if set, else the pack's, else zero.
    monthly_price: Decimal
    # "free" when a price of 0 was set on purpose, "unset" when none was set (decision 0011).
    price_status: PriceStatus


class StudentDetailOut(StudentOut):
    cumulative_drift: int
    months_overdue: int
    amount_owed: Decimal
    monthly_price: Decimal
    price_status: PriceStatus
    next_expected_date: date
    payments_count: int
    total_paid: Decimal
    first_payment_date: date | None
    # Average days late over their last six payments; None before their first one is due.
    average_days_late: int | None
    as_of: date
