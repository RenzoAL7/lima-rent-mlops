"""Datos del sitio público: un JSON pequeño que el pipeline deja en site/resumen.json.

El sitio es estático (Nginx) y no tiene credenciales del bucket: lo pide a la API en
/api/sitio. Solo trae agregados por distrito y por semana, nunca avisos individuales: los
términos de Infocasas restringen republicar su contenido (ver docs/datos.md).

Los números se calculan aquí y los textos se arman en el navegador (site/app.js): así un
hallazgo como "el m² más caro está en Barranco" sigue siendo cierto la semana en que cambie.
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime

import pandas as pd

from .monitoring.drift import week_label
from .storage import Storage
from .training.champion import CHAMPION_PREFIX
from .training.evaluate import TOTAL

log = logging.getLogger(__name__)
SITE_KEY = "site/resumen.json"
SILVER = "silver/listings.parquet"
# Un distrito entra al ranking con al menos estos avisos activos: con menos, una mediana
# depende de dos o tres departamentos.
MIN_LISTINGS = 20


def _round(value, digits: int = 0):
    if value is None or pd.isna(value):
        return None
    return round(float(value), digits) if digits else int(round(float(value)))


def _market(active: pd.DataFrame) -> dict:
    rooms = active["dormitorios"].clip(upper=4).astype(int)
    by_rooms = (active.assign(dormitorios=rooms).groupby("dormitorios")["precio_pen"]
                .agg(n="size", mediana="median").reset_index())
    top = active["distrito"].value_counts()
    return {
        "avisos": len(active),
        "mediana_pen": _round(active["precio_pen"].median()),
        "p25_pen": _round(active["precio_pen"].quantile(0.25)),
        "p75_pen": _round(active["precio_pen"].quantile(0.75)),
        "mediana_m2_pen": _round(active["precio_m2_pen"].median(), 1),
        "en_dolares": _round(active["moneda"].eq("USD").mean(), 3),
        "amoblados": _round(active["amoblado"].mean(), 3),
        "con_cochera": _round(active["cocheras"].gt(0).mean(), 3),
        # 4 = "4 o más dormitorios"
        "por_dormitorios": [
            {"dormitorios": int(r.dormitorios), "n": int(r.n), "mediana_pen": _round(r.mediana)}
            for r in by_rooms.itertuples()
        ],
        "concentracion": {
            "distritos": top.index[:3].tolist(),
            "parte": _round(top.iloc[:3].sum() / len(active), 3),
        },
    }


def _quarterly_fx(fx: pd.DataFrame) -> dict[str, float]:
    """Tipo de cambio promedio de cada trimestre ('2026Q3' -> 3.386).

    Con el respaldo de la SUNAT la serie solo trae el día de cada corrida: se rellenan los días
    que faltan para que un tramo diario no pese más que uno semanal.
    """
    daily = fx.drop_duplicates("fecha", keep="last").set_index("fecha")["tc_venta"].sort_index()
    daily = daily.resample("D").ffill()
    return daily.groupby(daily.index.to_period("Q").astype(str)).mean().to_dict()


def _bcrp_reference(storage: Storage, fx: pd.DataFrame) -> dict[str, dict]:
    """Último trimestre del alquiler por m² del BCRP, por distrito.

    El BCRP lo publica en dólares. Se pasa a soles con el tipo de cambio promedio de ese
    trimestre: con el de hoy, la referencia se movería con el dólar aunque el dato sea el mismo.
    """
    bcrp = storage.read_parquet_or_empty("silver/bcrp_alquiler_m2.parquet")
    if bcrp.empty or fx.empty:
        return {}
    rates, latest = _quarterly_fx(fx), float(fx["tc_venta"].iloc[-1])
    bcrp = bcrp.dropna(subset=["alquiler_mensual_usd_m2"]).sort_values("fecha")
    last = bcrp.groupby("distrito").tail(1)
    return {
        row.distrito: {
            "bcrp_m2_usd": _round(row.alquiler_mensual_usd_m2, 2),
            "bcrp_m2_pen": _round(
                row.alquiler_mensual_usd_m2 * rates.get(str(row.trimestre), latest), 1),
            "bcrp_trimestre": str(row.trimestre),
        }
        for row in last.itertuples()
    }


def _districts(active: pd.DataFrame, bcrp: dict[str, dict]) -> list[dict]:
    stats = (active.groupby("distrito")
             .agg(n=("precio_pen", "size"), mediana_pen=("precio_pen", "median"),
                  mediana_m2_pen=("precio_m2_pen", "median"),
                  p25_m2=("precio_m2_pen", lambda s: s.quantile(0.25)),
                  p75_m2=("precio_m2_pen", lambda s: s.quantile(0.75)),
                  area_mediana=("area_m2", "median"))
             .reset_index())
    stats = stats[stats["n"] >= MIN_LISTINGS].sort_values("mediana_m2_pen", ascending=False)
    return [
        {
            "distrito": row.distrito,
            "n": int(row.n),
            "mediana_pen": _round(row.mediana_pen),
            "mediana_m2_pen": _round(row.mediana_m2_pen, 1),
            "p25_m2_pen": _round(row.p25_m2, 1),
            "p75_m2_pen": _round(row.p75_m2, 1),
            "area_mediana": _round(row.area_mediana),
            **bcrp.get(row.distrito, {}),
        }
        for row in stats.itertuples()
    ]


def _weeks(history: pd.DataFrame) -> list[dict]:
    """Avisos nuevos de cada semana: es la serie que muestra si el mercado se mueve."""
    df = history.assign(semana=history["primera_vez_visto"].map(week_label))
    weekly = (df.groupby("semana")
              .agg(avisos_nuevos=("precio_pen", "size"), mediana_pen=("precio_pen", "median"),
                   mediana_m2_pen=("precio_m2_pen", "median"))
              .reset_index().sort_values("semana"))
    return [
        {"semana": row.semana, "avisos_nuevos": int(row.avisos_nuevos),
         "mediana_pen": _round(row.mediana_pen), "mediana_m2_pen": _round(row.mediana_m2_pen, 1)}
        for row in weekly.itertuples()
    ]


def _model(storage: Storage) -> dict | None:
    meta = storage.read_json(CHAMPION_PREFIX + "meta.json")
    if meta is None:
        return None
    holdout = meta.get("holdout_metrics", {})
    out = {
        "version": meta.get("version"),
        "promovido_en": meta.get("promovido_en"),
        "razon": meta.get("razon"),
        "n_entrenamiento": meta.get("n_train"),
        "holdout": {k: _round(holdout.get(k), 3) for k in ("mae", "mape", "mdape", "cobertura")}
        | {"n": holdout.get("n")},
        "produccion": None,
    }
    # Error real sobre los avisos nuevos de la última semana (el modelo no los había visto).
    perf = storage.read_parquet_or_empty("monitoring/performance.parquet")
    if not perf.empty:
        total = perf[perf["distrito"] == TOTAL].sort_values("semana").iloc[-1]
        out["produccion"] = {
            "semana": total["semana"],
            "n": int(total["n"]),
            **{k: _round(total[k], 3) for k in ("mae", "mape", "mdape", "cobertura")},
        }
    return out


def build_site_data(storage: Storage, now: datetime | None = None) -> dict:
    history = storage.read_parquet(SILVER)
    last_seen = history["ultima_vez_visto"].max()
    active = history[history["ultima_vez_visto"] == last_seen]
    fx = storage.read_parquet_or_empty("silver/fx_usd_pen.parquet")
    if len(fx):
        fx = fx.dropna(subset=["tc_venta"]).sort_values("fecha")
    quality = storage.read_parquet_or_empty("monitoring/quality.parquet")
    q = quality.sort_values("semana").iloc[-1] if len(quality) else None
    return {
        "generado": (now or datetime.now(UTC)).isoformat(timespec="seconds"),
        "semana": week_label(last_seen),
        "fecha_datos": pd.Timestamp(last_seen).date().isoformat(),
        # El sitio lo usa para mostrar los precios en dólares.
        "tipo_cambio": float(fx["tc_venta"].iloc[-1]) if len(fx) else None,
        "tipo_cambio_fecha": fx["fecha"].iloc[-1].date().isoformat() if len(fx) else None,
        "mercado": _market(active),
        "distritos": _districts(active, _bcrp_reference(storage, fx)),
        "min_avisos_distrito": MIN_LISTINGS,
        "semanas": _weeks(history),
        "modelo": _model(storage),
        "calidad": None if q is None else {
            "avisos_crudos": int(q["avisos_crudos"]),
            "avisos_validos": int(q["avisos_validos"]),
        },
    }


def publish_site(storage: Storage) -> dict:
    data = build_site_data(storage)
    storage.write_json(data, SITE_KEY)
    log.info("Sitio: %s publicado (%d avisos, %d distritos)", SITE_KEY,
             data["mercado"]["avisos"], len(data["distritos"]))
    return data
