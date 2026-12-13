# Frontend (Vue 3)

Base inicial del frontend para la aplicacion de torneos de tenis de mesa, separada del backend Laravel.

## Stack

- Vue 3 + Vite
- Vue Router
- Pinia
- Axios
- Tailwind CSS
- Heroicons
- keycloak-js (OIDC + PKCE)

## Variables de entorno

Copiar `.env.example` a `.env` y ajustar segun entorno:

```bash
cp .env.example .env
```

Variables **obligatorias** para Keycloak:

```env
VITE_KEYCLOAK_URL=http://localhost:8180
VITE_KEYCLOAK_REALM=tdm
VITE_KEYCLOAK_CLIENT_ID=tdm-frontend
VITE_KEYCLOAK_ON_LOAD=login-required
```

Variable opcional:

- `VITE_API_URL` — si no se define, el cliente usa `http://<hostname-de-la-pagina>:8080/api/v1`. Así funciona en la PC (`localhost`) y en el celular (IP de la LAN) sin cambiar `.env`.

**Importante:** Vite lee `.env` al iniciar el dev server. Tras cambiar variables, reiniciar el contenedor frontend:

```bash
docker compose restart frontend
```

## Levantar frontend con Docker

Desde la raiz del proyecto:

```bash
docker compose up frontend
```

