# Base aislada para E2E (`tdm_e2e`)

Reset destructivo de la suite Playwright aislada. Usa el mismo MariaDB del entorno local (servicio `db` de `docker compose`) y una base exclusiva, `tdm_e2e`, con un usuario que no puede ver `tdm` ni `tdm_concurrency`.

El reset corre dentro del contenedor `app` y pisa las variables de `backend/.env` solo en ese proceso. La API del puerto 8081 es otro contenedor: lee el mismo contrato y no usa `backend/.env`. Keycloak sigue siendo el de desarrollo; el realm de esta API es `tdm-e2e`. El frontend de ese stack escucha en el puerto 5174.

> **Operaciones destructivas.** `tests/E2e/bin/reset.php` ejecuta `migrate:fresh` y vuelve a sembrar. Pasa siempre por `Support/E2eDatabaseGuard.php`, que rechaza otra base, otro usuario, un host no local, `DB_URL`, la `APP_KEY` de desarrollo, una caché de configuración o un usuario que vea otras bases. Si otra ejecución E2E tiene el lock `tdm_e2e_run`, el script termina sin `DROP`. **No** ejecutar `php artisan migrate:fresh` (ni `db:wipe`, `migrate:reset`, etc.) a mano para esta base: sin el script, Artisan usa `backend/.env` y apunta a `tdm`.

## Archivos

| Archivo | Rol |
|---|---|
| `environment.php` | Única fuente de las variables del proceso. |
| `.env.e2e.example` | Plantilla de la contraseña y de `APP_KEY`. |
| `.env.e2e` | Valores locales. **Excluido de Git.** |
| `Support/E2eDatabaseGuard.php` | Salvaguarda de base, clave y rutas. |
| `Support/E2eEnvironment.php` | Arranque con rutas temporales propias. |
| `Support/E2eRunLock.php` | Lock para que no haya dos ejecuciones a la vez. |
| `Support/E2eReset.php` | `migrate:fresh` y seeders de demostración. |
| `bin/reset.php` | Reset. Toma el lock. |
| `bin/identify.php` | Identidad efectiva. No escribe ni toma el lock. |
| `bin/entrypoint.sh` | Crea `/run/tdm-e2e`, exporta el contrato y ejecuta PHP-FPM. |
| `bin/print-env.php` | Imprime ese contrato para el entrypoint. Una sola lista. |
| `Support/E2eStackGuard.php` | Si el marcador existe y faltan variables, no arranca Laravel. |
| `bin/serve.php` | Salvaguarda. Si falla, el entrypoint no llega a PHP-FPM. |
| `../../docker-compose.e2e.yml` | `app-e2e`, `nginx-e2e` en el puerto 8081 y `frontend-e2e` en el puerto 5174. |
| `../phpunit.e2e.xml` | Pruebas de esta etapa. No las corre `php artisan test`. |
| `.runtime/` | Caché de configuración y archivos temporales. **Excluido de Git.** |

## 1. Base y usuario

Con el stack levantado (`docker compose up -d`), desde la raíz del repositorio. Root se usa solo para esta tarea administrativa. La contraseña no se escribe en los argumentos: el SQL entra por la entrada estándar.

Elegir una contraseña nueva (no reutilizar la de `tdm` ni la de `tdm_concurrency`) y reemplazar `<CONTRASEÑA>`:

```bash
docker compose exec -T db sh -c 'mariadb -uroot -p"$MYSQL_ROOT_PASSWORD"' <<'SQL'
CREATE DATABASE IF NOT EXISTS tdm_e2e
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS `tdm_e2e`@`%` IDENTIFIED BY '<CONTRASEÑA>';
GRANT ALL PRIVILEGES ON `tdm_e2e`.* TO `tdm_e2e`@`%`;
SQL
```

Para generarla y dejarla en el archivo local sin mostrarla, junto con una `APP_KEY` propia:

```bash
umask 077
P="$(openssl rand -hex 24)"
K="base64:$(openssl rand -base64 32)"
printf "ALTER USER \`tdm_e2e\`@\`%%\` IDENTIFIED BY '%s';\n" "$P" \
  | docker compose exec -T db sh -c 'mariadb -uroot -p"$MYSQL_ROOT_PASSWORD"'
printf 'E2E_DB_PASSWORD=%s\nE2E_APP_KEY="%s"\n' "$P" "$K" > backend/tests/E2e/.env.e2e
chmod 600 backend/tests/E2e/.env.e2e
unset P K
```

Ese `ALTER USER` exige que el usuario ya exista. Sirve también para rotar la contraseña.

### Privilegios

| Privilegio | Alcance | Uso |
|---|---|---|
| `ALL PRIVILEGES` | `tdm_e2e.*` | Migrar, truncar, leer y escribir. |
| `USAGE` | `*.*` | Lo agrega MariaDB al crear el usuario. No da acceso a otras bases. |

