#!/usr/bin/env bash
# Actualiza en el bucket la serie trimestral de alquiler/m² del BCRP.
# El BCRP responde 403 a las IP de los datacenters (OCI incluida), así que esta serie no se
# puede bajar desde el clúster: se descarga desde una red que sí responde (tu Mac) y se sube
# con el OCI CLI, sin poner las claves S3 en el Mac. Basta con correrlo una vez por trimestre.
# Uso: scripts/actualizar-bcrp.sh   (BUCKET=lima-rent-mlops por defecto)
set -euo pipefail

BUCKET="${BUCKET:-lima-rent-mlops}"
KEY="silver/bcrp_alquiler_m2.parquet"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

DATA_URI="$tmp" uv run lima-rent context --solo bcrp
oci os object put --bucket-name "$BUCKET" --name "$KEY" --file "$tmp/$KEY" --force > /dev/null
echo "Subido s3://$BUCKET/$KEY"
