"""Tipo de cambio del día publicado por la SUNAT (respaldo del BCRP).

El BCRP responde 403 a las IP de los datacenters, incluida OCI. La SUNAT publica cada día el
tipo de cambio de la SBS, el mismo que la serie PD04640PD del BCRP, en un texto plano:
`04/12/2026|3.473|3.477|` (fecha, compra, venta). Solo trae el día actual, que es lo que
necesita la corrida semanal: la historia ya está guardada en silver/fx_usd_pen.parquet.
"""

from __future__ import annotations

import httpx
import pandas as pd

from .http import get_with_retries

URL = "https://www.sunat.gob.pe/a/txt/tipoCambio.txt"


def parse(text: str) -> pd.DataFrame:
    day, buy, sell = text.strip().split("|")[:3]
    return pd.DataFrame({
        "fecha": [pd.to_datetime(day, format="%d/%m/%Y")],
        "tc_venta": [float(sell)],
    })


def fx_today(client: httpx.Client | None = None) -> pd.DataFrame:
    own = client is None
    client = client or httpx.Client(timeout=30, follow_redirects=True)
    try:
        return parse(get_with_retries(client, URL, attempts=3, wait_seconds=10).text)
    finally:
        if own:
            client.close()
