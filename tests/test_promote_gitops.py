import importlib.util
import shutil
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("promote_script", ROOT / "scripts" / "promote.py")
promote = importlib.util.module_from_spec(spec)
spec.loader.exec_module(promote)


def _digests(tmp_path: Path) -> Path:
    folder = tmp_path / "digests"
    for i, image in enumerate(promote.IMAGES):
        (folder / f"digest-{image}").mkdir(parents=True)
        digest = "sha256:" + f"{i}" * 64
        (folder / f"digest-{image}" / "image.txt").write_text(
            f"{promote.REGISTRY}{image}@{digest}\n")
    return folder


def _cortex(tmp_path: Path) -> Path:
    """K3s-Cortex de prueba, con la Application de este proyecto ya registrada."""
    cortex = tmp_path / "cortex"
    app = cortex / promote.APPLICATION
    app.parent.mkdir(parents=True)
    shutil.copy(ROOT / "deploy" / "argocd" / "lima-rent-application.yaml", app)
    return cortex


def test_promote_pins_all_images(tmp_path):
    cortex = _cortex(tmp_path)
    written = promote.promote(ROOT, cortex, promote.read_digests(_digests(tmp_path)))
    overlay = yaml.safe_load(written[0].read_text())
    assert {i["name"].removeprefix(promote.REGISTRY) for i in overlay["images"]} == set(
        promote.IMAGES)
    assert (cortex / promote.APP_DIR / "base" / "pipeline.yaml").exists()


def test_promote_refuses_without_application(tmp_path):
    with pytest.raises(ValueError, match="No existe"):
        promote.promote(ROOT, tmp_path / "cortex", promote.read_digests(_digests(tmp_path)))


def test_un_rechazo_sale_como_error_de_actions(tmp_path, capsys):
    assert promote.main([str(tmp_path / "cortex"), str(_digests(tmp_path))]) == 1
    assert capsys.readouterr().out.startswith("::error::No existe")


def test_promote_deja_la_huella_de_la_base(tmp_path):
    cortex = _cortex(tmp_path)
    digests = promote.read_digests(_digests(tmp_path))
    promote.promote(ROOT, cortex, digests)
    registro = promote.leer_registro(cortex / promote.REGISTRO)
    assert registro == promote.huellas(ROOT / "deploy" / "k3s" / "base")
    promote.promote(ROOT, cortex, digests)  # promover de nuevo sin cambios no se bloquea


def test_la_primera_promocion_con_huella_no_se_bloquea(tmp_path):
    # Así está Cortex antes de este cambio: una base copiada, pero sin base.sha256.
    cortex = _cortex(tmp_path)
    anterior = cortex / promote.APP_DIR / "base" / "postgres.yaml"
    anterior.parent.mkdir(parents=True)
    anterior.write_text("# base de una promoción anterior\n")
    promote.promote(ROOT, cortex, promote.read_digests(_digests(tmp_path)))
    assert (cortex / promote.REGISTRO).exists()


@pytest.mark.parametrize(
    "cambio, archivo",
    [("cambiar", "postgres.yaml"), ("agregar", "a-mano.yaml"), ("borrar", "quota.yaml")],
)
def test_promote_no_borra_cambios_hechos_a_mano_en_cortex(tmp_path, cambio, archivo):
    cortex = _cortex(tmp_path)
    digests = promote.read_digests(_digests(tmp_path))
    promote.promote(ROOT, cortex, digests)
    path = cortex / promote.APP_DIR / "base" / archivo
    if cambio == "cambiar":
        path.write_text(path.read_text().replace("storage: 1Gi", "storage: 2Gi"))
    elif cambio == "agregar":
        path.write_text("apiVersion: v1\nkind: ConfigMap\nmetadata: {name: a-mano}\n")
    else:
        path.unlink()
    antes = promote.huellas(path.parent)
    with pytest.raises(ValueError, match=f"cambiaron a mano {archivo}"):
        promote.promote(ROOT, cortex, digests)
    assert promote.huellas(path.parent) == antes  # Cortex quedó tal cual


def test_promote_acepta_un_cambio_que_ya_se_trajo_al_repo(tmp_path):
    cortex = _cortex(tmp_path)
    digests = promote.read_digests(_digests(tmp_path))
    promote.promote(ROOT, cortex, digests)
    en_cortex = cortex / promote.APP_DIR / "base" / "postgres.yaml"
    en_cortex.write_text(en_cortex.read_text().replace("storage: 1Gi", "storage: 2Gi"))
    # El mismo cambio llega al repo, con un comentario que en Cortex no está.
    repo = tmp_path / "repo"
    shutil.copytree(ROOT / "deploy" / "k3s", repo / "deploy" / "k3s")
    en_repo = repo / "deploy" / "k3s" / "base" / "postgres.yaml"
    en_repo.write_text("# Traído de Cortex.\n" + en_cortex.read_text())
    promote.promote(repo, cortex, digests)
    assert en_cortex.read_text() == en_repo.read_text()
