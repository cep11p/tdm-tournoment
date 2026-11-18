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

### Ejecución

```bash
npm run test:e2e                         # todas las pruebas
npm run test:e2e -- --headed             # viendo el navegador
E2E_REQUIRE_DATA=1 npm run test:e2e      # validación completa (antes de un commit)
```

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
| `skipped` (-) | **No ejecutada** por falta de datos (anotación `sin-datos` en el reporte). No es una validación aprobada. |
| `failed` (✘) | Ejecutada y fallida, o sin datos con `E2E_REQUIRE_DATA=1`. |

Revisar siempre el resumen («N skipped»): una corrida con omisiones no valida esos escenarios.

### Restricciones

- Solo contra el entorno local de desarrollo. **No ejecutar contra producción ni con datos productivos**, ni con credenciales reales.
- Las pruebas actuales son de solo lectura; un escenario que escriba datos necesita una base dedicada a pruebas.
- Después del login, keycloak-js vuelve a la página de inicio: las pruebas navegan con clics dentro de la SPA en lugar de `page.goto()` a rutas internas.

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
