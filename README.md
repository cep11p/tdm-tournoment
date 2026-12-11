# Torneos TDM

Aplicación de gestión de torneos de tenis de mesa (backend Laravel + frontend Vue 3 + Keycloak).

## Arranque rápido (desarrollo local)

```bash
cp .env.example .env
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env

docker compose up -d
```

Si es la primera vez con Laravel:

```bash
docker compose exec app php artisan key:generate
docker compose exec app php artisan migrate --seed
```

Tras cambiar variables Keycloak o `.env` del frontend:

```bash
docker compose restart frontend
docker compose exec app php artisan config:clear
docker compose exec app php artisan cache:clear
```

## URLs

| Servicio | URL |
|----------|-----|
| Frontend | http://localhost:5173 |
| API | http://localhost:8080 |
| Frontend E2E | http://localhost:5174 |
| API E2E | http://localhost:8081 |
| Keycloak | http://localhost:8180 |
| Keycloak Admin | http://localhost:8180/admin |

## Usuarios demo (solo desarrollo)

Contraseña = username en todos los casos:

| Usuario | Rol |
|---------|-----|
| `admin` | admin |
| `organizer` | organizer |
| `scorekeeper` | scorekeeper |
| `player` | player |

Consola admin Keycloak: `admin` / `admin` (bootstrap, solo dev).

## Keycloak

Keycloak se levanta con `docker compose` e importa el realm `tdm` desde `docker/keycloak/import/tdm-realm.json`.

- Realm de desarrollo: `tdm`
- Realm de la API E2E (`:8081`) y del frontend `:5174`: `tdm-e2e`, en el mismo Keycloak. No comparte redirects con `:5173`.
- Client frontend: `tdm-frontend`
- Client API (audiencia): `tdm-api`

Ver [docs/AUTH.md](docs/AUTH.md) para detalle de issuer público vs URL OIDC interna.

### Reset del realm en desarrollo

`--import-realm` no sobrescribe un realm existente. Para forzar re-import:

```bash
docker compose down
docker volume rm tdm-tournoment_keycloak_data
docker compose up -d
```

(`docker compose down -v` elimina también el volumen de MariaDB.)

## Documentación

- [docs/DOMAIN.md](docs/DOMAIN.md) — dominio. La asignación automática de mesas (TABLES-3) está en standby: el flag `TABLE_ALLOCATION_ENABLED` sale en `false` si no se define.
- [docs/AUTH.md](docs/AUTH.md) — autenticación y autorización. La capacidad del motor no es un permiso.
- [docs/AUDIT.md](docs/AUDIT.md) — auditoría
- [frontend/README.md](frontend/README.md) — frontend Vue y Playwright en los dos modos del flag
- [backend/tests/Concurrency/README.md](backend/tests/Concurrency/README.md) — suite de concurrencia en MariaDB (base aislada `tdm_concurrency`)
- [backend/tests/E2e/README.md](backend/tests/E2e/README.md) — base aislada `tdm_e2e`, reset, API en el puerto 8081 y frontend en el puerto 5174

`backend/README.md` es el texto de Laravel, no la guía del proyecto.

## Alcance

Esta configuración (`start-dev`, `sslRequired: none`, usuarios demo, admin/admin) es **solo para desarrollo local**. No usar en producción.
