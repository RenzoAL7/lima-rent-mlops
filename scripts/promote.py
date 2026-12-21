"""Promoción GitOps: copia los manifiestos a K3s-Cortex y fija los digests publicados.

Mismo patrón que peru-spend-tracker. No contacta el clúster: el workflow de imágenes hace commit
en K3s-Cortex y Argo CD aplica el cambio al recibir el webhook de GitHub.

La base se reemplaza entera en cada promoción, así que un cambio hecho a mano en Cortex se
perdería sin aviso (pasó el 2026-12-14). Para evitarlo, cada promoción deja en Cortex la huella
de los archivos que copió (base.sha256) y la siguiente se niega a seguir si alguien los cambió
y ese cambio no está en este repo.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import shutil
from pathlib import Path

import yaml

APP_DIR = "apps/lima-rent-mlops"
REGISTRO = f"{APP_DIR}/base.sha256"
APPLICATION = "clusters/rnz-prod/lima-rent-application.yaml"
APPLICATION_NAME = "lima-rent-prod"
CORTEX_REPO = "https://github.com/RenzoAL7/K3s-Cortex.git"
REGISTRY = "ghcr.io/renzoal7/lima-rent-"
IMAGES = ("api", "dashboard", "pipeline", "mlflow", "site")
DIGEST = re.compile(r"^sha256:[a-f0-9]{64}$")
HEADER = "# Generado por scripts/promote.py de RenzoAL7/lima-rent-mlops. No editar a mano.\n"


def read_digests(folder: Path) -> dict[str, str]:
    """Lee el image.txt que deja cada imagen del workflow, con la forma nombre@digest."""
    digests = {}
    for path in sorted(folder.glob("*/image.txt")):
        name, _, digest = path.read_text().strip().partition("@")
        digests[name.removeprefix(REGISTRY)] = digest
    return digests


def check_digests(digests: dict[str, str]) -> None:
    missing = [image for image in IMAGES if not DIGEST.match(digests.get(image, ""))]
    if missing:
        raise ValueError(f"Faltan digests válidos para: {', '.join(missing)}")


def check_application(cortex: Path) -> None:
    """Se niega a tocar Cortex si la Application de Argo CD no es la de este proyecto."""
    path = cortex / APPLICATION
    if not path.exists():
        raise ValueError(
            f"No existe {APPLICATION} en K3s-Cortex. Cópialo desde "
            "deploy/argocd/lima-rent-application.yaml (ver docs/despliegue.md)."
        )
    application = yaml.safe_load(path.read_text()) or {}
    source = application.get("spec", {}).get("source", {})
    if (
        application.get("metadata", {}).get("name") != APPLICATION_NAME
        or source.get("repoURL") != CORTEX_REPO
        or not str(source.get("path", "")).startswith(f"{APP_DIR}/overlays/")
    ):
        raise ValueError("La Application de Argo CD no es la esperada; no se modifica nada")


def pin_overlay(overlay: dict, digests: dict[str, str]) -> dict:
    pinned = dict(overlay)
    pinned["images"] = [
        {"name": f"{REGISTRY}{image}", "digest": digests[image]} for image in IMAGES
    ]
    return pinned


def huellas(base: Path) -> dict[str, str]:
    """sha256 de cada archivo de la base, por ruta relativa."""
    return {
        path.relative_to(base).as_posix(): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in sorted(base.rglob("*"))
        if path.is_file()
    }


def leer_registro(path: Path) -> dict[str, str] | None:
    """Huellas que dejó la promoción anterior; None si aún no hay registro."""
    if not path.exists():
        return None
    registro = {}
    for linea in path.read_text().splitlines():
        if linea.strip() and not linea.startswith("#"):
            digest, _, nombre = linea.partition("  ")
            registro[nombre] = digest
    return registro


def escribir_registro(path: Path, base: Path) -> None:
    lineas = [f"{digest}  {nombre}\n" for nombre, digest in huellas(base).items()]
    path.write_text(
        HEADER
        + "# Huella de la base copiada en la última promoción: la siguiente la compara para no\n"
        + "# borrar cambios hechos a mano en Cortex.\n"
        + "".join(lineas)
    )


def _mismo_yaml(a: Path, b: Path) -> bool:
    """Mismo contenido, sin contar comentarios ni formato. Dos archivos ausentes son iguales."""
    if not a.exists() or not b.exists():
        return a.exists() == b.exists()
    try:
        return list(yaml.safe_load_all(a.read_text())) == list(yaml.safe_load_all(b.read_text()))
    except yaml.YAMLError:
        return False


def cambios_a_mano(en_cortex: Path, registro: dict[str, str], nueva: Path) -> list[str]:
    """Archivos que alguien cambió, agregó o borró en Cortex desde la última promoción y que esta
    promoción desharía. No cuenta un cambio que ya se trajo a este repo."""
    actuales = huellas(en_cortex) if en_cortex.exists() else {}
    return [
        nombre
        for nombre in sorted(set(actuales) | set(registro))
        if actuales.get(nombre) != registro.get(nombre)
        and not _mismo_yaml(en_cortex / nombre, nueva / nombre)
    ]


def promote(repo: Path, cortex: Path, digests: dict[str, str]) -> list[Path]:
    check_digests(digests)
    check_application(cortex)
    source = repo / "deploy" / "k3s"
    target = cortex / APP_DIR
    registro = leer_registro(cortex / REGISTRO)
    if registro is not None:
        perdidos = cambios_a_mano(target / "base", registro, source / "base")
        if perdidos:
            raise ValueError(
                f"En K3s-Cortex cambiaron a mano {', '.join(perdidos)} de {APP_DIR}/base desde la "
                "última promoción, y esta promoción borraría esos cambios. Llévalos a "
                "deploy/k3s/base de lima-rent-mlops. Si ya los revisaste y se pueden descartar, "
                f"borra {REGISTRO} en K3s-Cortex y vuelve a ejecutar el workflow."
            )
    # La base se reemplaza entera para que un manifiesto borrado aquí también desaparezca allá.
    shutil.rmtree(target / "base", ignore_errors=True)
    shutil.copytree(source / "base", target / "base")
    escribir_registro(cortex / REGISTRO, target / "base")
    written = []
    for overlay_file in sorted((source / "overlays").glob("*/kustomization.yaml")):
        overlay = yaml.safe_load(overlay_file.read_text())
        output = target / "overlays" / overlay_file.parent.name / "kustomization.yaml"
        output.parent.mkdir(parents=True, exist_ok=True)
        pinned = pin_overlay(overlay, digests)
        output.write_text(HEADER + yaml.safe_dump(pinned, sort_keys=False, allow_unicode=True))
        written.append(output)
    return written


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("cortex", type=Path, help="Copia local de RenzoAL7/K3s-Cortex")
    parser.add_argument("digests", type=Path, help="Carpeta con un image.txt por imagen")
    args = parser.parse_args(argv)
    repo = Path(__file__).resolve().parents[1]
    try:
        written = promote(repo, args.cortex, read_digests(args.digests))
    except ValueError as error:
        print(f"::error::{error}")  # anotación visible en el resumen de GitHub Actions
        return 1
    for path in written:
        print(f"Fijado {path.relative_to(args.cortex)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
