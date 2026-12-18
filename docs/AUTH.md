# Autenticación y autorización Keycloak

Este documento describe la integración backend con Keycloak: **autenticación** (Slice 2.1), **autorización por permisos** (Slice 2.2), **protección de mutaciones deportivas** (Slice 2.4) y **protección de la API administrativa** (PUB-001A.2).

## Política de acceso

La API administrativa actual vive bajo `/api/v1` y exige autenticación. La autenticación identifica al usuario. La autorización determina qué operación puede realizar. La publicación pública, cuando exista, determinará qué información pueden consultar visitantes anónimos.

| Superficie | Acceso |
|------------|--------|
| `/api/v1/...` | API administrativa autenticada |
| `/api/v1/public/tournaments/{publicId}` | Lectura anónima de la información general de un torneo publicado |
| `/api/v1/public/tournaments/{publicId}/competitions` | Lectura anónima del resumen de competencias singles y dobles de un torneo publicado |
| `/api/v1/public/tournaments/{publicId}/competitions/{competitionId}` | Lectura anónima del detalle de una competencia singles o dobles de ese torneo publicado |
| `/api/v1/public/tournaments/{publicId}/competitions/{competitionId}/groups` | Lectura anónima de grupos, fixture y posiciones de esa competencia |
| `/api/v1/public/tournaments/{publicId}/competitions/{competitionId}/bracket` | Lectura anónima de la llave de esa competencia |
| `/api/v1/public/tournaments/{publicId}/competitions/{competitionId}/results` | Lectura anónima del podio y la clasificación final oficial de esa competencia. El resto de `/api/v1/public/...` sigue sin endpoints |
| `GET /up` | Health check sin autenticación |
| Rutas web de infraestructura | Fuera de la política de la API administrativa |

Todas las rutas administrativas actuales están agrupadas con `auth.keycloak`. Una ruta administrativa nueva queda autenticada por omisión, salvo que se declare fuera de ese grupo.

En la práctica:

- Un visitante anónimo recibe **401** en las rutas administrativas existentes.
- Un usuario autenticado con el permiso de lectura correspondiente puede consultar, aunque no tenga el permiso de escritura.
- Un usuario autenticado sin el permiso necesario recibe **403**.
- Las mutaciones siguen exigiendo autenticación y el permiso de escritura vigente.

El orden de middleware no se reordenó de forma global. `SubstituteBindings` sigue resolviendo el recurso antes de `auth.keycloak`. Por eso, un identificador existente protegido responde 401 sin token, y un identificador inexistente puede responder 404 antes de autenticar. Un usuario autenticado sigue recibiendo 404 para un recurso inexistente. Esa diferencia no expone el contenido del recurso, pero sí puede revelar que el identificador no existe.

Pendiente: autenticar antes del route model binding. Hasta entonces, una solicitud anónima puede recibir 404 para un identificador inexistente antes de recibir 401 por falta de autenticación.

## Permisos de lectura

| Área | Permiso de lectura |
|------|--------------------|
| Torneos y listado de mesas del torneo | `tournaments.view` |
| Competencias | `competitions.view` |
| Jugadores | `players.view` |
| Inscripciones y acreditaciones | `registrations.view` |
| Grupos, impresión JSON/PDF de grupos y listado de enfrentamientos de un grupo | `groups.view` |
| Partidos, detalle e impresión JSON/PDF de enfrentamientos | `matches.view` |
| Posiciones de grupo, competencia y finales | `standings.view` |
| Llaves eliminatorias e impresión de llaves | `brackets.view` |
| Categorías, clubes y formatos de equipos | `catalog.view` |
| Rankings administrativos | Solo autenticación. No existe `rankings.view` |
| `GET /api/v1/me` | Solo autenticación |
| Auditoría | `audit.view` |
| Sistemas de rating | `ratings.manage` |
| Asignación de mesas | `groups.manage` |

Las descargas de PDF (`GET /groups/{group}/print/pdf`, `GET /competitions/{competition}/groups/print/pdf` y `GET /team-ties/{team_tie}/print/pdf`) usan el mismo permiso de lectura que su impresión JSON. El cliente administrativo las pide con el token de sesión. El parámetro `download=1` y `Content-Disposition` se conservan. No hay URLs firmadas ni tokens en la URL.

Los rankings administrativos se consultan autenticados. `organizer`, `scorekeeper` y `player` pueden leerlos. Las escrituras de rankings siguen exigiendo `rankings.manage`.

## Variables de entorno requeridas

Configurar en `backend/.env`:

```env
KEYCLOAK_ISSUER=http://localhost:8180/realms/tdm
KEYCLOAK_OIDC_BASE_URL=http://keycloak:8080/realms/tdm
KEYCLOAK_API_AUDIENCE=tdm-api
KEYCLOAK_FRONTEND_CLIENT_ID=tdm-frontend
KEYCLOAK_DISCOVERY_CACHE_TTL=3600
KEYCLOAK_JWKS_CACHE_TTL=3600
KEYCLOAK_CLOCK_SKEW=60
```