No otorgar `PROCESS` ni privilegios sobre `tdm`, `tdm_concurrency` u otras bases. La salvaguarda rechaza un usuario que en `SHOW DATABASES` vea algo distinto de `information_schema` y `tdm_e2e`.

## 2. Variables

```bash
cp backend/tests/E2e/.env.e2e.example backend/tests/E2e/.env.e2e
chmod 600 backend/tests/E2e/.env.e2e
```

| Variable | Obligatoria | Valor |
|---|---|---|
| `E2E_DB_PASSWORD` | Sí | Contraseña del usuario `tdm_e2e`. |
| `E2E_APP_KEY` | Sí | Clave Laravel `base64:` de 32 bytes, distinta de `backend/.env`. |
| `E2E_DB_HOST` | No | `db` (también se aceptan `127.0.0.1` y `localhost`). |
| `E2E_DB_PORT` | No | `3306`. |

La base, el usuario y el realm no se configuran: son siempre `tdm_e2e` y `tdm-e2e`. El issuer público es `http://localhost:8180/realms/tdm-e2e` y la URL interna es `http://keycloak:8080/realms/tdm-e2e`. La audiencia sigue siendo `tdm-api`. Esas URLs viven en `environment.php`; el entrypoint las exporta desde ahí.

`TABLE_ALLOCATION_ENABLED` queda en `false` aunque `backend/.env` diga otra cosa. La caché, la sesión y la cola del proceso quedan en `database`, `database` y `sync` para no heredar Redis ni escribir jobs: el esquema no tiene tabla de jobs.

## 3. Qué aísla el proceso

- `APP_KEY` sale de `E2E_APP_KEY`. Si coincide con `backend/.env`, la salvaguarda cancela.
- La caché de configuración, paquetes, servicios, rutas y eventos se resuelve en `tests/E2e/.runtime/bootstrap`. Si ahí existe `config.php`, el proceso termina antes de arrancar Laravel y antes de cualquier `DROP`.
- Vistas compiladas, sesiones de archivo, caché de archivo y logs de ese proceso van a `tests/E2e/.runtime/storage`.
- `backend/bootstrap/cache` y `backend/storage` no se usan.

## 4. Reset e identidad

Desde la raíz, con el stack levantado:

```bash
docker compose exec app php tests/E2e/bin/identify.php
docker compose exec app php tests/E2e/bin/reset.php
```

`identify.php` imprime la base, el usuario, los esquemas visibles y las rutas. No muestra la contraseña ni la clave. No toma el lock y no escribe en la base.

`reset.php` toma el lock, vuelve a comprobar la salvaguarda, ejecuta `migrate:fresh` y siembra, en este orden:

1. `TeamTieFormatSeeder`
2. `RankingSeeder`
3. `DemoPlayersSeeder`
4. `DemoTournamentSeeder`
5. `DemoArchivedTournamentSeeder`

No llama a `DatabaseSeeder` (crea un usuario de factory y condiciona la demo al entorno). Dos resets seguidos dejan los mismos conteos y los mismos nombres de torneos, jugadores y competencias. Las fechas del demo salen del día de la corrida; un reset al día siguiente cambia esas fechas y conserva el resto del escenario.

No lanzar dos resets a la vez. El segundo termina con «otra ejecución E2E está en curso» y no migra. El lock se libera al terminar el proceso, también si el proceso muere.

## 5. Pruebas de esta etapa

```bash
docker compose exec app php vendor/bin/phpunit -c phpunit.e2e.xml
```

`php artisan test` no las incluye. Cubren la identidad efectiva, el rechazo de configuraciones incorrectas, que `rebuild()` no migra si la guardia falla, el lock y dos resets consecutivos.

## 6. API en el puerto 8081

Con el stack de desarrollo ya levantado (hace falta MariaDB y la red `tdm-tournoment_tdm-network`):

```bash
docker compose -f docker-compose.e2e.yml up -d
docker compose -f docker-compose.e2e.yml logs app-e2e
docker compose -f docker-compose.e2e.yml down
```

`down` de este archivo no detiene `docker-compose.yml`. El de desarrollo, sin `-f docker-compose.e2e.yml`, no detiene esta API ni el frontend `:5174`.

| Servicio | Contenedor | URL |
|---|---|---|
| `app-e2e` | `tdm-api-e2e` | PHP-FPM, sin puerto publicado |
| `nginx-e2e` | `tdm-nginx-e2e` | http://localhost:8081 |
| `frontend-e2e` | `tdm-front-e2e` | http://localhost:5174 |

