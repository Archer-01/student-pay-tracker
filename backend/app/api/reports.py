"""Monthly and annual report endpoints (JSON + PDF)."""

from datetime import date

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from app.api.deps import get_db, get_locale, require_session
from app.api.pdf_documents import (
    annual_story,
    class_label,
    monthly_story,
    respond,
    school_year_label,
)
from app.core.i18n import translate
from app.core.settings import settings
from app.models import User
from app.schemas.reports import AnnualReportOut, MonthlyReportOut
from app.services.reports_service import ReportsService
from app.services.school_year import school_year_end
from app.services.student_service import StudentService

router = APIRouter(prefix="/reports", tags=["reports"])

_YEAR = Query(..., ge=1, le=9999)
_MONTH = Query(..., ge=1, le=12)
# The calendar year a school year starts in (2026 for 2026–2027, decision 0022): named apart from
# `year` so no caller mistakes it for the calendar year Bilan › Année used to show.
_SCHOOL_YEAR = Query(..., ge=1, le=9998)


@router.get("/monthly", response_model=MonthlyReportOut)
async def monthly_report(
    year: int = _YEAR, month: int = _MONTH, db: Session = Depends(get_db)
) -> MonthlyReportOut:
    report = ReportsService(db).monthly_report(
        year, month, share_percent=settings.school_share_percent
    )
    return MonthlyReportOut.model_validate(report)


@router.get("/monthly.pdf")
async def monthly_report_pdf(
    year: int = _YEAR,
    month: int = _MONTH,
    db: Session = Depends(get_db),
    user: User = Depends(require_session),
    locale: str = Depends(get_locale),
) -> Response:
    report = ReportsService(db).monthly_report(
        year, month, share_percent=settings.school_share_percent
    )
    # Each student's class, for the grey line under their name; former students included.
    labels = {s.id: class_label(s, locale) for s in StudentService(db).list()}
    return respond(
        monthly_story(report, labels, locale),
        title=f"{translate('pdf.monthly.eyebrow', locale)} · {month:02d}/{year}",
        teacher=user.display_name,
        locale=locale,
        filename=f"monthly-{year}-{month:02d}.pdf",
        made_on=date.today(),
        as_of=report.as_of,
    )


@router.get("/annual", response_model=AnnualReportOut)
async def annual_report(
    school_year: int = _SCHOOL_YEAR, db: Session = Depends(get_db)
) -> AnnualReportOut:
    """What came in over a school year, September to August, month by month (decision 0022).
    Every month is present, in school order, including empty ones."""
    report = ReportsService(db).annual_report(
        school_year, share_percent=settings.school_share_percent
    )
    return AnnualReportOut.model_validate(report)


@router.get("/annual.pdf")
async def annual_report_pdf(
    school_year: int = _SCHOOL_YEAR,
    db: Session = Depends(get_db),
    user: User = Depends(require_session),
    locale: str = Depends(get_locale),
) -> Response:
    today = date.today()
    report = ReportsService(db).annual_report(
        school_year, share_percent=settings.school_share_percent
    )
    return respond(
        annual_story(report, today, locale),
        title=f"{translate('pdf.annual.eyebrow', locale)} · {school_year_label(school_year)}",
        teacher=user.display_name,
        locale=locale,
        filename=f"annual-{school_year}-{school_year + 1}.pdf",
        made_on=today,
        # A past school year's figures are final at its end (31 August); this one's as of today.
        as_of=min(school_year_end(school_year), today),
    )