| Variable | Descripción |
|----------|-------------|
| `KEYCLOAK_ISSUER` | Issuer OIDC público del realm (sin barra final). Debe coincidir con el claim `iss` del token y con el `issuer` del documento discovery. |
| `KEYCLOAK_OIDC_BASE_URL` | URL base para discovery y JWKS desde el backend en Docker. Opcional: si no se define, usa `KEYCLOAK_ISSUER`. |
| `KEYCLOAK_API_AUDIENCE` | Valor que debe aparecer en el claim `aud` del access token. |
| `KEYCLOAK_FRONTEND_CLIENT_ID` | Referencia al client SPA; no se usa aún para validar tokens en backend. |
| `KEYCLOAK_DISCOVERY_CACHE_TTL` | TTL de caché del documento `.well-known/openid-configuration`. |
| `KEYCLOAK_JWKS_CACHE_TTL` | TTL de caché del JWKS. |
| `KEYCLOAK_CLOCK_SKEW` | Segundos de tolerancia para `exp` / `nbf`. |

### Issuer público vs URL OIDC interna

| Uso | Variable | Ejemplo (dev Docker) |
|-----|----------|----------------------|
| Validar `token.iss`, comparar `discovery.issuer` | `KEYCLOAK_ISSUER` | `http://localhost:8180/realms/tdm` |
| HTTP discovery + JWKS desde contenedor `app` | `KEYCLOAK_OIDC_BASE_URL` | `http://keycloak:8080/realms/tdm` |

El navegador y el frontend usan `http://localhost:8180`. Keycloak emite tokens con ese issuer. El backend Laravel, dentro de Docker, resuelve discovery/JWKS por hostname de servicio `keycloak:8080`, pero **no** acepta tokens cuyo `iss` sea distinto de `KEYCLOAK_ISSUER`.

La API E2E del puerto 8081 usa el mismo servidor Keycloak y otro realm, `tdm-e2e`. Su issuer es `http://localhost:8180/realms/tdm-e2e`. Un token de un realm no vale en la API del otro. La audiencia `tdm-api` de ese realm no va en el JSON: la aplica `docker/keycloak/ensure-tdm-e2e.sh`, porque un `clientScopes` en el import haría que Keycloak no cree los scopes de serie. El detalle operativo está en [backend/tests/E2e/README.md](../backend/tests/E2e/README.md).

El frontend de ese stack escucha en `:5174` y no lee `frontend/.env`. Su contrato está en `frontend/e2e/env/.env.e2e` (realm `tdm-e2e`, API `:8081`). Vite y el cliente rechazan cualquier otro valor efectivo, incluida una variable de proceso que pise el archivo, y en ese caso no arman la URL de `:8080`. `VITE_KEYCLOAK_REDIRECT_URI` queda sin definir: el login sigue usando el origen, el path y la query de la página, y el logout el origen. El realm ya acepta `http://localhost:5174/*` y `http://127.0.0.1:5174/*`. CORS de `:8081` permite solo esos dos orígenes; es un complemento de la guarda, no el aislamiento.

## Audiencia esperada

El backend valida que el access token incluya `KEYCLOAK_API_AUDIENCE` en el claim `aud` (string o array). No se usa `azp` como reemplazo de `aud`.

En Keycloak, configurar el client de la API (`tdm-api`) como audiencia del token emitido al frontend.

## Claim de roles

Los roles se **leen del token** en cada request autenticado, desde:

```json
realm_access.roles
```

No se persisten en la tabla `users`. La extracción está encapsulada en `KeycloakRoleExtractor` para extender client roles más adelante.

Roles realm previstos:

```text
admin
organizer
scorekeeper
player
```

## Permisos internos

Los roles se traducen a permisos granulares mediante `PermissionService` y `config/permissions.php`. Los permisos **no se persisten**; se calculan en cada request a partir de los roles del token.

Permisos definidos (`App\Enums\Permission`):

```text
tournaments.view | tournaments.manage
competitions.view | competitions.manage
players.view | players.manage
registrations.view | registrations.manage
groups.view | groups.manage | groups.regenerate
standings.view
matches.view | matches.create | matches.delete | matches.record_result | matches.correct_result
brackets.view | brackets.manage | brackets.advance_round
catalog.view | catalog.manage
rankings.manage
ratings.manage
audit.view
users.manage
```

### Mapeo rol → permisos

| Rol Keycloak | Permisos |
|--------------|----------|
| `admin` | Todos (incluye `matches.correct_result`, `ratings.manage` y `audit.view`) |
| `organizer` | Gestión deportiva completa excepto `audit.view`, `users.manage`, `catalog.manage`, `matches.correct_result` y `ratings.manage` |
| `scorekeeper` | Todos los `*.view` + `matches.record_result` |
| `player` | Solo permisos `*.view` |

