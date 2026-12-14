"""Demo data for a scratch Ardoise, through the API as the app would enter it.

Every date is relative to today, so the demo always looks like the middle of a school year: about
a dozen students across three classes, most paying, some late, a few owing, one who left owing,
one on a custom price, one with a task about them. Run by demo.sh against a fresh database; needs only the
standard library. API base from $API (default http://127.0.0.1:8001/api/v1).

To fill a test account elsewhere (production included), set $SEED_USER and run it from a
terminal: it asks for the password, and refuses an account that already has students, so it can
never write into a real teacher's records.

    API=https://<the app>/api/v1 SEED_USER=dev python3 seed.py
"""

import getpass
import sys

import http.cookiejar
import json
import os
import urllib.request
import zlib
from datetime import date, timedelta

API = os.environ.get("API", "http://127.0.0.1:8001/api/v1")
TODAY = date.today()
_opener = urllib.request.build_opener(
    urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
)


def call(method: str, path: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(
        API + path, method=method, data=data, headers={"Content-Type": "application/json"}
    )
    with _opener.open(req) as resp:
        raw = resp.read()
        return json.loads(raw) if raw else {}


def add_months(d: date, n: int) -> date:
    """`d` moved by `n` calendar months, the day clamped to the month's length (as the backend)."""
    y, m = divmod(d.month - 1 + n, 12)
    year, month = d.year + y, m + 1
    for day in (d.day, 30, 29, 28):
        try:
            return date(year, month, day)
        except ValueError:
            continue
    raise AssertionError("unreachable")


# September of the current school year: the demo's students mostly join then.
SCHOOL_YEAR = date(TODAY.year if TODAY.month >= 9 else TODAY.year - 1, 9, 1)


def joined(months_after_september: int, day: int) -> date:
    return add_months(SCHOOL_YEAR, months_after_september).replace(day=day)


USER = os.environ.get("SEED_USER", "aymen")
# The demo's own account keeps its known password; any other is asked for, never put on a
# command line where it would stay in the shell's history.
PASSWORD = "demo-pass-123" if "SEED_USER" not in os.environ else getpass.getpass(f"Password for {USER}: ")
call("POST", "/auth/login", {"username": USER, "password": PASSWORD})
if call("GET", "/students"):
    sys.exit(f"{USER} already has students: refusing to add demo data to a real account.")
classes = {
    level: call("POST", "/classes", {"level": level, "name": "Groupe A"})["id"]
    for level in ("TC", "1BAC", "2BAC")
}


def pack(name: str, level: str, price: str, subjects: list[str]) -> int:
    body = {"name": name, "level": level, "price": price, "subjects": subjects}
    return call("POST", "/packs", body)["id"]


packs = {
    "tc": pack("Pack TC Sciences", "TC", "200", ["Maths", "Physique"]),
    "1bac": pack("Pack 1BAC Sciences", "1BAC", "220", ["Maths", "Physique"]),
    "2bac": pack("Pack 2BAC Sciences Maths", "2BAC", "300", ["Maths", "Physique"]),
    "maths": pack("Maths seul", "2BAC", "150", ["Maths"]),
}


def student(
    first: str,
    last: str,
    level: str,
    pack_key: str,
    join: date,
    amount: str,
    late: list[int],
    owing: int = 0,
    paid_months: int | None = None,
    skip_first: bool = False,
    **extra: object,
) -> int:
    """Enrol, then pay every month due so far except the last `owing` (or only the first
    `paid_months`), `late[i % len]` days after each due date (never in the future). With
    `skip_first` the first month is left unpaid too, to be paid later by the caller."""
    phone = "06" + str(zlib.crc32(f"{first} {last}".encode()) % 10**8).zfill(8)
    body = {"first_name": first, "last_name": last, "phone": phone, "join_date": join.isoformat()}
    body |= {"class_id": classes[level], "pack_id": packs[pack_key], **extra}
    sid = call("POST", "/students", body)["id"]

    dues = []
    k = 0
    while (due := add_months(join, k)) <= TODAY:
        dues.append(due)
        k += 1
    first = 1 if skip_first else 0
    to_pay = dues[first : max(first, len(dues) - owing)] if paid_months is None else dues[:paid_months]
    for i, due in enumerate(to_pay):
        paid = min(due + timedelta(days=late[i % len(late)]), TODAY)
        payment = {"for_month": due.strftime("%Y-%m"), "paid_date": paid.isoformat()}
        call("POST", f"/students/{sid}/payments", payment | {"amount": amount})
    return sid


# A full year behind them: the annual report and the school-year tiles have history.
student("Youssef", "El Amrani", "2BAC", "2bac", joined(-12, 5), "300", [0, 3, 0, 12, 0, 6])
student("Salma", "Ouazzani", "2BAC", "2bac", joined(0, 5), "300", [8, 9, 7])  # "Un peu tard"
amina_joined = joined(0, 10)
# Her first month is left for the late payment below, whatever today's date: `owing` alone
# would pay it as soon as a fourth month has fallen due.
amina = student("Amina", "Benali", "2BAC", "maths", amina_joined, "150", [0], owing=2, skip_first=True)
student("Karim", "Bennis", "TC", "tc", joined(0, 8), "200", [0])
student("Nora", "Chraibi", "1BAC", "1bac", joined(0, 12), "220", [0, 1])
student("Omar", "Tazi", "TC", "tc", joined(0, 15), "200", [2], owing=1)
student("Sara", "Idrissi", "1BAC", "1bac", joined(0, 3), "220", [14, 20], owing=1)  # "Souvent tard"
student(
    "Ilyas", "Tahiri", "TC", "tc", joined(0, 20), "150", [0],
    custom_price="150", price_note="Remise fratrie",
)  # fmt: skip
imane = student("Imane", "Zerouali", "1BAC", "1bac", joined(0, 5), "220", [0])
# What used to be her note is a task about her (decision 0023): it shows on her page.
call("POST", "/tasks", {"text": "Paie toujours le samedi, en espèces.", "student_ids": [imane]})
student("Hamza", "Berrada", "2BAC", "2bac", joined(1, 2), "300", [4])
# Due this week: joined a few days from now, a month ago, so the next due falls within 7 days.
student("Lina", "Fassi", "1BAC", "1bac", add_months(TODAY + timedelta(days=3), -1), "220", [0])
# Left owing: paid September only, gone after October's due date.
mehdi = student("Mehdi", "Alaoui", "TC", "tc", joined(0, 5), "200", [0], paid_months=1)
if TODAY > joined(1, 20):
    call("POST", f"/students/{mehdi}/leave", {"leave_date": joined(1, 20).isoformat()})

# The school's share: every ended month handed over except the latest ("À remettre"), each
# a few days after the month ended ("Remis le …"). Then Amina pays her first month late, dated
# inside the latest handed-over month, which leaves that month short ("Il manque …").
share = call("GET", "/school-share")["months"]  # newest first
ended = [
    m for m in share
    if (m["year"], m["month"]) < (TODAY.year, TODAY.month) and float(m["due"]) > 0
]  # fmt: skip
for m in ended[1:]:
    handed = min(add_months(date(m["year"], m["month"], 1), 1) + timedelta(days=2), TODAY)
    call("PUT", f"/school-share/{m['year']}/{m['month']}", {"handed_on": handed.isoformat()})
if len(ended) > 1:
    latest = ended[1]
    paid = date(latest["year"], latest["month"], 25)
    if amina_joined <= paid <= TODAY:
        late = {"for_month": amina_joined.strftime("%Y-%m"), "paid_date": paid.isoformat()}
        call("POST", f"/students/{amina}/payments", late | {"amount": "150"})
print("seeded 12 students")
