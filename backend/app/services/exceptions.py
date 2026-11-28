"""Domain-level exceptions raised by the service layer.

Locale-agnostic: each error carries a stable machine ``code`` plus formatting ``params``, never a
pre-rendered sentence. The presentation edges (API handler, CLI) translate ``error.<code>`` via
``app.core.i18n`` — so the service layer knows nothing about English/French.
"""

from datetime import date


class DomainError(Exception):
    """Base class: a stable ``code`` and template ``params`` for later localization."""

    def __init__(self, code: str, **params: object) -> None:
        self.code = code
        self.params = params
        super().__init__(code)


class StudentNotFoundError(DomainError):
    def __init__(self, student_id: int) -> None:
        super().__init__("student_not_found", student_id=student_id)


class InvalidPeriodError(DomainError):
    """Bad enrollment period. ``code`` is one of: period_not_open / period_already_open /
    leave_before_entry / return_before_leave / join_date_after_leave."""


class InvalidWriteoffError(DomainError):
    """Bad debt write-off. ``code`` is one of: writeoff_reason_empty / nothing_to_write_off."""


class InvalidHandoverError(DomainError):
    """Bad school-share handover. ``code`` is one of: share_month_not_over / handover_in_future /
    nothing_to_hand_over / school_share_off / share_outstanding_changed."""


class HandoverNotFoundError(DomainError):
    def __init__(self, year: int, month: int) -> None:
        super().__init__("handover_not_found", year=year, month=month)


class InvalidStudentError(DomainError):
    """Bad student data. ``code`` is one of: first_name_empty."""


class JoinDateLockedError(DomainError):
    """The join date can't be corrected: something recorded depends on it (decision 0015).
    ``code`` is one of: join_date_has_payments / join_date_has_writeoffs /
    join_date_after_payment_day."""


class DuplicatePaymentError(DomainError):
    def __init__(self, student_id: int, cycle_number: int, due_date: date) -> None:
        # The due date is what the message shows: a cycle index means nothing to the teacher.
        super().__init__(
            "duplicate_payment",
            student_id=student_id,
            cycle_number=cycle_number,
            due_date=due_date,
        )


class PaymentKeyMismatchError(DomainError):
    """A payment sent again carries a key already used for another student or month: a fault
    on the phone. Refused so it shows up, never answered with the other payment (decision 0017)."""

    def __init__(self) -> None:
        super().__init__("payment_key_mismatch")


class PaymentStudentChangedError(DomainError):
    """The payment was taken for a student created at another time than this one: the student
    it was for was deleted and their number given to someone else. Refused rather than recorded
    on the wrong student (decision 0017)."""

    def __init__(self) -> None:
        super().__init__("payment_student_changed")


class PaymentForAnotherAccountError(DomainError):
    """A payment kept on a phone for one account, sent while another is signed in. Refused so it
    is never recorded in the wrong teacher's file; the phone keeps it for later (decision 0017).
    """

    def __init__(self) -> None:
        super().__init__("payment_for_another_account")


class PaymentNotFoundError(DomainError):
    def __init__(self, student_id: int, cycle_number: int) -> None:
        super().__init__("payment_not_found", student_id=student_id, cycle_number=cycle_number)


class InvalidPaymentError(DomainError):
    """A payment that can't be taken. ``code`` is one of: payment_amount_not_positive /
    payment_amount_precision / payment_exceeds_price / payment_date_in_future /
    payment_student_free / payment_raised_for_free_student."""


class InvalidOverrideError(DomainError):
    """Bad override. ``code`` is one of: override_reason_empty / override_before_join /
    override_backwards."""


class ClassNotFoundError(DomainError):
    def __init__(self, class_id: int) -> None:
        super().__init__("class_not_found", class_id=class_id)


class DuplicateClassError(DomainError):
    def __init__(self, level: str, name: str) -> None:
        super().__init__("duplicate_class", level=level, name=name)


class ClassNotEmptyError(DomainError):
    """Refuses to delete a class that still has students — unassign them first."""

    def __init__(self, class_id: int, student_count: int) -> None:
        # `count` picks the message's singular or plural.
        super().__init__(
            "class_not_empty", class_id=class_id, student_count=student_count, count=student_count
        )


class InvalidClassError(DomainError):
    """Bad class data. ``code`` is one of: class_name_empty."""


class PackNotFoundError(DomainError):
    def __init__(self, pack_id: int) -> None:
        super().__init__("pack_not_found", pack_id=pack_id)


class DuplicatePackError(DomainError):
    def __init__(self, name: str, level: str) -> None:
        super().__init__("duplicate_pack", name=name, level=level)


class PackInUseError(DomainError):
    """Refuses to delete a pack students are on — deactivate it instead."""

    def __init__(self, pack_id: int, student_count: int) -> None:
        super().__init__("pack_in_use", pack_id=pack_id, student_count=student_count)


class InvalidPackError(DomainError):
    """Bad pack data or pricing. ``code`` is one of: pack_name_empty / pack_no_subjects /
    pack_price_negative / pack_inactive /
    pack_level_locked / custom_price_negative / price_precision."""


class InvalidCredentialsError(DomainError):
    """Wrong username or password, or the account is deactivated.

    Deliberately one error for all three cases: telling an attacker *which* part was wrong tells
    them which usernames exist. The distinction is in the logs, not the response.
    """

    def __init__(self) -> None:
        super().__init__("invalid_credentials")


class TooManyAttemptsError(DomainError):
    """Too many failed sign-ins from this username + IP pair; the lock is time-based, not manual.

    Carries ``retry_after`` seconds so the API can set a ``Retry-After`` header and tell the user
    how long rather than leaving them guessing.
    """

    def __init__(self, retry_after: int) -> None:
        super().__init__("too_many_attempts", retry_after=retry_after)
        self.retry_after = retry_after


class NotAuthenticatedError(DomainError):
    """No session cookie, or one that is expired, revoked, or belongs to a deactivated user."""

    def __init__(self) -> None:
        super().__init__("not_authenticated")


class UserNotFoundError(DomainError):
    def __init__(self, username: str) -> None:
        super().__init__("user_not_found", username=username)


class DuplicateUserError(DomainError):
    def __init__(self, username: str) -> None:
        super().__init__("duplicate_user", username=username)


class InvalidUserError(DomainError):
    """Bad account data. ``code`` is one of: username_empty / display_name_empty /
    password_too_short."""


class TaskNotFoundError(DomainError):
    def __init__(self, task_id: int) -> None:
        super().__init__("task_not_found", task_id=task_id)


class InvalidTaskError(DomainError):
    """Bad task data. ``code`` is one of: task_text_empty / task_text_too_long /
    task_done_in_future."""


class TaskForAnotherAccountError(DomainError):
    """A task kept on a phone for one account, sent while another is signed in (decision 0018,
    as for payments in 0017): never written into the wrong teacher's file."""

    def __init__(self) -> None:
        super().__init__("task_for_another_account")
