"""Los manifiestos de producción cumplen Pod Security "restricted".

El namespace lima-rent tiene enforce=restricted: el clúster rechaza un pod que no cumpla y Argo CD
queda reintentando. Estas pruebas lo detectan antes del merge, sobre el overlay de producción tal
como lo renderiza kustomize (igual que Argo CD).

Se revisan los campos de la política que estos manifiestos usan; la referencia completa es
https://kubernetes.io/docs/concepts/security/pod-security-standards/#restricted
"""

import os
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[1]
OVERLAY = ROOT / "deploy" / "k3s" / "overlays" / "prod"
PROPIAS = "ghcr.io/renzoal7/lima-rent-"  # promote.py las fija por digest al desplegar
VOLUMENES_PERMITIDOS = {
    "configMap", "csi", "downwardAPI", "emptyDir", "ephemeral", "persistentVolumeClaim",
    "projected", "secret",
}


@pytest.fixture(scope="module")
def objetos() -> list[dict]:
    if shutil.which("kubectl") is None:
        if os.environ.get("CI"):
            pytest.fail("Falta kubectl para renderizar los manifiestos")
        pytest.skip("kubectl no está instalado")
    salida = subprocess.run(
        ["kubectl", "kustomize", str(OVERLAY)], check=True, capture_output=True, text=True
    ).stdout
    return [o for o in yaml.safe_load_all(salida) if o]


def _pods(objetos: list[dict]):
    for o in objetos:
        if o["kind"] == "CronJob":
            spec = o["spec"]["jobTemplate"]["spec"]["template"]["spec"]
        elif o["kind"] in ("Deployment", "StatefulSet", "DaemonSet", "Job"):
            spec = o["spec"]["template"]["spec"]
        else:
            continue
        yield f"{o['kind']}/{o['metadata']['name']}", spec


def incumplimientos(spec: dict) -> list[str]:
    """Lo que el perfil restricted rechazaría en la especificación de un pod."""
    problemas = [f"{campo}: true" for campo in ("hostNetwork", "hostPID", "hostIPC")
                 if spec.get(campo)]
    for volumen in spec.get("volumes", []):
        tipo = next(k for k in volumen if k != "name")
        if tipo not in VOLUMENES_PERMITIDOS:
            problemas.append(f"volumen {volumen['name']} de tipo {tipo}")
    del_pod = spec.get("securityContext", {})
    for c in spec.get("initContainers", []) + spec["containers"]:
        propio = c.get("securityContext", {})

        def valor(clave, propio=propio):
            # El securityContext del contenedor manda sobre el del pod.
            return propio.get(clave, del_pod.get(clave))

        nombre = c["name"]
        if valor("runAsNonRoot") is not True:
            problemas.append(f"{nombre}: falta runAsNonRoot: true")
        if valor("runAsUser") == 0:
            problemas.append(f"{nombre}: runAsUser 0 (root)")
        if (valor("seccompProfile") or {}).get("type") not in ("RuntimeDefault", "Localhost"):
            problemas.append(f"{nombre}: falta seccompProfile RuntimeDefault")
        if propio.get("allowPrivilegeEscalation") is not False:
            problemas.append(f"{nombre}: falta allowPrivilegeEscalation: false")
        if propio.get("privileged"):
            problemas.append(f"{nombre}: privileged")
        capacidades = propio.get("capabilities", {})
        if "ALL" not in capacidades.get("drop", []):
            problemas.append(f"{nombre}: falta capabilities.drop [ALL]")
        if extra := set(capacidades.get("add", [])) - {"NET_BIND_SERVICE"}:
            problemas.append(f"{nombre}: agrega capabilities {sorted(extra)}")
        if any(p.get("hostPort") for p in c.get("ports", [])):
            problemas.append(f"{nombre}: usa hostPort")
    return problemas


def test_el_namespace_exige_restricted(objetos):
    namespace = next(o for o in objetos if o["kind"] == "Namespace")
    etiquetas = namespace["metadata"].get("labels", {})
    assert etiquetas.get("pod-security.kubernetes.io/enforce") == "restricted"


def test_cada_pod_cumple_restricted(objetos):
    pods = dict(_pods(objetos))
    assert len(pods) >= 7  # api, dashboard, mlflow, sitio, postgres y los dos CronJobs
    problemas = [f"{nombre}: {p}" for nombre, spec in pods.items() for p in incumplimientos(spec)]
    assert not problemas, "No cumplen Pod Security restricted:\n" + "\n".join(problemas)


def test_imagenes_de_terceros_fijadas_por_digest(objetos):
    # Un tag se puede republicar; un digest no. Las propias las fija promote.py.
    sueltas = [c["image"] for _, spec in _pods(objetos)
               for c in spec.get("initContainers", []) + spec["containers"]
               if not c["image"].startswith(PROPIAS) and "@sha256:" not in c["image"]]
    assert not sueltas, f"Imágenes sin digest: {sueltas}"


def test_la_revision_detecta_un_pod_sin_endurecer():
    # Que la revisión no apruebe todo: un pod mínimo, como el Postgres antes del arreglo.
    spec = {"containers": [{"name": "postgres", "image": "postgres:17"}],
            "volumes": [{"name": "datos", "hostPath": {"path": "/srv"}}]}
    problemas = incumplimientos(spec)
    assert "postgres: falta runAsNonRoot: true" in problemas
    assert "volumen datos de tipo hostPath" in problemas
    assert len(problemas) == 5


ANOTACION = "traefik.ingress.kubernetes.io/router."


def _ingress(objetos: list[dict], ruta: str) -> dict:
    return next(o for o in objetos if o["kind"] == "Ingress"
                and o["spec"]["rules"][0]["http"]["paths"][0]["path"] == ruta)


def test_los_middlewares_de_cada_ingress_existen(objetos):
    # Traefik descarta la ruta si el middleware no existe: /api/predict caería en la de /api, sin
    # límite y sin ningún error a la vista.
    existentes = {f"{o['metadata']['namespace']}-{o['metadata']['name']}@kubernetescrd"
                  for o in objetos if o["kind"] == "Middleware"}
    usados = {m.strip() for o in objetos if o["kind"] == "Ingress"
              for m in o["metadata"]["annotations"].get(f"{ANOTACION}middlewares", "").split(",")
              if m.strip()}
    assert usados and usados <= existentes


def test_predict_tiene_limite_y_gana_a_la_ruta_general(objetos):
    predict, api = _ingress(objetos, "/api/predict"), _ingress(objetos, "/api")
    prioridad = f"{ANOTACION}priority"
    assert f"{ANOTACION}middlewares" in predict["metadata"]["annotations"]
    assert (int(predict["metadata"]["annotations"][prioridad])
            > int(api["metadata"]["annotations"][prioridad]))
    assert predict["spec"]["rules"][0]["host"] == api["spec"]["rules"][0]["host"]