`tests/E2e/bin/entrypoint.sh` crea el marcador `/run/tdm-e2e`, exporta el contrato, corre la salvaguarda y reemplaza el proceso por PHP-FPM. El master de PHP-FPM queda como root: si el proceso entero baja de privilegios, PHP-FPM no puede abrir su error log. Los workers corren con el uid del entorno y son los que atienden las peticiones. Si la base, el usuario, la clave, el issuer o la caché de configuración no cierran, el contenedor termina y no llega a escuchar.

La imagen oficial de PHP deja `clear_env = no` en `docker.conf`. `www.conf` trae el default de PHP comentado, que sería `yes`, y no es el valor efectivo. `docker/php/e2e-fpm.conf` vuelve a fijar `clear_env = no` y solo se monta en `app-e2e`. El contenedor de desarrollo no cambia.

El marcador no depende de esas variables. Si una petición llega sin el contrato (issuer, base, usuario, clave), `public/index.php` responde 500 y no carga `backend/.env`. Con el contrato presente, Laravel apunta a `tests/E2e/.env.isolated`, un archivo que no existe, y tampoco lo carga.

`bootstrap/e2e.php` incluye las guardas por ruta, sin `autoload-dev`. Sin el marcador ni `E2E_STACK`, el proceso de desarrollo no carga `tests/` y el modo mantenimiento sigue leyendo `storage/framework/maintenance.php` antes de Composer. Con el marcador, si falta una guarda, la petición termina y no se lee `backend/.env`.

La contraseña y `APP_KEY` salen de `tests/E2e/.env.e2e`. No están en el archivo de Compose. El resto del contrato tampoco: lo define `environment.php`.

```bash
docker compose -f docker-compose.e2e.yml exec app-e2e php tests/E2e/bin/reset.php
```

Ese reset escribe solo en `tdm_e2e`.

## Realm tdm-e2e

El realm vive en el Keycloak de desarrollo. No se borra el volumen ni se toca el realm `tdm`. El JSON `docker/keycloak/import/tdm-e2e-realm.json` no trae ids internos, claves ni client scopes: si se incluyen, Keycloak no crea los scopes de serie (`roles`, `profile`, `email`) y los tokens salen sin rol. El password grant de `tdm-frontend` y `tdm-api` queda deshabilitado. Los redirects, los web origins y el post-logout son solo `localhost:5174` y `127.0.0.1:5174`.

`docker/keycloak/ensure-tdm-e2e.sh` deja el realm listo y se puede correr más de una vez. Si el realm no existe, lo crea desde ese JSON. Si ya existe, lee redirects, web origins y post-logout de `tdm-frontend`: tienen que ser solo `localhost:5174` y `127.0.0.1:5174`. Si no coinciden, el script termina y no los cambia. No modifica el realm `tdm`. Si el scope `tdm-api-audience` no existe, lo crea desde `docker/keycloak/tdm-e2e-api-audience.json` y lo asigna como scope por defecto de `tdm-frontend`. Ese archivo no está en `docker/keycloak/import`: al arrancar, Keycloak trata cualquier otro `.json` de esa carpeta como un realm y no llega a escuchar. Si el scope ya existe y no coincide con el archivo, el script termina y no lo modifica. La sesión de `kcadm` queda en un directorio temporal y se borra al salir, también si hay un error. No imprime la contraseña ni el token.

Con Keycloak ya en marcha, desde la raíz del repositorio:

```bash
docker compose exec -T keycloak sh -s < docker/keycloak/ensure-tdm-e2e.sh
```

Los cuatro usuarios y los cuatro roles repiten los nombres del realm de desarrollo. Las contraseñas están en ese JSON, igual que en el realm `tdm`, y no se documentan acá.

## 7. Frontend en el puerto 5174

`frontend-e2e` usa la imagen `node:22-alpine` y el mismo árbol que el frontend de desarrollo, montado solo lectura. No corre `npm install`: espera hasta 120 segundos a que `node_modules/.bin/vite` exista (lo instala el servicio `frontend`) y, si no aparece, termina con un error. La caché de Vite queda en `/tmp/tdm-vite-e2e`, dentro del contenedor. Vite además escribe el bundle de `vite.config.js` en `node_modules/.vite-temp`; ese directorio es un tmpfs, no parte del volumen.

El modo `e2e` lee solo `frontend/e2e/env/.env.e2e`. No lee `frontend/.env`. Al arrancar, Vite toma el valor efectivo (una variable ya exportada en el proceso pisa el archivo) y corta si no es el contrato: realm `tdm-e2e`, Keycloak `http://localhost:8180`, API `http://localhost:8081/api/v1` o `http://127.0.0.1:8081/api/v1`. El cliente repite esa guarda antes de armar la URL y antes de Keycloak. `VITE_KEYCLOAK_REDIRECT_URI` no se define: la ruta del login sigue saliendo de la página.

