# syntax=docker/dockerfile:1
# Dashboard Lima Rent MLOps (Streamlit). Solo arm64. Mismas etapas que api.Dockerfile.
FROM ghcr.io/astral-sh/uv:0.12.18@sha256:3adc3706091ce7c2fe595e669628caedd6d951551b92b258b7e7dbe06d9440bc AS uv

FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS deps
COPY --from=uv /uv /usr/local/bin/uv
ENV UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never \
    UV_PROJECT_ENVIRONMENT=/opt/venv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project --extra dashboard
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
RUN useradd --uid 1000 --no-create-home --home-dir /tmp app
COPY --link --from=deps /opt/venv /opt/venv
COPY --link --from=app /opt/app /opt/venv
# Streamlit necesita un script de entrada en disco y lee .streamlit/config.toml de la carpeta
# donde arranca; las páginas importan el paquete ya instalado en /opt/venv.
COPY src/lima_rent_mlops/dashboard /app/dashboard
ENV PATH=/opt/venv/bin:$PATH PYTHONUNBUFFERED=1 HOME=/tmp
WORKDIR /app/dashboard
USER 1000
EXPOSE 8501
CMD ["streamlit", "run", "app.py", "--server.port", "8501", "--server.address", "0.0.0.0"]
# Sin la etiqueta del commit: cambiaba el digest en cada push y reiniciaba pods sin cambios.
# El commit queda en la atestación de procedencia y en el tag sha-<commit> de GHCR.
LABEL org.opencontainers.image.source=https://github.com/RenzoAL7/lima-rent-mlops
