# Suite de concurrencia (MariaDB)

Pruebas de concurrencia de TABLES-3 contra MariaDB real, con transacciones confirmadas y procesos PHP independientes. Es una suite **separada** de la habitual (`phpunit.xml`, SQLite en memoria): no la ejecuta `php artisan test`.

Usa una base exclusiva, `tdm_concurrency`, en el mismo servidor MariaDB del entorno local (servicio `db` de `docker compose`), con un usuario dedicado sin acceso a `tdm` (la base de la demo).

> **Operaciones destructivas.** La migración recrea el esquema completo (`migrate:fresh`) y la suite trunca tablas. Ambas pasan siempre por la salvaguarda de `Support/ConcurrencyDatabaseGuard.php`, que rechaza cualquier base distinta de `tdm_concurrency`, otro usuario, un host no local o un usuario que vea otras bases. **No** ejecutar `php artisan migrate:fresh` (ni `db:wipe`, `migrate:reset`, etc.) a mano para esta base: sin el script, Artisan usa `backend/.env` y apunta a `tdm`.

## Archivos

| Archivo | Rol |
|---|---|
| `../../phpunit.concurrency.xml` | Configuración de PHPUnit de la suite. |
| `bootstrap.php` | Aplica el entorno y ejecuta la salvaguarda antes de cargar los tests. |
| `environment.php` | Única fuente de las variables de entorno (base, usuario, credenciales). |
| `.env.concurrency.example` | Plantilla del archivo local de credenciales. |
| `.env.concurrency` | Credenciales locales. **Excluido de Git.** |
| `ConcurrencyTestCase.php` | Base de los tests: sin `RefreshDatabase`, con truncado protegido. |
| `Support/ConcurrencyDatabaseGuard.php` | Salvaguarda de base de datos. |
| `bin/migrate-fresh.php` | Migración protegida de `tdm_concurrency`. |
| `bin/probe.php` | Proceso hijo de diagnóstico (conexión, locks con nombre, visibilidad). |
| `bin/actor.php` | Proceso actor del harness (lo lanza `ActorProcess`). |
| `Harness/` | Pruebas de la infraestructura. |

## Reconstruir el entorno

Necesario la primera vez o si se eliminó el volumen de MariaDB (`dbdata`). Todos los comandos se ejecutan desde la raíz del repositorio con el stack levantado (`docker compose up -d`).

### 1. Base y usuario dedicado

Se usa root **solo** para esta tarea administrativa. Su contraseña ya está en el entorno del contenedor `db` (`MYSQL_ROOT_PASSWORD`), así que no hace falta escribirla.

Elegir una contraseña nueva para el usuario dedicado (no reutilizar ninguna otra) y reemplazar `<CONTRASEÑA>`. El SQL se envía por la entrada estándar para que la contraseña no quede en los argumentos de ningún proceso:

```bash
docker compose exec -T db sh -c 'mariadb -uroot -p"$MYSQL_ROOT_PASSWORD"' <<'SQL'
CREATE DATABASE IF NOT EXISTS tdm_concurrency
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS `tdm_concurrency`@`%` IDENTIFIED BY '<CONTRASEÑA>';
GRANT ALL PRIVILEGES ON `tdm_concurrency`.* TO `tdm_concurrency`@`%`;
SQL
```

También se puede generar una contraseña aleatoria y escribirla directamente en el archivo local, sin mostrarla (paso 2 incluido):

```bash
umask 077
P="$(openssl rand -hex 24)"
printf "ALTER USER \`tdm_concurrency\`@\`%%\` IDENTIFIED BY '%s';\n" "$P" \
  | docker compose exec -T db sh -c 'mariadb -uroot -p"$MYSQL_ROOT_PASSWORD"'
printf 'CONCURRENCY_DB_PASSWORD=%s\n' "$P" > backend/tests/Concurrency/.env.concurrency
unset P
```

(Requiere que el usuario ya exista; sirve también para rotar la contraseña).

### 2. Privilegios

| Privilegio | Alcance | Necesario | Uso |
|---|---|---|---|
| `ALL PRIVILEGES` | `tdm_concurrency.*` | **Sí** | Migrar, truncar, leer y escribir. |
| `PROCESS` | `*.*` (global) | No | Diagnóstico: leer `information_schema.INNODB_TRX` e `INNODB_LOCK_WAITS` para ver esperas de locks. |