`FRONTEND_URL` y `CORS_ALLOWED_ORIGINS` de esta API quedan en `http://localhost:5174` y `http://127.0.0.1:5174`. CORS es un complemento. La aislación principal es esa guarda: con una config incorrecta el servidor no llega a escuchar y el cliente no arma la URL de `:8080`.

Con el stack de desarrollo ya levantado (hace falta el `node_modules` del servicio `frontend`):

```bash
docker compose -f docker-compose.e2e.yml up -d
```

`down` de este archivo detiene también el frontend `:5174`. No detiene el de `:5173`.

## 8. Playwright aislado

La suite de solo lectura sigue en `frontend/e2e` y en `:5173`. La suite destructiva es otro comando, contra `:5174`, la API `:8081` y esta base:

```bash
cd frontend
npm run test:e2e:isolated
```

`e2e-isolated/run.mjs` genera un id de ejecución y un directorio propio en `tests/E2e/.runtime/runs/<id>`. Antes de crearlo mira los demás directorios. Si hay un supervisor con heartbeat vigente y el lock es de esa conexión, sale sin escribir en ese directorio. Un heartbeat vencido cuyo `IS_USED_LOCK` sigue siendo el pid registrado se trata como huérfano: se mata ese proceso, después de comprobar que es `supervise.php`, y recién ahí se puede tomar el lock.

`bin/supervise.php` toma `tdm_e2e_run` una sola vez. El reset del arranque, el de cada escenario y el que pide la prueba llaman a `E2eReset::rebuild()` en esa misma sesión. El arranque marca ese reset como vigente. La fixture lo consume en el primer escenario y no migra otra vez. Cada escenario siguiente pide el suyo antes de empezar, también si el anterior falló o dejó datos. Un `resetDatabase()` en medio de la prueba, como el del humo, es un reset aparte. `bin/reset.php` durante la corrida no obtiene el lock y no migra. El comando y la respuesta se publican con `rename`. El token no se imprime.

Los argumentos de `e2e-isolated/run.mjs` eligen pruebas: una ruta dentro de `e2e-isolated` o `--grep`. También aceptan `--headed` y `--slow-mo` para observar la corrida. `--slow-mo` pide un entero entre 1 y 1000 y exige `--headed`. Sin esos flags la corrida sigue en headless. Se filtran antes de tomar el lock. Un `--config`, un `--workers`, `--ui`, `--debug`, `--trace`, `--reporter`, `--add-reporter`, `--output`, otro proyecto o una ruta fuera de esa carpeta se rechazan. El config, el worker único y el supervisor quedan los del archivo. El wrapper ignora `PWDEBUG`, `PW_TEST_REPORTER` y las variables de reporte HTML.

Cada dos segundos el supervisor reescribe `heartbeat.json`. Mientras migra, `busyUntil` mantiene vigente ese archivo durante 300 segundos (`E2eSuiteRun::BUSY_LEASE_SECONDS`). En ese tramo el heartbeat no se reescribe: el plazo evita que otra corrida lo tome por huérfano. Si `migrate:fresh` y los seeders pasan de esos 300 segundos, la corrida siguiente puede enviar SIGKILL y dejar `tdm_e2e` a medias. El lock de MariaDB sigue impidiendo dos resets a la vez. El reset siguiente vuelve a crear la base. Si `IS_USED_LOCK` deja de ser su conexión, escribe `lost.json`, no vuelve a migrar y termina. Al salir, o si el proceso muere, MariaDB suelta el lock.

No hay reset al cerrar la suite. Un escenario que falla puede dejar datos en `tdm_e2e` hasta el reset del escenario que siga, o hasta el reset de arranque de la corrida siguiente.

`bin/lock-status.php` compara el id de conexión guardado con `IS_USED_LOCK`. No alcanza con que el lock exista. `bin/tournaments.php` lista nombres y no escribe.

El navegador aborta peticiones a `:8080`, `:5173` y al realm `tdm`. `GET /me` se comprueba después del reset inicial y tiene que traer la asignación de mesas desactivada. La corrida habitual de la suite aislada usa el reporter `list`, con trazas, capturas y video apagados, y sin reporte HTML. En la terminal quedan el escenario, el estado, la duración y las fases. Ante un fallo, `list` muestra el error y `diagnostico-navegador.txt` con método, URL y estado HTTP. El mensaje de un login fallido es genérico. Los campos de contraseña se vacían antes del contexto de error. Un fallo puede dejar `error-context.md` en `frontend/test-results-isolated`. Esa carpeta está fuera de Git: no se commitea ni se adjunta a un informe. Esta política cubre la suite aislada. La suite de desarrollo en `frontend/e2e` sigue generando HTML, capturas y trazas.

Lanzar `playwright test --config playwright.isolated.config.js` sin el wrapper no migra: no hay supervisor dueño del lock.
