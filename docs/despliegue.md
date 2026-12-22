# Despliegue en producción

Lima Rent MLOps corre en el clúster [K3s-Cortex](https://github.com/RenzoAL7/K3s-Cortex): una VM Ampere A1 de OCI (arm64, 3 OCPU / 20 GB, Always Free) compartida con otros proyectos. Lo gestiona Argo CD con el mismo flujo GitOps que peru-spend-tracker.

## Flujo

1. Un push a `main` ejecuta CI (`ci.yml`): ruff, pytest, dos semanas simuladas y render de los manifiestos.
2. `images.yml` construye las cinco imágenes (`api`, `dashboard`, `pipeline`, `mlflow` y `site`) **solo para arm64**, en runners ARM nativos (`ubuntu-24.04-arm`), sin QEMU. Antes de publicar, `scripts/probar-imagen.sh` prueba cada una con las restricciones del clúster: raíz de solo lectura, `/tmp` en tmpfs, sin capabilities y con el límite de memoria de su manifiesto. La imagen del pipeline corre una semana sintética completa.
3. Las imágenes se publican en GHCR con el tag `sha-<commit>` y se guarda el digest del manifiesto arm64 de cada una.

   **Despliegues rápidos: una imagen sin cambios conserva su digest.** Así el clúster no reinicia ni descarga lo que no cambió. Por ejemplo, MLflow solo se reinicia cuando cambian sus dependencias. Para lograrlo:
   - **Caché de capas en GHCR** (tag `buildcache` de cada paquete). La caché de GitHub Actions se borra tras 7 días sin uso, y con despliegues semanales casi nunca servía.
   - **Imágenes base por digest.** Con solo el tag, `python:3.12-slim-bookworm` se republica con parches y cambia las cuatro imágenes de Python sin que cambie el código. Ahora se actualizan por PR: Dependabot los abre los martes (`.github/dependabot.yml`), y en ese PR `images.yml` construye y prueba las cinco imágenes sin publicarlas. Ese check no bloquea el merge, así que hay que mirarlo. Los cambios de versión de Python y de versión mayor de Postgres se hacen a mano.
   - **Construcción reproducible.** `SOURCE_DATE_EPOCH` es una fecha fija y se usa `rewrite-timestamp`. Los `.pyc` se compilan en un solo proceso, en orden y validados por hash: `uv` compila en paralelo y algunos salían distintos en cada construcción. Además, las capas de apt no traen logs y se quita el `uv_cache.json` del proyecto. Dos construcciones sin caché del mismo código dan el mismo digest.
   - **Sin el README en la imagen.** Quedaba en los metadatos del paquete: editarlo cambiaba la API, el panel y el pipeline en el siguiente despliegue. `pyproject.toml` no lo declara y `.dockerignore` lo excluye.
   - **Sin la etiqueta del commit en la imagen**, porque cambiaba el digest en cada push. El commit queda en el tag `sha-<commit>` y en la atestación de procedencia.
   - **Se fija el manifiesto arm64, no el índice.** El índice incluye la atestación, que cambia en cada commit.
4. El job `promote` ejecuta `scripts/promote.py`, que copia `deploy/k3s` a `apps/lima-rent-mlops` en K3s-Cortex y fija los digests de las cinco imágenes en el overlay `prod`. Después hace un commit directo en `main` de Cortex.
   - **La base de Cortex se reemplaza entera: los cambios van en `deploy/k3s/base` de este repo.** Lo que se edite solo en Cortex se pierde en la siguiente promoción, como pasó el 2026-12-14 con Pod Security y el Postgres. Para que no se repita, `promote.py` deja en `apps/lima-rent-mlops/base.sha256` la huella de cada archivo que copió. Si en la siguiente promoción algún archivo cambió en Cortex y ese cambio no está en este repo, se niega a seguir y dice cuál es. Para destrabarla, lleva el cambio a `deploy/k3s/base` o, si se puede descartar, borra `base.sha256` en Cortex.
   - En CI, `tests/test_manifiestos.py` renderiza el overlay y exige que cada pod cumpla Pod Security `restricted` (el namespace lo aplica) y que las imágenes de terceros vayan por digest.
5. El webhook de GitHub avisa a Argo CD, que sincroniza en segundos. Para revertir, se revierte ese commit en K3s-Cortex.

Un **modelo nuevo no necesita despliegue**. El CronJob lo exporta a `models/champion/` en el bucket y la API lo recarga en menos de 5 minutos (`MODEL_RELOAD_SECONDS`).

## Qué corre en el namespace `lima-rent`

| Recurso | Réplicas | Memoria (request / límite) | Expuesto |
|---|---|---|---|
| `lima-rent-api` (FastAPI) | 2 | 160 Mi / 512 Mi | `/api` en el Ingress |
| `lima-rent-site` (Nginx, sitio público) | 2 | 32 Mi / 128 Mi | `/` en el Ingress |
| `lima-rent-dashboard` (Streamlit, panel MLOps) | 1 | 256 Mi / 768 Mi | `/mlops` en el Ingress |
| `lima-rent-mlflow` | 1 | 320 Mi / 768 Mi | No (port-forward) |
| `lima-rent-postgres` (StatefulSet, 1 Gi) | 1 | 96 Mi / 256 Mi | No |
| CronJob `lima-rent-weekly` (lunes 06:00, Lima) | — | 640 Mi / 2 Gi | — |
| CronJob `lima-rent-context` (día 2 de cada mes) | — | 512 Mi / 1.5 Gi | — |

En reposo pide alrededor de 1 GB. La `ResourceQuota` del namespace limita la suma de límites a 7 Gi, para que una corrida del pipeline no afecte a los demás proyectos del clúster.

Las `NetworkPolicy` permiten solo estos caminos:

- Postgres solo acepta conexiones de MLflow.
- MLflow solo acepta conexiones del pipeline.
- La API recibe tráfico del dashboard y de Traefik.
- El dashboard recibe tráfico solo de Traefik.
- El sitio recibe tráfico solo de Traefik. No habla con la API: es el navegador el que pide `/api/sitio` y `/api/predict`.

`/api/predict` tiene un límite por visitante de 30 peticiones por minuto, con ráfagas de 20 (`deploy/k3s/base/predict-limite.yaml`). Lo aplica Traefik, que responde 429 con `Retry-After` sin llegar a la API. Reconoce al visitante por la primera IP de `X-Forwarded-For`, de derecha a izquierda, que no sea de Cloudflare: así no sirve inventar esa cabecera. Los rangos salen de https://www.cloudflare.com/ips-v4 y son los mismos que acepta el balanceador (paso 6). Además, la ruta entera tiene un techo de 10 por segundo, con ráfagas de 40, porque con IPv6 un visitante puede cambiar de dirección en cada petición.

Todos los pods corren sin root (usuario 1000; el Nginx del sitio, 101), con raíz de solo lectura y sin token de la API de Kubernetes.

## Pasos únicos (a mano)

### 1. Claves de Object Storage

El bucket `lima-rent-mlops` ya existe (us-ashburn-1, privado). En la consola de OCI, ve a **Perfil → Customer secret keys → Generate secret key**. El secreto se muestra una sola vez.

### 2. Secrets en el clúster

```bash
scripts/crear-secretos.sh OCI_VM
```

Pide las claves por teclado y las envía por SSH sin dejarlas en el historial. Crea dos Secrets: `lima-rent-s3` (endpoint y claves) y `lima-rent-postgres` (contraseña aleatoria). Así cada pod recibe solo lo que usa. Si lo vuelves a correr, actualiza las claves S3 y conserva la contraseña de Postgres.

### 3. Token para promover

El job `promote` necesita el secreto `CORTEX_REPO_TOKEN` en este repositorio: un token con permiso de escritura de contenido sobre `RenzoAL7/K3s-Cortex`. Es el mismo que usa peru-spend-tracker.

```bash
gh secret set CORTEX_REPO_TOKEN --repo RenzoAL7/lima-rent-mlops
```

### 4. Registrar la aplicación en Argo CD

En K3s-Cortex:

```bash
cp ../lima-rent-mlops/deploy/argocd/lima-rent-application.yaml clusters/rnz-prod/
# Agregar "  - lima-rent-application.yaml" a clusters/rnz-prod/kustomization.yaml
git add clusters/rnz-prod && git commit -m "feat(lima-rent): registrar la aplicación" && git push
```

`promote.py` se niega a escribir en Cortex si esa Application no existe o apunta a otro lado. Hasta la primera promoción, Argo CD la muestra con error porque `apps/lima-rent-mlops` aún no existe. Es normal.

### 5. Primera publicación de imágenes

Haz push a `main` (o ejecuta **Imagenes** a mano desde Actions). Cuando termine, en GitHub → Packages, cambia la visibilidad de los cinco paquetes `lima-rent-*` a **Public**, igual que los de peru-spend-tracker. Si siguen privados, los pods quedan en `ImagePullBackOff`.

Un paquete nuevo, como `lima-rent-site`, nace privado. Para que el despliegue no se quede esperándolo, ejecuta **Imagenes** a mano sobre la rama antes de mergear: publica las imágenes sin promoverlas, y así puedes hacer público el paquete antes de que Argo CD lo pida.

### 6. Dominio

En Cloudflare, crea un registro `A` llamado `lima-rent` que apunte a la IP del balanceador de OCI, con el proxy activado. Usa el mismo modo SSL **Flexible** que el resto de `renzoaguilar.dev`: el balanceador solo reenvía el puerto 80 a Traefik. El Ingress responde solo al host `lima-rent.renzoaguilar.dev`, así que no interfiere con las rutas de los otros proyectos.

**El balanceador solo acepta tráfico de Cloudflare** (desde el 2026-12-22). Entrar por la IP no responde, así que nadie se salta Cloudflare. Lo aplica el NSG `nsg-gitpath-lb-public` en OCI, con una regla por rango y puerto (80 y 443), y vale para todos los sitios del clúster: un dominio nuevo sin el proxy activado no abre. Estas reglas se crean a mano; no están en código.

Si Cloudflare agrega un rango, `monitor.yml` abre un issue. Hay que sumarlo en `deploy/k3s/base/predict-limite.yaml` y en el NSG:

```bash
RANGO=203.0.113.0/24            # el que indica el issue
NSG=ocid1.networksecuritygroup... # OCID de nsg-gitpath-lb-public
oci network nsg rules add --nsg-id "$NSG" --security-rules "$(python3 -c '
import json, sys
print(json.dumps([{"direction": "INGRESS", "protocol": "6", "source": sys.argv[1], "sourceType": "CIDR_BLOCK",
                   "description": "Cloudflare", "tcpOptions": {"destinationPortRange": {"min": p, "max": p}}}
                  for p in (80, 443)]))' "$RANGO")"
```

Para volver a abrirlo a todos en una emergencia, el mismo comando con `RANGO=0.0.0.0/0`. Para quitar reglas, `oci network nsg rules list` da los id y `oci network nsg rules remove` los borra.

### 7. Primera corrida

No hace falta esperar al lunes:

```bash
kubectl -n lima-rent create job --from=cronjob/lima-rent-context lima-rent-contexto-inicial
kubectl -n lima-rent create job --from=cronjob/lima-rent-weekly lima-rent-primera
kubectl -n lima-rent logs -f job/lima-rent-primera
```

Desde el Mac, sube también la serie del BCRP, que no se puede bajar desde OCI (ver [datos.md](datos.md#bcrp)):

```bash
scripts/actualizar-bcrp.sh
```

La primera corrida prueba que el bucket acepte escrituras antes de empezar: si el Secret `lima-rent-s3` está mal, falla en segundos con un mensaje que lo dice. Luego hace scraping (unos 20 minutos a 4 s por página), entrena el modelo inicial y lo promueve. Después:

```bash
curl https://lima-rent.renzoaguilar.dev/api/ready
curl https://lima-rent.renzoaguilar.dev/api/status
curl https://lima-rent.renzoaguilar.dev/api/sitio   # el resumen que muestra el sitio
```

## Operación

- **MLflow** no se expone a internet. Desde la VM:

  ```bash
  kubectl -n lima-rent port-forward svc/lima-rent-mlflow 5000:5000
  ```

  Luego abre http://localhost:5000. Desde tu Mac, con el bastión abierto, el túnel usa el
  puerto local 5001 porque el Receptor AirPlay ocupa el 5000 (MLflow acepta los dos hosts):

  ```bash
  ssh -L 5001:localhost:5000 OCI_VM 'kubectl -n lima-rent port-forward svc/lima-rent-mlflow 5000:5000'
  ```

  Luego abre http://localhost:5001.

- **Forzar un reentrenamiento:** crea un Job desde el CronJob y agrégale la variable `FORCE_RETRAIN` con la razón, que queda registrada en MLflow y en el historial:

  ```bash
  kubectl -n lima-rent create job --from=cronjob/lima-rent-weekly lima-rent-retrain --dry-run=client -o yaml \
    | kubectl set env --local -f - FORCE_RETRAIN="reentrenamiento manual" -o yaml \
    | kubectl apply -f -
  ```

- **Publicar el resumen del sitio sin esperar al lunes** (por ejemplo, tras cambiar `publish.py`). Solo lee el lago y escribe `site/resumen.json`, en segundos:

  ```bash
  kubectl -n lima-rent create job --from=cronjob/lima-rent-weekly lima-rent-publish --dry-run=client -o yaml \
    | kubectl patch --local -f - --type=json -o yaml \
        -p '[{"op":"replace","path":"/spec/template/spec/containers/0/command","value":["lima-rent","publish"]}]' \
    | kubectl apply -f -
  ```

- **Alertas:** `monitor.yml` revisa cada 3 horas el sitio, el panel MLOps, `/api/ready`, `/api/sitio`, una predicción de prueba, que la última corrida haya terminado bien y tenga como máximo 8 días, y que los rangos de Cloudflare no hayan cambiado. Si algo falla, abre o actualiza un issue (GitHub lo notifica por correo) y lo cierra cuando todo vuelve a responder.
- **Revertir un modelo:** en MLflow, mueve el alias `champion` a la versión anterior y copia sus archivos a `models/champion/`. El historial de decisiones está en `models/history.json` y en la página *Historial de modelos*.
