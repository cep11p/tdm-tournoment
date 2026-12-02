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

- `test-results/`: ante un fallo, captura de pantalla (`test-failed-1.png`), traza (`trace.zip`) y contexto del error. Ver una traza: `npx playwright show-trace test-results/<prueba>/trace.zip`.
- `playwright-report/`: reporte HTML (`npx playwright show-report`). Cada prueba adjunta `diagnostico-navegador.txt` con errores JavaScript y respuestas HTTP fallidas.
- Ambas carpetas están excluidas de Git.

Las pruebas fallan si hay excepciones JavaScript, `console.error` o respuestas de la API >= 400. Las respuestas >= 400 que forman parte del contrato (por ejemplo, el 404 de una competencia sin llave) se declaran en `EXPECTED_HTTP_RESPONSES` (`e2e/support/diagnostics.js`).

### Escenarios que dependen de datos

Las pruebas no crean ni modifican datos. Si un escenario necesita un estado que la base demo no tiene en ese momento (por ejemplo, un grupo jugando en una mesa), se informa así:

| Resultado | Significado |
|-----------|-------------|
| `passed` (✓) | Ejecutada y aprobada. |
| `skipped` (-) | **No ejecutada**. `sin-datos`: faltan datos demo. `modo`: el flag efectivo es el otro. Ninguna de las dos es una validación aprobada de ese escenario. |
| `failed` (✘) | Ejecutada y fallida, sin datos con `E2E_REQUIRE_DATA=1`, o `/me` no coincide con `E2E_EXPECT_TABLE_ALLOCATION`. |
| fallo esperado | AUTH-1 (`auth-route.spec.js`). No aprueba la conservación de la ruta. Si esa prueba empieza a pasar, la corrida falla: hay que quitar `test.fail()`. |

Revisar siempre el resumen («N skipped»): una corrida con omisiones no valida esos escenarios.

### Restricciones

- Solo contra el entorno local de desarrollo. **No ejecutar contra producción ni con datos productivos**, ni con credenciales reales.
- Las pruebas actuales son de solo lectura; un escenario que escriba datos necesita una base dedicada a pruebas.
- El login de las pruebas entra por la raíz. Para conservar la ruta hace falta navegar con el router de la SPA. `page.reload()` y `page.goto()` a una ruta interna caen en AUTH-1 (abajo): no es el comportamiento esperado.

### AUTH-1 — Pérdida de ruta al reiniciar Keycloak

Hallazgo pendiente, independiente del standby de mesas. No está resuelto.

**Reproducción**

1. Levantar el stack y entrar con un usuario de desarrollo.
2. Abrir el detalle de «Torneo Demo TDM» (o cualquier ruta interna).
3. Recargar el navegador, o pegar esa misma URL en una pestaña nueva ya autenticada.

**Comportamiento actual**

La sesión vuelve («Cerrar sesión» sigue disponible) y la URL queda en `/`. El token de keycloak-js vive en memoria y la redirect URI es el origen, sin el path. Keycloak termina el ida y vuelta en la raíz.

**Comportamiento esperado**

`page.reload()` y `page.goto()` de una ruta deportiva dejan al usuario en esa ruta, con la sesión recuperada.

**Evidencia de Playwright**

`e2e/auth-route.spec.js` es la regresión, marcada con `test.fail()`. Solo afirma la ruta del torneo, en `page.reload()` y en `page.goto()`. Falla en los dos modos del motor. Cuando el path se conserve, la prueba pasa y la suite queda en rojo hasta quitar `test.fail()`.

En la misma corrida, sin marcarlas como fallo esperado:

- La sesión se recupera en las recargas del detalle del torneo, del grupo y de la ruta de asignación.
- Con el módulo apagado, el guard de la SPA (`router.push` a «Mesas en juego») vuelve al detalle y no consulta el tablero.
- Con el módulo habilitado, esa misma navegación abre el tablero.

**Alcance**

Cualquier ruta interna después de una carga completa. No es un defecto del motor de mesas ni depende de `TABLE_ALLOCATION_ENABLED`.

**Resolución**

Pendiente. No depende del standby de mesas. El inventario de hallazgos y la hoja de ruta propuesta están en [docs/DOMAIN.md](../docs/DOMAIN.md#hallazgos-pendientes).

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
