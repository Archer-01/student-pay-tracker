"""Write endpoints: validation (422), domain errors (404/409/400) and the full happy path,
through the signed-in `client`."""

from decimal import Decimal
from pathlib import Path

import pytest
from httpx import AsyncClient

_ALEMBIC_INI = Path(__file__).resolve().parents[2] / "alembic.ini"


async def _create_student(
    client: AsyncClient, name: str = "Amina", join: str = "2023-03-05", price: str = "300"
) -> int:
    resp = await client.post(
        "/api/v1/students",
        json={"first_name": name, "join_date": join, "custom_price": price},
    )
    assert resp.status_code == 201, resp.text
    return int(resp.json()["id"])


# --------------------------------------------------------------------------- #
# Students: create / patch
# --------------------------------------------------------------------------- #


async def test_create_student(client: AsyncClient) -> None:
    resp = await client.post(
        "/api/v1/students",
        json={
            "first_name": "Amina",
            "join_date": "2023-03-05",
            "custom_price": "300",
            "phone": "+2126",
        },
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["full_name"] == "Amina"
    assert (await client.get(f"/api/v1/students/{data['id']}")).status_code == 200


async def test_patch_student(client: AsyncClient) -> None:
    sid = await _create_student(client)
    resp = await client.patch(
        f"/api/v1/students/{sid}",
        json={"phone": "+999", "custom_price": "350", "status": "inactive"},
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["phone"] == "+999"
    assert Decimal(str(data["custom_price"])) == Decimal("350")
    assert data["status"] == "inactive"
    assert data["join_date"] == "2023-03-05"  # anchor untouched


async def test_patch_partial_leaves_other_fields(client: AsyncClient) -> None:
    sid = await _create_student(client, price="300")
    # Only phone -> price and status unchanged.
    phone_only = await client.patch(f"/api/v1/students/{sid}", json={"phone": "+111"})
    assert phone_only.status_code == 200
    assert phone_only.json()["phone"] == "+111"
    assert Decimal(str(phone_only.json()["custom_price"])) == Decimal("300")
    assert phone_only.json()["status"] == "active"
    # Only status -> phone and price unchanged.
    status_only = await client.patch(f"/api/v1/students/{sid}", json={"status": "inactive"})
    assert status_only.status_code == 200
    assert status_only.json()["status"] == "inactive"
    assert status_only.json()["phone"] == "+111"


async def test_a_mistyped_join_date_is_corrected_until_a_payment_depends_on_it(
    client: AsyncClient,
) -> None:
    # Decision 0015: a correction, allowed while nothing recorded was computed from it.
    sid = await _create_student(client, join="2023-03-05")
    fixed = await client.patch(f"/api/v1/students/{sid}", json={"join_date": "2023-03-12"})
    assert fixed.status_code == 200, fixed.text
    assert fixed.json()["join_date"] == "2023-03-12"

    paid = await client.post(
        f"/api/v1/students/{sid}/payments",
        json={"paid_date": "2023-03-12", "amount": "300", "cycle_number": 0},
    )
    assert paid.status_code == 201, paid.text
    locked = await client.patch(f"/api/v1/students/{sid}?lang=fr", json={"join_date": "2023-03-20"})
    assert locked.status_code == 409
    assert locked.json() == {
        "code": "join_date_has_payments",
        "detail": "Un paiement est enregistré pour cet élève\u00a0: supprimez-le d'abord pour "
        "corriger sa date d'inscription.",
    }
    # The edit form sends every field: the same date with a new phone is just a phone change.
    same = await client.patch(
        f"/api/v1/students/{sid}", json={"join_date": "2023-03-12", "phone": "0611"}
    )
    assert same.status_code == 200


async def test_a_join_date_cannot_be_removed(client: AsyncClient) -> None:
    sid = await _create_student(client)
    resp = await client.patch(f"/api/v1/students/{sid}", json={"join_date": None})
    assert resp.status_code == 422


async def test_patch_unknown_field_is_422(client: AsyncClient) -> None:
    sid = await _create_student(client)
    assert (await client.patch(f"/api/v1/students/{sid}", json={"bogus": 1})).status_code == 422


@pytest.mark.parametrize(
    "body",
    [
        {"first_name": "X", "join_date": "2023-03-05", "custom_price": "-1"},  # negative price
        # blank name
        {"first_name": "", "last_name": "  ", "join_date": "2023-03-05", "custom_price": "1"},
        {"join_date": "2023-03-05", "custom_price": "1"},  # missing name
    ],
)
async def test_create_student_validation_422(client: AsyncClient, body: dict) -> None:
    assert (await client.post("/api/v1/students", json=body)).status_code == 422


# --------------------------------------------------------------------------- #
# Payments
# --------------------------------------------------------------------------- #


async def test_record_payment_by_cycle_and_by_month(client: AsyncClient) -> None:
    sid = await _create_student(client)
    by_cycle = await client.post(
        f"/api/v1/students/{sid}/payments",
        json={"paid_date": "2023-04-10", "amount": "300", "cycle_number": 1},
    )
    assert by_cycle.status_code == 201
    assert by_cycle.json()["expected_due_date"] == "2023-04-05"
    assert by_cycle.json()["days_late"] == 5

    by_month = await client.post(
        f"/api/v1/students/{sid}/payments",
        json={"paid_date": "2023-05-10", "amount": "300", "for_month": "2023-05"},
    )
    assert by_month.status_code == 201
    assert by_month.json()["cycle_number"] == 2


async def test_duplicate_payment_is_409(client: AsyncClient) -> None:
    sid = await _create_student(client)
    body = {"paid_date": "2023-04-10", "amount": "300", "cycle_number": 1}
    assert (await client.post(f"/api/v1/students/{sid}/payments", json=body)).status_code == 201
    assert (await client.post(f"/api/v1/students/{sid}/payments", json=body)).status_code == 409


async def test_a_payment_sent_again_with_its_key_returns_the_first(client: AsyncClient) -> None:
    # The phone's queue resends when an answer was lost (decision 0017). The key is matched in
    # one spelling, whatever the letter case it is sent in.
    sid = await _create_student(client)
    key = "0B7E2F4C-9D1A-4C3E-8F5B-2A6D7C8E9F01"
    body = {"paid_date": "2023-04-10", "amount": "300", "cycle_number": 1, "idempotency_key": key}
    first = await client.post(f"/api/v1/students/{sid}/payments", json=body)
    assert first.status_code == 201
    again = await client.post(
        f"/api/v1/students/{sid}/payments", json={**body, "idempotency_key": key.lower()}
    )
    assert again.status_code == 201
    assert again.json()["id"] == first.json()["id"]
    ledger = await client.get(f"/api/v1/students/{sid}")
    assert ledger.json()["payments_count"] == 1


async def test_a_payment_kept_for_another_account_is_refused(client: AsyncClient) -> None:
    # Never recorded in the file of whoever is signed in now (decision 0017).
    sid = await _create_student(client)
    me = (await client.get("/api/v1/auth/me")).json()["id"]
    body = {"paid_date": "2023-04-10", "amount": "300", "cycle_number": 1}
    other = await client.post(
        f"/api/v1/students/{sid}/payments", json={**body, "account_id": me + 1}
    )
    assert other.status_code == 409
    assert other.json()["code"] == "payment_for_another_account"
    mine = await client.post(f"/api/v1/students/{sid}/payments", json={**body, "account_id": me})
    assert mine.status_code == 201


async def test_a_payment_for_another_student_with_that_number_is_409(client: AsyncClient) -> None:
    sid = await _create_student(client)
    created = (await client.get(f"/api/v1/students/{sid}")).json()["created_at"]
    body = {"paid_date": "2023-04-10", "amount": "300", "cycle_number": 1}
    other = await client.post(
        f"/api/v1/students/{sid}/payments?lang=fr",
        json={**body, "student_created_at": "2000-01-01T00:00:00"},
    )
    assert other.status_code == 409
    assert other.json()["code"] == "payment_student_changed"
    assert other.json()["detail"].startswith("L'élève de ce paiement a été supprimé")
    # Said for what it is even for a month before this student's schedule (not "no such month").
    early = await client.post(
        f"/api/v1/students/{sid}/payments",
        json={
            "paid_date": "2023-04-10",
            "amount": "300",
            "for_month": "2020-01",
            "student_created_at": "2000-01-01T00:00:00",
        },
    )
    assert early.json()["code"] == "payment_student_changed"
    # The same moment written with its zone (UTC) is the same student.
    zoned = await client.post(
        f"/api/v1/students/{sid}/payments",
        json={
            **body,
            "cycle_number": 2,
            "paid_date": "2023-05-10",
            "student_created_at": created + "Z",
        },
    )
    assert zoned.status_code == 201
    same = await client.post(
        f"/api/v1/students/{sid}/payments", json={**body, "student_created_at": created}
    )
    assert same.status_code == 201


async def test_a_paid_date_of_tomorrow_on_the_servers_clock_is_accepted(
    client: AsyncClient,
) -> None:
    # Just after midnight in Morocco, a server on UTC is still on the day before.
    from datetime import date, timedelta

    sid = await _create_student(client, join="2023-03-05")
    tomorrow = (date.today() + timedelta(days=1)).isoformat()
    later = (date.today() + timedelta(days=2)).isoformat()
    url = f"/api/v1/students/{sid}/payments"
    assert (
        await client.post(url, json={"paid_date": later, "amount": "300", "cycle_number": 1})
    ).status_code == 422
    assert (
        await client.post(url, json={"paid_date": tomorrow, "amount": "300", "cycle_number": 1})
    ).status_code == 201
    # And a correction to that day too.
    await client.post(url, json={"paid_date": "2023-05-10", "amount": "300", "cycle_number": 2})
    fixed = await client.patch(f"{url}/2", json={"paid_date": tomorrow})
    assert fixed.status_code == 200
    assert (await client.patch(f"{url}/2", json={"paid_date": later})).status_code == 422


async def test_a_key_sent_for_another_month_is_409_in_french(client: AsyncClient) -> None:
    sid = await _create_student(client)
    key = "0b7e2f4c-9d1a-4c3e-8f5b-2a6d7c8e9f01"
    url = f"/api/v1/students/{sid}/payments?lang=fr"
    april = {"paid_date": "2023-04-10", "amount": "300", "for_month": "2023-04"}
    assert (await client.post(url, json={**april, "idempotency_key": key})).status_code == 201
    may = {"paid_date": "2023-05-10", "amount": "300", "for_month": "2023-05"}
    resp = await client.post(url, json={**may, "idempotency_key": key})
    assert resp.status_code == 409
    assert resp.json()["code"] == "payment_key_mismatch"
    assert resp.json()["detail"].startswith("Ardoise n'a pas pu enregistrer")


@pytest.mark.parametrize(
    ("lang", "message"),
    [
        ("en", "350.00 is more than this student's monthly price of 300.00"),
        ("fr", "Le montant (350,00) dépasse le tarif mensuel de l'élève (300,00)"),
    ],
)
async def test_payment_above_the_monthly_price_is_400_with_a_readable_reason(
    client: AsyncClient, lang: str, message: str
) -> None:
    # The web form shows `detail` as is, so it has to make sense to the teacher.
    sid = await _create_student(client, price="300")
    resp = await client.post(
        f"/api/v1/students/{sid}/payments?lang={lang}",
        json={"paid_date": "2023-04-10", "amount": "350", "cycle_number": 1},
    )
    assert resp.status_code == 400
    assert resp.json() == {"detail": message, "code": "payment_exceeds_price"}


@pytest.mark.parametrize(
    "body",
    [
        {"paid_date": "2999-01-01", "amount": "300", "cycle_number": 1},  # future
        {"paid_date": "2023-04-10", "amount": "0", "cycle_number": 1},  # amount <= 0
        {"paid_date": "2023-04-10", "amount": "300"},  # neither selector
        {"paid_date": "2023-04-10", "amount": "300", "cycle_number": 1, "for_month": "2023-04"},
        {"paid_date": "2023-04-10", "amount": "300", "for_month": "2023-13"},  # bad month
        {"paid_date": "2023-04-10", "amount": "300", "cycle_number": 1, "idempotency_key": "x"},
    ],
)
async def test_payment_validation_422(client: AsyncClient, body: dict) -> None:
    sid = await _create_student(client)
    assert (await client.post(f"/api/v1/students/{sid}/payments", json=body)).status_code == 422


# --------------------------------------------------------------------------- #
# Correcting a payment from the app
# --------------------------------------------------------------------------- #


async def _paid_april(client: AsyncClient, price: str = "300") -> int:
    sid = await _create_student(client, price=price)
    resp = await client.post(
        f"/api/v1/students/{sid}/payments",
        json={"paid_date": "2023-04-10", "amount": price, "for_month": "2023-04"},
    )
    assert resp.status_code == 201, resp.text
    return sid


async def test_a_mistyped_amount_is_corrected(client: AsyncClient) -> None:
    sid = await _paid_april(client)
    resp = await client.patch(f"/api/v1/students/{sid}/payments/1", json={"amount": "250"})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert Decimal(body["amount"]) == Decimal("250")
    # The date was not touched, so neither is the lateness.
    assert (body["paid_date"], body["days_late"]) == ("2023-04-10", 5)


async def test_a_mistyped_date_is_corrected_and_lateness_follows_it(client: AsyncClient) -> None:
    sid = await _paid_april(client)
    resp = await client.patch(
        f"/api/v1/students/{sid}/payments/1", json={"paid_date": "2023-04-05"}
    )
    assert resp.status_code == 200, resp.text
    # Due on the 5th, so paid on the 5th is on time; the due date itself never moves.
    assert (resp.json()["expected_due_date"], resp.json()["days_late"]) == ("2023-04-05", 0)
    drift = await client.get(f"/api/v1/students/{sid}/ledger", params={"as_of": "2023-04-30"})
    assert drift.json()["cumulative_drift"] == 0


async def test_a_correction_above_the_price_is_refused(client: AsyncClient) -> None:
    sid = await _paid_april(client)
    resp = await client.patch(f"/api/v1/students/{sid}/payments/1", json={"amount": "350"})
    assert resp.status_code == 400
    assert resp.json()["code"] == "payment_exceeds_price"


@pytest.mark.parametrize(
    "body",
    [
        {},  # nothing to change
        {"amount": "0"},
        {"paid_date": "2999-01-01"},
        {"cycle_number": 2},  # moving a payment is delete + record, never an edit
    ],
)
async def test_a_bad_correction_is_422(client: AsyncClient, body: dict) -> None:
    sid = await _paid_april(client)
    resp = await client.patch(f"/api/v1/students/{sid}/payments/1", json=body)
    assert resp.status_code == 422


async def test_correcting_or_deleting_a_month_never_paid_is_404(client: AsyncClient) -> None:
    sid = await _paid_april(client)
    patch = await client.patch(f"/api/v1/students/{sid}/payments/2", json={"amount": "100"})
    assert patch.status_code == 404
    assert (await client.delete(f"/api/v1/students/{sid}/payments/2")).status_code == 404


async def test_deleting_a_payment_makes_the_month_owed_again(client: AsyncClient) -> None:
    sid = await _paid_april(client)
    assert (await client.delete(f"/api/v1/students/{sid}/payments/1")).status_code == 204
    ledger = await client.get(f"/api/v1/students/{sid}/ledger", params={"as_of": "2023-04-30"})
    april = next(e for e in ledger.json()["entries"] if e["cycle_number"] == 1)
    assert april["paid_date"] is None
    # And the month can be recorded again, which is how a payment moves to another month.
    again = await client.post(
        f"/api/v1/students/{sid}/payments",
        json={"paid_date": "2023-04-12", "amount": "300", "for_month": "2023-04"},
    )
    assert again.status_code == 201


async def test_payment_month_before_schedule_is_422(client: AsyncClient) -> None:
    sid = await _create_student(client)  # join 2023-03
    resp = await client.post(
        f"/api/v1/students/{sid}/payments",
        json={"paid_date": "2023-02-10", "amount": "300", "for_month": "2023-02"},
    )
    assert resp.status_code == 422


# --------------------------------------------------------------------------- #
# Overrides
# --------------------------------------------------------------------------- #


async def test_create_override(client: AsyncClient) -> None:
    sid = await _create_student(client)
    resp = await client.post(
        f"/api/v1/students/{sid}/overrides",
        json={"new_due_date": "2023-07-20", "reason": "agreed to shift"},
    )
    assert resp.status_code == 201
    assert resp.json()["new_due_date"] == "2023-07-20"


async def test_override_blank_reason_is_422(client: AsyncClient) -> None:
    sid = await _create_student(client)
    resp = await client.post(
        f"/api/v1/students/{sid}/overrides",
        json={"new_due_date": "2023-07-20", "reason": "   "},
    )
    assert resp.status_code == 422


async def test_override_before_join_is_400(client: AsyncClient) -> None:
    sid = await _create_student(client)  # join 2023-03-05
    resp = await client.post(
        f"/api/v1/students/{sid}/overrides",
        json={"new_due_date": "2023-02-01", "reason": "too early"},
    )
    assert resp.status_code == 400


async def test_writes_on_unknown_student_are_404(client: AsyncClient) -> None:
    assert (await client.patch("/api/v1/students/999", json={"phone": "1"})).status_code == 404
    assert (
        await client.post(
            "/api/v1/students/999/payments",
            json={"paid_date": "2023-04-10", "amount": "300", "cycle_number": 1},
        )
    ).status_code == 404
    assert (
        await client.post(
            "/api/v1/students/999/overrides",
            json={"new_due_date": "2023-07-20", "reason": "x"},
        )
    ).status_code == 404


# --------------------------------------------------------------------------- #
# Full flow
# --------------------------------------------------------------------------- #


async def test_full_flow_drift_15(client: AsyncClient) -> None:
    sid = await _create_student(client)
    for month in ("2023-04", "2023-05", "2023-06"):
        resp = await client.post(
            f"/api/v1/students/{sid}/payments",
            json={"paid_date": f"{month}-10", "amount": "300", "for_month": month},
        )
        assert resp.status_code == 201
    drift = await client.get(f"/api/v1/students/{sid}/ledger", params={"as_of": "2023-06-10"})
    assert drift.json()["cumulative_drift"] == 15


async def test_the_list_and_the_student_say_how_late_they_usually_pay(client: AsyncClient) -> None:
    sid = await _create_student(client)  # joins 5 March 2023, 300 a month
    for month, day in (("2023-04", "10"), ("2023-05", "05"), ("2023-06", "12")):
        await client.post(
            f"/api/v1/students/{sid}/payments",
            json={"paid_date": f"{month}-{day}", "amount": "300", "for_month": month},
        )
    as_of = {"as_of": "2023-06-30"}
    # 5, 0 and 7 days late: 4 on average.
    detail = (await client.get(f"/api/v1/students/{sid}", params=as_of)).json()
    assert detail["average_days_late"] == 4
    row = (await client.get("/api/v1/students", params=as_of)).json()[0]
    assert row["average_days_late"] == 4

    fresh = await _create_student(client, name="Nouveau", join="2023-06-20")
    rows = (await client.get("/api/v1/students", params=as_of)).json()
    assert next(r for r in rows if r["id"] == fresh)["average_days_late"] is None


@pytest.mark.parametrize("amount", ["1e30", "123456789012"])
async def test_an_absurd_amount_is_a_422_not_a_crash(client: AsyncClient, amount: str) -> None:
    sid = await _create_student(client)
    resp = await client.post(
        f"/api/v1/students/{sid}/payments",
        json={"paid_date": "2023-04-10", "amount": amount, "cycle_number": 1},
    )
    assert resp.status_code == 422


async def test_an_agreed_price_with_three_decimals_is_refused_not_rounded(
    client: AsyncClient,
) -> None:
    # Rounded, "0.004" became 0: a student silently free.
    resp = await client.post(
        "/api/v1/students?lang=fr",
        json={"first_name": "A", "join_date": "2023-03-05", "custom_price": "0.004"},
    )
    assert resp.status_code == 400
    assert resp.json()["code"] == "price_precision"


async def test_a_payment_to_a_free_student_is_refused_in_french(client: AsyncClient) -> None:
    sid = await _create_student(client, price="0")
    resp = await client.post(
        f"/api/v1/students/{sid}/payments?lang=fr",
        json={"paid_date": "2023-04-10", "amount": "300", "cycle_number": 1},
    )
    assert resp.status_code == 400
    assert resp.json()["code"] == "payment_student_free"
    assert resp.json()["detail"].startswith("Cet élève ne paie rien")