Roles desconocidos del token (p. ej. `offline_access`) se ignoran.

### Auditoría (Slice 2.5A / 2.5B)

Las operaciones deportivas críticas auditadas se registran explícitamente desde Actions (ver [AUDIT.md](./AUDIT.md)). El permiso `audit.view` protege la consulta de auditoría y está asignado únicamente a `admin`.

## Usuario local

- Identidad estable: claim `sub` → columna `users.keycloak_id`.
- Sincronización JIT en el middleware (`SyncKeycloakUserAction`).
- No se busca por email; no se guardan tokens, roles ni permisos en BD.
- Usuarios Keycloak nuevos reciben una contraseña aleatoria hasheada (columna legacy `password` sigue siendo NOT NULL).

## Contexto autenticado

Tras validar el JWT, `AuthenticateKeycloak` adjunta:

| Atributo de request | Contenido |
|---------------------|-----------|
| `keycloak_identity` | `AuthenticatedIdentity` (roles y claims internos) |
| `authenticated_context` | `AuthenticatedContext` (usuario local + permisos resueltos) |

Los middlewares y controllers reutilizan este contexto; **no se vuelve a decodificar el JWT**.

## Middleware

| Alias | Clase | Función |
|-------|-------|---------|
| `auth.keycloak` | `AuthenticateKeycloak` | Valida Bearer token, sincroniza usuario, expone contexto |
| `permission:{permiso}` | `EnsurePermission` | Exige autenticación previa y permiso concreto |

Ejemplo:

```php
Route::middleware(['auth.keycloak', 'permission:tournaments.manage'])
    ->post('tournaments', ...);
```

## Contratos de error

Autenticación (`401`):

```json
{
  "message": "No autenticado.",
  "code": "unauthenticated"
}
```

Autorización (`403`):

```json
{
  "message": "No autorizado.",
  "code": "forbidden"
}
```

Los detalles técnicos (firma, issuer, permiso faltante) se registran en logs sin exponer el token ni información sensible al cliente.

## Endpoint `/api/v1/me`

```http
GET /api/v1/me
Authorization: Bearer <access_token>
```

Respuesta exitosa:

```json
{
  "data": {
    "id": 1,
    "keycloak_id": "subject-opaco",
    "name": "Usuario de prueba",
    "email": "usuario@example.com",
    "roles": ["organizer"],
    "permissions": ["tournaments.view", "tournaments.manage"],
    "capabilities": {
      "table_allocation_enabled": false
    }
  }
}
```

`capabilities` describe el sistema, no al usuario. `table_allocation_enabled` es el booleano de `TableAllocation::enabled()` (`TABLE_ALLOCATION_ENABLED`). No es un permiso y no autoriza ninguna operación. La SPA lo toma del perfil y no lo guarda en otro lado. Si el valor no es true —también si el campo falta o `/me` falló— no muestra la asignación de mesas ni consulta sus endpoints. El permiso sigue exigiéndose cuando el valor es true.

## Autenticación vs autorización vs dominio

| Capa | Responsabilidad | Implementación |
|------|-----------------|----------------|
| **Autenticación** | Validar JWT, resolver usuario | `auth.keycloak` |
| **Autorización** | ¿Tiene permiso para intentar la operación? | `permission:*`, `PermissionService` |
| **Reglas de dominio** | ¿El estado lo permite? | Guards existentes (`CompetitionStructureGuard`, etc.) |

Los permisos **no reemplazan** los Domain Guards ni viceversa.

## Matriz de acceso API

**La API administrativa no posee lecturas ni escrituras anónimas** bajo `/api/v1`. Las lecturas exigen `auth.keycloak` y el permiso de lectura correspondiente, salvo rankings y `/me`, que exigen solo autenticación. Las mutaciones exigen `auth.keycloak` y el permiso de escritura vigente.

