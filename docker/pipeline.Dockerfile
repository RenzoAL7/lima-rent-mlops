# syntax=docker/dockerfile:1
# Pipeline semanal: scraping, limpieza, entrenamiento, monitoreo. Solo arm64.
# Mismas etapas que api.Dockerfile.
FROM ghcr.io/astral-sh/uv:0.12.18@sha256:3adc3706091ce7c2fe595e669628caedd6d951551b92b258b7e7dbe06d9440bc AS uv

FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS deps
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project --extra pipeline
RUN --mount=type=bind,source=docker/podar-venv.sh,target=/podar-venv.sh \
    sh /podar-venv.sh /opt/venv
# Bytecode reproducible: validado por hash (sin la hora de construcción) y compilado en un
# solo proceso y en orden. uv compila en paralelo y algunos .pyc salían distintos entre
# construcciones, lo que cambiaba el digest de la capa de dependencias. -f: la comprobación de
# podar-venv.sh ya dejó algunos .pyc con la hora de construcción y hay que reescribirlos.
RUN PYTHONHASHSEED=0 /opt/venv/bin/python -m compileall -q -f --invalidation-mode checked-hash \
    /opt/venv/lib

FROM deps AS app
COPY README.md ./
COPY src ./src
# uv_cache.json guarda la hora de instalación (solo le sirve a uv para saber si reinstalar):
# sin él, el mismo código da la misma capa.
RUN --mount=type=cache,target=/root/.cache/uv \
    uv pip install --python /opt/venv/bin/python --no-deps --prefix /opt/app . \
    && cd /opt/app/lib/python3.*/site-packages/lima_rent_mlops-*.dist-info \
    && rm uv_cache.json && sed -i '/^lima_rent_mlops-[^/]*\/uv_cache\.json,/d' RECORD
RUN PYTHONHASHSEED=0 /opt/venv/bin/python -m compileall -q -f --invalidation-mode checked-hash \
    /opt/app/lib

FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2
ARG SOURCE_DATE_EPOCH
# Sin listas ni logs de apt (traen la hora de la construcción): la capa es reproducible.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/* /var/log/apt /var/log/dpkg.log /var/log/alternatives.log \
       /var/cache/ldconfig/aux-cache /var/cache/debconf/*-old /var/lib/dpkg/*-old \
    && useradd --uid 1000 --no-create-home --home-dir /tmp app
COPY --link --from=deps /opt/venv /opt/venv
COPY --link --from=app /opt/app /opt/venv
# GIT_PYTHON_REFRESH=quiet: MLflow busca git para etiquetar los runs; la imagen no lo trae.
ENV PATH=/opt/venv/bin:$PATH PYTHONUNBUFFERED=1 HOME=/tmp MLFLOW_DISABLE_AGENT_HINT=1 \
    GIT_PYTHON_REFRESH=quiet
# MLflow escribe archivos temporales; en el clúster /tmp es un emptyDir.
WORKDIR /tmp
USER 1000
CMD ["lima-rent", "--help"]
# Sin la etiqueta del commit: cambiaba el digest en cada push y reiniciaba pods sin cambios.
# El commit queda en la atestación de procedencia y en el tag sha-<commit> de GHCR.
LABEL org.opencontainers.image.source=https://github.com/RenzoAL7/lima-rent-mlops