La app queda disponible en [http://localhost:5173](http://localhost:5173).

Keycloak debe estar accesible en [http://localhost:8180](http://localhost:8180) (servicio `keycloak` del compose).

Desde otro dispositivo en la misma Wi-Fi (reemplazar por la IP de la PC):

```text
http://192.168.x.x:5173
```

Para acceso LAN, agregar manualmente en Keycloak Admin (`tdm-frontend` → Valid redirect URIs / Web origins):

```text
http://<IP-LAN>:5173/*
http://<IP-LAN>:5173
```

## Pruebas E2E (Playwright)

Pruebas de punta a punta con [Playwright Test](https://playwright.dev) en `e2e/`. Recorren la aplicación real en Chromium: login por Keycloak, navegación y verificación contra las respuestas de la API.

### Requisitos

- Ubuntu (u otro Linux soportado por Playwright) con Node 22: las pruebas se ejecutan **desde el host**, no desde el contenedor `frontend` (Alpine no es compatible con los navegadores de Playwright).
- El stack de Docker **levantado** (`docker compose up -d` en la raíz): frontend en `:5173`, API en `:8080` y Keycloak en `:8180`. La configuración no arranca servidores.
- La base de desarrollo con los datos demo del seeder (torneo «Torneo Demo TDM»).

### Instalación

```bash
cd frontend
npm install                        # incluye @playwright/test (devDependency)
npx playwright install chromium    # descarga Chromium en ~/.cache/ms-playwright
```

Si `node_modules` lo creó el contenedor (dueño root), instalar las dependencias desde él (`docker compose exec frontend npm install`) y ejecutar solo `npx playwright install chromium` en el host. Si Chromium reclama librerías del sistema: `sudo npx playwright install-deps chromium`.

### Variables de entorno

Las credenciales no se guardan en el repositorio. Se leen de variables de entorno o de `e2e/.env.e2e`, excluido de Git:

```bash
cp e2e/.env.e2e.example e2e/.env.e2e
# completar con un usuario de desarrollo con rol organizer
```

| Variable | Uso |
|----------|-----|
| `E2E_ORGANIZER_USERNAME` / `E2E_ORGANIZER_PASSWORD` | Usuario con rol organizer (obligatorias). |
| `E2E_BASE_URL` | URL del frontend (por defecto `http://localhost:5173`). |
| `E2E_DEMO_TOURNAMENT` | Torneo que recorren las pruebas (por defecto `Torneo Demo TDM`). |
| `E2E_REQUIRE_DATA` | Con `1`, un escenario sin datos demo **falla** en lugar de quedar omitido. |
| `E2E_EXPECT_TABLE_ALLOCATION` | `true` o `false`. Exige que `GET /api/v1/me` devuelva ese `data.capabilities.table_allocation_enabled`. Si no coincide, la corrida **falla**. Vacío: cada escenario usa la capacidad real y **omite** el modo contrario (anotación `modo`). No simula `/me` ni usa variables `VITE_*`. |

### Ejecución

```bash
npm run test:e2e                         # todas las pruebas, según la capacidad real
npm run test:e2e -- --headed             # viendo el navegador
E2E_REQUIRE_DATA=1 npm run test:e2e      # un escenario sin datos demo falla
```

El modo lo define el backend (`TABLE_ALLOCATION_ENABLED`), no el frontend. Para validar los dos hay que ejecutar la suite dos veces, con el flag efectivo en cada valor:

```bash
E2E_EXPECT_TABLE_ALLOCATION=false npm run test:e2e
E2E_EXPECT_TABLE_ALLOCATION=true npm run test:e2e
```

Una corrida en la que los escenarios de ese modo quedaron omitidos no valida ese modo. El resumen distingue `passed`, `failed` y `skipped`. En el reporte, `modo` es omisión por el otro estado del flag y `sin-datos` es omisión por datos demo.

### Flag del backend

`TABLE_ALLOCATION_ENABLED` se lee en `backend/config/tdm.php` (por defecto `false`). Sin `php artisan config:cache`, PHP-FPM toma `backend/.env` en cada request. Si la variable no está en el entorno del contenedor, el archivo manda. Confirmar siempre con `GET /api/v1/me` → `data.capabilities.table_allocation_enabled`. Cambiar el archivo no alcanza si hay caché de configuración o si el proceso ya tiene la variable.

No hay scheduler ni worker en Compose. El reconciliador corre después del commit de una escritura. Un GET no asigna mesas. Estas pruebas solo leen.

Para las pruebas del modo encendido, agregar `TABLE_ALLOCATION_ENABLED=true` en `backend/.env` y comprobar `/me`. Al terminar, volver al valor anterior (en este entorno, quitar la línea: el efectivo queda en `false`) y comprobar `/me` otra vez. No recrear volúmenes ni correr seeders. Si el valor no cambia, `docker compose restart app` (no toca la base).

Ese cambio solo prende el flag. No es la reactivación operativa del motor. El contrato del standby, lo que queda guardado y las condiciones previas a reactivar están en [docs/DOMAIN.md](../docs/DOMAIN.md#asignación-automática-de-mesas-tables-3). Los últimos informes de esta suite y de las demás también están ahí; esta página no los repite como si fueran una corrida nueva.

### Resultados, capturas y trazas

- `test-results/`: ante un fallo, captura de pantalla (`test-failed-1.png`), traza (`trace.zip`) y contexto del error. Ver una traza: `npx playwright show-trace test-results/<prueba>/trace.zip`. La traza guarda el texto ingresado en el formulario de Keycloak, incluida la contraseña.
- `playwright-report/`: reporte HTML (`npx playwright show-report`). Cada prueba adjunta `diagnostico-navegador.txt` con errores JavaScript y respuestas HTTP fallidas.
- Ambas carpetas están excluidas de Git.

Las pruebas fallan si hay excepciones JavaScript, `console.error` o respuestas de la API >= 400. Las respuestas >= 400 que forman parte del contrato (por ejemplo, el 404 de una competencia sin llave) se declaran en `EXPECTED_HTTP_RESPONSES` (`e2e/support/diagnostics.js`).

### Escenarios que dependen de datos

Las pruebas no crean ni modifican datos. Si un escenario necesita un estado que la base demo no tiene en ese momento (por ejemplo, un grupo jugando en una mesa), se informa así:

| Resultado | Significado |
|-----------|-------------|
| `passed` (✓) | Ejecutada y aprobada. |
| `skipped` (-) | **No ejecutada**. `sin-datos`: faltan datos demo. `modo`: el flag efectivo es el otro. Ninguna de las dos es una validación aprobada de ese escenario. |
| `failed` (✘) | Ejecutada y fallida, sin datos con `E2E_REQUIRE_DATA=1`, `/me` no coincide con `E2E_EXPECT_TABLE_ALLOCATION`, o `auth-route.spec.js` no conservó la ruta. |

Revisar siempre el resumen («N skipped»): una corrida con omisiones no valida esos escenarios.

### Restricciones

- Solo contra el entorno local de desarrollo. **No ejecutar contra producción ni con datos productivos**, ni con credenciales reales.
- Las pruebas de `e2e/` son de solo lectura sobre el stack de `:5173`. Las que escriben corren aparte, contra `tdm_e2e`.
- El login de las pruebas entra por la raíz. `page.reload()` y `page.goto()` a una ruta interna vuelven a pasar por Keycloak y conservan path, query y hash.

### Suite aislada

`npm run test:e2e:isolated` recorre `:5174`, el realm `tdm-e2e` y la API `:8081`. El detalle del lock, el reset y el heartbeat está en [backend/tests/E2e/README.md](../backend/tests/E2e/README.md).

```bash
cp e2e-isolated/.env.e2e.example e2e-isolated/.env.e2e
# usuario organizer del realm tdm-e2e
npm run test:e2e:isolated
npm run test:e2e:isolated -- e2e-isolated/smoke/initial-demo.spec.js
npm run test:e2e:isolated -- --headed
npm run test:e2e:isolated -- --headed --slow-mo=300
npm run test:e2e:isolated -- e2e-isolated/scenarios/s1-singles-groups-knockout.spec.js --headed --slow-mo=300
```

Ese comando no reemplaza a `npm run test:e2e`. Un escenario completo es un solo test con `test.step`. Los argumentos eligen pruebas dentro de `e2e-isolated` y, si hace falta observar la corrida, `--headed` y `--slow-mo`. El valor de `--slow-mo` es un entero entre 1 y 1000 milisegundos, y exige `--headed`. Sin esos flags la corrida sigue en headless. `--slow-mo` también se acepta como `--slow-mo 300`. El modo visible necesita una sesión gráfica. Un `--config`, un `--workers`, `--ui`, `--debug`, `--trace`, `--reporter`, `--add-reporter`, `--output` o una ruta de `e2e/` se rechaza antes del lock. El wrapper también ignora `PWDEBUG`, `PW_TEST_REPORTER` y las variables de reporte HTML, para que no reactiven artefactos. Entre tests distintos la base se vuelve a sembrar. El reset del arranque cubre al primer escenario; los siguientes piden el suyo. No hay reset al cerrar: un escenario que falla puede dejar datos en `tdm_e2e` hasta el próximo reset.

La corrida habitual de la suite aislada usa el reporter `list` y deja trazas, capturas y video apagados. No genera el reporte HTML. En la terminal quedan el nombre del escenario, el estado, la duración y las fases. Ante un fallo, `list` muestra el mensaje de error y el adjunto `diagnostico-navegador.txt`, con errores de JavaScript y respuestas HTTP de la API: método, URL y estado. Si el login falla, el mensaje es genérico y no conserva el error original. Antes del contexto de error se vacían los campos de contraseña. Un fallo puede dejar `error-context.md` en `test-results-isolated/`. Esa carpeta no se versiona. El nombre de usuario puede seguir viéndose si el fallo ocurre en el formulario de login. Invocar Playwright sin el wrapper queda fuera de los comandos soportados. Esta política cubre la suite aislada. La suite de `e2e/` sigue generando reporte HTML, capturas y trazas, y esas trazas pueden incluir la contraseña del login.

### AUTH-1 — Ruta al reiniciar Keycloak

Cada carga completa pierde el token de memoria y Keycloak vuelve a autenticar. La redirect URI de ese intento es la URL actual, del mismo origen, con path y query. El fragmento viaja en `sessionStorage` asociado al `state` y se consume una vez. El logout vuelve al origen. Los tokens no se guardan.

`e2e/auth-route.spec.js` cubre la recarga, el acceso directo con y sin sesión, el permiso, la capacidad de mesas, el logout y que no haya tokens en el storage. No depende de `TABLE_ALLOCATION_ENABLED`. El contrato está en [docs/AUTH.md](../docs/AUTH.md).

## Estructura inicial

```
src/
├── layouts/
├── router/
├── stores/
├── services/
├── tournaments/
├── competitions/
├── registrations/
├── groups/
├── brackets/
└── games/
```

Cada slice ya incluye subcarpetas `components`, `views`, `stores`, `services` y `types` para crecer de forma pragmatica.
