"""Prueba de punta a punta: dos semanas simuladas y la API sirviendo el champion resultante."""

import importlib
import json
from datetime import date, timedelta

import pandas as pd
import pytest
from fastapi.testclient import TestClient

from lima_rent_mlops import publish
from lima_rent_mlops.config import Settings
from lima_rent_mlops.fixture import make_fx, make_raw
from lima_rent_mlops.pipeline import run_weekly
from lima_rent_mlops.storage import Storage


def test_two_weeks_then_api(env, scraped_at):
    settings = Settings()
    fx = make_fx(scraped_at.date() - timedelta(days=30), scraped_at.date() + timedelta(days=10))
    Storage(settings).write_parquet(fx, "silver/fx_usd_pen.parquet")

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
    assert site["tipo_cambio"] == 3.4 and site["tipo_cambio_fecha"] == "2026-11-12"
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


def test_bcrp_usa_el_tipo_de_cambio_de_su_trimestre(env):
    storage = Storage(Settings())
    bcrp = pd.DataFrame({
        "trimestre": ["2026Q2", "2026Q3", "2019Q4"],
        "fecha": pd.to_datetime(["2026-04-01", "2026-07-01", "2019-10-01"]),
        "distrito": ["Miraflores", "Miraflores", "Lince"],
        "alquiler_mensual_usd_m2": [12.0, 10.0, 10.0],
    })
    storage.write_parquet(bcrp, "silver/bcrp_alquiler_m2.parquet")
    # Medio trimestre a 3.0 con datos diarios y el otro medio a 4.0 con uno por semana: el promedio
    # es por días, no por filas. El 5.0 de hoy no debe mover la referencia.
    fx = pd.concat([
        make_fx(date(2026, 7, 1), date(2026, 8, 15), rate=3.0),
        make_fx(date(2026, 8, 16), date(2026, 9, 30), rate=4.0).iloc[::7],
        make_fx(date(2026, 12, 21), date(2026, 12, 21), rate=5.0),
    ])
    reference = publish._bcrp_reference(storage, fx)
    assert reference["Miraflores"] == {
        "bcrp_m2_usd": 10.0, "bcrp_m2_pen": 35.0, "bcrp_trimestre": "2026Q3"}
    # Sin tipo de cambio de ese trimestre se usa el último.
    assert reference["Lince"]["bcrp_m2_pen"] == pytest.approx(50.0)
    assert publish._bcrp_reference(storage, pd.DataFrame()) == {}