Ningún test exige `PROCESS`: sin él, las comprobaciones de diagnóstico quedan omitidas (`skipped`). Es un privilegio global que también permite ver las consultas en curso de otros usuarios del servidor (incluida la demo), por eso es opcional:

```bash
# Otorgar (opcional)
echo 'GRANT PROCESS ON *.* TO `tdm_concurrency`@`%`;' \
  | docker compose exec -T db sh -c 'mariadb -uroot -p"$MYSQL_ROOT_PASSWORD"'
# Quitar
echo 'REVOKE PROCESS ON *.* FROM `tdm_concurrency`@`%`;' \
  | docker compose exec -T db sh -c 'mariadb -uroot -p"$MYSQL_ROOT_PASSWORD"'
```

No otorgar privilegios sobre `tdm` ni sobre otras bases: la salvaguarda rechaza un usuario que vea bases distintas de `tdm_concurrency`.

### 3. Variables de entorno

Copiar la plantilla y completar la contraseña (si no se generó en el paso 1):

```bash
cp backend/tests/Concurrency/.env.concurrency.example backend/tests/Concurrency/.env.concurrency
chmod 600 backend/tests/Concurrency/.env.concurrency
```

| Variable | Obligatoria | Por defecto |
|---|---|---|
| `CONCURRENCY_DB_PASSWORD` | Sí | — |
| `CONCURRENCY_DB_HOST` | No | `db` (servicio de Docker; también se aceptan `127.0.0.1` y `localhost`) |
| `CONCURRENCY_DB_PORT` | No | `3306` |
| `CONCURRENCY_DB_USERNAME` | No | `tdm_concurrency` (la salvaguarda no acepta otro) |

Las variables definidas en el entorno del proceso tienen prioridad sobre el archivo. La base no se configura: es siempre `tdm_concurrency`. Si falta la contraseña, la suite, la migración y los procesos hijos terminan con un mensaje que indica cómo configurarla. `TABLE_ALLOCATION_ENABLED` no sigue esa prioridad: la suite y los actores lo fijan en `true`.

### 4. Migración protegida

```bash
docker compose exec app php tests/Concurrency/bin/migrate-fresh.php
```

Recrea el esquema de `tdm_concurrency` con todas las migraciones, **sin seeders**. Repetirla después de agregar o cambiar migraciones: la suite se detiene si encuentra migraciones pendientes.

### 5. Ejecutar la suite

```bash
docker compose exec app php vendor/bin/phpunit -c phpunit.concurrency.xml
```

Se ejecuta dentro del contenedor `app` (red de Docker, host `db`). La corrida por defecto incluye:

- validaciones del entorno (`ConcurrencyEnvironmentTest`, etapa 8B): MariaDB 11.8 o superior, `REPEATABLE-READ`, `innodb_snapshot_isolation=1`, conexiones independientes, visibilidad de datos confirmados y `GET_LOCK`;
- el harness (`Harness/`, etapa 8C);
- los escenarios funcionales de TABLES-3 (`Scenarios/`, etapa 8D: 8D.1 a 8D.5).

No incluye el hallazgo 8D-F1 (`Findings/QueueEntrySecondPrecisionTest.php`, grupo `finding`) ni el grupo `stress`. 8D-F1 afirma el FIFO por orden real de entrada y falla mientras dos grupos puedan entrar a la cola en el mismo segundo y gane el de `id` menor. No hay que hacerlo pasar para dar por válida la suite.

No ejecutar dos corridas de esta suite a la vez sobre `tdm_concurrency` —la de por defecto y `--group finding`, u otra repetición—. Las dos truncan el mismo esquema. Una corrida intermedia que las mezcló se descartó por eso.