Excepciones deliberadas fuera de esa política: `GET /up`, las rutas web de infraestructura, `GET /api/v1/public/tournaments/{publicId}`, `GET /api/v1/public/tournaments/{publicId}/competitions`, `GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}`, `GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}/groups`, `GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}/bracket` y `GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}/results`. Esas lecturas no usan `auth.keycloak`, no aceptan escrituras y responden 404 con el mensaje del torneo si el UUID no existe, es inválido o el torneo no está publicado. El detalle, los grupos, la llave y los resultados, con el torneo ya publicado, responden 404 con el mismo mensaje de competencia si el id es inválido, no existe, pertenece a otro torneo o es de equipos. Una competencia publicada sin llave responde 200, no 404. Una competencia publicada que todavía no está finalizada responde 200 en resultados, con `available: false`. Una competencia finalizada sin clasificación persistida responde 500 con un mensaje genérico: no se presenta como competencia inexistente ni como resultado todavía no disponible. Un token administrativo no omite ese control. El listado no incluye equipos, nombres ni la configuración que sí muestra el detalle. El detalle no incluye nombres de participantes. Los grupos, la llave y los resultados publican nombre y apellido del integrante y el id de la inscripción, y no publican apodo, club, categoría personal, acreditación, motivo, notas ni `player_id`. Los resultados tampoco publican `source`, el snapshot administrativo ni la procedencia. La llave tampoco publica `group_id`, el nombre interno del cuadro, mesas, placeholders ni el campeón del recurso de impresión. PRIV-001 queda pendiente antes de usar nombres reales en producción. Publicar no abre el resto de la API. El prefijo público está delimitado: `api/v1/publicity` sigue siendo administrativo. El límite inicial es `throttle:120,1` por IP, compartido por esas lecturas. Hay que reevaluarlo en PUB-008, cuando varios participantes puedan compartir la misma red. La respuesta, incluidas la 404 y la 500 de resultados, envía `Cache-Control: no-store, private`: un navegador o un intermediario no reutiliza un torneo ya despublicado. No hay caché de aplicación. Una pantalla que permanece abierta sigue mostrando la última consulta hasta que se vuelve a pedir.

| Área | Lecturas autenticadas | Permiso de lectura | Mutaciones protegidas | Permiso de escritura |
| ---- | --------------------- | ------------------ | --------------------- | -------------------- |
| **Autenticación** | `GET /api/v1/me` | Solo autenticación | — | — |
| **Torneos** | `GET /tournaments`, `GET /tournaments/{tournament}` | `tournaments.view` | `POST /tournaments`, `PUT/PATCH /tournaments/{tournament}`, `POST /tournaments/{tournament}/close`, `POST /tournaments/{tournament}/publish`, `POST /tournaments/{tournament}/unpublish` | `tournaments.manage` |
| **Mesas** | `GET /tournaments/{t}/playing-tables` | `tournaments.view` | `POST /tournaments/{t}/playing-tables`, `PUT/PATCH /tournaments/{t}/playing-tables/{table}`, `DELETE /tournaments/{t}/playing-tables/{table}` | `tournaments.manage` |
| **Competencias** | `GET /tournaments/{t}/competitions`, `GET /competitions/{c}` | `competitions.view` | `POST /tournaments/{t}/competitions`, `PUT/PATCH /competitions/{c}` | `competitions.manage` |
| **Posiciones** | `GET /competitions/{c}/standings`, `GET /competitions/{c}/final-standings`, `GET /groups/{g}/standings` | `standings.view` | — | — |
| **Jugadores** | `GET /players`, `GET /players/{player}` | `players.view` | `POST /players`, `PUT/PATCH /players/{player}`, `DELETE /players/{player}` | `players.manage` |
| **Inscripciones** | `GET /competitions/{c}/registrations`, `GET /competitions/{c}/check-in` | `registrations.view` | `POST /competitions/{c}/registrations`, `POST .../registrations/bulk`, mutaciones de acreditación | `registrations.manage` |
| **Grupos** | `GET /competitions/{c}/groups`, `GET /groups/{g}/players`, `GET /groups/{g}/team-ties`, impresión JSON/PDF de grupos | `groups.view` | Crear grupo, asignar jugador, round-robin, desempate, estado | `groups.manage` |
| **Asignación de mesas** | `GET /tournaments/{t}/table-allocation`, `GET /groups/{g}/table-status` | `groups.manage` | `PUT /groups/{g}/playing-table`, `POST/DELETE /groups/{g}/check-in-exception` | `groups.manage`. Con el motor apagado, 404 después del permiso |
| **Asignación de mesas (administración)** | — | — | `POST /tournaments/{t}/table-allocation/{pause,resume,recalculate}`, `POST /tournaments/{t}/playing-tables/{table}/failure` | `tournaments.manage`. Con el motor apagado, 404 después del permiso |
| **Grupos (regeneración)** | — | — | `POST /competitions/{c}/groups/regenerate-random` | `groups.regenerate` |
| **Grupos (generación inicial)** | — | — | `POST /competitions/{c}/groups/random-generate` | `groups.manage` |
| **Llaves** | `GET /competitions/{c}/bracket`, `GET /competitions/{c}/bracket/print` | `brackets.view` | `POST /competitions/{c}/bracket` | `brackets.manage` |
| **Llaves (rondas)** | — | — | `POST /brackets/{b}/next-round` | `brackets.advance_round` |
| **Partidos** | `GET /competitions/{c}/games`, `GET /games/{game}` | `matches.view` | `POST /competitions/{c}/games` | `matches.create` |
| **Enfrentamientos** | `GET /team-ties/{team_tie}`, impresión JSON/PDF | `matches.view` | `POST /team-tie-games/{team_tie_game}/lineup` | `groups.manage` |
| **Partidos (eliminación)** | — | — | `DELETE /games/{game}` | `matches.delete` |
| **Partidos (resultados)** | — | — | `POST /games/{game}/sets` | `matches.record_result` |
| **Partidos (corrección)** | — | — | `POST /games/{game}/corrections` | `matches.correct_result` |
| **Rankings** | `GET /rankings`, `GET /rankings/{ranking}`, standings e historial | Solo autenticación | Alta, edición, baja y reglas | `rankings.manage` |
| **Sistemas de rating** | `GET/POST /rating-systems`, versiones | `ratings.manage` | Alta, edición y publicación | `ratings.manage` |
| **Auditoría** | `GET /audit-logs`, `GET /audit-logs/{activity}` | `audit.view` | — | — |
| **Catálogo** | `GET /categories`, `GET /clubs`, `GET /team-tie-formats`, `GET /team-tie-formats/{team_tie_format}` | `catalog.view` | — (sin CRUD en este slice) | — |

