# syntax=docker/dockerfile:1
# API de predicción. Solo arm64: se construye en el Mac (Apple Silicon) o en un runner ARM.
FROM ghcr.io/astral-sh/uv:0.12.18@sha256:3adc3706091ce7c2fe595e669628caedd6d951551b92b258b7e7dbe06d9440bc AS uv

# Etapa 1: dependencias. Solo se reconstruye cuando cambia uv.lock; la caché de uv vive en un
# mount y no llega a la imagen.
FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS deps
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project --extra api
# Quita pruebas, cabeceras C y datos sin uso de las librerías (ver el script).
RUN --mount=type=bind,source=docker/podar-venv.sh,target=/podar-venv.sh \
    sh /podar-venv.sh /opt/venv
# Bytecode reproducible: validado por hash (sin la hora de construcción) y compilado en un
# solo proceso y en orden. uv compila en paralelo y algunos .pyc salían distintos entre
# construcciones, lo que cambiaba el digest de la capa de dependencias. -f: la comprobación de
# podar-venv.sh ya dejó algunos .pyc con la hora de construcción y hay que reescribirlos.
RUN PYTHONHASHSEED=0 /opt/venv/bin/python -m compileall -q -f --invalidation-mode checked-hash \
    /opt/venv/lib

# Etapa 2: el código del proyecto, instalado aparte con la misma estructura que el entorno
# (/opt/app/lib/..., /opt/app/bin) para copiarlo encima como una capa propia.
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

# Etapa 3: solo Python, las dependencias y el código; sin uv ni fuentes.
FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2
# libgomp1: OpenMP, que LightGBM necesita en Linux.
ARG SOURCE_DATE_EPOCH
# Sin listas ni logs de apt (traen la hora de la construcción): la capa es reproducible.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/* /var/log/apt /var/log/dpkg.log /var/log/alternatives.log \
       /var/cache/ldconfig/aux-cache /var/cache/debconf/*-old /var/lib/dpkg/*-old \
    && useradd --uid 1000 --no-create-home --home-dir /tmp app
# Dos capas: las dependencias (cientos de MB, casi nunca cambian) y el código (KB, cambia en
# cada commit). Al desplegar, el clúster solo descarga la segunda.
COPY --link --from=deps /opt/venv /opt/venv
COPY --link --from=app /opt/app /opt/venv
ENV PATH=/opt/venv/bin:$PATH PYTHONUNBUFFERED=1 HOME=/tmp
USER 1000
EXPOSE 8080
CMD ["uvicorn", "lima_rent_mlops.serving.api:app", "--host", "0.0.0.0", "--port", "8080"]
# Sin la etiqueta del commit: cambiaba el digest en cada push y reiniciaba pods sin cambios.
# El commit queda en la atestación de procedencia y en el tag sha-<commit> de GHCR.
LABEL org.opencontainers.image.source=https://github.com/RenzoAL7/lima-rent-mlops
