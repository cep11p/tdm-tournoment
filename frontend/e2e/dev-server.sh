#!/bin/sh
# Espera el node_modules del servicio frontend. No instala.
set -eu

limit=120
waited=0

while [ ! -x node_modules/.bin/vite ]; do
  if [ "$waited" -ge "$limit" ]; then
    echo "frontend-e2e: node_modules/.bin/vite no apareció en ${limit}s. Arrancá el servicio frontend de desarrollo y esperá a que termine npm install. Este contenedor no instala dependencias." >&2
    exit 1
  fi

  waited=$((waited + 1))
  sleep 1
done

exec npm run dev:e2e
