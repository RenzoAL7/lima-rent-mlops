# syntax=docker/dockerfile:1
# Sitio público de Lima Rent: HTML, CSS y JS estáticos con Nginx sin root (usuario 101, puerto
# 8080). Los datos los pide el navegador a /api/sitio, así que la imagen solo cambia cuando
# cambia site/ y no hay que reconstruirla cada semana. Misma base que el sitio de Peru Spend
# Tracker: el nodo ya tiene esas capas.
FROM nginxinc/nginx-unprivileged:1.31.7-alpine@sha256:b5047b9b76845eac124358373c6852377c52e4b05834a47647e955dd91cb8f1e
ARG SOURCE_DATE_EPOCH
COPY --link docker/nginx-site.conf /etc/nginx/conf.d/default.conf
COPY --link site /usr/share/nginx/html
LABEL org.opencontainers.image.source=https://github.com/RenzoAL7/lima-rent-mlops
