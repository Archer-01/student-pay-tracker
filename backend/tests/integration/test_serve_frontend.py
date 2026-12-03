"""The built app as the server hands it out (`mount_frontend`): the SPA fallback, and the caching
that lets an installed app pick up a new deploy (issue #12)."""

from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.main import SPA_CACHE_CONTROL, mount_frontend


@pytest.fixture
async def spa(tmp_path: Path) -> AsyncIterator[AsyncClient]:
    build = tmp_path / "static"
    (build / "assets").mkdir(parents=True)
    (build / "index.html").write_text("<!doctype html><title>Ardoise</title>")
    (build / "sw.js").write_text("// worker")
    (build / "assets" / "index-abc123.js").write_text("// app")
    (tmp_path / "data").mkdir()
    (tmp_path / "data" / "app.db").write_text("not for the web")
    app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
    mount_frontend(app, build)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        yield client


async def test_a_deep_link_gets_the_app_checked_every_time(spa: AsyncClient) -> None:
    resp = await spa.get("/students/12")
    assert resp.status_code == 200
    assert "<title>Ardoise</title>" in resp.text
    assert resp.headers["cache-control"] == SPA_CACHE_CONTROL == "no-cache"


async def test_the_root_and_the_worker_are_checked_every_time(spa: AsyncClient) -> None:
    for path in ("/", "/sw.js"):
        resp = await spa.get(path)
        assert resp.status_code == 200, path
        assert resp.headers["cache-control"] == "no-cache", path
    assert (await spa.get("/sw.js")).text == "// worker"


async def test_hashed_assets_keep_the_default_caching(spa: AsyncClient) -> None:
    resp = await spa.get("/assets/index-abc123.js")
    assert resp.status_code == 200
    assert "cache-control" not in resp.headers


@pytest.mark.parametrize("path", ["/api/v1/nothing", "/health", "/docs", "/openapi.json"])
async def test_api_paths_never_get_the_app(spa: AsyncClient, path: str) -> None:
    assert (await spa.get(path)).status_code == 404


@pytest.mark.parametrize(
    "path", ["/..%2Fdata%2Fapp.db", "/%2E%2E/data/app.db", "/a/..%2F..%2Fdata/app.db"]
)
async def test_a_path_out_of_the_build_gets_the_app_not_the_file(
    spa: AsyncClient, path: str
) -> None:
    resp = await spa.get(path)
    assert "not for the web" not in resp.text