La suite habitual no cambia: `docker compose exec app php artisan test`. Usa SQLite en memoria y no comparte el esquema. El standby, el flag y los últimos informes de todas las suites están en [docs/DOMAIN.md](../../../docs/DOMAIN.md#asignación-automática-de-mesas-tables-3). Esta suite sigue forzando el motor en `true`.

## Harness de concurrencia

Infraestructura para escenarios reales: cada **actor** es un proceso PHP independiente que ejecuta Actions reales con su propia conexión, y el **orquestador** (el test) los coordina con **barreras** deterministas. No hay esperas fijas: cada paso espera un hecho observable con un deadline (`Support/Wait`).

| Componente | Rol |
|---|---|
| `Support/ConcurrencyRun` | Una ejecución por test (`$this->concurrency()`): id único para los locks con nombre, barreras, actores, informe ante fallos y limpieza. |
| `Support/ActorProcess`, `bin/actor.php`, `Support/ActorRuntime` | Lanzan y ejecutan actores (Symfony Process, sin shell). Resultado en `Support/ActorResult` (estado, error con SQLSTATE y código de MariaDB, barreras, logs). |
| `Actors/` | Tareas de los actores, registradas en `Actors/ActorTasks`: `sql` (solo harness), `reconcile`, `recalculate`, `check-in`, `record-set`, `pause` y `resume` (Actions reales). |
| `Support/ExecutionTrace` | Traza de cada actor: sentencias (completadas o no), BEGIN / COMMITTING / COMMIT / ROLLBACK, con marca de tiempo. |
| `Support/Scenario/ScenarioOutcome`, `AuditTrail` | Resultado de un escenario: clasificación de actores, línea de tiempo fusionada, auditoría producida y estado final confirmado. |
| `Scenarios/` | Escenarios funcionales de TABLES-3 (8D) sobre `Scenarios/ScenarioTestCase`. |
| `Findings/` | Pruebas que reproducen hallazgos sin corregir (fallan mientras el hallazgo exista). |
| `Support/Barrier`, `Support/BarrierHook` | Barreras con `GET_LOCK` en conexiones de control. |
| `Support/ControlConnections` | Conexiones auxiliares (control, bloqueadores, diagnóstico), cada una verificada por la salvaguarda. |
| `Support/LockDiagnostics` | Diagnóstico opcional de locks. |
| `Support/Fixtures/ConcurrencyFixtures` | Datos de partida construidos con Actions reales (`$this->fixtures()`). |
| `Support/Invariants/` | Verificadores INV1–INV9 (`$this->assertTableAllocationInvariants()`). |

### Barreras

```php
$barrier = $this->concurrency()->barrier('antes-de-bloquear', pattern: '/for update/i');
$actor = $this->concurrency()->actor('a', 'reconcile', ['tournament_id' => $id], [$barrier]);

$barrier->waitUntilArrived();   // el actor está detenido dentro de su transacción
// … provocar la intercalación (otro actor, una conexión bloqueadora) …
$barrier->release();
$result = $actor->wait();
```

- Punto de detención: antes de la N-ésima sentencia que coincide con un patrón (`on: sql`), justo antes del N-ésimo COMMIT (`on: committing`) o después (`on: committed`). Se dispara una sola vez.
- Dentro de `DB::transaction()`, Laravel ejecuta los callbacks `afterCommit` (por ejemplo la reconciliación de mesas tras una acreditación o un resultado) **antes** del evento `committed`. Para detenerse entre el commit y esa reconciliación se usa un patrón SQL de su primera sentencia (`ScenarioTestCase::SQL_TOURNAMENT_LOCK`). Los patrones de `ScenarioTestCase` se verificaron contra el SQL real de las Actions.
- El orquestador toma el lock `gate` antes de lanzar el actor; el actor, al llegar, toma `arrived` y espera `gate`, siempre en su **conexión de control**, nunca en la de la transacción probada. Las sentencias de control llevan `/* concurrency-control */` y los hooks no las interceptan.
- Nombres `tdmcc:<run>:<tipo>:<nombre>`, únicos por ejecución.

### Timeouts

| Nivel | Valor | Efecto |
|---|---|---|
| Proceso actor | 60 s (`process_timeout`) | Se detiene el proceso y se terminan sus sesiones. |
| Espera de lock de fila | 15 s en las sesiones de los actores (`lock_wait_timeout`) | Error 1205. La configuración global de MariaDB (50 s) no cambia. |
| Barrera, lado actor | 20 s (`actorTimeout`) | `BarrierTimeoutException`; la transacción del actor se revierte. |
| Esperas del orquestador | 10–30 s | `WaitTimeoutException` con diagnóstico. |

### Limpieza y diagnóstico

- En `tearDown` siempre: se detienen los actores vivos (SIGTERM y luego SIGKILL), se terminan sus sesiones de MariaDB, se liberan barreras y locks y se cierran las conexiones auxiliares. Si queda un proceso o algo pendiente, el test falla.
- Si un test falla, el informe (actores, barreras, sesiones, transacciones y esperas de locks) se guarda en `storage/logs/concurrency/` y su ruta se imprime.
- `CONCURRENCY_VERBOSE=1` imprime detalles de ejecución también en las pruebas que pasan.
- Los logs de la aplicación usan el canal `null` en la suite (no se escribe `storage/logs/laravel.log`); los actores los capturan y los informan en su resultado.

### Comportamientos de MariaDB 11.8 verificados

- **Una sesión bloqueada no se libera al morir su proceso.** Si estaba esperando (en `GET_LOCK` o en un lock de fila), el servidor no detecta el cierre hasta que termina la espera y conserva sus locks. Por eso la limpieza ejecuta `KILL CONNECTION` sobre las sesiones del actor (identificadas por sus locks `id`/`idc`). Sin privilegios, MariaDB solo permite terminar sesiones del mismo usuario.
- **`INNODB_TRX` / `INNODB_LOCK_WAITS` se leen de un caché** que InnoDB solo refresca si nadie lo leyó en los últimos 100 ms. `LockDiagnostics` espacia sus lecturas al menos 150 ms.
- **Sin `PROCESS`, una espera de lock de fila no se distingue** en `SHOW PROCESSLIST` (`Command=Execute`, `State=Updating`, igual que una sentencia en curso). Una espera de `GET_LOCK` sí: `State=User lock`.
- **Error 1020** (`Record has changed since last read`, `innodb_snapshot_isolation=ON`): una lectura con bloqueo sobre una fila modificada después de abrir la vista consistente. Laravel lo considera error de concurrencia y lo reintenta solo con `attempts > 1` en una transacción de nivel 1.

### Invariantes

| Tipo | Invariantes |
|---|---|
| A. Solo lectura | INV1 una mesa por grupo y un grupo por mesa · INV2 mesa del torneo del grupo y grupo con asignación automática · INV3 mesa asignada activa · INV4 `playing_table_id` / `table_assigned_at` coherentes · INV6 sin jugadores ocupados en dos grupos con mesa (salvo conflictos sobrevenidos declarados) · INV7 la auditoría reconstruye el estado · INV8 sin fallas de reconciliación en los logs de los actores · INV9 sin errores no esperados de los actores |
| B. Modifica el estado | INV5 punto fijo: registra invariantes y trabajo pendiente, ejecuta una reconciliación adicional (trigger `manual_recalculation`), compara y reporta todo. La reconciliación no oculta la falla previa. |

### Grupos de pruebas

| Grupo | Contenido | Por defecto |
|---|---|---|
| (sin grupo) | Validaciones del entorno | Sí |
| `harness` | Pruebas de la infraestructura (actores, barreras, diagnóstico, invariantes, semántica de MariaDB). No son escenarios de TABLES-3. | Sí |
| `scenario` | Escenarios funcionales de concurrencia de TABLES-3 (8D). | Sí |
| `finding` | Reproducción de hallazgos sin corregir (hoy 8D-F1). Fallan mientras el hallazgo exista. | **No** |
| `stress` | Pruebas de estrés (pendientes). | **No** |

Los grupos excluidos se ejecutan seleccionándolos con la opción de grupo de PHPUnit (`--group finding`).

### Escenarios: repeticiones y evidencia

- `CONCURRENCY_REPEAT=N` ejecuta cada escenario N veces; cada repetición parte de una base vacía.
- Cada escenario registra con `ScenarioOutcome` la clasificación de cada actor (`ok`, `ok_after_retry`, `expected_error`, `unrecovered_error`, `harness_error`), la línea de tiempo de todos los actores, la auditoría producida y el estado final **antes** de cualquier reconciliación adicional. Ningún error de MariaDB (1020, 1205, 1213) se acepta salvo que el escenario lo declare.
- Las invariantes se verifican en dos tiempos: A (solo lectura, sobre el estado que dejaron las operaciones) y B (INV5, reconciliación adicional). Si la reconciliación adicional cambia algo, el test falla y el informe lo muestra como hallazgo.
- Con `CONCURRENCY_VERBOSE=1` se imprime ese registro también cuando el escenario pasa; si falla, queda en `storage/logs/concurrency/`.

## Estado de las etapas

| Etapa | Estado |
|---|---|
| 8A | Investigación realizada. R1, R2 y R3 quedan registrados abajo, pendientes de reproducción. |
| 8B | Infraestructura MariaDB aislada: base `tdm_concurrency`, salvaguarda, `environment.php` y `ConcurrencyEnvironmentTest`. |
| 8C | Harness de concurrencia: actores (8C.1), barreras (8C.2), diagnóstico de locks (8C.3), invariantes (8C.4) y semántica de MariaDB (8C.5). |
| 8D | Escenarios fundamentales implementados y en la corrida por defecto: 8D.1 a 8D.5. 8D-F1 sigue abierto, en el grupo `finding`. |
| 8E | Escenarios administrativos pendientes. Suspendida mientras se desarrolla el standby de TABLES-3. |
| 8F | Correcciones pendientes. Suspendida junto con el standby. |
| 8G | Regresión final pendiente. Suspendida junto con el standby. |
| 9 | Documentación final pendiente. Suspendida junto con el standby. |

8E, 8F, 8G y 9 no se avanzan hasta retomar TABLES-3 después del standby. La documentación del standby está en [docs/DOMAIN.md](../../../docs/DOMAIN.md#asignación-automática-de-mesas-tables-3) y no cierra la etapa 9.

## Hallazgos pendientes

### Investigación 8A

R1, R2 y R3 salen de la lectura del código. No hay un escenario que los haya reproducido. No se corrigen en esta etapa y no deben tratarse como fallos ya observados en una corrida.

**R1. Carga de un set y acreditación concurrente.** Identificado por lectura del código; no reproducido en una corrida. `RecordGameSetAction` abre la transacción, toma el grupo en lock compartido y lee el partido con `lockForUpdate` antes de que `GroupCheckInExceptionSetGuard` bloquee los integrantes. Esa lectura abre la vista consistente. Si una acreditación concurrente modifica esos integrantes después de abrir la vista y antes del lock del guard, MariaDB puede responder 1020 (`ER_CHECKREAD`). El mecanismo general del 1020 está cubierto por `MariaDbSemanticsTest`. Esta intercalación con la carga de un set no se ejecutó. Con el motor apagado el guard vuelve antes de bloquear integrantes; el choque descrito corresponde al motor encendido.

**R2. Regenerar grupos.** Identificado por lectura del código; no reproducido en una corrida. `RegenerateRandomGroupsForCompetitionAction` llama a `CompetitionStructureGuard::ensureEditable` antes de la transacción y de los locks. Dentro de la transacción borra solo los partidos `pending` y después ejecuta `$competition->groups()->delete()`. La FK `games.group_id` se creó con `nullOnDelete` en `2026_06_20_000002_add_group_id_to_games_table.php`. Si un resultado concurrente deja un partido en juego o finalizado después de `ensureEditable` y antes del borrado, ese partido no entra en el `delete` de pendientes y, al borrar el grupo, puede quedar con `group_id` en null. Este camino pertenece a la regeneración de grupos: sigue existiendo aunque la asignación de mesas esté apagada.

**R3. Falla de una mesa ya eliminada.** Identificado por lectura del código; no reproducido en una corrida. `ReportPlayingTableFailureAction` bloquea las mesas por id y usa el resultado de `$tables->get(...)` sin comprobar null antes de leer `active`. Si la mesa desaparece entre el model binding de la ruta y ese lock, el acceso a la referencia nula produce un error. El endpoint no se alcanza con el motor apagado; el código sigue en la Action.

### 8D-F1

Reproducido en MariaDB. `QueueEntrySecondPrecisionTest` muestra el empate de `table_queued_at` al segundo: entra primero el grupo de `id` mayor y la mesa liberada se asigna al de `id` menor. El FIFO por orden real de entrada no se corrige en esta etapa. La prueba permanece en el grupo `finding` y no entra en la corrida por defecto.

## Problemas frecuentes

| Mensaje | Causa |
|---|---|
| `Falta CONCURRENCY_DB_PASSWORD…` | No existe `.env.concurrency` ni la variable de entorno. |
| `SQLSTATE[HY000] [1045] Access denied…` | Contraseña incorrecta o usuario inexistente (paso 1). |
| `SQLSTATE[HY000] [1049] Unknown database…` | Falta la base (paso 1). |
| `tdm_concurrency no tiene esquema…` / `…migraciones pendientes…` | Ejecutar la migración protegida (paso 4). |
| `Salvaguarda de concurrencia: …` | La conexión efectiva no es la esperada; la operación se canceló sin tocar ninguna base. |
| `Tiempo agotado (… s) esperando: …` | Una condición no se cumplió a tiempo (actor que no llega a una barrera, proceso colgado). Revisar el informe en `storage/logs/concurrency/`. |
| `Limpieza de concurrencia incompleta: …` | Quedó un proceso actor o un lock tras el test. |
