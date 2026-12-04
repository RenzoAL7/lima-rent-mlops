"""Prueba de punta a punta: dos semanas simuladas y la API sirviendo el champion resultante."""

import importlib
import json
from datetime import timedelta

from fastapi.testclient import TestClient

from lima_rent_mlops import publish
from lima_rent_mlops.config import Settings
from lima_rent_mlops.fixture import make_fx, make_raw
from lima_rent_mlops.pipeline import run_weekly
from lima_rent_mlops.storage import Storage


def test_two_weeks_then_api(env, scraped_at):
    settings = Settings()
    fx = make_fx(scraped_at.date() - timedelta(days=30), scraped_at.date() + timedelta(days=10))

    first = run_weekly(settings, raw=make_raw(600, seed=0, scraped_at=scraped_at), fx=fx)
    assert first["estado"] == "ok" and first["decision"] == "promovido"
    assert first["reentrenamiento"] == "modelo inicial"

    later = scraped_at + timedelta(days=7)
    drifted = make_raw(250, seed=1, scraped_at=later, shift=0.5, id_offset=100_000)
    second = run_weekly(settings, raw=drifted, fx=fx)
    assert second["avisos_nuevos"] > 200
    assert "drift" in second["reentrenamiento"]

    storage = Storage(settings)
    assert len(storage.read_json("models/history.json")) == 2
    assert not storage.read_parquet("monitoring/performance.parquet").empty
    assert storage.read_parquet("monitoring/drift.parquet")["drift"].any()

    # Datos del sitio: solo agregados, con las dos semanas y el error real del champion.
    site = storage.read_json(publish.SITE_KEY)
    assert [w["semana"] for w in site["semanas"]] == ["2026-W45", "2026-W46"]
    assert site["mercado"]["avisos"] > 0 and site["modelo"]["produccion"]["n"] > 200
    m2 = [d["mediana_m2_pen"] for d in site["distritos"]]
    assert m2 == sorted(m2, reverse=True)
    assert all(d["n"] >= publish.MIN_LISTINGS for d in site["distritos"])
    assert '"id"' not in json.dumps(site) and "latitud" not in json.dumps(site)

    from lima_rent_mlops.serving import api

    importlib.reload(api)  # vuelve a leer la configuración del entorno de la prueba
    client = TestClient(api.app)
    assert client.get("/api/health").json()["status"] == "ok"
    assert client.get("/api/ready").status_code == 200
    body = {"distrito": "Miraflores", "area_m2": 70, "dormitorios": 2, "banos": 2,
            "cocheras": 1, "piso": 5, "precio_publicado": 50_000}
    assert client.post("/api/predict", json={**body, "area_m2": 5}).status_code == 422
    data = client.post("/api/predict", json=body).json()
    low, high = data["intervalo_80"]
    assert low <= data["estimado"] <= high and data["veredicto"] == "caro"
    assert client.post("/api/predict", json={**body, "distrito": "Arequipa"}).status_code == 422
    assert client.get("/api/status").json()["estado"] == "ok"
    response = client.get("/api/sitio")
    assert response.status_code == 200 and response.json()["semana"] == "2026-W46"
    assert response.headers["cache-control"] == "public, max-age=300"
    assert api.SITE_KEY == publish.SITE_KEY
