"""GET con reintentos para las fuentes externas (Infocasas, SUNAT, INEI)."""

from __future__ import annotations

import logging
import time

import httpx

log = logging.getLogger(__name__)
RETRYABLE = (429, 500, 502, 503, 504)


def get_with_retries(client: httpx.Client, url: str, attempts: int = 4,
                     wait_seconds: float = 15) -> httpx.Response:
    """Reintenta los cortes de red (incluida una descarga que se corta a la mitad) y los
    errores temporales del servidor. Un 403 o un 404 no se reintentan: no van a cambiar."""
    for attempt in range(1, attempts + 1):
        try:
            response = client.get(url)
            if response.status_code in RETRYABLE:
                raise httpx.HTTPStatusError("reintentable", request=response.request,
                                            response=response)
            response.raise_for_status()
            return response
        except (httpx.TransportError, httpx.HTTPStatusError) as error:
            retryable = not isinstance(error, httpx.HTTPStatusError) or (
                error.response.status_code in RETRYABLE)
            if attempt == attempts or not retryable:
                raise
            wait = wait_seconds * attempt
            log.warning("Fallo %s (%s); reintento en %ds", url, error, wait)
            time.sleep(wait)
    raise RuntimeError("inalcanzable")
