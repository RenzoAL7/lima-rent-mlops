"""Fallas reales de producción: credenciales mal, BCRP bloqueado, descargas cortadas."""

from datetime import date

import boto3
import httpx
import pandas as pd
import pytest
from botocore.stub import Stubber

from lima_rent_mlops import pipeline
from lima_rent_mlops.config import Settings
from lima_rent_mlops.sources import bcrp, enaho, sunat
from lima_rent_mlops.sources.http import get_with_retries
from lima_rent_mlops.storage import Storage


def local_storage(tmp_path) -> Storage:
    return Storage(Settings(data_uri=str(tmp_path / "data")))


def s3_storage(stub_setup) -> Storage:
    client = boto3.client("s3", region_name="us-ashburn-1", aws_access_key_id="x",
                          aws_secret_access_key="y")
    storage = Storage.__new__(Storage)
    storage.bucket, storage._client, storage.root = "lago", client, None
    stubber = Stubber(client)
    stub_setup(stubber)
    stubber.activate()
    return storage


def test_exists_distingue_no_existe_de_credenciales_mal():
    missing = s3_storage(lambda s: s.add_client_error("head_object", "404", http_status_code=404))
    assert missing.exists("models/champion/meta.json") is False

    forbidden = s3_storage(lambda s: s.add_client_error(
        "head_object", "SignatureDoesNotMatch", http_status_code=403))
    with pytest.raises(Exception, match="SignatureDoesNotMatch"):
        forbidden.exists("models/champion/meta.json")


def test_check_access_falla_rapido_con_un_mensaje_claro(tmp_path):
    local_storage(tmp_path).check_access()  # escribe, lee y borra sin dejar rastro
    assert not (tmp_path / "data" / "monitoring" / ".acceso").exists()

    broken = s3_storage(lambda s: s.add_client_error(
        "put_object", "SignatureDoesNotMatch", http_status_code=403))
    with pytest.raises(PermissionError, match="lima-rent-s3"):
        broken.check_access()


def test_sunat_parsea_el_tipo_de_cambio_del_dia():
    fx = sunat.parse("04/12/2026|3.473|3.477|\n")
    assert fx["fecha"].iloc[0] == pd.Timestamp("2026-12-04")
    assert fx["tc_venta"].iloc[0] == 3.477


def test_fx_usa_la_sunat_si_el_bcrp_bloquea(tmp_path, monkeypatch):
    def blocked(*_):
        raise httpx.HTTPStatusError("403", request=httpx.Request("GET", "https://bcrp"),
                                    response=httpx.Response(403))

    monkeypatch.setattr(bcrp, "fx_usd_pen", blocked)
    monkeypatch.setattr(sunat, "fx_today", lambda: sunat.parse("04/12/2026|3.473|3.477|"))
    storage = local_storage(tmp_path)
    fx = pipeline.refresh_fx(storage, date(2026, 12, 4))
    assert fx["tc_venta"].tolist() == [3.477]
    assert len(storage.read_parquet(pipeline.FX)) == 1

    monkeypatch.setattr(sunat, "fx_today", lambda: (_ for _ in ()).throw(httpx.ConnectError("x")))
    assert pipeline.refresh_fx(storage, date(2026, 12, 5))["tc_venta"].tolist() == [3.477]

    with pytest.raises(RuntimeError, match="Sin tipo de cambio"):
        pipeline.refresh_fx(local_storage(tmp_path / "vacio"), date(2026, 12, 5))


def test_context_guarda_lo_que_pudo_y_reporta_lo_que_fallo(tmp_path, monkeypatch):
    def rentals(years):
        (year,) = years
        if year == 2021:
            raise httpx.RemoteProtocolError("peer closed connection")
        return pd.DataFrame({"anio": [year], "alquiler_mensual_pen": [1500.0]})

    monkeypatch.setattr(enaho, "YEAR_CODES", {2020: 737, 2021: 759, 2022: 784})
    monkeypatch.setattr(enaho, "rentals", rentals)
    monkeypatch.setattr(bcrp, "rent_m2_by_district",
                        lambda: (_ for _ in ()).throw(httpx.ConnectError("403")))
    storage = local_storage(tmp_path)

    failed = pipeline.refresh_context(storage)
    assert failed == ["bcrp", "enaho 2021"]
    saved = storage.read_parquet("silver/enaho_alquileres.parquet")
    assert sorted(saved["anio"]) == [2020, 2022]

    assert pipeline.refresh_context(storage, ("enaho",)) == ["enaho 2021"]


def test_reintenta_cortes_y_errores_temporales_pero_no_un_403():
    calls = {"n": 0}

    def flaky(request):
        calls["n"] += 1
        if calls["n"] == 1:
            raise httpx.RemoteProtocolError("peer closed connection", request=request)
        if calls["n"] == 2:
            return httpx.Response(503)
        return httpx.Response(200, text="ok")

    client = httpx.Client(transport=httpx.MockTransport(flaky))
    assert get_with_retries(client, "https://inei/x.zip", wait_seconds=0).text == "ok"
    assert calls["n"] == 3

    calls["n"] = 0

    def forbidden(request):
        calls["n"] += 1
        return httpx.Response(403)

    client = httpx.Client(transport=httpx.MockTransport(forbidden))
    with pytest.raises(httpx.HTTPStatusError):
        get_with_retries(client, "https://bcrp/x", wait_seconds=0)
    assert calls["n"] == 1
