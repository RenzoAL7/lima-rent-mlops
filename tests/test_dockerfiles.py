"""Las imágenes base van por digest: un tag se republica y cambia la imagen sin cambiar el código
(pasó el 2026-12-21 con python:3.12-slim-bookworm). Dependabot propone las actualizaciones."""

import re
from pathlib import Path

DOCKERFILES = sorted((Path(__file__).resolve().parents[1] / "docker").glob("*.Dockerfile"))
FROM = re.compile(r"^FROM\s+(?:--\S+\s+)*(\S+)(?:\s+AS\s+(\S+))?", re.MULTILINE | re.IGNORECASE)


def _bases() -> list[tuple[str, str]]:
    bases = []
    for path in DOCKERFILES:
        etapas = FROM.findall(path.read_text(encoding="utf-8"))
        propias = {alias for _, alias in etapas if alias}  # FROM deps: otra etapa, no una imagen
        bases += [(path.name, imagen) for imagen, _ in etapas if imagen not in propias]
    return bases


def test_imagenes_base_fijadas_por_digest():
    assert len(DOCKERFILES) == 5
    sueltas = [b for b in _bases() if not re.search(r":[^@]+@sha256:[a-f0-9]{64}$", b[1])]
    assert not sueltas, f"Sin tag y digest: {sueltas}"


def test_una_misma_base_usa_un_solo_digest():
    # Con dos digests de Python, el nodo descargaría y guardaría las capas base dos veces.
    digests: dict[str, set[str]] = {}
    for _, imagen in _bases():
        nombre, _, digest = imagen.partition("@")
        digests.setdefault(nombre.rpartition(":")[0], set()).add(digest)
    assert {nombre: d for nombre, d in digests.items() if len(d) > 1} == {}
