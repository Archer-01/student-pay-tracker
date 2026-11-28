"""The to-do list over the API (decision 0018), through the signed-in `client`."""

from datetime import date, timedelta

import pytest
from httpx import AsyncClient

KEY = "0b7e2f4c-9d1a-4c3e-8f5b-2a6d7c8e9f01"


async def _student(client: AsyncClient, name: str) -> int:
    resp = await client.post(
        "/api/v1/students",
        json={
            "first_name": name,
            "last_name": "Benali",
            "join_date": "2026-09-05",
            "custom_price": "300",
        },
    )
    assert resp.status_code == 201, resp.text
    return int(resp.json()["id"])


async def test_create_list_tick_edit_delete(client: AsyncClient) -> None:
    amina = await _student(client, "Amina")
    karim = await _student(client, "Karim")
    created = await client.post(
        "/api/v1/tasks",
        json={"text": "Vérifier avec le propriétaire", "student_ids": [karim, amina]},
    )
    assert created.status_code == 201
    task = created.json()
    # Students by name, so the labels read in order.
    assert [s["full_name"] for s in task["students"]] == ["Amina Benali", "Karim Benali"]
    assert task["done_on"] is None

    general = (await client.post("/api/v1/tasks", json={"text": "Appeler le propriétaire"})).json()
    listed = (await client.get("/api/v1/tasks")).json()
    assert [t["id"] for t in listed] == [general["id"], task["id"]]

    ticked = await client.put(
        f"/api/v1/tasks/{task['id']}/done", json={"done": True, "on": "2026-11-27"}
    )
    assert ticked.json()["done_on"] == "2026-11-27"
    edited = await client.patch(f"/api/v1/tasks/{task['id']}", json={"student_ids": [amina]})
    assert [s["id"] for s in edited.json()["students"]] == [amina]

    assert (await client.delete(f"/api/v1/tasks/{task['id']}")).status_code == 204
    assert [t["id"] for t in (await client.get("/api/v1/tasks")).json()] == [general["id"]]


async def test_sent_again_with_its_key_is_created_once(client: AsyncClient) -> None:
    body = {"text": "Vérifier", "idempotency_key": KEY, "done_on": date.today().isoformat()}
    first = await client.post("/api/v1/tasks", json=body)
    again = await client.post("/api/v1/tasks", json=body)
    assert first.status_code == again.status_code == 201
    assert first.json()["id"] == again.json()["id"]
    assert len((await client.get("/api/v1/tasks")).json()) == 1


async def test_another_accounts_task_or_tick_is_refused_before_anything(
    client: AsyncClient,
) -> None:
    me = (await client.get("/api/v1/auth/me")).json()["id"]
    resp = await client.post(
        "/api/v1/tasks?lang=fr", json={"text": "Vérifier", "account_id": me + 1}
    )
    assert resp.status_code == 409
    assert resp.json()["code"] == "task_for_another_account"
    assert (await client.get("/api/v1/tasks")).json() == []
    mine = await client.post("/api/v1/tasks", json={"text": "Vérifier", "account_id": me})
    task_id = mine.json()["id"]
    tick = await client.put(
        f"/api/v1/tasks/{task_id}/done", json={"done": True, "account_id": me + 1}
    )
    assert tick.status_code == 409
    assert (await client.get("/api/v1/tasks")).json()[0]["done_on"] is None


async def test_a_tick_for_a_deleted_task_never_lands_on_a_newer_one(client: AsyncClient) -> None:
    # A tick queued offline for a task deleted meanwhile: SQLite would give its id to the next
    # task without AUTOINCREMENT, and the tick would silently land there.
    first = (await client.post("/api/v1/tasks", json={"text": "A"})).json()
    newest = (await client.post("/api/v1/tasks", json={"text": "B"})).json()
    await client.delete(f"/api/v1/tasks/{newest['id']}")
    later = (await client.post("/api/v1/tasks", json={"text": "C"})).json()
    assert later["id"] not in (first["id"], newest["id"])
    tick = await client.put(f"/api/v1/tasks/{newest['id']}/done", json={"done": True})
    assert tick.status_code == 404
    assert all(t["done_on"] is None for t in (await client.get("/api/v1/tasks")).json())


async def test_refusals_say_why_in_french(client: AsyncClient) -> None:
    empty = await client.post("/api/v1/tasks?lang=fr", json={"text": "  "})
    assert empty.status_code == 400
    assert empty.json() == {"detail": "Écrivez ce qu'il y a à faire", "code": "task_text_empty"}
    unknown = await client.put("/api/v1/tasks/999/done?lang=fr", json={"done": True})
    assert unknown.status_code == 404
    assert unknown.json()["code"] == "task_not_found"
    later = (date.today() + timedelta(days=3)).isoformat()
    future = await client.post("/api/v1/tasks", json={"text": "Vérifier", "done_on": later})
    assert future.json()["code"] == "task_done_in_future"
    student = await client.post("/api/v1/tasks", json={"text": "Vérifier", "student_ids": [999]})
    assert student.status_code == 404


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("post", "/api/v1/tasks", {"text": "x", "due": "2026-12-01"}),  # no due dates (yet)
        ("post", "/api/v1/tasks", {"text": "x", "idempotency_key": "not-a-uuid"}),
        ("patch", "/api/v1/tasks/1", {}),  # nothing to change
        ("patch", "/api/v1/tasks/1", {"text": None, "student_ids": []}),
        ("patch", "/api/v1/tasks/1", {"text": "x", "student_ids": None}),
        ("put", "/api/v1/tasks/1/done", {"on": "2026-11-28"}),  # done is required
    ],
)
async def test_malformed_requests_are_422(
    client: AsyncClient, method: str, path: str, body: dict
) -> None:
    await client.post("/api/v1/tasks", json={"text": "Vérifier"})
    assert (await getattr(client, method)(path, json=body)).status_code == 422
