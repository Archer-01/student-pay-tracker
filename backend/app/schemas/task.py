"""Request/response schemas for the to-do list (decision 0018)."""

from datetime import date, datetime
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator


class TaskCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str
    student_ids: list[int] = Field(default_factory=list, max_length=200)
    # Created already ticked: a task created and ticked on the phone, then sent together.
    done_on: date | None = None
    idempotency_key: UUID | None = Field(
        default=None,
        description="Chosen by the phone for a task created offline; sent again, it returns the "
        "stored task.",
    )
    account_id: int | None = Field(
        default=None,
        description="The user who created it on the phone; refused (409) when another is "
        "signed in.",
    )


class TaskUpdate(BaseModel):
    """Change the text and/or the students. Online only, so no key or account."""

    model_config = ConfigDict(extra="forbid")

    text: str | None = None
    student_ids: list[int] | None = Field(default=None, max_length=200)

    @model_validator(mode="after")
    def _something_to_change(self) -> "TaskUpdate":
        if self.text is None and self.student_ids is None:
            raise ValueError("provide text and/or student_ids")
        # Omitted means unchanged; an explicit null means nothing (no students is []).
        for field in ("text", "student_ids"):
            if field in self.model_fields_set and getattr(self, field) is None:
                raise ValueError(f"{field} can't be null")
        return self


class TaskDone(BaseModel):
    model_config = ConfigDict(extra="forbid")

    done: bool
    # The day it was ticked, on the phone (today when omitted). Ignored when unticking.
    on: date | None = None
    account_id: int | None = None


class TaskStudentOut(BaseModel):
    id: int
    full_name: str


class TaskOut(BaseModel):
    id: int
    text: str
    done_on: date | None
    created_at: datetime
    students: list[TaskStudentOut]