El estado de asignación se lee por `GET /groups/{g}/table-status` y `GET /tournaments/{t}/table-allocation`, ambos con `groups.manage`. `scorekeeper` no ve ese estado y sigue cargando resultados con `matches.record_result`. El catálogo sigue en `tournaments.manage` y no depende del flag.

`table_allocation_enabled` no sustituye un permiso. Con `TABLE_ALLOCATION_ENABLED=false`, las rutas de asignación de las dos filas anteriores responden 404 después de autenticación y permiso. El orden efectivo es `SubstituteBindings`, `auth.keycloak`, `permission`, `table.allocation`. Un 404 de mesa de otro torneo sigue saliendo del binding, antes de la sesión. Poner el flag en `true` vuelve a exponer esas rutas; no es el procedimiento de reactivación operativa, que está sin aprobar ([DOMAIN.md](./DOMAIN.md#asignación-automática-de-mesas-tables-3)).

Las rutas del contrato manual (`playing-table-options`, `DELETE .../playing-table`, `POST/DELETE .../games/{game}/call`) no están registradas.

Los sistemas de rating exigen `ratings.manage` tanto para listar y consultar como para crear y editar.

Las rutas administrativas autentican una sola vez mediante el grupo `auth.keycloak` de `routes/api.php`. Los permisos se declaran con `permission:*`.

### Diferencia 401 / 403 / 422

| Código | Cuándo | Ejemplo |
|--------|--------|---------|
| **401** | Sin token o token inválido | `GET /tournaments` o `POST /players` sin `Authorization` |
| **403** | Autenticado pero sin permiso | `scorekeeper` intenta crear jugador |
| **422** | Permiso OK, regla de dominio falla | `organizer` inscribe con competencia bloqueada |

## Validación JWT (resumen)

- Librería: `firebase/php-jwt`
- Algoritmo permitido: `RS256`
- Claims validados: firma, `kid`, `iss`, `exp`, `nbf` (si existe), `aud`, `sub`
- Discovery OIDC y JWKS cacheados (sin HTTP por request)

## Tests

Helper: `Tests\Support\ActsAsKeycloakUser` (trait en `TestCase`).

```php
$this->actingAsKeycloak(['organizer']);
$this->keycloakAuthHeaders(['scorekeeper']);
```

Los tests usan JWT firmados localmente y HTTP fake para OIDC/JWKS; no dependen de Keycloak real.

## Keycloak en Docker (desarrollo local)

Keycloak forma parte de `docker compose`:

| Parámetro | Valor |
|-----------|-------|
| Imagen | `quay.io/keycloak/keycloak:26.0.8` |
| Servicio | `keycloak` |
| URL navegador | `http://localhost:8180` |
| Realm import | `docker/keycloak/import/tdm-realm.json` |
| Persistencia | volumen `keycloak_data` |

Arranque:

```bash
docker compose up -d
```

Verificar discovery:

```bash
curl -s http://localhost:8180/realms/tdm/.well-known/openid-configuration | jq .issuer
# "http://localhost:8180/realms/tdm"
```

### Realm `tdm`

Importado automáticamente con `--import-realm` en el primer arranque (si el realm no existe aún).

**Realm roles:** `admin`, `organizer`, `scorekeeper`, `player` (compatibles con `KeycloakRoleExtractor` → `realm_access.roles`).

**Clients:**

| Client | Uso |
|--------|-----|
| `tdm-frontend` | SPA pública, Standard Flow + PKCE S256 |
| `tdm-api` | Audiencia del access token (no login) |

**Audience mapper:** client scope `tdm-api-audience` agrega `tdm-api` al claim `aud` del access token emitido para `tdm-frontend`.

**Usuarios demo (solo desarrollo):** `admin`, `organizer`, `scorekeeper`, `player` — password = username. Emails: `*@tdm.local`.

**Consola admin:** `http://localhost:8180/admin` — bootstrap `admin` / `admin`.

### Reset del realm importado

`--import-realm` **no sobrescribe** un realm existente. Para aplicar cambios en `tdm-realm.json` desde cero:

```bash
docker compose down
docker volume rm tdm-tournoment_keycloak_data
docker compose up -d
```

Tras cambios de configuración Keycloak en Laravel:

```bash
docker compose exec app php artisan config:clear
docker compose exec app php artisan cache:clear
```

### Acceso desde LAN

El acceso LAN está pensado solo para pruebas locales de desarrollo. El realm import incluye `localhost` y `127.0.0.1`. Para abrir el frontend desde otra máquina (`http://192.168.x.x:5173`, `http://10.x.x.x:5173` o `http://172.16.x.x`–`172.31.x.x:5173`), agregar en Keycloak Admin las URIs/orígenes de ese origen al client `tdm-frontend` (redirect `http://<IP>:5173/*`, web origin `http://<IP>:5173` y post logout igual al redirect).

En desarrollo (`import.meta.env.DEV`, modo `development`, HTTP y puerto 5173), si el hostname es una IPv4 privada de esos rangos, el frontend usa el origen de la página como URL de Keycloak. Vite reenvía `/realms` y `/resources` al servicio Keycloak y reescribe las URLs públicas `http://localhost:8180` para que el login quede en ese mismo origen. El issuer de los tokens sigue siendo `KEYCLOAK_ISSUER`. En localhost y `127.0.0.1` se conserva `VITE_KEYCLOAK_URL`.

El proxy de Vite existe solo en el servidor de desarrollo. Reescribe cookies (`Secure` y `SameSite=None` → `SameSite=Lax`) únicamente cuando el host de la petición es una IP privada de LAN, para que el login HTTP local pueda completar el flujo. Ese tráfico viaja sin TLS: las cookies dejan de exigir `Secure` y `SameSite=Lax` no equivale a `SameSite=None`. No forma parte del build de producción ni del servidor E2E.

CORS de la API de desarrollo (`APP_ENV=local` y sin `E2E_STACK`) acepta orígenes HTTP de esas redes privadas en el puerto 5173, con octetos entre 0 y 255. Los orígenes configurados en `CORS_ALLOWED_ORIGINS` siguen valiendo. `supports_credentials` permanece en `false`. No hay comodín general.

En HTTP, una IP de la red local no es un contexto seguro: el navegador no expone `crypto.subtle` ni `crypto.randomUUID`, que Keycloak usa para PKCE. El polyfill se instala solo en ese contexto de desarrollo HTTP LAN, y solo cuando esas funciones faltan. Conserva `crypto.getRandomValues` y PKCE S256. No se instala en producción, en contexto seguro ni en E2E. Si en producción no hay WebCrypto, el login no recibe un reemplazo y falla de forma explícita.

El entorno E2E aislado (`:5174`, API `:8081`, realm `tdm-e2e`) conserva `VITE_KEYCLOAK_URL`, no registra el proxy LAN y no acepta automáticamente orígenes LAN de desarrollo.

En producción se respeta `VITE_KEYCLOAK_URL`. No se asume que el dominio de la aplicación publique un proxy hacia Keycloak. Las instalaciones productivas requieren HTTPS: Keycloak, el frontend y la API deben servirse en un contexto seguro. HTTP queda limitado a pruebas locales.

### Portal público y Keycloak

Las rutas bajo `/p` son públicas (`meta.public: true`, `requiresAuth: false`) y no inician Keycloak al entrar por ellas: `/p/:publicId`, `/p/:publicId/competitions/:competitionId` y el comodín `/p/:pathMatch(.*)*`, que muestra «Consulta no disponible» para cualquier otra dirección bajo `/p` sin redirigir al login. Fuera de `/p` no hay comodín público: las rutas administrativas siguen exigiendo sesión. Desde el portal, el login se alcanza con el enlace explícito «Administración» del menú «Más opciones». El detalle está en [DOMAIN.md](./DOMAIN.md#navegación-de-la-ficha-pública).

### Pendientes de red local

No se resuelven en PUB-005H. Se registran acá porque dependen de Keycloak y de la red; la tabla general de la consulta pública está en [DOMAIN.md](./DOMAIN.md#pendientes-de-la-consulta-pública).

| Id | Pendiente |
|---|---|
| TEST-015 | Probar el acceso administrativo desde la LAN: login y logout desde otra máquina, cambio de IP del equipo anfitrión y redirecciones de Keycloak con orígenes no registrados. |

---

## Frontend (Slice 2.3)

Integración Vue con **Authorization Code Flow + PKCE (S256)** mediante `keycloak-js` (v26.2.4). Los tokens permanecen en memoria administrados por el adaptador; **no** se guardan en `localStorage`, `sessionStorage` ni cookies propias.

### Diferencia backend vs frontend administrativo

| Capa | Comportamiento |
|------|----------------|
| **Backend** | Las lecturas administrativas exigen token. Un anónimo recibe 401. |
| **Frontend administrativo** | Las rutas sin metadata pública exigen login. Con `VITE_KEYCLOAK_ON_LOAD=login-required`, el guard inicializa Keycloak y el cliente administrativo envía el token. |
| **Consulta pública** | `/p/:publicId` declara `meta.public` y `requiresAuth: false`. No inicializa Keycloak, no llama `/me` y usa un cliente sin `Authorization`. |

La UI **no calcula permisos desde roles**: `GET /api/v1/me` es la fuente de verdad para roles y permisos mostrados en navegación y botones.

### Variables de entorno (`frontend/.env`)

Copiar desde `frontend/.env.example`:

```env
VITE_KEYCLOAK_URL=http://localhost:8180
VITE_KEYCLOAK_REALM=tdm
VITE_KEYCLOAK_CLIENT_ID=tdm-frontend
VITE_KEYCLOAK_ON_LOAD=login-required
```

| Variable | Requerida | Descripción |
|----------|-----------|-------------|
| `VITE_KEYCLOAK_URL` | Sí | URL base del servidor Keycloak. En `localhost` y `127.0.0.1` se usa tal cual. Desde otro host, el navegador usa el origen de la página. |
| `VITE_KEYCLOAK_REALM` | Sí | Realm OIDC. |
| `VITE_KEYCLOAK_CLIENT_ID` | Sí | Client ID público del frontend (`tdm-frontend`). |
| `VITE_KEYCLOAK_REDIRECT_URI` | No | Origen permitido, no la ruta. Sin definir, cada `init` y cada `login` usan el origen de la página más su path y query. Si se define, tiene que ser ese mismo origen (`http://localhost:5173` o con barra final): la ruta sigue saliendo de la página. Otro origen, un path, una query o un fragmento hacen fallar el arranque y no se reescriben. El logout usa el origen, sin path. |
| `VITE_KEYCLOAK_SILENT_CHECK_SSO_REDIRECT_URI` | No | Solo para SSO silencioso futuro. |
| `VITE_KEYCLOAK_ON_LOAD` | No | `login-required` (default) o `check-sso`. |
| `VITE_API_URL` | No | Si no se define, usa `http://<mismo-host-que-la-página>:8080/api/v1`. |

**Importante:** toda URL desde la que se acceda al frontend (`http://localhost:5173`, `http://192.168.x.x:5173`, etc.) debe estar registrada en Keycloak como **Valid redirect URI**, **Web origin** y **Post logout redirect URI**.

### Cliente Keycloak `tdm-frontend`

Configurado en el realm import (`docker/keycloak/import/tdm-realm.json`):

| Parámetro | Valor |
|-----------|-------|
| Client type | `public` |
| Standard Flow | enabled |
| PKCE | `S256` |
| Direct Access Grants | disabled |
| Valid redirect URIs | `http://localhost:5173/*`, `http://127.0.0.1:5173/*` |
| Web origins | `http://localhost:5173`, `http://127.0.0.1:5173` |
| Post logout redirect URIs | `http://localhost:5173/*`, `http://127.0.0.1:5173/*` |

Para acceso LAN, agregar manualmente `http://<IP-LAN>:5173/*` y el web origin correspondiente.

### Audiencia API en el token del frontend

El access token emitido para `tdm-frontend` debe incluir `tdm-api` en el claim `aud`. El realm import incluye el client scope `tdm-api-audience` con mapper `oidc-audience-mapper`. Sin esto, el backend rechazará el JWT aunque Keycloak autentique correctamente.

### Bootstrap de la aplicación

La SPA es una sola. Una ruta es pública únicamente si `meta.public === true` y `meta.requiresAuth === false`. Omitir esa metadata no la vuelve pública: el guard sigue exigiendo autenticación.

En `/p/:publicId` no se inicializa Keycloak, no se muestra `AuthLoadingView` y no se redirige al login. El layout es `PublicLayout`, sin la barra administrativa ni el perfil. El cliente de `publicHttpClient.js` reutiliza la resolución de URL de la API y no adjunta el Bearer, aunque haya una sesión administrativa en memoria.

En una ruta administrativa el guard inicializa Keycloak una sola vez, con `login-required` y PKCE S256. No se reemplazó ese modo por `check-sso`. Si la navegación sale del portal antes de que exista sesión, `history.replaceState` deja la URL de destino como página actual antes de `init`, para que la redirect URI y el retorno conserven path, query y fragmento. Una sesión ya iniciada no se cierra al abrir el portal ni al volver.

1. Montar Pinia y el router. En una ruta administrativa, mostrar `AuthLoadingView` hasta completar auth.
2. Inicializar Keycloak (`pkceMethod: 'S256'`, `checkLoginIframe: false`). La redirect URI se calcula en ese momento y otra vez en cada `login`: origen + path + query de la página. El fragmento no entra en la redirect URI; si es un ancla de la aplicación, se guarda en `sessionStorage` asociado al `state` de ese intento y se consume una sola vez al volver. No es un token.
3. Si hay sesión, `router.replace` con `force` confirma path, query y fragmento, sin esperar esa promesa: el guard espera `isReady` y esperarla dejaría el arranque trabado. `replace` actualiza la navegación pendiente en el acto, así la navegación inicial no reescribe el callback. Un rechazo que no sea un fallo de navegación (abortada, cancelada o duplicada) queda como error de sesión. Keycloak limpia el callback con `history.replaceState` y conserva `history.state`; sin este replace, Vue Router volvería a escribir esa URL al cerrar la navegación inicial.
4. Cargar `GET /api/v1/me`.
5. Solo entonces mostrar `AppLayout` y el router administrativo.

Un callback OAuth en la query es `code` + `state` + `session_state`, o `error` + `state`. Esos parámetros se sacan de la redirect URI. `code`, `state` o `error` solos forman parte de la query de la página y se conservan. El logout redirige al origen (`window.location.origin`), sin la ruta interna. Los tokens siguen solo en memoria.

Estados visuales: “Iniciando sesión…”, “Cargando perfil…”, error de configuración, error de conexión con botón reintentar.

`checkLoginIframe: false` evita iframes silenciosos que suelen fallar en desarrollo por cookies de terceros; el SSO silencioso requeriría página dedicada y `VITE_KEYCLOAK_SILENT_CHECK_SSO_REDIRECT_URI`.

### Store, interceptores y permisos en UI

- **Store Pinia** (`stores/auth.js`): `isReady`, perfil, roles, permisos desde `/me`, `hasPermission`, login/logout.
- **Interceptor Axios**: Bearer token tras `updateToken(30)`; refresh concurrente deduplicado; `401` → limpiar sesión y login Keycloak (sin loops); `403` → conservar sesión, mensaje “No tenés permiso para realizar esta acción.”
- **Guards de router**: rutas de escritura con `meta.permission`; acceso denegado → `/forbidden`.
- **Navegación**: ítems filtrados por permiso (`tournaments.view`, `players.view`).
- **Botones protegidos** según permisos de `/me`:
  - Torneos: `tournaments.manage`
  - Mesas del torneo: `tournaments.manage`
  - Competencias: `competitions.manage`
  - Jugadores: `players.manage` (crear, editar, activar/desactivar, eliminar)
  - Inscripciones: `registrations.manage`
  - Grupos: `groups.manage` (estructura, round-robin, desempates, estados y, si el motor está encendido, mesa del grupo)
  - Regeneración de grupos: `groups.regenerate`
  - Llave: `brackets.manage`, avance de ronda: `brackets.advance_round`
  - Carga de resultados: `matches.record_result`

Las vistas de lectura permanecen accesibles; solo se ocultan controles de escritura. Los datos deportivos siguen visibles aunque el usuario no pueda editarlos.

### Logout

`keycloak.logout({ redirectUri })` tras limpiar el store local. `redirectUri` es el origen de la página, no la ruta en la que estaba el usuario. No basta con borrar estado en Pinia ni redirigir localmente.

### Comportamiento ante errores (manual)

| Escenario | Comportamiento esperado |
|-----------|-------------------------|
| Faltan variables Keycloak | Mensaje claro en pantalla de carga; la app administrativa no se muestra. |
| Keycloak no responde | Error de conexión recuperable con reintentar. |
| `/me` no responde (red) | Error recuperable; sesión Keycloak conservada; botón reintentar. |
| `/me` responde `401` | Limpiar sesión local; redirect a login Keycloak. |
| Mutación responde `403` | Mensaje de permiso; **no** logout. |
| Rol `organizer` | Gestión deportiva completa (jugadores, inscripciones, grupos, llaves, partidos, resultados). |
| Rol `scorekeeper` | Consulta todo; carga resultados; no modifica estructuras ni jugadores. |
| Rol `player` | Consulta datos; no ve acciones de edición ni carga de resultados. |
| Ruta sin permiso (URL directa) | `ForbiddenView`. |
| Logout | Sesión Keycloak terminada; store limpio. |

## Postergado a slices futuros

- Permisos por torneo/club
- Propagación automática de ganador corregido a rondas posteriores de la llave (Slice 2.7)
- CRUD visual de catálogo (categorías/clubes)
- Listado general de torneos publicados (PUB-012). Las pantallas públicas por torneo ya existen; ver [DOMAIN.md](./DOMAIN.md#publicación-del-torneo).
- Administración de usuarios
- Vínculo usuario-jugador
