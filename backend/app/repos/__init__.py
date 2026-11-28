"""Repositories — thin CRUD wrappers over the ORM models."""

from app.repos.class_repo import ClassRepo
from app.repos.enrollment_repo import EnrollmentRepo
from app.repos.free_period_repo import FreePeriodRepo
from app.repos.override_repo import OverrideRepo
from app.repos.pack_repo import PackRepo, SubjectRepo
from app.repos.payment_repo import PaymentRepo
from app.repos.school_share_handover_repo import SchoolShareHandoverRepo
from app.repos.student_repo import StudentRepo
from app.repos.task_repo import TaskRepo

__all__ = [
    "ClassRepo",
    "EnrollmentRepo",
    "FreePeriodRepo",
    "OverrideRepo",
    "PackRepo",
    "PaymentRepo",
    "SchoolShareHandoverRepo",
    "StudentRepo",
    "SubjectRepo",
    "TaskRepo",
]
