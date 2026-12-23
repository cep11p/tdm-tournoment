# Sistema de Torneos de Tenis de Mesa — Dominio MVP

## 1. Objetivo del sistema

Construir un MVP para gestionar torneos de tenis de mesa en ámbitos pequeños, domésticos o de club.

El sistema permite:

- Crear torneos.
- Crear competencias dentro de un torneo (ej: "Singles Primera"), en modalidad singles, dobles o equipos.
- Registrar jugadores.
- Inscribir participantes a competencias (jugadores, parejas o equipos según la modalidad).
- Organizar fase de grupos.
- Generar cuadro eliminatorio desde resultados de grupos.
- Crear partidos manuales cuando se requiera.
- Cargar resultados por sets.
- Calcular automáticamente el ganador del partido.

El sistema **no** es una plataforma federativa completa. La prioridad es que funcione de forma simple y real.

---

## 2. Alcance del MVP

El MVP cubre:

- Gestión de torneos.
- Gestión de competencias singles, dobles y por equipos.
- Registro de jugadores e inscripción de participantes (jugador, pareja o equipo).
- Enfrentamientos por equipos compuestos por varios partidos individuales o de dobles.
- Gestión de grupos y asignación de participantes.
- Generación de partidos round robin por grupo.
- Standings por grupo con mini tabla automática y desempate manual cuando corresponde.
- Standings global de competencia.
- Retiro y descalificación de participantes dentro de un grupo.
- Creación de bracket eliminatorio.
- Generación de siguientes rondas del bracket.
- Creación manual de partidos.
- Carga de resultados por sets.
- Determinación automática del ganador.

Queda **fuera del MVP**:

- Estadísticas avanzadas.
- Walkover formal como estado propio de partido.
- Abandono puntual de un solo partido como flujo separado.
- Reactivación de participantes retirados/descalificados.
- Edición de sets individuales.
- Validación ITTF completa (`win_by_two`, saque, etc.).
- Equipos, la llave y la pantalla pública dentro de la asignación de mesas. El motor automático por grupo (singles y dobles) está implementado y en standby; ver [Asignación automática de mesas (TABLES-3)](#asignación-automática-de-mesas-tables-3).
- Multi-organización.
- Pagos y licencias federativas.

En el MVP no se valida diferencia mínima de dos puntos de forma aislada.
El sistema valida que el marcador registrado represente el **momento exacto de cierre** del set (ver regla 10).

---

## 3. Entidades del dominio

### Tournament

Representa un torneo general.

| Campo        | Tipo     | Descripción                              |
|--------------|----------|------------------------------------------|
| id           | bigint   | Identificador único.                     |
| name         | string   | Nombre del torneo.                       |
| location     | string   | Lugar donde se realiza.                  |
| start_date   | date     | Fecha de inicio.                         |
| end_date     | date     | Fecha de fin (nullable).                 |
| status       | enum     | `draft`, `in_progress`, `finished`.      |
| closed_at    | timestamp| Nullable. Momento del cierre administrativo explícito. |
| public_id    | uuid     | Identificador público permanente. Único, no nulo e independiente del `id` y del nombre. No cambia al editar, publicar, despublicar ni finalizar. |
| published_at | timestamp| Nullable. `null` significa no publicado. No hay un booleano persistido. |
| table_assignment_paused_at | timestamp | Nullable. Pausa de la asignación automática. Persiste aunque el motor esté apagado. |

Un torneo puede contener una o más competencias.

Un torneo puede tener un catálogo de mesas físicas (`PlayingTable`). La asignación automática de esas mesas a grupos de singles y dobles está implementada y, en el entorno local, apagada. Ver [Asignación automática de mesas (TABLES-3)](#asignación-automática-de-mesas-tables-3).

#### PlayingTable

Representa una mesa física del recinto, perteneciente a un `Tournament`.

| Campo         | Tipo     | Descripción |
|---------------|----------|-------------|
| id            | bigint   | Identificador único. |
| tournament_id | bigint   | FK a Tournament. |
| number        | int      | Número de mesa dentro del torneo. Unique junto con `tournament_id`. |
| name          | string   | Nombre opcional (ej. "Mesa Central"). Si es null, el display es `Mesa {number}`. |
| active        | boolean  | Si la mesa está disponible para asignación. Default: true. |
| sort_order    | int      | Orden de listado. En el seed demo coincide con `number`. |

Display (`PlayingTable::displayName()`):

- si `name` tiene texto → `name`
- si no → `Mesa {number}`

Restricciones del catálogo:

- `unique(tournament_id, number)`: el mismo número no se repite dentro de un torneo; sí puede repetirse entre torneos.
- `groups.playing_table_id` es unique y nullable (FK `restrictOnDelete`): un grupo tiene a lo sumo una mesa y una mesa está asignada a lo sumo un grupo, incluso entre competencias del torneo. `Game` no tiene `playing_table_id`. `TeamTie` tampoco.
- La mesa no cambia `Game.status`. El primer set sigue pasando el partido a `in_progress`.
- `games.table_number` es un stub legacy (nullable, sin catálogo ni unicidad). No se usa para asignaciones.

Administración del catálogo (`TABLES-2`):

- Lectura autenticada con `tournaments.view`: `GET /api/v1/tournaments/{tournament}/playing-tables`, ordenada por `sort_order` y `number`.
- Mutaciones protegidas con `tournaments.manage`: crear, actualizar y eliminar mesas.
- `number` es unique por torneo. El mensaje de validación es «Ya existe una mesa con ese número en el torneo.»
- `name` es opcional: trim; string vacío → `null`. El `display_name` sigue siendo `name` o `Mesa {number}`.
- `active` se persiste y las mesas inactivas siguen listándose. Una mesa inactiva no es destino de un traslado.
- Desactivar (`active = false`) se rechaza con 422 `playing_table` si un grupo la tiene asignada: «No se puede desactivar la mesa porque está asignada a un grupo. Usá “Reportar falla”.» Con el motor apagado la API responde ese mismo texto; la interfaz lo reemplaza por «No se puede desactivar la mesa porque conserva una asignación a un grupo.» y no ofrece «Mesas en juego».
- `DELETE` se rechaza con 422 `playing_table` si un grupo la tiene asignada: «No se puede eliminar la mesa porque está asignada a un grupo.» No se usa `nullOnDelete`.
- Esas dos restricciones siguen vigentes con el motor apagado. Apagarlo no libera la mesa.
- Con torneo `finished`, GET sigue permitido; POST/PATCH/DELETE se bloquean con `TournamentLifecycleGuard`.
- La pantalla pública queda fuera de esta etapa. El tablero operativo existe y está apagado con el motor; ver la sección siguiente.

#### Asignación automática de mesas (TABLES-3)

El motor asigna mesas a grupos de singles y dobles con fase de grupos, una mesa por grupo, con cola FIFO por torneo. Las reglas originales están en ADR-003 (wiki, estado `aceptada`, 2026-11-14). Ese ADR no describe el standby: sigue siendo el registro de la decisión de diseño. El estado operativo actual es el standby. Esta sección no reemplaza el ADR ni aprueba la hoja de ruta de más abajo.

Equipos, la llave y la pantalla pública quedan fuera del motor.

**Modelo persistido** (no se borra al apagar el motor):

| Dónde | Qué guarda |
|---|---|
| `groups.playing_table_id` | Mesa asignada al grupo. Puede seguir puesta después de que el grupo terminó de jugar. |
| `groups.table_queued_at` | Prioridad de cola. |
| `groups.table_assigned_at` | Momento de la asignación vigente. |
| `groups.check_in_exception_at` / `check_in_exception_by` | Habilitación excepcional y quién la concedió. |
| `tournaments.table_assignment_paused_at` | Pausa de la asignación de ese torneo. |
| `activity_log` | Historial de auditoría. Apagar el motor no lo reescribe. |

No hay un procedimiento aprobado para limpiar o normalizar esas filas.

##### Configuración

- Variable `TABLE_ALLOCATION_ENABLED`. Si no está definida, el valor es `false` (`backend/config/tdm.php`, `backend/.env.example`).
- `TableAllocation::enabled()` es la única lectura. Devuelve `config('tdm.table_allocation_enabled')`. El único `env()` está en `config/tdm.php`. `filter_var(..., FILTER_VALIDATE_BOOLEAN)` acepta `true`, `false`, `1` y `0`.
- Sin `php artisan config:cache`, cada request lee la configuración. Si la variable está en el entorno del proceso, tiene prioridad sobre `backend/.env`. Un `config:cache` deja fijo el valor del momento del cacheo; cambiar el archivo no alcanza hasta `config:clear`. Si el valor no se mueve, `docker compose restart app` recarga el proceso y no toca la base.
- `GET /api/v1/me` expone `data.capabilities.table_allocation_enabled`. Es una capacidad del sistema, no un permiso, y no autoriza ninguna operación. La SPA la lee solo de ahí. No hay variable `VITE_` equivalente. Si el campo no es `true` —también si falta o `/me` falló— no muestra la asignación ni llama a sus endpoints. El permiso se sigue exigiendo cuando el valor es `true`.
- Poner el flag en `true` habilita el código (endpoints, scheduler, reconciliador, interfaz y el guard de sets). No es, por sí solo, un procedimiento seguro de reactivación operativa.
- PHPUnit habitual fuerza el flag en `true` (`phpunit.xml`, `force="true"`). La suite de concurrencia también lo fija en `true` en sus procesos, aunque el padre lo exporte en `false`. Esas suites no demuestran el valor efectivo del entorno local.

##### Comportamiento con el motor apagado

Sigue disponible:

- Catálogo de mesas: listar, crear, editar y eliminar, con las restricciones de asignación persistida.
- Ciclo deportivo: inscripciones, acreditación, grupos, partidos, sets, bajas, llave y cierre.
- Locks que esas operaciones ya tomaban. Apagar el motor no los saca. La regeneración de grupos sigue bloqueando torneo, grupos y mesas de la competencia y, con el motor apagado, vuelve sin liberar ni auditar mesas. Después de esos locks relee con `FOR UPDATE`, en ese orden, los partidos, sus sets, los enfrentamientos y los lineups. Si el resultado ya no admite regenerar, responde 422 con el mismo mensaje de siempre y revierte la transacción. La carga de un set sigue tomando el grupo en lock compartido y el partido en lock exclusivo.

Queda inactivo:

- El scheduler no encola la reconciliación. `run` y `runOrFail` no abren la transacción del reconciliador ni toman su `FOR UPDATE` del torneo.
- El reconciliador no asigna ni libera mesas.
- Las operaciones administrativas de asignación se rechazan. Por HTTP, el middleware `table.allocation` responde 404 después de la sesión y del permiso. Una llamada directa a la Action responde 422 `table_allocation`: «La asignación automática de mesas está deshabilitada.» Esas Actions no llegan a sus locks.
- Endpoints que responden 404 en ese orden (`SubstituteBindings`, `auth.keycloak`, permiso, `table.allocation`): `GET /tournaments/{t}/table-allocation`, `GET /groups/{g}/table-status`, `PUT /groups/{g}/playing-table`, `POST` y `DELETE /groups/{g}/check-in-exception`, `POST /tournaments/{t}/table-allocation/{pause,resume,recalculate}` y `POST /tournaments/{t}/playing-tables/{table}/failure`. Sin token, 401. Sin permiso, 403. Una mesa de otro torneo sigue en 404 por el binding, antes de la sesión. El catálogo no lleva ese middleware.
- La interfaz no monta «Mesa del grupo» ni «Mesas en juego», no hace polling de esas rutas y una navegación directa a `/tournaments/{id}/table-allocation` vuelve al detalle del torneo.
- El guard de sets de la habilitación excepcional no corre. Con el motor apagado se puede cargar un set aunque el grupo tenga habilitación y haya integrantes sin acreditar. Las correcciones de partidos finalizados no usaban ese guard.

Con el motor encendido, el comportamiento de producto es el de ADR-003: la vista general y el panel del grupo hacen polling (25 s y 30 s), el traslado, la falla, la pausa, la reanudación, el recálculo y la habilitación excepcional vuelven a estar disponibles según el permiso, y la habilitación excepcional vuelve a rechazar con 422 la carga de sets de un partido con integrantes sin acreditar.

##### Reactivación

Antes de reactivar el motor en un entorno con datos hay que evaluar, como mínimo: el estado deportivo de los torneos, las asignaciones que quedaron guardadas, las prioridades de cola, las habilitaciones excepcionales, la pausa, los conflictos entre jugadores, cómo evolucionó la acreditación, la planificación de competencias, la integración con eliminatorias y equipos, y las pruebas de concurrencia que siguen abiertas. El procedimiento definitivo no está diseñado ni aprobado.

##### Hallazgos pendientes

No se resuelven en este standby.

| Id | Qué es | Cómo se conoce |
|---|---|---|
| AUTH-1 | Resuelto fuera de este standby. Al reiniciar Keycloak la SPA conserva path, query y fragmento. El logout sigue yendo al origen. | `frontend/e2e/auth-route.spec.js`. Independiente de TABLES-3. Contrato en [AUTH.md](./AUTH.md). |
| R1 | Una acreditación concurrente con la carga de un set puede chocar con la vista consistente de MariaDB (1020) dentro del guard de la habilitación. | Lectura del código. No hay una corrida que lo haya reproducido. Detalle en [backend/tests/Concurrency/README.md](../backend/tests/Concurrency/README.md). |
| R2 | Regenerar grupos revalida, después de bloquear los grupos, con lecturas `FOR UPDATE`. Si un partido, un enfrentamiento o un lineup se confirmó en la ventana previa, la regeneración responde 422 y revierte. | Corregido. `RegenerateGroupsConcurrencyTest` corre en la suite de concurrencia, con el motor apagado y encendido. |
| R3 | Reportar la falla de una mesa eliminada entre el binding y el lock puede acceder a una mesa nula. | Lectura del código. |
| 8D-F1 | Dos grupos que entran a la cola en el mismo segundo no salen en orden FIFO real: gana el de `id` menor. | Reproducido en MariaDB. La prueba está en el grupo `finding` y no forma parte de la corrida por defecto. |

Las demás observaciones de la suite (invariantes, semántica de MariaDB 11.8, etapas 8E–8G y 9 suspendidas) siguen en el README de concurrencia.

##### Pruebas

Estas suites no se volvieron a ejecutar al escribir esta sección. Los números son los últimos informes, no una corrida nueva.

| Suite | Cómo ejecutarla | Último informe |
|---|---|---|
| PHPUnit habitual | `docker compose exec app php artisan test` | STANDBY-2: 1830 pruebas, 19117 aserciones, pasaron (175,73 s). El flag de la suite queda en `true`. |
| Concurrencia MariaDB | `docker compose exec app php vendor/bin/phpunit -c phpunit.concurrency.xml` | STANDBY-2: 57 pruebas, 418 aserciones, pasaron (22,6 s). Excluye el grupo `finding`. Preparación, salvaguarda y base `tdm_concurrency` en el README de esa suite. |
| Hallazgos 8D-F1 | el mismo comando con `--group finding` | Sigue fallando mientras el hallazgo exista. R2 ya no está en ese grupo. |
| Frontend, unitarias | `node --test` sobre `frontend/src/**/*.test.js` y `frontend/e2e/support/*.test.js` (scripts `test:*` de `frontend/package.json`) | STANDBY-4: 245 pruebas, 0 fallos. |
| Playwright, motor apagado | `E2E_EXPECT_TABLE_ALLOCATION=false npm run test:e2e` desde `frontend/` | STANDBY-4: 6 pruebas de standby aprobadas, 5 omitidas por modo, AUTH-1 fallo esperado, salida 0 (17,8 s). |
| Playwright, motor encendido | `E2E_EXPECT_TABLE_ALLOCATION=true npm run test:e2e`, con el flag efectivo en `true` y `/me` comprobado | STANDBY-4: el mismo recuento, salida 0 (13,6 s). `GET /me` informó el módulo habilitado. Después el flag volvió a `false`. |

`E2E_REQUIRE_DATA=1` hace fallar un escenario sin datos demo en lugar de omitirlo. Sin `E2E_EXPECT_TABLE_ALLOCATION`, cada escenario usa la capacidad real y omite el modo contrario: una corrida con omisiones no valida ese modo. AUTH-1 ya no usa `test.fail()`: si la ruta no se conserva, la prueba falla de verdad. El informe de la tabla de arriba es anterior a esa corrección.

La suite habitual usa SQLite en memoria. La de concurrencia usa `tdm_concurrency` y la trunca. No ejecutar a la vez dos corridas de concurrencia —la de por defecto y `--group finding`, u otra repetición— sobre ese esquema: las dos lo reconstruyen. El procedimiento, la restauración del flag y la advertencia de no recrear volúmenes ni seeders para cambiar el modo están en [frontend/README.md](../frontend/README.md).

##### Hoja de ruta propuesta

Propuesta pendiente de aprobación funcional. No es una decisión de arquitectura aceptada.

1. AUTH-1, resuelto: la SPA conserva la ruta al reiniciar Keycloak.
2. Resolver R2.
3. Acreditación única por jugador y torneo.
4. Planificación y habilitación de competencias.
5. Agenda global de grupos y partidos disponibles.
6. Gestión operativa de mesas.
7. Evolución y reactivación del motor automático.
8. Retomar las etapas de concurrencia suspendidas (8E, 8F, 8G y 9).

##### Contrato manual reemplazado

La primera versión de TABLES-3 reservaba la mesa a mano por grupo y llamaba partidos. ADR-003 la descartó. No queda compatibilidad con ese flujo.

Dejó de existir, también con el motor encendido: `games.playing_table_id`, `games.called_at`, `GET /groups/{group}/playing-table-options`, `DELETE /groups/{group}/playing-table`, `POST /games/{game}/call` y `DELETE /games/{game}/call`. Esas rutas no están registradas y responden 404. Los códigos `group.playing_table_reserved`, `game.called` y `game.call_cancelled` no están en `AuditAction`. ADR-003 remite el detalle de aquel contrato a un comentario de la issue TABLES-3 y lo resume en su contexto.

`PUT /groups/{group}/playing-table` hoy traslada un grupo que ya tiene mesa. No reserva ni libera.

#### Cierre administrativo del torneo

`Tournament.status = finished` representa un **cierre administrativo explícito**, no la finalización deportiva automática de las competencias.

- El único camino válido para finalizar es `POST /api/v1/tournaments/{tournament}/close`.
- El PATCH genérico **no** puede establecer `finished`.
- Tras el cierre se bloquean mutaciones deportivas/estructurales; los datos descriptivos del torneo siguen editables (nombre, sede y fechas), sin enviar ni modificar el estado ni `closed_at`.
- Tras el cierre no se puede editar una competencia, incluidos sus atributos descriptivos. La API expone `tournament_status` en la competencia para que la interfaz oculte esas acciones.
- No hay reapertura en el MVP.

Requisitos de cierre:

- al menos una competencia;
- toda competencia **utilizada** (con inscripciones o partidos) debe estar deportivamente `completed` con campeón resoluble;
- no deben quedar partidos `pending` o `in_progress` (en competencias por equipos: enfrentamientos `pending`, `ready` o `in_progress`);
- las competencias **sin uso** (0 inscripciones y 0 partidos) no bloquean el cierre.

La finalización deportiva de cada competencia sigue siendo derivada (`status_summary.code = completed`) y **no** requiere botón manual.

#### Publicación del torneo

La publicación habilita la consulta anónima del torneo: la información general, el resumen, el detalle, los grupos y la llave de competencias de singles y dobles. No abre la API administrativa.

- `public_id` se genera al crear el torneo y se conserva en todo el ciclo de vida normal. La edición administrativa no puede cambiarlo. Tampoco cambian `public_id` publicar, despublicar, finalizar ni republicar. Renombrar el torneo conserva la URL.
- Un torneo nace sin publicar (`published_at = null`). Los torneos ya existentes quedan sin publicar al migrar y reciben un `public_id`.
- `POST /api/v1/tournaments/{tournament}/publish` y `POST /api/v1/tournaments/{tournament}/unpublish` exigen `tournaments.manage`. Son independientes de `status`: se puede publicar y despublicar un torneo `draft`, `in_progress` o `finished`.
- Publicar no inicia el torneo. Despublicar no lo detiene. Finalizar no lo despublica. Ninguna de las dos operaciones modifica competencias, inscripciones, grupos, resultados, llaves, rankings ni mesas.
- Repetir la operación vigente no cambia `published_at` ni agrega otra auditoría. Despublicar y volver a publicar conserva `public_id` y graba un `published_at` nuevo.
- `GET /api/v1/public/tournaments/{publicId}` no exige autenticación. Busca por `public_id`, no por el id administrativo. Exige `published_at` no nulo. Si el UUID es inválido, no existe o el torneo no está publicado, responde 404 con el mismo mensaje. Un administrador autenticado no omite ese control. La respuesta pública incluye solo `public_id`, `name`, `location`, `start_date`, `end_date` y `status`. `status` es `{ code, label }`: `draft` se muestra «Próximamente», `in_progress` «En curso» y `finished` «Finalizado». El estado persistido no cambia y el recurso administrativo sigue exponiendo el código. Lleva `Cache-Control: no-store, private`.
- `GET /api/v1/public/tournaments/{publicId}/competitions` usa el mismo control de publicación y el mismo 404. No existe un listado global de competencias. La respuesta, incluida la 404, lleva `Cache-Control: no-store, private`. El límite es el mismo `throttle:120,1` por IP.
- `GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}` resuelve primero el torneo con la misma puerta. Si el torneo no está publicado, el UUID es inválido o no existe, el 404 y el mensaje son los del torneo. Si el torneo está publicado y la competencia no es una de singles o dobles de ese torneo, responde 404 con «Esta competencia no está disponible para consulta pública.» El identificador es el `id` numérico, sin ceros a la izquierda. No hay `public_id` de competencia. La respuesta, incluida la 404, lleva `Cache-Control: no-store, private` y el mismo `throttle:120,1`.
- `GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}/groups` usa la misma puerta de torneo y de competencia. La respuesta, incluida la 404, lleva `Cache-Control: no-store, private` y el mismo `throttle:120,1`. El contrato está en [Grupos públicos](#grupos-públicos-de-una-competencia).
- `GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}/bracket` usa la misma puerta. Una competencia válida sin llave responde 200 con `available: false`; no usa `stage` para decidirlo. El contrato está en [Llave pública](#llave-pública). La pantalla está en [Pantalla pública de eliminatorias](#pantalla-pública-de-eliminatorias).
- `GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}/results` usa la misma puerta. Una competencia válida que todavía no está finalizada responde 200 con `available: false`. No recalcula resultados. El contrato está en [Resultados públicos](#resultados-públicos). La pantalla está en [Pantalla pública de resultados](#pantalla-pública-de-resultados).
- La SPA abre `/p/:publicId` y `/p/:publicId/competitions/:competitionId` sin iniciar Keycloak. No hay rutas hijas. Cualquier otra dirección bajo `/p` (`/p`, `/p/{publicId}/otra`, `/p/{publicId}/competitions/{id}/extra`) cae en la ruta comodín `/p/:pathMatch(.*)*`, también pública: muestra «Consulta no disponible», no consulta la API y no redirige al login. Las rutas específicas tienen prioridad y las administrativas siguen protegidas. El comodín deja lugar para un futuro listado en `/p` (PUB-012), que no existe. La home muestra la información general y el resumen de competencias. El detalle muestra la ficha pública. Si `format.has_group_stage` es verdadero, incluye Grupos. Singles y dobles incluyen Eliminatorias aunque no haya llave. Resultados aparece solo si `status.code` es `completed`. `?modality=singles` o `?modality=doubles` se conserva al abrir una competencia, al cambiar de sección y al volver al torneo. `?section=groups` abre los grupos; si falta, la pantalla es el resumen. No se usa `section=summary`. `?group=` es el id decimal del grupo, sin ceros a la izquierda. `?section=knockout` abre Eliminatorias y `?round=` es el número de ronda publicado. `?section=results` abre Resultados y quita `group`, `round` y `view`. Si la competencia no está finalizada, esa consulta vuelve al resumen. El resumen no lista partidos ni pide resultados; su orientación está en [Navegación de la ficha pública](#navegación-de-la-ficha-pública). Grupos muestra posiciones y partidos. Eliminatorias muestra la ronda elegida. Resultados muestra el podio y la clasificación publicados. No muestra rankings ni QR, y no actualiza sola. Si la consulta del torneo responde 404, la pantalla deja de mostrar lo que ya tenía. Un 404 del agregado de grupos, de la llave o de los resultados también deja de mostrar la competencia ya cargada y conserva el regreso al torneo. Una respuesta tardía no pisa una navegación posterior.

#### Navegación de la ficha pública

**Resumen orientado a la etapa.** Encima del formato y las reglas, el resumen muestra «Estado deportivo»: un texto y, si corresponde, una acción. Sale solo de `status` y `stage` del detalle ya cargado. No pide grupos, llave ni resultados, y no muestra al campeón.

| `status` · `stage` | Texto | Acción |
|---|---|---|
| `upcoming` · null | «La competencia todavía no comenzó.» | — |
| `upcoming` · `group_stage` | «Los grupos ya están armados. La fase de grupos todavía no comenzó.» | Ver grupos |
| `upcoming` · `knockout` | «Las eliminatorias todavía no comenzaron.» | Ver eliminatorias |
| `in_progress` · `group_stage` | «Se está jugando la fase de grupos.» | Ver grupos |
| `in_progress` · `awaiting_knockout` | «La fase de grupos terminó. Las eliminatorias todavía no comenzaron.» | Ver grupos |
| `in_progress` · `knockout` | «Se están jugando las eliminatorias.» | Ver eliminatorias |
| `completed` · null | «La competencia finalizó.» | Ver resultados |
| `not_played` · null | «Esta competencia no se disputó.» | — |

La acción usa la misma navegación que las pestañas. Ver grupos no aparece si `format.has_group_stage` es falso. Una combinación desconocida no muestra el bloque. En `not_played`, Grupos y Eliminatorias dicen que la competencia no se disputó, sin hablar de «todavía»; un dato real que llegue se muestra igual.

**Contexto de la visita.** Mientras se consulta una misma competencia, la ficha recuerda el último grupo, la última ronda y la última presentación (`view`) que mostró. Al volver con las pestañas o con la acción del resumen, Grupos abre ese grupo y Eliminatorias esa ronda y esa presentación. Si el valor recordado ya no existe, se usa el valor por defecto de siempre. Una URL explícita, Atrás, Adelante y F5 mandan: se respeta la consulta que trae el navegador, y lo que se muestra pasa a ser lo recordado. Cambiar de competencia o de torneo, o salir de la ficha, empieza un contexto vacío. Vive en la memoria del componente: no usa Pinia, `localStorage`, `sessionStorage` ni otra caché, y no agrega consultas.

**Historial desde la llave.** Cambiar de grupo, de ronda o de presentación sigue reemplazando la entrada actual. Abrir un partido desde la llave hace dos pasos: reemplaza la entrada actual por la llave en la ronda real de ese partido (el tercer puesto usa la última ronda) y agrega una entrada con «Por rondas» en esa ronda, donde el partido queda a la vista y enfocado. Atrás vuelve a la llave en esa ronda, desplaza el cuadro hasta la tarjeta de origen, también si se había movido horizontalmente a otra columna, y le devuelve el foco. No repite el GET.

**Errores.** Cada consulta distingue:

| Caso | Presentación |
|---|---|
| Sin respuesta (red) | «Sin conexión» y «No hay conexión para consultar…». |
| 401 o 404 | Consulta no disponible: el torneo o la competencia dejan de mostrarse; se conserva el regreso al torneo. |
| 429 | «Demasiadas consultas» y «Esperá un momento e intentá de nuevo.» |
| Otro estado HTTP | «No se pudo completar la consulta» con el texto de la sección. Ya no se presenta como falta de conexión. |
| 200 que no cumple la estructura mínima | Igual que el caso anterior. No se convierte en lista vacía ni en 404. |
| 200 con datos vacíos válidos | El estado vacío de cada sección, por ejemplo «Todavía no hay grupos para consultar.» |

Las validaciones de estructura son mínimas y por contrato: torneo con `name`; competencias con `id` y `name`; detalle con `id`, `name` y `type`; grupos con `id`, `name`, `participants`, `games` y `standings`. La llave y los resultados conservan sus validadores estrictos. Todos los errores tienen reintento manual; no hay reintento automático. Si el listado de competencias falla después del torneo, el torneo se conserva. Si el torneo falla antes que el listado, la respuesta pendiente se descarta sin dejar una promesa rechazada sin manejar.

**Títulos.** El documento usa `lang="es"`. El título base es «Torneos TDM». La home usa «Torneo | Torneos TDM». La ficha usa «Competencia · Categoría | Torneo | Torneos TDM», sin categoría si no hay una visible. Mientras carga, el título dice «Cargando torneo» o «Cargando competencia» y no conserva la competencia anterior. Un 404 usa «Consulta no disponible» y otros errores «Error de consulta». Al salir del portal vuelve al título base; la administración no fija títulos propios.

**Posición al volver a la home.** Sin `scrollBehavior` global, al volver con Atrás desde una competencia la home restaura la posición que `vue-router` guardó en el historial, después de cargar el listado, y enfoca la tarjeta de esa competencia. Una entrada nueva, por ejemplo con «Volver al torneo», empieza arriba. La administración no cambia.

**Densidad en teléfonos.** Con cuatro pestañas, por debajo de 384 px de ancho útil quedan en dos filas parejas de dos. Los títulos «Eliminatorias» y «Fase de grupos» (con selector), que repetían la pestaña activa, quedan solo para lectores de pantalla. Ningún control baja de 44 px y el documento no gana scroll horizontal.

**Menú «Más opciones».** Se cierra con Escape (el foco vuelve al botón), con un clic fuera o cuando el foco sale del menú. El botón declara `aria-expanded` y `aria-controls`; no declara un menú ARIA porque su único contenido es el enlace explícito a Administración.

#### Resumen público de competencias

`PublicCompetitionSummaryResource` no reutiliza `CompetitionResource`. Cada ítem expone solo:

```json
{
  "id": 1,
  "name": "Primera",
  "type": "singles",
  "status": { "code": "in_progress", "label": "En curso" },
  "stage": { "code": "group_stage", "label": "Fase de grupos" },
  "participants_count": 8
}
```

- `type` es `singles` o `doubles`. Las competencias `team` quedan fuera de esta versión. Su administración no cambia.
- `status` y `stage` son presentación pública. `PublicCompetitionPresentation` los deriva de `CompetitionStatusResolver`, del formato ya persistido y, solo para `not_played`, del estado del torneo y de los conteos de inscripciones y partidos. No se guardan. `stage` es `null` cuando no hay etapa que mostrar. No se publican `description`, `next_action`, el formato ni el código interno del resolver.
- Códigos de estado: `upcoming` (Próximamente), `in_progress` (En curso), `completed` (Finalizada), `not_played` (No disputada). `not_played` existe solo en esta respuesta.
- Códigos de etapa: `group_stage` (Fase de grupos), `awaiting_knockout` (Esperando eliminatorias), `knockout` (Eliminatorias).
- `awaiting_registrations` y `no_groups` quedan en Próximamente, sin etapa. `group_stage_pending` queda en Próximamente, con fase de grupos. `group_stage_in_progress` y `group_stage_attention_required` quedan en En curso, con fase de grupos. `ready_for_bracket` en eliminatoria directa queda en Próximamente, con eliminatorias; si el formato incluye fase de grupos, queda en En curso, esperando eliminatorias. `knockout_in_progress` queda en En curso, con eliminatorias. `completed` queda en Finalizada, sin etapa.
- `not_played` reemplaza esa presentación solo si el torneo está `finished`, el resolver responde `awaiting_registrations`, `no_groups` o `group_stage_pending`, y la competencia tiene cero inscripciones y cero partidos. La etapa pública queda en `null`. Una competencia con inscripciones o partidos sigue en Próximamente, En curso o Finalizada aunque el torneo esté cerrado. Un torneo pendiente o en curso no usa esta etiqueta. El resolver, el cierre y el recurso administrativo no cambian.
- `participants_count` cuenta filas de `CompetitionEntry`: un jugador en singles, una pareja en dobles. No cuenta integrantes. No filtra por `CompetitionEntry.status`: las bajas vigentes viven en `GroupEntry` y el conteo administrativo (`registrations_count`) tampoco filtra. La pantalla dice «N jugadores inscriptos» o «N parejas inscriptas».
- El orden es `id` ascendente. No hay columna de orden en el dominio. El listado administrativo sigue en `latest('id')` y sigue usando `status_summary`.
- No se exponen flags administrativos, motivos de bloqueo, nombres, notas, acreditaciones, configuración interna, usuarios ni auditoría.

#### Detalle público de competencia

`PublicCompetitionDetailResource` no reutiliza `CompetitionResource`. Repite el resumen y agrega solo `category`, `format` y `rules`:

```json
{
  "id": 1,
  "name": "Primera",
  "type": "singles",
  "category": "Primera",
  "status": { "code": "in_progress", "label": "En curso" },
  "stage": { "code": "group_stage", "label": "Fase de grupos" },
  "participants_count": 24,
  "format": {
    "code": "groups_knockout",
    "label": "Fase de grupos + eliminatoria",
    "has_group_stage": true
  },
  "rules": {
    "points_per_set": 11,
    "group_stage_best_of": 3,
    "qualified_per_group": 2,
    "knockout_stage_best_of": 5,
    "semifinal_best_of": 5,
    "final_best_of": 7,
    "third_place_mode": { "code": "playoff", "label": "Partido por tercer puesto" }
  }
}
```

- `category` es el nombre visible de la categoría, o `null` si no hay categoría asociada. No se publica el slug.
- `format.code` sale de `CompetitionFormat::normalized()`. `manual` se presenta como `groups_knockout` y no aparece como formato propio. `label` es el del enum: «Fase de grupos + eliminatoria» o «Eliminación directa». `has_group_stage` sigue a `hasGroupStage()`.
- No hay un formato de solo fase de grupos. «Fase de grupos» sigue siendo una etapa del resumen, no un formato.
- `rules` es la configuración persistida de la competencia, no el snapshot de cada partido. No se publica `sets_to_win`.
- En `groups_knockout`, `rules` incluye `group_stage_best_of` y `qualified_per_group` cuando están persistidos. En `knockout_direct` esos dos campos se omiten aunque sigan guardados. `has_group_stage` es `false`.
- `third_place_mode.label` sale de `ThirdPlaceMode`: «Compartido», «Partido por tercer puesto» o «Sin tercer puesto».
- `status`, `stage` y `participants_count` usan la misma presentación y la misma semántica que el resumen. El detalle no recalcula reglas ni estados.
- El listado público no incorpora estos campos.
- No se publican nombres, notas, acreditaciones, `tournament_id`, `next_action`, `status_summary`, `result_summary`, `team_size`, `team_tie_format_id` ni el resto del recurso administrativo. Los nombres de los participantes salen en el agregado de grupos, no en esta ficha.

La pantalla filtra por modalidad en el navegador, sobre la lista ya recibida. Si el torneo tiene una sola modalidad, no muestra el filtro. La modalidad elegida viaja en `?modality=singles` o `?modality=doubles`, también al abrir una competencia, y se conserva al recargar o usar atrás y adelante. `modality` ausente significa todas. Un valor distinto no filtra y se retira de la URL de la home.

#### Grupos públicos de una competencia

`GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}/groups` devuelve el agregado de grupos de esa competencia. `PublicCompetitionGroupResource` no reutiliza `GroupResource`, `GroupPlayerResource`, `GameResource` ni `CompetitionStandingResource`.

La puerta es la misma que el detalle: `ShowPublicTournamentCompetitionAction`. Esa acción no calcula la presentación del detalle. El agregado no la ejecuta y no cambia el contrato de PUB-003.

En `knockout_direct` la respuesta es `{ "data": [] }`, aunque existan grupos residuales. Esos grupos no se consultan. En `groups_knockout` sin grupos, la respuesta también es `{ "data": [] }` y no es un error. `manual` se trata como fase de grupos.

Los grupos salen por `id` ascendente. Cada uno trae `participants`, `games` y `standings`.

```json
{
  "data": [
    {
      "id": 4,
      "name": "Grupo A",
      "participants": [
        {
          "entry_id": 15,
          "display_name": "Carlos Pérez",
          "status": { "code": "active", "label": "Activo" }
        }
      ],
      "games": [
        {
          "id": 90,
          "round": 1,
          "match": 1,
          "entry1_id": 15,
          "entry2_id": 16,
          "status": { "code": "finished", "label": "Finalizado" },
          "winner_entry_id": 15,
          "best_of": 5,
          "sets_to_win": 3,
          "sets": [
            { "number": 1, "entry1_score": 11, "entry2_score": 8 }
          ]
        }
      ],
      "standings": {
        "provisional": false,
        "pending_tiebreak": false,
        "qualified_per_group": 2,
        "rows": [
          {
            "entry_id": 15,
            "position": 1,
            "played": 1,
            "won": 1,
            "lost": 0,
            "eligible_for_qualification": true,
            "qualification": "qualified"
          }
        ]
      }
    }
  ]
}
```

**Participantes.** El orden es `GroupEntry.sheet_position` y, en empate de datos, `id`. `entry_id` es el id de `CompetitionEntry`. El nombre se arma con nombre y apellido de cada integrante, en `member_order`, unidos con ` / `. No se usa `CompetitionEntry.display_name` persistido ni el apodo: un texto guardado distinto de esos nombres no se publica. El estado es `GroupEntry.status`: `active` (Activo), `withdrawn` (Retirado), `disqualified` (Descalificado).

No se publican `player_id`, apodo, club, categoría personal, acreditación, `checked_in_at`, motivo de baja, notas, mesas, timestamps ni usuarios.

**Partidos.** El orden es `GroupFixtureOrder`: `group_round` ascendente con nulos al final, luego `group_match` e `id`. En el JSON son `round` y `match`. Los lados son `entry1_id` y `entry2_id`. El nombre se lee en `participants`. El ganador es `winner_entry_id` y nada más: no se infiere contando sets. `best_of` y `sets_to_win` son el snapshot de `Game`, no `Competition.sets_to_win`. Los sets salen por `set_number` como `number`, `entry1_score` y `entry2_score`. Un partido cerrado por baja puede no tener sets, o conservar sets que no coinciden con el ganador. No se inventan sets ni un walkover.

Estados públicos del partido: `pending` (Pendiente), `in_progress` (En juego), `finished` (Finalizado). `not_needed` no se publica en este agregado.

**Posiciones.** Una sola llamada a `GroupStandingsResolver` por grupo, que en singles y dobles usa `GroupStandingsCalculator`. No hay otro algoritmo. El orden, ganados, perdidos y `eligible_for_qualification` son los de ese resultado. No se publican sets ni puntos de la fila: en singles y dobles el cálculo los deja en cero y solo usa sets y puntos dentro de la mini tabla. No se publican notas ni motivos de desempate. No se usa `CompetitionFinalStanding` ni el listado general de la competencia.

`provisional` no copia siempre `standings_are_provisional`. El calculador marca provisoria una tabla sin partidos, también cuando el grupo ya no tiene que jugar. El flag público queda en falso si `GroupActiveEntries` no exige fixture y `GroupScheduleCompletion` lo da por completo: un solo activo, o ninguno, con el calendario resuelto. Sigue en verdadero si faltan partidos entre activos o hay partidos abiertos.

`pending_tiebreak` es `requiresManualTiebreak()`: hay un empate automático sin resolver y la tabla ya no es provisoria para el calculador. No significa, por sí solo, que el corte de clasificación esté bloqueado.

`qualified_per_group` es el valor vigente de la competencia, no el snapshot de la llave.

**Clasificación.** `qualification` es presentación. No se persiste y no entra al dominio. El corte usa la misma cuenta que `GroupQualifiersCollector`: los elegibles, en el orden del calculador, hasta `min(qualified_per_group, elegibles)`. Si un desempate cruza ese corte se detecta con `GroupBracketReadiness::manualTieCrossesQualifierCutoff`. No se genera la llave.

| Código | Cuándo |
|---|---|
| `ineligible` | `eligible_for_qualification` es falso. Retirado o descalificado. |
| `pending` | El grupo tiene menos de dos integrantes, el round robin de activos no está completo, o un desempate guardado quedó desactualizado y esta fila no está dentro de un empate que cruza el corte. Tampoco es la zona provisoria. |
| `qualifying_zone` | El fixture de activos está completo, todavía hay partidos abiertos y la fila está dentro del corte. No es clasificación definitiva. |
| `pending_tiebreak` | La tabla ya no es provisoria, el desempate pendiente cruza el corte y esta fila forma parte de ese empate. |
| `qualified` | El calendario está cerrado, no hay desempate desactualizado ni un empate que cruce el corte para esta fila, y está dentro del corte. |
| `not_qualified` | Las mismas condiciones, fuera del corte. |

`provisional: false` no alcanza para `qualified`. Un desempate que cruza el corte deja en `pending_tiebreak` a los empatados; quien está claramente por encima puede seguir en `qualified` y quien está por debajo en `not_qualified`. Un empate que no cruza el corte no cambia ese resultado: `pending_tiebreak` del grupo puede ser verdadero y las filas, `qualified` o `not_qualified`. Un desempate guardado que ya no coincide bloquea `qualified` y `not_qualified`.

Un grupo con un solo activo y al menos dos integrantes, sin partidos pendientes, publica a ese activo como `qualified`. Un grupo con menos de dos integrantes no: su único activo queda en `pending`. Un grupo sin activos no aporta clasificados; las filas quedan `ineligible`.

**Rendimiento.** El agregado carga integrantes, partidos y sets en bloque. El calculador, el calendario y los desempates igual consultan por grupo: es el costo de reutilizarlos, no un segundo algoritmo. No se cachea. La medición de ese costo en la suite es SQLite en memoria y no describe MariaDB. PERF-001 no se toca. PERF-002 sigue pendiente.

#### Pantalla pública de grupos

La pestaña Grupos solo aparece cuando `format.has_group_stage` es verdadero. La eliminación directa no la muestra ni consulta el agregado: `group` y `section=groups` se retiran de la URL. Si el formato tiene fase de grupos y todavía no hay grupos, la sección se puede abrir y la respuesta vacía no es un error.

La consulta del agregado ocurre al abrir Grupos, no en el resumen. El resultado se guarda en memoria durante la visita, por `public_id` y competencia. Cambiar de grupo no repite la solicitud. Volver al resumen y regresar a Grupos reutiliza esa copia. Recargar la página vuelve a consultar. Cambiar de competencia descarta la copia, el error y las solicitudes en curso. No hay polling ni caché persistente.

Abrir o cerrar la sección agrega una entrada al historial. Cambiar de grupo reemplaza la entrada actual. Un valor inválido de `section` vuelve al resumen. `group` sin `section=groups` se elimina. Un id inválido, con ceros a la izquierda o que ya no existe —por ejemplo, después de regenerar— se resuelve al primer grupo del orden recibido en la siguiente carga. Si no hay grupos, la URL conserva `section=groups` y no lleva `group`. Volver a Grupos con la pestaña abre el último grupo mostrado en la visita (ver [Navegación de la ficha pública](#navegación-de-la-ficha-pública)). La pantalla no se actualiza sola cuando los grupos se regeneran.

De cada grupo muestra la cantidad de `participants`, la cantidad de `games` y el cupo, por ejemplo «4 jugadores · 6 partidos · 2 cupos de clasificación». No recalcula cupos ni clasificados. Con dos o más grupos el título «Fase de grupos» queda solo para lectores de pantalla y el nombre real va en el `select`, también en su atributo `title`. Con un solo grupo, ese nombre es el título y no hay selector. La información, las posiciones y los partidos van en tarjetas separadas. Desde 1024 px, posiciones y partidos quedan en dos columnas, cerca de 45 % y 55 %, con alturas independientes. En pantallas más angostas siguen en una columna. Si cada `entry_id` de `participants` aparece una sola vez en `standings.rows`, y no hay filas de más ni identificadores inválidos, no se repite la lista de participantes: la tabla ya los muestra, incluidos retirados y descalificados. Si esa cobertura falla, la lista completa se conserva. Cambiar de grupo reutiliza el agregado ya cargado.

#### Fixture público del grupo

Los partidos salen del `games` ya cargado. Cambiar de grupo, o recorrer sus partidos, no hace otra solicitud. El orden recibido se conserva. Los partidos consecutivos con el mismo `round` forman un bloque. Un entero positivo se titula «Ronda N». `round` nulo se titula «Sin ronda asignada» y no se convierte en cero. «Partido N» solo aparece cuando `match` es un entero positivo. No se reordena por estado ni se dejan huecos para igualar rondas.

El marcador visual cuenta los sets recibidos: suma el set al lado con mayor puntaje. Un set con puntajes iguales no suma y sus puntos siguen visibles. No se completan sets faltantes ni se muestra 0-0 si no hay sets. El primer número de cada set es `entry1_score` y el segundo `entry2_score`. Cada resultado, por ejemplo «11-8», es una unidad aparte bajo la leyenda «Sets» y puede pasar a la línea siguiente. No se arma una cadena con separadores. El ganador deportivo es `winner_entry_id`. Si el partido está finalizado y ese id está entre los participantes, se indica «Ganó» junto a ese nombre. Un finalizado sin sets dice «Sin sets registrados» y no inventa un marcador. Si los sets no coinciden con el ganador, se muestran los dos datos tal como llegaron. No se publica el motivo de una baja ni un walkover.

`best_of` y `sets_to_win` del partido son la regla visible. Si ambos son válidos y `sets_to_win` es el de un mejor de impar —gana quien llega a la mitad más uno—, la línea es «Mejor de 5 sets». Si la pareja no sigue esa relación, se mantienen las dos partes, por ejemplo «Mejor de 5 sets · Gana con 2 sets». Un valor ausente no se completa. Si todos los partidos del grupo tienen la misma pareja de valores válidos, la línea aparece una vez bajo Partidos. Si difieren, o alguno no tiene snapshot válido, no se afirma una regla común: cada tarjeta muestra solo lo que tiene. No se usa el formato de la competencia como reemplazo.

Los lados se leen en `participants` por `entry_id`. Un id ausente o un lado nulo se muestra como «—», sin tratarlo como BYE. El orden de los lados no se invierte. Retirado y descalificado pueden verse en la tarjeta y no cambian el resultado. Si `games` está vacío, el texto es «Todavía no hay partidos para consultar.» Eso no es el grupo sin participantes. El portal no ofrece generar partidos.

#### Posiciones públicas del grupo

Las posiciones salen de `standings.rows` en el orden recibido. No se reordenan ni se recalculan desde `games`. La posición publicada se muestra tal cual; si no es un entero positivo, se ve «—» y no se reemplaza por cero ni por el índice de la fila. PJ, PG y PP son `played`, `won` y `lost`. Un cero se muestra. Un valor ausente se muestra como «—». No se publican sets, puntos ni diferencias.

El nombre de cada fila se lee en `participants` por `entry_id`. En dobles es el nombre público de la pareja. Una referencia ausente se muestra como «—». `qualified_per_group` sigue siendo solo el cupo del encabezado: no dibuja una línea de corte ni decide quién clasificó. `eligible_for_qualification` tampoco se usa como equivalente de `qualified`.

`qualification` es la etiqueta de la fila: `pending` («Por definir»), `qualifying_zone` («Zona de clasificación»), `pending_tiebreak` («Desempate pendiente»), `qualified` («Clasificado») y `not_qualified` («No clasificado»). `ineligible` muestra Retirado o Descalificado, el estado del participante, y no agrega otra etiqueta. Si ese estado no se puede resolver, el texto es «No elegible». Un código desconocido no genera una clasificación. La etiqueta va bajo el nombre. El color acompaña al texto.

`provisional: true` muestra «Tabla provisoria.» aunque algunas filas ya tengan otro estado. `provisional: false` no se presenta como posiciones definitivas. `pending_tiebreak: true` muestra «Hay un desempate pendiente.» Puede convivir con la tabla provisoria, con filas clasificadas o no clasificadas, y con «Clasificación definida.» Ese último texto aparece solo cuando hay al menos una fila y todas son `qualified`, `not_qualified` o `ineligible`. Resume esos códigos; no calcula el corte ni afirma que el orden esté cerrado. Si la tabla no es provisoria y queda algún estado fuera de ese conjunto que el aviso de desempate no cubre, el texto es «La clasificación todavía no está definida.» No se muestran motivos, notas ni acciones de desempate.

Un grupo sin participantes conserva «Este grupo no tiene participantes.» y no agrega una tabla vacía. Si hay participantes y `rows` está vacío, el texto es «Todavía no hay posiciones para consultar.» No se arman filas desde `participants`. Un clasificado con PJ 0, un único integrante en «Por definir» o un grupo entero `ineligible` se muestran como llegan.

#### Llave pública

`GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}/bracket` devuelve la llave de una competencia de singles o dobles. Equipos quedan fuera. No exige autenticación. Un token administrativo no omite la publicación. La respuesta, incluida la 404, lleva `Cache-Control: no-store, private` y comparte `throttle:120,1`. No hay caché de aplicación.

Si la competencia es válida y no tiene llave, `data` es `{ available: false, bracket: null, participants: [], rounds: [], third_place: null }`. No es un 404 y no depende de `stage`.

Con llave, `available` es verdadero. `bracket` publica solo `size`, `byes_count` y `rounds_count`. No publica el nombre interno. `participants` reúne cada inscripción conocida por `entry_id`, sin repetirla. `display_name` se arma con nombre y apellido de los integrantes, en `member_order`. No usa apodo ni el `display_name` guardado. En eliminación directa `origin` es null. Si la llave salió de grupos, `origin` es `{ group_name, position }` tomado de `BracketEntryOrigin`. No se publica `group_id`.

`rounds` sigue el orden del cuadro. Una ronda ya persistida conserva `Game.round` y `label_source: persisted`. Una ronda futura usa la etiqueta que ya calcula la proyección de impresión y `label_source: derived`. No se inventan etiquetas.

Cada cruce tiene `slot` estable: `main:{ronda}:{partido}` o `third_place`. No es un `Game.id`. `persistence` es `persisted` o `projected`. Un cruce proyectado no tiene `game_id`, estado deportivo, ganador, sets ni reglas. `is_bye` marca el BYE; un `entry_id` null no alcanza para inferirlo. El lado usa `kind`: `confirmed`, `projected`, `unknown` o `bye`. `source_slots` y, por lado, `source_slot` y `source_role` (`winner`, `loser` o null) salen de la geometría del cuadro. Un partido persistido conserva esas referencias aunque los dos participantes ya se conozcan. El estado persistido usa los mismos códigos y etiquetas que los grupos. Los sets publican `number`, `entry1_score` y `entry2_score` en el orden y la orientación guardados. El ganador es solo `winner_entry_id`.

`rules` existe solo en un partido persistido que no es BYE y tiene `best_of` y `sets_to_win`. Es `{ source: effective, best_of, sets_to_win }`. No se completa con el formato de la competencia. BYE y cruces proyectados llevan `rules: null`.

`third_place.mode` es el modo real: `shared`, `playoff` o `none`. Con `shared` y `none`, `match` es null. Con `playoff`, el partido se incluye solo cuando la misma geometría de la proyección de impresión lo considera elegible. Puede estar proyectado o persistido. No se inventa si no hay dos semifinales reales elegibles. Este endpoint no publica podio ni clasificación final. Eso sale de [Resultados públicos](#resultados-públicos).

La proyección reutiliza `BracketPrintStructureBuilder`. El contrato público no publica ese recurso: descarta campeón, placeholders, nombre interno y `display_name` del snapshot.

#### Resultados públicos

`GET /api/v1/public/tournaments/{publicId}/competitions/{competitionId}/results` devuelve el podio y la clasificación final de una competencia de singles o dobles. Equipos quedan fuera. No exige autenticación. Un token administrativo no omite la publicación. La respuesta, incluidas la 404 y la 500 de este contrato, lleva `Cache-Control: no-store, private` y comparte `throttle:120,1`. No hay caché de aplicación. La pantalla está en [Pantalla pública de resultados](#pantalla-pública-de-resultados).

La puerta es la del detalle. El estado es el de `PublicCompetitionPresentation`: solo `completed` publica resultados. Una final terminada no alcanza si todavía falta el partido por el tercer puesto que el modo `playoff` exige. No se usa `CompetitionResultResolver`, ni `CompetitionFinalStandingsResolver`, ni `GroupStandingsResolver`, ni las acciones que consolidan o puntúan. El GET solo lee `CompetitionFinalStanding`.

Si la competencia es válida y no está finalizada, `data` es `{ available: false, third_place_mode: null, participants: [], podium: null, standings: [] }`. No es un 404.

Si está finalizada y hay filas, `available` es verdadero. `third_place_mode` es `{ code, label }` del modo guardado en la competencia. `participants` tiene una entrada por inscripción de la clasificación, ordenada por `entry_id`: `{ entry_id, display_name }`. El nombre se arma como en grupos y llave, con nombre y apellido de los integrantes actuales, en `member_order`. No usa `display_name_snapshot`, apodo ni `player_id`. En dobles los dos nombres van separados por ` / `.

`standings` repite las filas oficiales: `{ entry_id, position, position_range_end, tied }`. `tied` es verdadero cuando `position` y `position_range_end` difieren, aunque la banda tenga una sola fila. No se ajustan los rangos por BYEs, retiros ni cantidad de integrantes. El orden es `position`, después el nombre público sin distinguir mayúsculas, después `entry_id`. Ese orden es de presentación. No es un desempate ni un puesto individual. No se publican `source`, `source_label`, el snapshot, el estado deportivo ni la procedencia.

`podium` es `{ champion_entry_id, runner_up_entry_id, third_place_entry_ids, fourth_place_entry_id }`. Campeón y subcampeón son las plazas individuales 1 y 2 con origen `final`. No alcanzan la primera y la segunda fila si ese origen no coincide.

Con `shared`, `third_place_entry_ids` trae a los dos perdedores de semifinal cuya fila oficial es origen `semifinal` y banda 3–4, en el mismo orden de presentación. `fourth_place_entry_id` queda null. Una sola fila en esa banda, como en un cuadro de tres con BYE, no entra al podio. Una posición 3 de `group_stage` tampoco. Un cuadro de dos no tiene semifinales: el podio queda en campeón y subcampeón.

Con `playoff`, el tercer y el cuarto puesto se publican solo si existen las dos plazas individuales de origen `third_place_playoff`, 3–3 y 4–4. Si el cuadro no genera ese partido, como con dos o tres participantes, las dos listas quedan vacías y no se inventan. Con `none`, el podio tampoco tiene tercer ni cuarto puesto. La clasificación conserva la banda 3–4 si está persistida. NONE-001 sigue abierto: el podio público y esa banda no se unifican.

Una competencia `completed` sin filas, una fila que no cubre el recuento de inscripciones ya cargado por la puerta, un podio sin la final, un par de `playoff` partido o una banda `shared` con más de dos filas responden 500 con «No se pudieron consultar los resultados de esta competencia.». No es `available: false` ni el 404 de competencia inexistente. El motivo queda en el log, no en el cuerpo. La lectura no regenera las filas.

La clave foránea impide guardar una fila cuyo `competition_entry_id` pertenezca a otra competencia. El projector igual rechaza una inscripción cargada que no sea de esta competencia. No se vuelve a calcular si cada inscripción del cuadro merecía esa plaza: eso ya lo hizo la consolidación.

#### Pantalla pública de resultados

La sección se llama Resultados y usa `section=results`. Entra en la ficha solo cuando el estado público de la competencia es `completed`. Con fase de grupos el orden es Resumen, Grupos, Eliminatorias y Resultados. En eliminación directa es Resumen, Eliminatorias y Resultados. El resumen sigue siendo la sección inicial. Cambiar de sección agrega una entrada al historial. Entrar en Resultados quita `group`, `round` y `view`. `modality` y el regreso al torneo se conservan. Si se abre `section=results` en una competencia que no está finalizada, la consulta se reemplaza por el resumen.

La consulta se hace al entrar en Resultados. Durante la visita se reutiliza, también al ir al resumen y volver. Recargar la página consulta de nuevo. Cambiar de competencia o de torneo, o salir de la ficha, descarta la copia y las respuestas en curso. El resumen no pide resultados. No hay Pinia, polling ni caché persistente.

El podio sale de `podium`: campeón, subcampeón y `third_place_entry_ids`. No se arma desde `standings` ni desde `third_place_mode`. Dos ids se muestran con la misma jerarquía y la leyenda «Tercer puesto compartido». Un id es el tercer puesto individual. Ningún id no dibuja un lugar vacío. El cuarto puesto, si `fourth_place_entry_id` viene, queda solo en la tabla. Una posición 3 o una banda 3–4 no entran al podio si el contrato no las pone en `third_place_entry_ids`. Un cuadro de dos o de tres con BYE respeta esa cardinalidad.

El encabezado es solo «Resultados finales», sin conteo de participantes. El nombre del campeón tiene más peso que el resto del podio. La tabla lista `standings` en el orden recibido, una fila por inscripción. La etiqueta sale de `position` y `position_range_end`: `1.º` si coinciden, `5.º–8.º` si forman banda. `tied` no agrega filas ni parte el rango. Cuando cambia el rango y la fila nueva o la anterior es una banda, una línea un poco más marcada separa los grupos (por ejemplo, entre 2.º y 3.º–4.º, y entre 3.º–4.º y 5.º–8.º). Entre puestos individuales, como 1.º y 2.º, no hay separador. No cambia posiciones, rangos ni orden. Los nombres salen de `participants` por `entry_id`, con el `display_name` publicado. En dobles, ` / ` puede partirse en líneas y el texto completo se conserva. Una referencia que no está en el catálogo no se presenta como un resultado válido.

`available: false` muestra que los resultados no están disponibles y no dibuja un podio vacío. Un 500 y un payload que no cumple el contrato muestran «No se pudieron consultar los resultados de esta competencia.» Un 429 no reintenta solo. Un 404 deja de mostrar la competencia. El campeón no se repite en el resumen.

#### Pantalla pública de eliminatorias

La sección está en singles y dobles, con o sin llave, y no consulta `stage`. Con fase de grupos la navegación es Resumen, Grupos y Eliminatorias. En eliminación directa es Resumen y Eliminatorias. Resultados se suma solo si la competencia está finalizada. El resumen sigue siendo la sección inicial.

`section=knockout` abre la sección. `round` es el `number` publicado, sin ceros a la izquierda. Si falta, es inválido o no está en `rounds`, se usa la última ronda con algún partido `persisted`; si ninguna lo tiene, la primera. Sin llave se quita `round`. Una ronda futura explícita y válida se respeta. No se calculan rondas ni se renombran. `view=bracket` abre la llave gráfica. Si `view` falta o tiene otro valor, la presentación es por rondas, en teléfono y en escritorio. Fuera de eliminatorias no queda `view`. Cambiar de sección agrega una entrada al historial. Cambiar de ronda, de presentación, o normalizar la consulta, reemplaza la entrada actual. Volver a Eliminatorias con la pestaña abre la última ronda y la última presentación de la visita. `modality` y el regreso al torneo se conservan. El título «Eliminatorias» de la sección queda solo para lectores de pantalla.

La llave se pide al entrar en Eliminatorias y queda en memoria durante la visita. Cambiar de ronda o de presentación no repite el GET. Volver al resumen o a grupos y regresar tampoco. Recargar la página sí consulta de nuevo. Cambiar de competencia o salir de la ficha descarta la copia y las respuestas en curso. No hay Pinia, polling ni caché persistente. El resumen y los grupos no piden la llave.

`available: false` muestra «La llave eliminatoria todavía no está disponible.», o «Esta competencia no se disputó. No hay llave eliminatoria para consultar.» si el estado es `not_played`. No es un error. Un payload sin la estructura mínima no se presenta como una llave vacía. 429 no reintenta solo.

La ronda elegida muestra su `label` completo y sus cruces, en el orden recibido. Con una sola ronda no hay selector. Con varias, el control visible usa una etiqueta corta solo para estos textos publicados: «16avos de final» se ve «Dieciseisavos», «8vos de final» «Octavos», «Cuartos de final» «Cuartos», «Semifinal» «Semis», «Final» «Final» y «Ronda clasificatoria» «Clasificatoria». Cualquier otro texto se muestra igual. El nombre accesible del control sigue siendo el `label` completo. El selector se desplaza dentro de la ficha; si no entra, un degradado marca el lado que sigue. La ronda elegida queda a la vista, también al abrirla por URL. El documento no gana scroll horizontal.

Los nombres salen de `participants` por `entry_id`. Si hay `origin`, se ve debajo del nombre, por ejemplo «1.º · Grupo A». Si `origin` es null, no se inventa procedencia. Un lado `unknown` usa `source_role`, `source_slot` y el `label` de esa ronda: «Ganador de cuartos de final» y, debajo, «Partido 1»; o «Perdedor de semifinal» y «Partido 2». Si esa referencia no se puede armar, el texto es «Por definir». No se infieren participantes de partidos anteriores. Un participante que el contrato ya conoce se muestra con su nombre, también en un cruce proyectado. `kind: bye` e `is_bye` se leen del contrato y el lado se muestra «Pase directo», sin marcador y sin tratarlo como jugador. Si el BYE no está en la última ronda publicada, la tarjeta dice «Avanza a la siguiente ronda». Un `entry_id` null no se interpreta como BYE. El ganador es `winner_entry_id`. Los sets conservan el orden y la orientación `entry1_score`-`entry2_score`, cada uno como unidad bajo «Sets». Un cruce `projected` se distingue de un partido pendiente: borde discontinuo y la marca «Por definir», la misma que en la llave gráfica. No se presenta como partido pendiente.

La leyenda de la ronda cuenta partidos reales, pases directos y cruces por definir. Un BYE no cuenta como partido. Un cruce proyectado no cuenta como pendiente. Si hay partidos reales finalizados y otros que no, se indica cuántos terminaron. Las reglas salen solo de `rules` con `source: effective`. Si todos los partidos reales —ni BYE ni proyectados— comparten el mismo `best_of` y `sets_to_win`, la leyenda es una sola, por ejemplo «8 partidos · Mejor de 5 sets», y no se repite en cada tarjeta. Si falta o difiere, no se inventa una regla común y cada tarjeta conserva la suya. No se usa el formato de la competencia.

Desde 1024 px, una ronda con más de un cruce se lee en dos columnas, en el orden recibido. Un solo partido, la final incluida, queda en una columna. En pantallas más angostas siempre hay una columna. En la presentación por rondas no se dibujan conectores.

La tarjeta de partido es la misma en grupos y en la vista por rondas. Recibe nombres, estado, marcador, sets y textos ya resueltos. No conoce el contrato de la llave, la clasificación ni la navegación. Cada fase sigue adaptando sus datos en su propia utilidad. La tabla de posiciones y la ficha del grupo no cambian.

En la presentación por rondas, `third_place.match`, cuando existe, se muestra en un bloque aparte al consultar la última ronda, con su propia leyenda. No se mezcla con la de la final. No es una ronda del selector. Con `shared` o `none` no se inventa un partido. No hay podio ni clasificación final.

La llave gráfica muestra todas las rondas publicadas, en columnas. El casillero de cada ronda mide el doble que el de la anterior y la tarjeta queda centrada. El alto base es común a toda la llave y se calcula con los datos publicados, sin medir el DOM: alcanza para la tarjeta más alta estimada (nombres de una o dos líneas y procedencia), con un mínimo de 4,5rem. Un conector se dibuja solo cuando `source_slots` del destino coincide con el par adyacente `2n-1` y `2n`. Si no coincide, ese trazo no aparece. El desplazamiento horizontal es del cuadro, no del documento. El cuadro es una región (`role="region"`) con el nombre «Llave eliminatoria», se puede enfocar y se desplaza con las flechas. `round` sigue en la URL y acerca esa columna. Los encabezados de columna no quedan fijos al desplazar la página: el cuadro tiene desplazamiento horizontal y eso lo vuelve contenedor de desplazamiento, así que `position: sticky` no se ancla a la página.

La tarjeta de la llave muestra participantes, procedencia, marcador de sets, estado y BYE. No muestra los puntos de cada set ni «Ganó»: el ganador se destaca con el nombre en negrita y su marcador resaltado, y queda anunciado como «(ganador)» para lectores de pantalla. Un cruce proyectado lleva borde discontinuo y la marca «Por definir». Un lado desconocido se resume como `Ganador de cuartos · P1`, con la etiqueta publicada de la ronda sin «de final» (o la abreviada de la columna) y el número de partido de `source_slot`; la forma completa (`Ganador de cuartos de final, partido 1`) queda en `title` y para lectores de pantalla. Un BYE muestra la marca «Pase directo», solo al participante real con su procedencia y «Avanza a la siguiente ronda» si corresponde; no muestra el estado, el lado vacío ni marcador. El estado real del partido no cambia. Es otra tarjeta: la de grupos y la de la vista por rondas no cambian.

Cada tarjeta de la llave es un botón. Al activarlo con clic, toque o teclado pasa a «Por rondas» en la ronda real del partido (el tercer puesto abre la última ronda), conserva `modality`, no vuelve a pedir la llave ni recarga la página, y desplaza y enfoca ese partido. El historial queda como se describe en [Navegación de la ficha pública](#navegación-de-la-ficha-pública): Atrás vuelve a la llave y a la tarjeta de origen. Así se consulta el nombre completo en un teléfono sin depender de `title`. El tercer puesto, si `match` existe, queda debajo del cuadro y no se une a la final. Con `shared` o `none` no se dibuja.

#### Pendientes de la consulta pública

No se resuelven en PUB-002. PERF-001 y PERF-002 se evalúan antes de PUB-008. PRIV-001 se resuelve antes de publicar nombres reales en producción. La validación del acceso administrativo por LAN (TEST-015) está en [AUTH.md](./AUTH.md#pendientes-de-red-local).

| Id | Pendiente |
|---|---|
| MEM-001 | PHPUnit acumula memoria en un solo proceso. `phpunit.xml` fija `memory_limit=512M` solo para esa suite. La investigación de ese consumo queda pendiente. No cambia el PHP de producción ni el de los contenedores. |
| PERF-001 | Optimizar la resolución masiva de estados y eliminar consultas redundantes. `CompetitionStatusResolver` consulta por competencia y, si hay grupos, por grupo. En eliminatoria directa vuelve a contar inscripciones que el listado ya trajo. |
| PERF-002 | Medir el portal público en MariaDB con torneos completos. La medición actual es SQLite en memoria. |
| PRIV-001 | Gestión de autorización para la publicación de participantes, incluyendo menores. Los grupos, la llave y los resultados oficiales ya muestran nombre y apellido. No hay consentimiento ni fecha de nacimiento. Hay que resolverlo antes de publicar nombres reales en producción. |
| BRACKET-001 | Un cuadro de 64 no tiene etiqueta de ronda: `BracketSupport::roundLabelFor` rechaza ese tamaño. `BracketFinalPositionsResolver::sourceForRound` tampoco asigna origen a una ronda de 64, así que la clasificación final no puede consolidarse para ese cuadro. No se corrige en esta etapa. |
| DOC-001 | Los ejemplos de rondas de la sección 18 no coinciden con el código. Ocho participantes se etiquetan «Cuartos de final» y dieciséis «8vos de final»; el texto documenta «8vos de final» y «16avos de final». |
| NONE-001 | Con `third_place_mode = none` el podio calculado deja el tercer puesto vacío y la clasificación final persistida guarda el rango 3–4. El endpoint público de resultados repite esa diferencia: el podio no tiene tercer puesto y la clasificación conserva 3–4. No se unifica. La llave pública no publica ninguno de los dos. |
| PERF-003 | Medir el agregado público de llave en MariaDB. La medición de esta etapa es SQLite en memoria y no representa ese motor. |
| PLAYIN-001 | Falta la validación integral de un play-in real en el portal público. La etiqueta «Ronda clasificatoria» tiene presentación, pero esta etapa no generó ni recorrió un cuadro con esa ronda publicada por el motor. |
| GROUP-BRACKET-001 | Con dos clasificados por grupo, la llave solo admite una cantidad de grupos potencia de 2 (1, 2, 4, 8, 16…). La generación aleatoria y el primer resultado o retiro que congelaría la estructura rechazan una cantidad incompatible mientras todavía se puede corregir. El armado manual progresivo sigue permitido. Si la fase ya empezó con una cantidad válida y después se agregan grupos hasta una cantidad incompatible, el generador de la llave sigue rechazando ese estado. PLAYIN-001 y BRACKET-001 no cambian. Ver [compatibilidad de la cantidad de grupos](#compatibilidad-de-la-cantidad-de-grupos-group-bracket-001). |
| PERF-004 | El build del frontend genera un chunk principal de más de 500 kB (Vite lo advierte). El portal público carga el mismo paquete que la administración. Evaluar división de código; no se cambió en PUB-005H. |
| RESULT-001 | Investigar la integridad de la clasificación final consolidada si después se elimina o modifica una inscripción de la competencia. No hay un error reproducido: hay que comprobar qué pasa con las filas de `CompetitionFinalStanding` y con el 500 del endpoint público de resultados. |
| PUB-012 | Listado general de torneos publicados con una página pública de entrada. Hoy no existe: `/p` muestra «Consulta no disponible» por la ruta comodín. |
| UX-021 | Encabezados de columna fijos en la llave gráfica. No se implementa: el desplazamiento horizontal del cuadro impide `position: sticky` respecto de la página. |
| UX-025D | Mostrar al campeón en el resumen de la ficha. Requiere agregarlo al detalle público, que es un cambio de contrato de API; no se hizo. |
| A11Y-001 | El patrón ARIA de pestañas está incompleto en las tres listas de la ficha (secciones, presentación y rondas): no hay paneles asociados ni navegación con flechas. Rediseñarlo afecta a casi todos los escenarios E2E públicos. |
| TEST-016 | No hay un script npm para correr solo las pruebas de `src/public`. Se corre la suite completa con `node --test`. |

---

### Competition

Representa una competencia concreta dentro de un torneo.

| Campo           | Tipo     | Descripción                                         |
|-----------------|----------|-----------------------------------------------------|
| id              | bigint   | Identificador único.                                |
| tournament_id   | bigint   | FK a Tournament.                                    |
| name            | string   | Nombre descriptivo (ej: "Singles Primera").         |
| type            | enum     | `singles`, `doubles` o `team`.                      |
| team_size       | int      | Solo `team`: cantidad exacta de integrantes por equipo (2 a 20). Obligatorio en `team`, prohibido en otras modalidades. |
| team_tie_format_id | bigint | Solo `team`: FK a `TeamTieFormat` activo. Obligatorio en `team`, prohibido en otras modalidades. |
| category        | string   | División legacy (ej: primera). Se mantiene por compatibilidad. |
| category_id     | bigint   | FK nullable a Category. Preferido en formularios nuevos.       |
| format          | enum     | `groups_knockout` (fase de grupos + eliminatoria) o `knockout_direct` (eliminación directa). `manual` es un valor legacy que se interpreta como `groups_knockout`. |
| sets_to_win              | int      | **Legacy (columna DB).** No se expone ni configura por API. Se rellena al crear desde `group_stage_best_of` solo por compatibilidad de esquema. |
| points_per_set           | int      | Puntos necesarios para ganar un set (ej: 11).       |
| qualified_per_group      | int      | Cuántos participantes clasifican desde cada grupo hacia la fase eliminatoria (default: 2). |
| group_stage_best_of      | int      | Mejor de N en fase de grupos (default: 5).          |
| knockout_stage_best_of   | int      | Mejor de N en rondas eliminatorias tempranas (default: 5). |
| semifinal_best_of        | int      | Mejor de N en semifinal (default: 7).               |
| final_best_of            | int      | Mejor de N en final (default: 7).                     |
| third_place_mode         | enum     | `shared`, `playoff`, `none`. Default en competencias nuevas: `shared`. Filas existentes (migración): `none`. |

`third_place_mode` define cómo se determina el podio más allá de campeón y subcampeón:

| Valor | Comportamiento |
|-------|----------------|
| `shared` | Los dos perdedores de semifinales reales comparten el 3.º puesto (derivado, sin partido extra). |
| `none` | Solo campeón y subcampeón. |
| `playoff` | Al completar semifinales elegibles, se crean Final y partido por tercer puesto en paralelo. Ambos pueden jugarse en cualquier orden. La competencia queda `completed` cuando ambos terminan. El 3.º y 4.º puesto se resuelven con el ganador y perdedor de ese partido. |

Con **2 o 3 participantes** no existen dos semifinales reales elegibles: `playoff` se comporta efectivamente como `none` (solo Final define `completed`).

El partido por tercer puesto usa el mismo formato de sets que semifinales (`semifinal_best_of`).

Corregir una semifinal queda **bloqueado temporalmente** una vez generado el partido por tercer puesto, hasta implementar propagación dual (Etapa 5).

`qualified_per_group` define cuántos participantes de cada grupo avanzan al cuadro eliminatorio. El valor se configura al crear o editar la competencia (no puede modificarse una vez generado el bracket).

La **configuración de formato por fase** vive en los campos `*_best_of`. Al crear partidos, el sistema congela en cada `Game` un snapshot con `best_of` y `sets_to_win` calculado:

```
sets_to_win = intdiv(best_of, 2) + 1
```

| best_of | sets_to_win | Ejemplo |
|---------|-------------|---------|
| 1       | 1           | Mejor de 1 → gana con 1 set |
| 3       | 2           | Mejor de 3 → gana con 2 sets |
| 5       | 3           | Mejor de 5 → gana con 3 sets |
| 7       | 4           | Mejor de 7 → gana con 4 sets |

Mapeo de ronda eliminatoria → campo de competencia:

| Ronda | Campo |
|-------|-------|
| Fase de grupos | `group_stage_best_of` |
| 16avos / 8vos / Cuartos | `knockout_stage_best_of` |
| Semifinal | `semifinal_best_of` |
| Final | `final_best_of` |
| Tercer puesto (`playoff`) | `semifinal_best_of` |

En competencias por equipos, cada partido interno congela `best_of` y `sets_to_win` según la fase deportiva del `TeamTie` padre (grupos, ronda eliminatoria, semifinal, final o tercer puesto). Ese formato de sets es independiente de `TeamTieFormat` y de `victories_required`, que solo definen cuántos partidos internos hay y cuántos debe ganar un equipo para llevarse el enfrentamiento.

`sets_to_win` a nivel competencia es **legacy**: la columna permanece en base de datos (NOT NULL) pero no forma parte de la API ni del formulario. Al crear una competencia, el sistema la rellena internamente como `intdiv(group_stage_best_of, 2) + 1`. La regla efectiva del partido vive en el snapshot de `Game` (`best_of`, `sets_to_win`). Solo `RecordGameSetAction` consulta `Competition.sets_to_win` como fallback para partidos legacy sin snapshot.

No se puede cambiar el formato por fase si la competencia ya tiene partidos generados.

Los jugadores **no** se inscriben al torneo en general, sino a cada competencia concreta.

#### Modalidades

| Modalidad | Participante | Partidos |
|-----------|--------------|----------|
| `singles` | Un jugador. | Cada `Game` enfrenta a dos jugadores. |
| `doubles` | Una pareja (exactamente 2 jugadores). | Cada `Game` enfrenta a dos parejas. Mismo flujo de grupos, standings y llave que singles. |
| `team` | Un equipo con nombre y exactamente `team_size` jugadores. | Los participantes se enfrentan en `TeamTie` (enfrentamiento por equipos), compuestos por varios `Game` según el `TeamTieFormat`. |

En `team`:

- no se crean partidos manuales ni se eliminan partidos individuales: los partidos se gestionan dentro de su enfrentamiento;
- el formato de enfrentamiento y `team_size` no pueden modificarse una vez generados enfrentamientos.

#### Estado calculado de competencia

La API expone `status_summary` en `CompetitionResource`. Es un **estado calculado** (no persistido en BD) que orienta la UI sobre el avance de la competencia y la próxima acción sugerida.

Se calcula en `CompetitionStatusResolver` a partir de:

- existencia de grupos
- partidos de grupo (`group_id` not null, `bracket_id` null) o enfrentamientos de grupo en `team`
- empates manuales pendientes o desactualizados que afectan la clasificación
- existencia de bracket
- partidos o enfrentamientos eliminatorios y final

En `knockout_direct` no hay fase de grupos: el estado previo a la llave depende solo de la cantidad de inscriptos.

**No reemplaza** las validaciones de las Actions (generar bracket, cargar sets, etc.). Solo informa.

Códigos disponibles:

| code | Significado |
|------|-------------|
| `awaiting_registrations` | `knockout_direct` con menos de 2 inscriptos |
| `no_groups` | Sin grupos configurados |
| `group_stage_pending` | Hay grupos pero no partidos de grupo |
| `group_stage_in_progress` | Partidos de grupo pendientes o en curso |
| `group_stage_attention_required` | Grupos finalizados, pero hay desempates manuales pendientes o desactualizados que deben resolverse antes de generar la llave |
| `ready_for_bracket` | Lista para generar la llave (grupos finalizados, o al menos 2 inscriptos en `knockout_direct`) |
| `knockout_in_progress` | Llave generada, eliminatoria en curso |
| `completed` | Final disputada con ganador |

Estructura expuesta:

```json
{
  "code": "ready_for_bracket",
  "label": "Lista para generar llave",
  "description": "...",
  "next_action": "Generar llave eliminatoria"
}
```

#### Resultado calculado de competencia

La API expone `result_summary` en `CompetitionResource`. Es un resultado calculado, no persistido en BD.

Se calcula en `CompetitionResultResolver` desde la final terminada del bracket (un `Game` en singles/dobles, un `TeamTie` en equipos):

- final de la llave principal
- `status = finished`
- `winner_entry_id` definido

El campeón es la inscripción ganadora de la final.
El subcampeón es la otra inscripción de la final.

Campos adicionales (backward compatible):

```json
{
  "champion": { "id": 1, "name": "..." },
  "runner_up": { "id": 2, "name": "..." },
  "final_game_id": 99,
  "final_team_tie_id": null,
  "third_place_mode": "shared",
  "third_place": [],
  "fourth_place": null,
  "third_place_game_id": null,
  "third_place_team_tie_id": null
}
```

- `final_game_id` / `final_team_tie_id`: se completa uno u otro según la modalidad.
- `third_place_mode`: refleja la configuración de la competencia.
- `third_place`: array de participantes. Con `shared` y semifinales elegibles, contiene los dos perdedores (orden: `bracket_match` 1, luego 2). Con `playoff`, contiene al ganador del partido por tercer puesto una vez terminado. Con `none`, array vacío.
- `fourth_place`: con `playoff`, el perdedor del partido por tercer puesto una vez terminado; en otro caso `null`.
- `third_place_game_id` / `third_place_team_tie_id`: con `playoff`, el partido o enfrentamiento por tercer puesto si existe.

La elegibilidad del tercer puesto compartido se calcula en `BracketPodiumSupport` a partir del bracket eliminatorio (`bracket_size >= 4`, exactamente dos semifinales reales terminadas con dos perdedores distintos). No usa standings de grupos.

Si la competencia no está finalizada, falta final, falta ganador o falta rival, `result_summary` devuelve `null`.

#### Clasificación final persistida

Además del resultado calculado, cuando la competencia queda deportivamente completa (al registrar o corregir resultados) y al cerrar el torneo, el sistema consolida la clasificación final de la competencia en `CompetitionFinalStanding` (una fila por inscripción: posición, rango de posición, origen —final, semifinal, fase de grupos, etc.— y snapshot del nombre visible). Esa clasificación es la base para otorgar puntos de ranking. La consulta pública no recalcula este resultado: lee esas filas. El contrato está en [Resultados públicos](#resultados-públicos).

La consolidación rechaza un grupo con tabla provisoria. La excepción es un grupo reducido por bajas (retiro o descalificación) a cero o un activo, con al menos dos integrantes y sin partidos ni enfrentamientos: no tiene nada que disputar y no bloquea la consolidación. Sus integrantes se ubican con el algoritmo vigente de eliminados en fase de grupos. Un grupo con activos sin fixture, con partidos sin resolver o con menos de dos integrantes sigue bloqueándola.

---

### Player

Representa a una persona que participa como jugador.

| Campo        | Tipo     | Descripción                                      |
|--------------|----------|--------------------------------------------------|
| id           | bigint   | Identificador único.                             |
| first_name   | string   | Nombre.                                          |
| last_name    | string   | Apellido.                                        |
| nickname     | string   | Apodo (nullable, único).                         |
| category_id  | bigint   | FK nullable a Category (categoría principal).    |
| club_id      | bigint   | FK nullable a Club.                              |
| active       | boolean  | Default `true`. Inactivos no se inscriben.       |

La categoría del jugador es la **categoría principal actual**. No hay historial de cambios en el MVP.

**Auditoría:** `active = false` vía PATCH se registra como desactivación (`player.deactivated`). `DELETE /players/{id}` elimina físicamente solo jugadores sin historial (inscripciones, grupos, partidos) y produce `player.deleted`. Ver [AUDIT.md](./AUDIT.md).

---

### Category

Catálogo de categorías/divisions normalizadas.

| Campo  | Tipo    | Descripción                    |
|--------|---------|--------------------------------|
| id     | bigint  | Identificador único.           |
| name   | string  | Nombre visible (ej: Primera).  |
| slug   | string  | Identificador único (primera). |
| active | boolean | Default `true`.                |

Categorías iniciales: `primera`, `segunda`, `tercera`, `cuarta`, `libre`.

---

### Club

Catálogo de clubes o instituciones.

| Campo  | Tipo    | Descripción          |
|--------|---------|----------------------|
| id     | bigint  | Identificador único. |
| name   | string  | Nombre del club.     |
| active | boolean | Default `true`.      |

Un jugador puede no tener club (`club_id = null`).

---

### Inscripción: CompetitionEntry y CompetitionEntryMember

La **inscripción** (concepto funcional, expuesto en la API como `registrations`) se modela con dos entidades técnicas:

- `CompetitionEntry`: el participante inscripto en una competencia (un jugador en singles, una pareja en dobles, un equipo en `team`). Es la unidad que se asigna a grupos, se enfrenta en partidos y enfrentamientos, clasifica y gana.
- `CompetitionEntryMember`: cada jugador que integra esa inscripción.

`CompetitionEntry`:

| Campo          | Tipo   | Descripción |
|----------------|--------|-------------|
| id             | bigint | Identificador único. |
| competition_id | bigint | FK a Competition. |
| status         | enum   | `active`, `withdrawn`, `disqualified` (default `active`). Hoy toda inscripción se crea `active` y ninguna operación la cambia; las bajas deportivas se registran en `GroupEntry`. |
| display_name   | string | Nullable. Nombre del equipo en `team`; único por competencia. En singles/dobles el nombre visible se deriva de los integrantes. |

`CompetitionEntryMember`:

| Campo                | Tipo      | Descripción |
|----------------------|-----------|-------------|
| id                   | bigint    | Identificador único. |
| competition_entry_id | bigint    | FK a CompetitionEntry. |
| competition_id       | bigint    | Competencia (desnormalizada; debe coincidir con la de la inscripción). |
| player_id            | bigint    | FK a Player. |
| member_order         | int       | Orden del integrante dentro de la inscripción (1-based). |
| checked_in_at        | timestamp | Nullable. Presencia confirmada (check-in) del integrante. |

**Reglas:**

- La cantidad de integrantes es exacta según la modalidad: 1 en singles, 2 en dobles, `team_size` en equipos.
- Los integrantes de una inscripción son jugadores distintos, existentes y activos.
- Un jugador no puede estar en dos inscripciones de la misma competencia. Restricción única: `(competition_id, player_id)` en `CompetitionEntryMember`.
- En `team` el nombre del equipo es obligatorio y único dentro de la competencia; en singles/dobles no se envía nombre.
- Las inscripciones no pueden modificarse una vez generada la llave eliminatoria, ni (en `team`) una vez generados enfrentamientos.
- La inscripción masiva solo está disponible en singles.
- El check-in registra la presencia de cada integrante y solo se permite en inscripciones activas. Con el motor de mesas apagado no restringe la carga de sets. Con el motor encendido es condición de elegibilidad y, si el grupo tiene habilitación excepcional, bloquea los sets de partidos con integrantes sin acreditar. Ver [TABLES-3](#asignación-automática-de-mesas-tables-3).

**Auditoría:** la inscripción individual produce `registration.created`. La inscripción masiva (`POST .../registrations/bulk`) produce **una sola** actividad `registration.bulk_created` con contadores, sin logs por jugador. Ver [AUDIT.md](./AUDIT.md).

---

### Group

Representa un grupo dentro de una competencia.

| Campo          | Tipo   | Descripción                    |
|----------------|--------|--------------------------------|
| id             | bigint | Identificador único.           |
| competition_id | bigint | FK a Competition.              |
| name           | string | Nombre del grupo (ej: "Grupo A"). |
| playing_table_id | bigint | FK nullable y unique a `PlayingTable`: mesa asignada al grupo (singles o dobles con fase de grupos). Puede quedar puesta con el motor apagado. Ver [TABLES-3](#asignación-automática-de-mesas-tables-3). |
| table_queued_at | timestamp | Nullable. Prioridad FIFO de la cola del torneo. |
| table_assigned_at | timestamp | Nullable. Momento de la asignación vigente. |
| check_in_exception_at | timestamp | Nullable. Habilitación excepcional activa. |
| check_in_exception_by | bigint | Nullable. FK a `users`: quién concedió la habilitación. |

**Regla:** el nombre de grupo es único por competencia.
Restricción única: `(competition_id, name)`.

**Auditoría:** la creación manual vía API (`POST .../groups`) produce `group.created`. La generación inicial aleatoria produce **una sola** actividad agregada `groups.generated` (contadores de grupos, jugadores y partidos), sin logs por grupo, asignación o partido interno. La regeneración produce `groups.regenerated`. Ver [AUDIT.md](./AUDIT.md).

---

### GroupEntry

Representa la participación de una inscripción (`CompetitionEntry`) dentro de un grupo. Reemplaza a la antigua asignación jugador–grupo (`group_players`, eliminada).

| Campo                | Tipo       | Descripción                                              |
|----------------------|------------|----------------------------------------------------------|
| id                   | bigint     | Identificador único.                                     |
| group_id             | bigint     | FK a Group.                                              |
| competition_id       | bigint     | Competencia (desnormalizada; debe coincidir con la de la inscripción). |
| competition_entry_id | bigint     | FK a CompetitionEntry.                                   |
| is_seeded            | boolean    | Condición de cabeza de serie. Default `false`. Como máximo un `true` por grupo. |
| sheet_position       | smallint   | Orden persistido dentro del grupo. Entero ≥ 1, único por `group_id`. Puede tener huecos. |
| status               | enum       | `active`, `withdrawn`, `disqualified` (default: `active`). |
| status_reason        | enum       | Nullable. Motivo de la baja (ver abajo).                 |
| status_notes         | text       | Nullable. Notas libres sobre la baja.                  |
| status_changed_at    | timestamp  | Nullable. Momento del último cambio de estado.           |

Restricciones únicas: `(group_id, competition_entry_id)`, `(competition_id, competition_entry_id)` y `(group_id, sheet_position)`.

`sheet_position` es la fuente de verdad del orden del grupo. `sheet_number` es el número visible de planilla: se deriva ordenando por `sheet_position` el conjunto que la planilla numera y asignando 1..N consecutivos. No se persiste. El fixture y la impresión usan ese mismo criterio.

En la generación aleatoria, el cabeza de serie queda con `is_seeded = true` y `sheet_position = 1`; el resto recibe posiciones consecutivas según el orden de asignación. Sin siembra, las posiciones siguen el orden de asignación. En grupos manuales, `is_seeded` es `false` y la posición sigue el orden de incorporación. Una regeneración crea filas nuevas con posiciones y siembra nuevas.

Una alta posterior, manual o tardía, recibe `max(sheet_position) + 1` del grupo, incluidos los integrantes inactivos, y `is_seeded = false`. Quitar un participante deja un hueco y no compacta las posiciones ni promueve otro cabeza de serie. Al mover, el participante se incorpora al final del destino, pierde la condición de cabeza de serie y no altera las posiciones de los demás; el origen conserva sus huecos y no hay promoción. Retirar o descalificar conserva `sheet_position` e `is_seeded`.

Cuando la planilla numera solo a los activos, los ordena por `sheet_position` y calcula números consecutivos. Los huecos de `sheet_position` no generan filas vacías.

Reglas adicionales implementadas:

- una inscripción no puede estar en más de un grupo dentro de la misma competencia;
- solo se puede pasar de `active` a `withdrawn` o `disqualified` (no hay reactivación en el MVP);
- no se puede cambiar el estado si la competencia ya tiene bracket;
- en `team`, no se puede cambiar el estado si el grupo ya tiene enfrentamientos generados.

**Auditoría:** la asignación manual vía API (`POST .../groups/{id}/players`) produce `group.player_assigned` con el estado inicial (`active`). El código de auditoría conserva el nombre histórico. Ver [AUDIT.md](./AUDIT.md).

**Motivos de baja (`status_reason`):**

| Valor                 | Descripción              |
|-----------------------|--------------------------|
| `personal`            | Motivos personales.      |
| `injury`              | Lesión.                  |
| `no_show`             | No se presentó.          |
| `organizer_decision`  | Decisión organizativa.   |
| `other`               | Otro.                    |

---

### GroupManualTiebreak

Representa un desempate manual persistido para un grupo.

| Campo      | Tipo      | Descripción                                |
|------------|-----------|--------------------------------------------|
| id         | bigint    | Identificador único.                       |
| group_id   | bigint    | FK a Group.                                |
| reason     | enum      | Motivo del desempate (ver abajo).          |
| notes      | text      | Nullable. Notas libres.                    |
| applied_at | timestamp | Momento en que se aplicó o actualizó.      |

**Motivos (`reason`):**

| Valor                 | Descripción                    |
|-----------------------|--------------------------------|
| `draw`                | Sorteo.                        |
| `organizer_decision`  | Decisión organizativa.         |
| `agreement`           | Acuerdo entre participantes.       |
| `other`               | Otro.                          |

El orden de las inscripciones empatadas se guarda en `GroupManualTiebreakEntry`.

---

### GroupManualTiebreakEntry

Representa la posición de una inscripción dentro de un desempate manual.

| Campo                    | Tipo   | Descripción                          |
|--------------------------|--------|--------------------------------------|
| id                       | bigint | Identificador único.                 |
| group_manual_tiebreak_id | bigint | FK a GroupManualTiebreak.            |
| competition_entry_id     | bigint | FK a CompetitionEntry.               |
| position                 | int    | Posición dentro del empate (1-based). |

Restricciones únicas por tiebreak: `(group_manual_tiebreak_id, competition_entry_id)` y `(group_manual_tiebreak_id, position)`.

---

### Bracket

Representa el cuadro eliminatorio de una competencia.

| Campo                | Tipo   | Descripción                                  |
|----------------------|--------|----------------------------------------------|
| id                   | bigint | Identificador único.                         |
| competition_id       | bigint | FK a Competition.                            |
| name                 | string | Nombre del cuadro. Se genera automáticamente como `Llave - {nombre de competencia}` si no se envía uno custom. |
| qualifiers_per_group | int    | Snapshot del valor `qualified_per_group` de la competencia al momento de crear el cuadro. |
| bracket_size         | int    | Cantidad total de posiciones estructurales de la llave (siguiente potencia de 2 ≥ clasificados). Con `qualified_per_group = 2` en `groups_knockout` es 2 × cantidad de grupos reales, aunque haya cupos vacantes o cruces vacíos. |
| byes_count           | int    | Cantidad de BYE de la primera ronda. En `groups_knockout` con `qualified_per_group = 3`, corresponde típicamente a un BYE por cada 1° de grupo. Con `qualified_per_group = 2`, es la cantidad de cruces de primera ronda con un solo participante por cupos vacantes. Un cruce vacío no cuenta como BYE. |

`Bracket.qualifiers_per_group` registra cuántos clasificados por grupo se usaron al generar el cuadro. La configuración activa vive en `Competition.qualified_per_group`; el campo del bracket es histórico.

Restricción única: `competition_id` (una competencia tiene un solo bracket).

El nombre del bracket **no representa la ronda inicial**. La ronda inicial depende de `qualified_per_group`, de `bracket_size` y de los partidos generados (campo `round` del primer `bracket_round`).

- Con `qualified_per_group = 2` y total de clasificados = potencia de 2, la primera ronda suele ser la ronda principal del cuadro (ej. cuartos, semifinales).
- Con `qualified_per_group = 3`, la primera ronda del bracket incluye **play-in** (2° vs 3° de grupos distintos); los BYEs a 1° de grupo pueden registrarse en la misma ronda o en la siguiente, según el árbol generado.

Ejemplo (`groups_knockout`, 4 grupos × 3 clasificados):

```text
name = Llave - Singles Club
bracket_size = 16
byes_count = 4
clasificados = 12
play-in = 4 partidos (2° vs 3° inter-grupo)
BYEs = 4 (uno por cada 1° de grupo)
ronda principal posterior = 8vos de final (8 participantes)
```

En `groups_knockout`, al generar la llave se persiste el origen grupal de cada clasificado en `BracketEntryOrigin` (inscripción, grupo, nombre del grupo y posición en el grupo). Se usa para mostrar la procedencia en la llave y en la impresión.

En `team` la llave se compone de `TeamTie` en lugar de `Game` (ver [TeamTie](#teamtie)).

---

### BracketEmptyMatch

Posición de la llave que quedó **sin ningún participante** porque los dos cupos del cruce previsto están vacantes (cruce vacío). Tabla `bracket_empty_matches`.

| Campo          | Tipo   | Descripción |
|----------------|--------|-------------|
| id             | bigint | Identificador único. |
| bracket_id     | bigint | FK a Bracket. Se elimina en cascada con la llave. |
| bracket_round  | int    | Ronda de la llave (≥ 1). |
| bracket_match  | int    | Número de partido dentro de la ronda (≥ 1). |

Restricción única: `(bracket_id, bracket_round, bracket_match)`.

- No es un partido ni un enfrentamiento: no tiene participantes, ganador, sets, mesa ni árbitro, y no crea `Game`, `TeamTie` ni partidos internos. No se crean inscripciones ni jugadores ficticios.
- **BYE vs cruce vacío:** un BYE tiene un participante confirmado que avanza (es un `Game`/`TeamTie` con `is_bye = true`). Un cruce vacío no tiene a nadie: solo conserva su ronda y número para que la llave mantenga su forma.
- **Integridad por posición:** en una ronda generada, cada posición `1..bracket_size / 2^ronda` tiene exactamente un partido (o enfrentamiento) o un cruce vacío, nunca ambos. La falta de registro nunca se interpreta como cruce vacío: es una inconsistencia. Lo valida `BracketRoundStructure`; la exclusividad entre tablas no la garantiza la base.
- Se crean en la primera ronda, con `qualified_per_group = 2`, y en las rondas posteriores cuando los dos orígenes de una posición son cruces vacíos (ver «Cupos vacantes» y regla 22). Las llaves previas no tienen registros (no hubo backfill).

---

### Game

Representa un partido entre dos inscripciones (jugadores en singles, parejas en dobles) dentro de una competencia. En `team`, cada partido interno de un enfrentamiento también es un `Game` (ver [TeamTieGame](#teamtiegame)).

| Campo          | Tipo       | Descripción                                        |
|----------------|------------|----------------------------------------------------|
| id             | bigint     | Identificador único.                               |
| competition_id | bigint     | FK a Competition.                                  |
| group_id       | bigint     | FK a Group (nullable).                             |
| bracket_id     | bigint     | FK a Bracket (nullable).                           |
| entry1_id      | bigint     | FK a CompetitionEntry (lado 1).                    |
| entry2_id      | bigint     | FK a CompetitionEntry (lado 2; nullable en partidos BYE). |
| winner_entry_id | bigint    | FK a CompetitionEntry (nullable, se completa al terminar). |
| status         | enum       | `pending`, `in_progress`, `finished`, `not_needed` (solo partidos internos de un enfrentamiento por equipos que ya quedó decidido). |
| is_bye         | boolean    | `true` si el partido es avance automático (BYE).   |
| best_of        | int        | Snapshot: mejor de N (nullable en BYE).            |
| sets_to_win    | int        | Snapshot: sets necesarios para ganar (nullable en BYE). |
| finished_at    | timestamp  | Momento de cierre (nullable).                      |
| round          | string     | Ronda descriptiva (ej: "Semifinal", "Final").      |
| bracket_round  | int        | Número de ronda en bracket (nullable).             |
| bracket_match  | int        | Número de partido dentro de la ronda (nullable).   |
| bracket_purpose | enum      | `main` (llave principal) o `third_place` (partido por tercer puesto). Default: `main`. El tercer puesto usa `bracket_round = null` y no participa en el árbol principal. |
| table_number   | int        | **Legacy.** Número suelto de mesa (nullable, sin catálogo ni unicidad). No se usa. La mesa vigente es `groups.playing_table_id`. |

Las inscripciones de un partido pertenecen a la misma competencia que el partido (FK compuesta `(entry_id, competition_id)`).

Un partido puede pertenecer al flujo manual, a grupos, a bracket o a un enfrentamiento por equipos.

Al crearse, cada partido real (no BYE) guarda `best_of` y `sets_to_win` según la fase/ronda vigente en la competencia. Ese snapshot no cambia aunque se edite la competencia después. Los partidos BYE mantienen ambos campos en `null` y no admiten sets.

**Auditoría:** la creación manual vía API produce `game.created`. La eliminación manual produce `game.deleted` con snapshot del partido (incl. sets) antes del borrado. Los partidos creados automáticamente (round robin, generación/regeneración de grupos, llave, avance de ronda) **no** generan `game.created` individual. Ver [AUDIT.md](./AUDIT.md).

---

### GameSet

Representa un set dentro de un partido. Es **append-only** en el MVP: no se editan sets individuales.

| Campo           | Tipo   | Descripción                       |
|-----------------|--------|-----------------------------------|
| id              | bigint | Identificador único.              |
| game_id         | bigint | FK a Game.                        |
| set_number      | int    | Número de set (1, 2, 3...).       |
| player1_score   | int    | Puntos del lado 1 (`entry1_id`) en este set. |
| player2_score   | int    | Puntos del lado 2 (`entry2_id`) en este set. |

Restricción única: `(game_id, set_number)`.

El ganador de cada set se deriva dinámicamente de `player1_score` vs `player2_score`. Los nombres de columna son históricos: representan los lados del partido, no jugadores individuales.

---

### TeamTieFormat

Define el formato de un enfrentamiento por equipos. Es un catálogo: la API solo expone lectura (`GET /team-tie-formats`) y cada competencia `team` referencia un formato activo.

| Campo              | Tipo    | Descripción |
|--------------------|---------|-------------|
| id                 | bigint  | Identificador único. |
| name               | string  | Nombre del formato. |
| description        | text    | Nullable. |
| victories_required | int     | Partidos que debe ganar un equipo para ganar el enfrentamiento. |
| active             | boolean | Solo formatos activos pueden asignarse a competencias. |

Cada formato tiene `TeamTieFormatSlot` ordenados (`slot_order`, único por formato), cada uno con su `modality`: `singles` o `doubles`.

Reglas del formato: al menos un slot; `victories_required` ≥ 1, no mayor a la cantidad de slots y mayor que la mitad de los slots (mayoría posible).

---

### TeamTie

Representa un enfrentamiento entre dos equipos (`CompetitionEntry` de una competencia `team`), en fase de grupos o en la llave.

| Campo              | Tipo      | Descripción |
|--------------------|-----------|-------------|
| id                 | bigint    | Identificador único. |
| competition_id     | bigint    | FK a Competition. |
| group_id           | bigint    | FK a Group (nullable). |
| bracket_id         | bigint    | FK a Bracket (nullable). |
| entry1_id / entry2_id | bigint | Equipos enfrentados (`entry2_id` nullable en BYE). |
| winner_entry_id    | bigint    | Equipo ganador (nullable). |
| team_tie_format_id | bigint    | Formato usado. |
| victories_required / format_name | int / string | Snapshot del formato al crear el enfrentamiento. |
| status             | enum      | `pending`, `ready`, `in_progress`, `finished`, `cancelled`. |
| group_round / group_match | int | Posición en el fixture del grupo. |
| bracket_round / bracket_match / bracket_purpose / round | | Posición en la llave (mismo esquema que `Game`). |
| finished_at        | timestamp | Nullable. |

Al crearse, el enfrentamiento genera un `TeamTieGame` (con su `Game`) por cada slot del formato. Cada partido interno congela el formato de sets de la fase del enfrentamiento: `group_stage_best_of` en grupos, `knockout_stage_best_of` en rondas eliminatorias tempranas y play-in, `semifinal_best_of` en semifinal y tercer puesto, y `final_best_of` en la final. La rematerialización posterior (por ejemplo, al corregir un resultado y recrear los partidos del enfrentamiento destino) vuelve a resolver ese formato según la fase vigente del `TeamTie`.

Resultado:

- Se recalcula cada vez que se registra o corrige el resultado de uno de sus partidos.
- Cuenta los partidos internos finalizados en orden de slot; el primer equipo que alcanza `victories_required` gana el enfrentamiento (`status = finished`, `winner_entry_id`).
- Una vez decidido, los partidos internos restantes que siguen `pending` y sin sets pasan a `not_needed` (no admiten sets). Si una corrección deshace la definición, vuelven a `pending`.
- Sin definición, el enfrentamiento queda `in_progress` si alguno de sus partidos tiene actividad; si no, `pending`.
- Un BYE en la llave es un enfrentamiento `is_bye = true`, `finished`, sin rival y sin partidos internos.

Los valores `ready` y `cancelled` existen en el enum y se consideran en algunas validaciones, pero hoy ninguna operación los asigna.

En grupos y en eliminatorias, la carga de resultados de un enfrentamiento permanece en el modal. Si el partido interno sigue pendiente o en curso, se mantiene el mismo partido. Si finalizó y el enfrentamiento sigue abierto, se abre el siguiente partido cargable del mismo enfrentamiento, ordenado por `slot_order` y, en empate, por identificador, incluyendo pendientes anteriores. Se omiten los partidos sin alineación completa. Si no queda otro candidato y hay partidos pendientes con integrantes sin definir, la cadena se detiene e informa esa situación. Si el enfrentamiento quedó finalizado según el estado confirmado por el backend, la cadena se detiene, se conserva el último partido y no se abren partidos posteriores ni los marcados como no necesarios. Las reglas deportivas, el formato del enfrentamiento y las alineaciones no cambian.

---

### TeamTieGame

Representa un partido dentro de un enfrentamiento por equipos (un slot del formato).

| Campo       | Tipo   | Descripción |
|-------------|--------|-------------|
| id          | bigint | Identificador único. |
| team_tie_id | bigint | FK a TeamTie. |
| game_id     | bigint | FK única a `Game`: cada partido interno es un `Game` (con `entry1_id`/`entry2_id` del enfrentamiento) y se juega y registra con las mismas reglas de sets. Al materializarse, congela `best_of` y `sets_to_win` según la fase deportiva del `TeamTie` padre. |
| slot_order  | int    | Orden dentro del enfrentamiento. Único por enfrentamiento. |
| modality    | enum   | `singles` o `doubles`. |

**Alineación (lineup):** `TeamTieGameMember` vincula a cada lado del partido los integrantes del equipo que lo juegan (`side`: `entry1`/`entry2`, `player_order`). Por lado se requiere 1 jugador en singles y 2 en dobles, integrantes del equipo correspondiente y sin repetir en el mismo lado. La alineación completa es obligatoria para registrar sets de un partido interno; el backend protege esa condición. La alineación no puede modificarse si el enfrentamiento terminó o fue cancelado, ni si el partido ya comenzó, tiene sets o es `not_needed`.

---

## 4. Relaciones

```
Tournament
  ├── hasMany Competition
  └── hasMany PlayingTable

PlayingTable
  ├── belongsTo Tournament
  └── hasMany Game

Competition
  ├── belongsTo Tournament
  ├── belongsTo Category (nullable, category_id)
  ├── belongsTo TeamTieFormat (nullable, solo team)
  ├── hasMany CompetitionEntry
  ├── hasMany CompetitionEntryMember
  ├── hasMany Group
  ├── hasMany Bracket
  ├── hasMany Game
  ├── hasMany TeamTie
  └── hasMany CompetitionFinalStanding

CompetitionEntry
  ├── belongsTo Competition
  ├── hasMany CompetitionEntryMember
  ├── hasMany GroupEntry
  └── (participa en Game y TeamTie como entry1 / entry2 / winner_entry)

CompetitionEntryMember
  ├── belongsTo CompetitionEntry
  ├── belongsTo Competition
  └── belongsTo Player

Player
  ├── belongsTo Category (nullable)
  ├── belongsTo Club (nullable)
  └── hasMany CompetitionEntryMember

Group
  ├── belongsTo Competition
  ├── hasMany GroupEntry
  ├── hasMany GroupManualTiebreak
  ├── hasMany Game
  └── hasMany TeamTie

GroupEntry
  ├── belongsTo Group
  ├── belongsTo Competition
  └── belongsTo CompetitionEntry

GroupManualTiebreak
  ├── belongsTo Group
  └── hasMany GroupManualTiebreakEntry

GroupManualTiebreakEntry
  ├── belongsTo GroupManualTiebreak
  └── belongsTo CompetitionEntry

Bracket
  ├── belongsTo Competition
  ├── hasMany Game
  ├── hasMany TeamTie
  └── hasMany BracketEntryOrigin

BracketEntryOrigin
  ├── belongsTo Bracket
  ├── belongsTo CompetitionEntry
  └── belongsTo Group

Game
  ├── belongsTo Competition
  ├── belongsTo Group (nullable)
  ├── belongsTo Bracket (nullable)
  ├── belongsTo PlayingTable (nullable)
  ├── belongsTo CompetitionEntry (entry1)
  ├── belongsTo CompetitionEntry (entry2, nullable)
  ├── belongsTo CompetitionEntry (winner_entry, nullable)
  ├── hasOne TeamTieGame (si es partido interno de un enfrentamiento)
  └── hasMany GameSet

GameSet
  └── belongsTo Game

TeamTieFormat
  ├── hasMany TeamTieFormatSlot
  ├── hasMany Competition
  └── hasMany TeamTie

TeamTie
  ├── belongsTo Competition
  ├── belongsTo Group (nullable)
  ├── belongsTo Bracket (nullable)
  ├── belongsTo TeamTieFormat
  ├── belongsTo CompetitionEntry (entry1, entry2, winner_entry)
  └── hasMany TeamTieGame

TeamTieGame
  ├── belongsTo TeamTie
  ├── belongsTo Game
  └── hasMany TeamTieGameMember

TeamTieGameMember
  ├── belongsTo TeamTieGame
  └── belongsTo CompetitionEntryMember

CompetitionFinalStanding
  ├── belongsTo Competition
  └── belongsTo CompetitionEntry

Category
  ├── hasMany Player
  └── hasMany Competition

Club
  └── hasMany Player
```

---

## 5. Reglas de negocio

1. Un jugador debe existir (y estar activo) antes de inscribirse a una competencia.
2. Un jugador no puede estar en dos inscripciones de la misma competencia (ni como integrante de dos parejas o equipos).
3. Un partido pertenece a una competencia y enfrenta a exactamente dos inscripciones distintas (salvo BYE).
4. Las inscripciones de un Game deben pertenecer a la misma Competition.
5. El ganador del partido se calcula a partir de los GameSets cargados.
6. Un lado gana el partido cuando acumula el `sets_to_win` del **Game** (snapshot). Si el partido no tiene snapshot (datos legacy), se usa `Competition.sets_to_win`.
7. No se pueden registrar sets en un partido ya finalizado, BYE o `not_needed`.
7c. En un partido interno de equipos, la alineación completa es obligatoria para registrar sets: 1 integrante por lado en singles interno y 2 en dobles interno. La condición se exige en el backend, dentro de la transacción de carga y bajo bloqueo de la alineación, antes del primer set y de cualquier set posterior. Un rechazo responde 422 y no persiste el set ni cambia el estado. No aplica a singles y dobles independientes. Los partidos anómalos que ya estuvieran finalizados y sin alineación completa siguen sujetos a las reglas de corrección actuales.
7b. Un partido finalizado puede corregirse excepcionalmente mediante reemplazo completo del resultado (`POST /games/{game}/corrections`), solo con permiso `matches.correct_result`, motivo obligatorio y restricciones de grupo/llave (ver §20).
8. No se puede registrar un set empatado.
9. El ganador del set debe alcanzar al menos `points_per_set`.
10. El marcador del set debe representar un **resultado final válido** (no basta con diferencia mínima de puntos):
    - si el ganador llega exactamente a `points_per_set`, el perdedor debe tener como máximo `points_per_set - 2`;
    - si el ganador supera `points_per_set` (deuce), la diferencia debe ser exactamente 2.
11. No puede repetirse `set_number` dentro del mismo game.
12. Un grupo necesita al menos 2 participantes **activos** para generar round robin. En singles, dobles y equipos, los partidos (o enfrentamientos) se generan solo entre participantes activos del grupo; un participante `withdrawn` o `disqualified` antes de la generación no recibe partidos.
13. Generar el round robin de un grupo es incremental e idempotente: solo crea los cruces que faltan entre participantes activos y no duplica partidos ni enfrentamientos existentes; con el fixture completo no crea nada y devuelve una lista vacía. En `team`, si el grupo ya tiene enfrentamientos, completar los faltantes solo se permite mientras la competencia admita cambios tardíos (sin llave y sin partidos iniciados o finalizados) y los enfrentamientos existentes respeten el formato vigente (regla 41); los existentes, sus partidos internos, alineaciones y resultados no se modifican.
14. Una inscripción no puede estar en dos grupos de la misma competencia.
15. Solo puede existir un bracket por competencia.
16. Para crear bracket, todos los partidos de grupos (enfrentamientos en `team`) deben estar finalizados y cada par de participantes activos de cada grupo debe tener su partido o enfrentamiento (la validación es por pares, no por cantidad: los partidos históricos contra participantes dados de baja no cuentan ni faltan). Un grupo que tuvo al menos 2 participantes y quedó por bajas con un solo activo clasifica a ese participante sin disputar partidos; uno sin activos no aporta clasificados, pero sigue contando en la estructura de la llave (cantidad de grupos y posición canónica). Con un clasificado por grupo no bloquea la llave por sí solo. Con dos clasificados por grupo sus cupos quedan vacantes: el rival previsto avanza por BYE o, si el cruce no tiene a nadie, queda como cruce vacío (ver «Cupos vacantes» en la sección 18). Con tres clasificados por grupo la generación se rechaza (422) mientras la llave no represente cupos vacantes (protección transitoria). La llave sigue requiriendo al menos 2 clasificados en total.
17. El bracket usa `Competition.qualified_per_group` para determinar cuántos participantes clasifican de cada grupo, considerando solo participantes elegibles según standings.
18. El total de clasificados ya no necesita ser exactamente 2, 4 u 8. Si no es potencia de 2, el sistema calcula la siguiente potencia de 2 ≥ total de clasificados y completa la llave con BYEs (hasta 64 clasificados).
19. En competencias `groups_knockout`, los BYEs se asignan según **procedencia grupal**, no por un ranking global de victorias. Con `qualified_per_group = 3`, los **primeros de cada grupo** tienen prioridad de BYE. Con `qualified_per_group = 2`, solo hay BYE cuando un cupo del cruce previsto queda vacante; no se usa `(won, lost, nombre)`.
20. `Game.is_bye` indica avance automático: `entry2_id = null`, partido finalizado sin sets, `winner_entry_id = entry1_id`. Los BYEs a primeros de grupo quedan registrados como partidos `is_bye = true` (en `team`, como enfrentamientos `is_bye = true`). Si el participante presente ocupaba el lado 2 del cruce previsto, se guarda en el lado 1 del mismo partido: no cambian el número de partido, la ronda ni su origen grupal.
21. No se puede cambiar `qualified_per_group` si la competencia ya tiene un bracket generado.
22. La siguiente ronda del bracket se genera con `winner_entry_id` de la ronda actual (incluye ganadores de BYE) según la geometría de la llave: el partido `d` de la ronda siguiente enfrenta al ganador del partido `2d-1` (lado 1) con el del partido `2d` (lado 2). Los ganadores no se compactan en una lista: la cantidad de partidos esperada en cada ronda sale de `bracket_size` (`bracket_size / 2^ronda`), no de los registros encontrados. Un cruce vacío no aporta ganador. Por cada posición `d`: dos ganadores → partido (o enfrentamiento) normal; un solo ganador → BYE, con el participante en el lado 1 aunque venga del origen `2d` (regla 20); ningún ganador → nuevo cruce vacío en la misma posición. Se genera una sola ronda por operación: una ronda formada solo por BYE y cruces vacíos no tiene partidos pendientes y avanza con la misma operación, a pedido del organizador.
23. No puede generarse siguiente ronda si la actual está incompleta: cada posición que la estructura prevé debe tener un partido (o enfrentamiento) finalizado y con ganador, o un cruce vacío registrado (`BracketEmptyMatch`). Una posición sin registro, con partido y cruce vacío a la vez, repetida o fuera de rango, o un cruce vacío en una ronda no generada, se rechaza (422) sin crear partidos; la ausencia nunca se interpreta como vacante. Los cruces vacíos de la ronda actual no bloquean el avance: se propagan según la regla 22.
24. No puede generarse una ronda ya creada ni avanzar cuando el bracket ya terminó.
25. No se puede cambiar el formato por fase (`*_best_of`) si la competencia ya tiene partidos generados.
26. Los standings de grupo se calculan en runtime (no se persisten como tabla fija).
27. Solo participantes `active` en `group_entries` participan del orden automático por victorias y de la elegibilidad para clasificar.
28. Participantes `withdrawn` o `disqualified` permanecen visibles en standings, al final de la tabla, y no son elegibles para clasificación.
29. Si un participante pasa a `withdrawn` o `disqualified`, los partidos del grupo ya finalizados no se modifican; sus partidos `pending` o `in_progress` se cierran a favor del rival sin registrar sets. En `team` no se puede cambiar el estado una vez generados los enfrentamientos del grupo.
30. No se puede cambiar el estado de un participante de grupo si ya existe bracket.
31. No se puede definir desempate manual si ya existe bracket.
32. Un desempate manual solo se acepta si el conjunto de participantes enviado coincide exactamente con un empate pendiente actual del grupo.
33. Si cambian los resultados y un desempate manual guardado ya no coincide con ningún empate pendiente, queda como **stale** (desactualizado).
34. El bracket usa el mismo cálculo de standings por grupo que la API/UI, incluyendo desempates manuales aplicados.
35. Solo participantes con `eligible_for_qualification = true` pueden clasificar al bracket.
36. Si un empate manual pendiente afecta el corte de clasificación del grupo, o si el grupo tiene desempates manuales desactualizados (stale), se bloquea la generación del bracket hasta resolverlo.
37. Si hay menos clasificados elegibles que `qualified_per_group`, el bracket se genera con los disponibles; los BYEs y el play-in se ajustan a la cantidad real de clasificados por posición grupal. Con `qualified_per_group = 2` el tamaño de la llave y los cruces no se ajustan: el cupo no cubierto queda vacante (sección 18).
38. En competencias `groups_knockout`, la llave eliminatoria se genera de forma **consciente de la procedencia grupal**. Queda **reemplazada** la regla anterior de combinar todos los clasificados y ordenarlos globalmente por `(won desc, lost asc, nombre)` antes de armar la llave.
39. En competencias `knockout_direct` (sin fase de grupos), el emparejamiento inicial sigue el **orden de inscripción** y el esquema estándar 1 vs N dentro del `bracket_size` calculado; no aplica el draw grupal.
40. Mientras no exista bracket, los grupos admiten cambios tardíos: crear grupos, asignar, quitar y mover participantes. Al asignar un participante a un grupo con fixture, se completan automáticamente sus partidos faltantes (singles/dobles), solo contra participantes activos. Los partidos históricos contra participantes dados de baja se conservan y no se consideran obsoletos al quitar o mover. Al quitar o mover, se eliminan los partidos que dejan de corresponder solo si están `pending`, sin sets y sin ganador; si alguno ya comenzó o terminó, la operación se rechaza.
41. En `team`, los cambios tardíos de grupos solo se permiten mientras ningún partido de la competencia haya comenzado. Al asignar un equipo a un grupo que ya tiene enfrentamientos, se crean automáticamente solo los enfrentamientos faltantes contra los equipos activos (con sus partidos internos según el `TeamTieFormat` vigente), en posiciones `group_round`/`group_match` libres; los enfrentamientos existentes, sus partidos, alineaciones y resultados no se modifican. Antes de completar se verifica que los enfrentamientos existentes del grupo respeten el formato vigente (mismo formato, `victories_required` y slots); si no, se rechaza. En un grupo sin enfrentamientos, la generación inicial sigue siendo manual. Quitar o mover participantes no está disponible.
42. Las inscripciones no se pueden modificar una vez generada la llave ni, en `team`, una vez generados enfrentamientos.
43. En `team`, un enfrentamiento lo gana el primer equipo que alcanza `victories_required` partidos internos ganados.

---

## 6. Lógica de cálculo del ganador del game

Al registrar un set (`POST /games/{game}/sets`), el sistema:

1. Valida `set_number` y scores (rechaza `set_number` mayor a `Game.best_of` cuando está definido).
2. Rechaza sets en partidos BYE, ya finalizados o `not_needed`.
2b. Si el partido es interno de un enfrentamiento por equipos, rechaza el set cuando la alineación no está completa.
3. Rechaza set empatado.
4. Rechaza score ganador por debajo de `points_per_set` (desde `Competition`).
5. Rechaza marcadores que no representen un cierre válido del set (ver regla 10).
6. Rechaza duplicado de `set_number` en el mismo game.
7. Persiste el set (append-only).
8. Recalcula sets ganados por cada lado.
9. Usa `Game.sets_to_win` (fallback: `Competition.sets_to_win` legacy).
10. Si un lado alcanza ese umbral:
   - setea `winner_entry_id`,
   - setea `status = finished`,
   - setea `finished_at = now()`.
11. Si nadie lo alcanza:
   - mantiene `winner_entry_id = null`,
   - setea `status = in_progress`,
   - mantiene `finished_at = null`.
12. Si el partido es interno de un enfrentamiento por equipos, recalcula el resultado del `TeamTie` (ver [TeamTie](#teamtie)).

---

## 7. Flujo completo del sistema

```
1. Crear Tournament
2. Crear Competition (vinculada al Tournament)
3. Registrar Players
4. Inscribir participantes a la Competition (jugador, pareja o equipo)
5. Crear Groups en la Competition
6. Asignar participantes a cada Group
7. Generar Round Robin de cada Group (partidos en singles/dobles; enfrentamientos en team)
8. Cargar sets hasta finalizar los partidos de grupos (en team: definir alineaciones y cargar los partidos internos)
9. Consultar standings de grupos / competencia
10. Resolver desempates manuales pendientes (si los hubiera)
11. Marcar retiros/descalificaciones de participantes (si corresponde)
12. Crear Bracket eliminatorio (usa `Competition.qualified_per_group`; guarda snapshot en `Bracket.qualifiers_per_group`)
13. Cargar sets de los partidos del bracket
14. Generar siguiente ronda del bracket
15. Repetir hasta la final
```

En `knockout_direct` se omiten los pasos 5 a 11: la llave se genera directamente con los inscriptos.

En singles y dobles también se pueden crear partidos manuales directamente en la competencia.

---

## 8. Endpoints principales del MVP

### Torneos

| Método | Ruta | Descripción |
|--------|------|-------------|
| POST | `/api/v1/tournaments` | Crear torneo |
| GET | `/api/v1/tournaments` | Listar torneos |
| GET | `/api/v1/tournaments/{tournament}` | Ver torneo |
| PUT/PATCH | `/api/v1/tournaments/{tournament}` | Actualizar torneo |
| POST | `/api/v1/tournaments/{tournament}/close` | Cerrar torneo administrativamente |
| POST | `/api/v1/tournaments/{tournament}/publish` | Publicar el torneo (`tournaments.manage`). No inicia el torneo. Habilita la consulta pública de la información general, del resumen, del detalle, de los grupos, de la llave y de los resultados oficiales de competencias de singles y dobles |
| POST | `/api/v1/tournaments/{tournament}/unpublish` | Despublicar el torneo (`tournaments.manage`). Conserva `public_id` y revoca la consulta pública |
| GET | `/api/v1/public/tournaments/{publicId}` | Información general de un torneo publicado, sin autenticación. 404 si no está publicado |
| GET | `/api/v1/public/tournaments/{publicId}/competitions` | Resumen de competencias singles y dobles de un torneo publicado, sin autenticación. 404 si el torneo no está publicado. Excluye equipos |
| GET | `/api/v1/public/tournaments/{publicId}/competitions/{competitionId}` | Detalle público de una competencia singles o dobles del torneo publicado, sin autenticación. 404 de torneo si no está publicado. 404 de competencia si no pertenece a ese torneo, es de equipos, no existe o el id no es válido |
| GET | `/api/v1/public/tournaments/{publicId}/competitions/{competitionId}/groups` | Agregado público de grupos, participantes, fixture, sets y posiciones. Misma puerta que el detalle. En eliminación directa, o si todavía no hay grupos, `data` es una lista vacía |
| GET | `/api/v1/public/tournaments/{publicId}/competitions/{competitionId}/bracket` | Llave pública de singles o dobles. Misma puerta que el detalle. Sin llave, `available` es falso y el resto del objeto queda vacío. Con llave, incluye rondas persistidas y proyectadas, cruces, BYEs, sets, reglas efectivas y tercer puesto. No publica podio ni clasificación final |
| GET | `/api/v1/public/tournaments/{publicId}/competitions/{competitionId}/results` | Podio y clasificación final oficiales de singles o dobles. Misma puerta que el detalle. Lee `CompetitionFinalStanding` y no recalcula. Si no está finalizada, `available` es falso. Si está finalizada y no hay filas, responde 500 |
| GET | `/api/v1/tournaments/{tournament}/playing-tables` | Catálogo de mesas autenticado con `tournaments.view`. Sigue con el motor apagado |
| POST/PATCH/DELETE | `/api/v1/tournaments/{tournament}/playing-tables/...` | Administrar el catálogo (`tournaments.manage`). Sigue con el motor apagado |
| GET | `/api/v1/tournaments/{tournament}/table-allocation` | Tablero de mesas en juego (`groups.manage`). 404 si el motor está apagado |
| POST | `/api/v1/tournaments/{tournament}/table-allocation/{pause,resume,recalculate}` | Pausa, reanudación y recálculo (`tournaments.manage`). 404 si el motor está apagado |
| POST | `/api/v1/tournaments/{tournament}/playing-tables/{playingTable}/failure` | Reportar falla (`tournaments.manage`). 404 si el motor está apagado |

### Competencias

| Método | Ruta | Descripción |
|--------|------|-------------|
| POST | `/api/v1/tournaments/{tournament}/competitions` | Crear competencia |
| GET | `/api/v1/tournaments/{tournament}/competitions` | Listar competencias del torneo |
| GET | `/api/v1/competitions/{competition}` | Ver competencia |

### Jugadores e inscripciones

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/v1/categories` | Listar categorías activas |
| GET | `/api/v1/clubs` | Listar clubes activos |
| POST | `/api/v1/players` | Crear jugador |
| GET | `/api/v1/players` | Listar jugadores (`q`, `category_id`, `club_id`, `include_inactive`, `sort`, `page`, `per_page`) |
| GET | `/api/v1/players/{player}` | Ver jugador |
| PATCH | `/api/v1/players/{player}` | Actualizar jugador |
| DELETE | `/api/v1/players/{player}` | Eliminar jugador (solo sin historial) |
| POST | `/api/v1/competitions/{competition}/registrations` | Inscribir participante (`player_id` en singles; `player_ids` en dobles; `name` + `player_ids` en equipos) |
| POST | `/api/v1/competitions/{competition}/registrations/bulk` | Inscripción masiva (`player_ids`, solo singles) |
| GET | `/api/v1/competitions/{competition}/registrations` | Listar inscripciones |

#### Filtros de jugadores (`GET /players`)

| Parámetro | Descripción |
|-----------|-------------|
| `q` | Búsqueda por nombre, apellido o apodo |
| `category_id` | Filtra por categoría principal |
| `club_id` | Filtra por club |
| `include_inactive` | Incluye jugadores inactivos |
| `sort` | `-id` (default), `id`, `last_name`, `-last_name` |
| `page` / `per_page` | Paginación (sin `page` devuelve todos los resultados) |

#### Inscripción masiva

`POST /competitions/{competition}/registrations/bulk`

```json
{ "player_ids": [1, 2, 3] }
```

Respuesta:

```json
{
  "message": "Inscripción masiva procesada.",
  "created": 2,
  "skipped": 1,
  "total": 3
}
```

- Solo disponible en singles: cada jugador genera su propia inscripción.
- Omite jugadores ya inscriptos (`skipped`).
- Rechaza jugadores inactivos o inexistentes.
- **No bloquea** por diferencia de categoría entre jugador y competencia.
- La advertencia por categoría distinta es **solo visual** en la UI antes de confirmar.

#### Compatibilidad de categoría en inscripción (UI)

| Estado | Criterio |
|--------|----------|
| Compatible | Activo, no inscripto, misma categoría |
| Categoría distinta | Activo, no inscripto, categoría diferente (advertencia, inscripción permitida) |
| Sin categoría | Activo, no inscripto, `category_id` null (inscripción permitida) |
| No disponible | Ya inscripto, inactivo u otra restricción real |

**Postergado:** historial `player_categories`, políticas configurables (`strict`/`warning`/`open`), inscripción por filtro completo.

### Grupos y standings

| Método | Ruta | Descripción |
|--------|------|-------------|
| POST | `/api/v1/competitions/{competition}/groups` | Crear grupo |
| GET | `/api/v1/competitions/{competition}/groups` | Listar grupos |
| POST | `/api/v1/groups/{group}/players` | Asignar participante a grupo (`player_id` en singles o `competition_entry_id`) |
| GET | `/api/v1/groups/{group}/players` | Listar participantes del grupo |
| DELETE | `/api/v1/groups/{group}/players/{competitionEntry}` | Quitar participante del grupo (singles/dobles) |
| POST | `/api/v1/groups/{group}/move-player` | Mover participante a otro grupo (singles/dobles) |
| POST | `/api/v1/groups/{group}/round-robin-games` | Generar round robin o completar los faltantes (en team genera enfrentamientos); con el fixture completo no crea nada y responde 201 con lista vacía |
| GET | `/api/v1/groups/{group}/team-ties` | Listar enfrentamientos del grupo (team) |
| GET | `/api/v1/groups/{group}/standings` | Standings del grupo (incluye `meta` de desempates) |
| POST | `/api/v1/groups/{group}/manual-tiebreaks` | Aplicar desempate manual |
| POST | `/api/v1/groups/{group}/player-status` | Marcar participante como retirado o descalificado |
| GET | `/api/v1/groups/{group}/table-status` | Estado de mesa del grupo (`groups.manage`). 404 si el motor está apagado |
| PUT | `/api/v1/groups/{group}/playing-table` | Trasladar el grupo a otra mesa libre (`groups.manage`). 404 si el motor está apagado |
| POST | `/api/v1/groups/{group}/check-in-exception` | Conceder habilitación excepcional (`groups.manage`). 404 si el motor está apagado |
| DELETE | `/api/v1/groups/{group}/check-in-exception` | Revocar la habilitación (`groups.manage`). 404 si el motor está apagado |
| GET | `/api/v1/competitions/{competition}/standings` | Standings global de competencia |

### Games y sets

| Método | Ruta | Descripción |
|--------|------|-------------|
| POST | `/api/v1/competitions/{competition}/games` | Crear game manual (no disponible en team) |
| GET | `/api/v1/competitions/{competition}/games` | Listar games de la competencia |
| GET | `/api/v1/games/{game}` | Ver game consolidado |
| POST | `/api/v1/games/{game}/sets` | Registrar set |
| POST | `/api/v1/games/{game}/corrections` | Corregir resultado de partido finalizado (reemplazo completo) |
| DELETE | `/api/v1/games/{game}` | Borrar game |

### Bracket

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/v1/competitions/{competition}/bracket` | Ver bracket de la competencia |
| POST | `/api/v1/competitions/{competition}/bracket` | Crear bracket eliminatorio |
| POST | `/api/v1/brackets/{bracket}/next-round` | Generar siguiente ronda |

Las tres respuestas devuelven el bracket con `games` o `team_ties` y `empty_matches`: la lista de cruces vacíos como `{ bracket_round, bracket_match }`, ordenada por ronda y número. Una llave sin cruces vacíos devuelve `[]`. Los cruces vacíos no aparecen dentro de `games` ni `team_ties`.

### Enfrentamientos por equipos

| Método | Ruta | Descripción |
|--------|------|-------------|
| GET | `/api/v1/team-tie-formats` | Listar formatos de enfrentamiento |
| GET | `/api/v1/team-ties/{team_tie}` | Ver enfrentamiento con sus partidos internos |
| POST | `/api/v1/team-tie-games/{team_tie_game}/lineup` | Definir alineación de un partido interno (`entry1_player_ids`, `entry2_player_ids`) |

#### Payloads relevantes de fase de grupos

**Desempate manual** — `POST /groups/{group}/manual-tiebreaks`

```json
{
  "entry_ids": [3, 1, 2],
  "reason": "organizer_decision",
  "notes": "Opcional"
}
```

En singles también se acepta `player_ids` en lugar de `entry_ids`.

**Estado de participante en grupo** — `POST /groups/{group}/player-status`

```json
{
  "competition_entry_id": 5,
  "status": "withdrawn",
  "reason": "no_show",
  "notes": "Opcional"
}
```

En singles también se acepta `player_id` en lugar de `competition_entry_id`; en dobles y equipos `competition_entry_id` es obligatorio.

---

## 9. Estados de entidades

| Entidad     | Estados posibles                       |
|-------------|----------------------------------------|
| Tournament  | `draft` → `in_progress` → `finished` (solo vía `/close`)  |
| Competition | Sin estado propio persistido (estado calculado en `status_summary`) |
| Game        | `pending` → `in_progress` → `finished`; `not_needed` solo en partidos internos de un enfrentamiento ya decidido (reversible a `pending`) |
| TeamTie     | `pending` → `in_progress` → `finished` (recalculado desde sus partidos; `ready` y `cancelled` existen pero hoy no se asignan) |
| GroupEntry  | `active` → `withdrawn` / `disqualified` (sin reactivación) |

`Tournament.status` se valida por enum. `finished` solo puede alcanzarse mediante `POST /tournaments/{tournament}/close`. No hay reglas de transición automáticas más allá de aceptar valores válidos del enum en creación/edición parcial (`draft`, `in_progress`).

---

## 10. Lo que queda fuera del MVP (futuro)

- Edición de sets individuales.
- Walkover formal como estado propio de partido.
- Abandono puntual de un solo partido como flujo separado.
- Reactivación de participantes retirados/descalificados.
- Modificación automática de un bracket ya creado por una baja posterior.
- Eliminación o reversión de desempates manuales desde la UI.
- Auditoría avanzada de quién aplicó cambios de estado o desempates.
- Estadísticas avanzadas.
- Reglas ITTF completas (`win_by_two`, saque, etc.).
- Asignación de mesas a equipos, a la llave y a la pantalla pública. El motor por grupo está implementado y en standby ([TABLES-3](#asignación-automática-de-mesas-tables-3)).
- Multi-tenant / organizaciones.
- Pagos y licencias.

---

## 11. Convenciones generales

Todas las entidades persistidas incluyen:

- `created_at`
- `updated_at`

siguiendo la convención estándar de Laravel/Eloquent.

---

## 12. Decisiones simplificadas del MVP

Para priorizar simplicidad y velocidad de desarrollo:

- Competencias `singles`, `doubles` o `team`.
- Formatos de competencia `groups_knockout` y `knockout_direct`.
- Los games pueden crearse manualmente (excepto en `team`).
- Los sets son append-only.
- No hay edición de sets individuales.
- No hay una configuración de reglas ITTF (`win_by_two` u otras): la diferencia de dos puntos no se valida como regla aislada, sino implícitamente al exigir que el marcador del set represente su cierre exacto (ver regla 10 en §5).
- Los standings de grupo se calculan en runtime con mini tabla y desempate manual persistido.
- La asignación automática de mesas por grupo está implementada y en standby. No hay asignación por partido ni llamado manual.

---

## 13. Invariantes del dominio

El sistema garantiza que:

- Un CompetitionEntry pertenece a una única Competition y tiene exactamente la cantidad de integrantes que exige la modalidad.
- Un jugador no integra dos CompetitionEntry de una misma competencia.
- Un Game pertenece a una única Competition.
- Un Game enfrenta a dos CompetitionEntry distintas (salvo BYE).
- Las CompetitionEntry de un Game, TeamTie, GroupEntry o clasificación final pertenecen a la misma Competition (FK compuesta).
- `winner_entry_id`, si existe, corresponde a uno de los lados del game.
- Un Game terminado tiene `winner_entry_id` y `finished_at`.
- No hay dos GameSets con el mismo `set_number` en un mismo game.
- Un Group pertenece a una Competition.
- El nombre de Group es único por Competition.
- Una CompetitionEntry no puede pertenecer a dos grupos de la misma Competition.
- Un Bracket pertenece a una Competition y es único por Competition.
- Cada TeamTieGame está asociado a un único Game, y su `slot_order` es único dentro del enfrentamiento.
- Un partido interno de equipos no registra sets sin alineación completa.

---

## 14. Fase de grupos

La fase de grupos organiza la competencia antes del cuadro eliminatorio.

Flujo implementado:

1. Crear grupos dentro de una competencia (manualmente o por generación aleatoria, con cabezas de serie opcionales).
2. Asignar participantes inscriptos a cada grupo (`group_entries`).
3. Generar el round robin por grupo (`POST /groups/{group}/round-robin-games`): partidos en singles/dobles, enfrentamientos por equipos en `team`. Si el grupo ya tiene fixture, el mismo endpoint completa solo los faltantes (en `team`, solo mientras ningún partido de la competencia haya comenzado).
4. Cargar resultados por sets hasta finalizar los partidos del grupo.
5. Consultar standings por grupo.
6. Resolver desempates manuales pendientes (si los hubiera).
7. Gestionar bajas de participantes (retiro/descalificación) cuando corresponda.
8. Generar el bracket cuando todos los grupos cumplen las condiciones.

Hasta que se genera el bracket, los grupos admiten cambios tardíos (agregar grupos, asignar, quitar o mover participantes) con sincronización segura del fixture; ver reglas 40 y 41 en §5.

La fase de grupos solo existe en `groups_knockout`; en `knockout_direct` no se pueden crear grupos.

**Auditoría:** la generación aleatoria inicial (`POST .../groups/random-generate`) produce una actividad agregada `groups.generated`. El round robin por grupo produce `groups.round_robin_generated` (una por ejecución). No hay logs individuales por partido creado en esos flujos. Ver [AUDIT.md](./AUDIT.md).

Cada grupo tiene su propia tabla de posiciones. La competencia puede tener varios grupos en paralelo.

---

## 15. Cálculo de standings por grupo

Los standings se calculan en runtime (`GroupStandingsCalculator` en singles/dobles, `TeamGroupStandingsCalculator` en `team`). No se persiste una tabla de posiciones fija. Cada fila corresponde a una inscripción (`CompetitionEntry`).

### Entrada del cálculo

- participantes del grupo y su `status` en `group_entries`;
- partidos del grupo en estado `finished` con `winner_entry_id` definido (en `team`, enfrentamientos finalizados y sus partidos internos oficiales);
- sets de esos partidos;
- desempates manuales persistidos (`group_manual_tiebreaks`).

### Orden automático

1. **Partidos ganados totales** (en `team`: **enfrentamientos ganados**). Solo participantes `active` compiten por posiciones superiores.
2. Si hay empate en victorias totales, se resuelve con una **mini tabla** entre los empatados.

### Mini tabla (empate doble, triple o múltiple)

Cuando dos o más participantes activos comparten la misma cantidad de victorias totales:

1. Se consideran **solo** los partidos finalizados **entre los participantes empatados**.
2. Los partidos contra participantes fuera del grupo empatado **no** afectan la mini tabla.
3. En empate múltiple **no** se usa únicamente el resultado directo entre dos participantes; se evalúa el subconjunto completo.

Criterios de la mini tabla en singles/dobles, en este orden:

1. Partidos ganados entre empatados (`mini_won`).
2. Diferencia de sets entre empatados (`set_diff`).
3. Diferencia de puntos entre empatados (`point_diff`).

Criterios de la mini tabla en `team`, en este orden:

1. Enfrentamientos ganados entre empatados.
2. Diferencia de partidos internos ganados/perdidos entre empatados.
3. Diferencia de sets entre empatados.
4. Diferencia de puntos entre empatados.

Si después de agotar esos criterios persiste el empate, el sistema marca el conjunto de participantes como **pendiente de desempate manual**.

### Participantes inactivos

Participantes `withdrawn` o `disqualified`:

- conservan sus estadísticas (`won`, `lost`) de partidos ya finalizados;
- **no** participan del orden automático por victorias;
- aparecen **al final** de la tabla, ordenados por nombre;
- tienen `eligible_for_qualification = false`.

### Respuesta API (`GET /groups/{group}/standings`)

**Por fila (`data`):**

| Campo | Descripción |
|-------|-------------|
| `competition_entry_id` | ID de la inscripción. |
| `display_name` | Nombre visible del participante (jugador, pareja o equipo). |
| `members` | Integrantes de la inscripción. |
| `player_id` / `player_name` | Jugador y nombre (compatibilidad singles). |
| `played` | Partidos jugados (`won + lost`); en `team`, enfrentamientos. |
| `won` | Partidos ganados; en `team`, enfrentamientos ganados. |
| `lost` | Partidos perdidos; en `team`, enfrentamientos perdidos. |
| `rubbers_won`, `rubbers_lost`, `rubber_difference`, `sets_won`, `sets_lost`, `set_difference`, `points_for`, `points_against`, `point_difference` | Solo se calculan en `team` (partidos internos, sets y puntos); en singles/dobles se devuelven en 0. |
| `requires_manual_tiebreak` | El participante está en un empate sin resolver automáticamente. |
| `manual_tiebreak_applied` | Su posición fue definida por desempate manual. |
| `manual_position` | Posición dentro del empate manual (si aplica). |
| `eligible_for_qualification` | Si puede clasificar al bracket. |
| `group_player_status` | `active`, `withdrawn` o `disqualified`. |

**Meta (`meta`):**

| Campo | Descripción |
|-------|-------------|
| `requires_manual_tiebreak` | Hay al menos un empate pendiente en el grupo. |
| `manual_tiebreak_groups` | Empates pendientes (participantes involucrados). |
| `has_manual_tiebreaks` | Existe al menos un desempate manual aplicado. |
| `manual_tiebreaks` | Desempates aplicados (id, participantes, reason, notes, applied_at). |
| `stale_manual_tiebreaks` | Desempates guardados que ya no coinciden con un empate pendiente actual. |

---

## 16. Desempate manual

Cuando la mini tabla no puede desempatar automáticamente, el organizador puede persistir un orden manual.

### Endpoint

```http
POST /api/v1/groups/{group}/manual-tiebreaks
```

### Payload

```json
{
  "entry_ids": [3, 1, 2],
  "reason": "draw",
  "notes": "Sorteo en mesa 1"
}
```

| Campo | Requerido | Descripción |
|-------|-----------|-------------|
| `entry_ids` | Sí (o `player_ids` en singles) | Orden final del empate, por inscripción. Debe incluir exactamente a los participantes del empate pendiente (mismo conjunto, cualquier orden). En singles se acepta `player_ids` como alternativa; en dobles y equipos solo `entry_ids`. |
| `reason` | Sí | `draw`, `organizer_decision`, `agreement`, `other`. |
| `notes` | No | Texto libre (máx. según validación). |

### Reglas

- Solo se acepta si hay un empate pendiente actual en el grupo.
- El conjunto de participantes enviado debe coincidir **exactamente** con uno de los grupos en `meta.manual_tiebreak_groups` (sin importar el orden al comparar).
- Si ya existía un desempate para el mismo conjunto de participantes, se **actualiza** (reason, notes, orden y `applied_at`).
- No se puede aplicar si la competencia ya tiene bracket.
- Si los resultados cambian y el desempate guardado ya no resuelve un empate pendiente actual, pasa a `meta.stale_manual_tiebreaks` hasta que se vuelva a aplicar uno válido o desaparezca el empate. Mientras un grupo tenga desempates stale, la generación del bracket queda bloqueada.
- Resolver un desempate que afectaba el corte de clasificación **desbloquea** la generación del bracket (si el resto de condiciones se cumple).

### UI

`GroupStandingsView` muestra empates pendientes, desempates stale y permite aplicar el desempate manual mediante paneles en la misma vista. No hay eliminación de desempates desde la UI.

---

## 17. Retiro y descalificación de participantes en grupo

El estado del participante dentro del grupo vive en `group_entries`, no en el jugador global ni en la inscripción.

### Endpoint

```http
POST /api/v1/groups/{group}/player-status
```

### Payload

```json
{
  "competition_entry_id": 5,
  "status": "withdrawn",
  "reason": "no_show",
  "notes": "No se presentó el sábado"
}
```

| Campo | Requerido | Valores |
|-------|-----------|---------|
| `competition_entry_id` | Sí (o `player_id` en singles) | Inscripción del participante en el grupo. En singles se acepta `player_id` como alternativa. |
| `status` | Sí | `withdrawn` o `disqualified`. |
| `reason` | No | `personal`, `injury`, `no_show`, `organizer_decision`, `other`. |
| `notes` | No | Texto libre. |

### Reglas al marcar baja

- Solo se permite pasar de `active` a `withdrawn` o `disqualified`.
- **No hay reactivación** en el MVP.
- **No se permite** si ya existe bracket.
- En `team`, **no se permite** si el grupo ya tiene enfrentamientos generados.
- No se puede aplicar a un participante que ya no está activo.
- Si la baja ocurre **antes** de generar el fixture, el participante no recibe partidos (regla 12).
- Los partidos **ya finalizados** del participante **no se modifican**.
- Los partidos `pending` o `in_progress` del participante en ese grupo se cierran **a favor del rival**:
  - `status = finished`
  - `winner_entry_id = rival`
  - `finished_at = now()`
  - **sin registrar sets**
  - la baja no libera `groups.playing_table_id`. Con el motor encendido, una reconciliación posterior puede liberar la mesa si el grupo ya no tiene partidos abiertos. Con el motor apagado la asignación queda.
- El participante permanece visible en standings, al final, con `eligible_for_qualification = false`.
- El bracket lo excluye al tomar clasificados.
- La planilla imprimible (`GET /groups/{group}/print`) informa `status` en cada participante. Si el fixture incluye al participante (baja posterior), se usa la planilla G3/G4/G5 de todos los integrantes y se lo marca como retirado o descalificado. Si la baja fue previa al fixture, la planilla G3/G4/G5 se arma con los activos, ordenados por `sheet_position` y numerados de forma consecutiva, y el participante se lista sin número ni partidos. Si el fixture no coincide con ninguno de esos formatos (por ejemplo, baja seguida de una asignación tardía), se usa la planilla genérica con todos los partidos, incluidos los históricos. La baja conserva `sheet_position` e `is_seeded`.

### Lo que esto no es

- **No** existe walkover formal como estado propio de partido.
- **No** existe abandono puntual de un solo partido como flujo separado.
- Cerrar partidos pendientes por baja **no** es lo mismo que un walkover configurable partido a partido.

### UI

`GroupDetailView` permite marcar participantes activos como retirados o descalificados mediante un modal de confirmación, con las mismas condiciones que el backend: no se ofrece si existe bracket ni si el torneo está finalizado (ni mientras su estado administrativo no esté disponible); en singles/dobles se ofrece aunque el grupo tenga partidos generados (incluso todos finalizados); en `team`, solo mientras el grupo no tenga enfrentamientos generados. Los errores de validación se muestran con el mensaje del backend.

---

## 18. Clasificación al bracket

`CreateBracketKnockoutAction` usa el mismo cálculo de standings que la API (singles/dobles o `team`) para determinar **quién clasifica** y en **qué orden dentro de cada grupo**. A partir de ahí, el emparejamiento eliminatorio en competencias `groups_knockout` es **consciente de la procedencia grupal**.

> **Regla reemplazada:** ya no se combinan todos los clasificados ni se ordenan globalmente por `(won desc, lost asc, nombre)` para generar la llave. Ese criterio global puede seguir existiendo en otros contextos (ej. standings globales de competencia), pero **no gobierna el draw eliminatorio** en `groups_knockout`.

### Reglas de clasificación

- Por cada grupo se toman hasta `Competition.qualified_per_group` participantes **elegibles** (`eligible_for_qualification = true`), en el orden calculado por standings del grupo.
- Participantes retirados o descalificados **no clasifican**, aunque figuren en posiciones altas antes de moverse al final de la tabla.
- Si hay **menos elegibles** que `qualified_per_group`, el bracket se genera con los disponibles; play-in y BYEs se recalculan según las posiciones grupalmente ocupadas.
- El tamaño de llave (`bracket_size`) es la **siguiente potencia de 2 ≥ total de clasificados** (máximo 64). Con dos clasificados por grupo es 2 × cantidad de grupos reales.
- Todos los partidos de **todos** los grupos deben estar finalizados, y cada par de participantes activos debe tener su partido. Un grupo reducido por bajas a un solo activo lo clasifica sin partidos; uno sin activos no aporta clasificados pero conserva su lugar en la estructura. Con dos clasificados por grupo sus cupos quedan vacantes; con tres bloquea transitoriamente la generación (ver regla 16).
- Si un grupo tiene empate manual pendiente que **cruza el corte de clasificación**, o desempates manuales stale, se bloquea la generación del bracket con error explícito.

### Metadata de origen grupal

Al generar la llave, el origen de cada clasificado se persiste en `BracketEntryOrigin`:

| Campo | Descripción |
|-------|-------------|
| `group_id` / `group_name` | Grupo de procedencia (con snapshot del nombre). |
| `group_position` | Posición en el grupo (1°, 2°, 3°, …) según standings elegibles. |
| `competition_entry_id` | Participante clasificado. Único por bracket. |

Esta metadata guía el emparejamiento eliminatorio y se muestra en la llave. **No** implica reordenar clasificados entre grupos por récord global.

### Draw eliminatorio (`groups_knockout`)

#### Cuando `qualified_per_group = 2`

- Si la cantidad total de clasificados es una **potencia de 2**, se genera una llave directa sin play-in.
- Los **1° de grupo** se cruzan contra **2° de otros grupos**.
- **Restricción dura:** en la primera ronda eliminatoria no se enfrentan dos participantes del **mismo grupo**.
- Se intenta **separar** en el árbol, en la medida posible, a participantes provenientes del mismo grupo en rondas posteriores.
- La cantidad de grupos tiene que ser una potencia de 2: 1, 2, 4, 8, 16…. Un solo grupo es válido: sus dos clasificados juegan la final.

##### Cupos vacantes

Un participante retirado o descalificado no clasifica; su lugar lo ocupa el siguiente elegible del grupo. Solo cuando no queda otro elegible el cupo queda **vacante**.

- La estructura sale de los grupos reales: dos posiciones por grupo (2 grupos → 4, 4 → 8, 8 → 16). Los clasificados efectivos deciden quién ocupa cada posición, no el tamaño.
- Un cupo vacante no redistribuye participantes, no achica la llave, no cambia los cruces previstos ni los números de partido.
- Un cruce con un solo participante es un BYE (regla 20): avanza automáticamente, sin sets ni mesa.
- Un cruce con los dos cupos vacantes se guarda como **cruce vacío** ([BracketEmptyMatch](#bracketemptymatch)): conserva su número de partido y no crea partido, enfrentamiento, sets ni mesa.
- Dos participantes del mismo grupo pueden enfrentarse más adelante (incluso en la final) si llegaron respetando la estructura original, también por BYE.
- Las vacantes se propagan entre rondas sin compactar (regla 22): un ganador sin rival avanza por BYE y dos orígenes vacíos generan un cruce vacío en la ronda siguiente. `bracket_size` y la numeración estructural no cambian.
- Como los BYE y cruces vacíos dependen solo de la ocupación de la primera ronda, se sabe al crear la llave si la final quedaría con un solo participante: ocurre cuando una mitad completa de la primera ronda son cruces vacíos. **Protección transitoria:** esa configuración se rechaza al crear la llave (422 en `qualified_per_group`, sin guardar nada), porque la llave todavía no admite una final sin rival. El avance también rechaza (422) generar una final que no tenga dos participantes.
- Una semifinal BYE se admite y sigue las reglas vigentes del podio: sin dos perdedores reales de semifinal no se crea el partido por el tercer puesto (aunque el modo sea `playoff`) y el perdedor real de semifinal, si lo hay, queda en el rango 3-4. Con las dos semifinales BYE nadie ocupa 3-4 y los perdedores de cuartos quedan en 5-8. Los eliminados en grupos siguen empezando en «participantes de la llave + 1», por lo que su rango puede solaparse con el de los perdedores de la llave (mismo comportamiento ya aceptado en BUG-01).
- **Pendiente:** la vista de la llave, la impresión y el portal público todavía no muestran los cruces vacíos.
- En la auditoría `bracket.created`, `qualified_players` cuenta los clasificados efectivos, `byes_count` los cruces con BYE y `empty_matches_count` los cruces vacíos.

Ejemplo (4 grupos, A y D sin elegibles):

```text
Cuartos 1: cruce vacío (1° A / 2° D)
Cuartos 2: B1 vs C2
Cuartos 3: C1 vs B2
Cuartos 4: cruce vacío (1° D / 2° A)
bracket_size = 8, byes_count = 0, clasificados = 4, cruces vacíos = 2
```

Ejemplo (2 grupos, el Grupo B queda sin elegibles):

```text
Semifinal 1: A1 vs BYE   → A1 avanza
Semifinal 2: BYE vs A2   → A2 avanza (se guarda en el lado 1 del partido 2)
Final:       A1 vs A2
```

Propagación (4 grupos, A y D sin elegibles; continúa el primer ejemplo):

```text
Semifinal 1: B1 (BYE, ganador de Cuartos 2)
Semifinal 2: C1 (BYE, ganador de Cuartos 3)
Final:       B1 vs C1
```

Propagación con cruce vacío posterior (8 grupos, A y B sin elegibles; G y H con un solo elegible):

```text
Octavos 1 y 2: cruces vacíos      → Cuartos 1: cruce vacío
Octavos 3-6:   partidos normales  → Cuartos 2 y 3: partidos normales
Octavos 7 y 8: BYE de G1 y de H1  → Cuartos 4: G1 vs H1
Semifinal 1:   BYE del ganador de Cuartos 2
```

#### Compatibilidad de la cantidad de grupos (GROUP-BRACKET-001)

El generador de la llave sigue rechazando una cantidad incompatible con su mensaje actual, cuando se intenta armar el cuadro. Esa validación llega tarde si la fase de grupos ya tiene resultados: después del primer partido real iniciado o finalizado no se pueden regenerar los grupos ni cambiar los clasificados por grupo.

La protección previa usa la misma regla y no cambia el armado del cuadro:

- La generación y la regeneración aleatoria rechazan la cantidad pedida antes de crear o borrar grupos y partidos. El error usa el campo `groups_count`.
- El primer set de un partido de la fase de grupos, y el retiro que finalizaría partidos pendientes, se rechazan si la cantidad actual es incompatible y la estructura todavía está abierta. No se guarda el set, no se cierra ningún partido y la estructura sigue siendo editable.
- No se aplica a partidos eliminatorios, a sets de un partido que ya empezó, a tres clasificados por grupo ni a una competencia sin fase de grupos.
- En equipos, el partido interno puede no tener grupo propio. La fase se reconoce por el enfrentamiento al que pertenece.
- Crear grupos a mano no se bloquea por una cantidad intermedia. Se pueden tener tres grupos, armar sus partidos, imprimir planillas y agregar un cuarto antes del primer resultado.

Queda vigente el hueco posterior: una fase que empieza con una cantidad válida puede recibir grupos nuevos hasta quedar incompatible. En ese caso el generador de la llave responde con su error original. Un cuadro de 64 (BRACKET-001) y el play-in (PLAYIN-001) no se resuelven acá.

Ejemplo típico (2 grupos, 2 clasificados por grupo → 4 participantes):

```text
Semifinal 1: A1 vs B2
Semifinal 2: B1 vs A2
```

#### Cuando `qualified_per_group = 3`

- Los **1° de cada grupo** tienen **prioridad de BYE** cuando el total de clasificados no completa una potencia de 2, o cuando el diseño del cuadro lo requiere.
- Los **2° y 3°** disputan una **ronda previa (play-in)** antes de integrarse plenamente al cuadro principal.
- Cada partido de play-in es **2° vs 3° de grupos distintos** (nunca del mismo grupo).
- **Restricción dura:** en play-in y en la primera ronda “real” posterior no se enfrentan dos participantes del **mismo grupo**.
- **Restricción blanda:** separar lo más posible a participantes del mismo grupo dentro del árbol eliminatorio.
- Con **3 a 9 grupos**, el cuadro se arma con **plantillas oficiales Q3** predefinidas por cantidad de grupos; fuera de ese rango se usa el armado algorítmico descrito abajo.

Flujo general:

```text
1. Extraer clasificados por grupo (1°, 2°, 3°).
2. Calcular bracket_size = siguiente potencia de 2 ≥ total clasificados.
3. Asignar BYEs a 1° de grupo (byes_count = cantidad de grupos con 1° clasificado, cuando aplica).
4. Generar partidos play-in: emparejar 2° con 3° de otro grupo.
5. Integrar ganadores de play-in con 1° (BYE o esperando rival) en la ronda principal del cuadro.
6. Avanzar rondas con winner_entry_id hasta la final.
```

Los partidos BYE usan `is_bye = true`. Los partidos de play-in son partidos reales (`is_bye = false`) con carga de sets.

### Ejemplos

#### 4 grupos × 3 clasificados

| Concepto | Valor |
|----------|-------|
| Clasificados | 12 |
| `bracket_size` | 16 |
| `byes_count` | 4 (uno por cada 1° de grupo) |
| Play-in | 4 partidos: 2° vs 3° de grupos distintos |
| Ronda principal | 8 participantes (4 ganadores play-in + 4 primeros con BYE) → equivalente a 8vos de final |

Esquema:

```text
Play-in (4 partidos):
  A2 vs B3, B2 vs C3, C2 vs D3, D2 vs A3   (permutación válida inter-grupo)

BYEs:
  A1, B1, C1, D1

Ronda principal (8 participantes):
  ganadores play-in + 1° de grupo → cuadro de 8
```

#### 8 grupos × 3 clasificados

| Concepto | Valor |
|----------|-------|
| Clasificados | 24 |
| `bracket_size` | 32 |
| `byes_count` | 8 (uno por cada 1° de grupo) |
| Play-in | 8 partidos: 2° vs 3° de grupos distintos |
| Ronda principal | 16 participantes → 16avos de final |

Esquema:

```text
Play-in (8 partidos):
  emparejamientos 2° vs 3° cruzados entre los 8 grupos (sin mismo grupo)

BYEs:
  un BYE por cada 1° de grupo (8 BYEs)

Ronda principal (16 participantes):
  8 ganadores play-in + 8 primeros con BYE → cuadro de 16
```

### Bloqueos con bracket existente

Si ya existe bracket:

- no se puede cambiar el estado de participantes de grupo;
- no se puede aplicar desempate manual;
- no se pueden crear grupos ni asignar, quitar o mover participantes;
- no se pueden modificar las inscripciones;
- no se recalcula ni modifica automáticamente la llave por bajas posteriores.

### Eliminación directa (`knockout_direct`)

Competencias sin fase de grupos **no** usan draw grupal ni admiten grupos. El emparejamiento inicial sigue el **orden de inscripción** y el esquema estándar 1 vs N dentro del `bracket_size` calculado. Se requieren al menos 2 inscriptos.

### Llave en competencias por equipos

En `team` cada cruce de la llave es un `TeamTie` (con sus partidos internos según el formato) en lugar de un `Game`. Se aplican las mismas reglas de clasificación, draw, BYE, avance de ronda y tercer puesto.

---

## 19. Frontend / UX

Vistas principales relacionadas con la fase de grupos:

### `GroupStandingsView`

- Muestra la tabla de posiciones del grupo.
- Indica la situación de clasificación de cada participante (`Clasifica`, `Eliminado`, `No clasifica` si no es elegible, `Desempate` si hay empate pendiente, y estados provisorios mientras el grupo no terminó).
- Muestra badges de participantes retirados/descalificados.
- Muestra aviso y paneles cuando hay empates manuales pendientes.
- Permite resolver desempates manuales (solo lectura + formulario en esta vista).
- Muestra aviso si hay desempates stale.
- Deshabilita desempate manual si ya existe bracket.

### `GroupDetailView`

- Lista participantes del grupo, standings y partidos (o enfrentamientos en `team`) del grupo.
- Permite asignar participantes y generar el round robin (solo con al menos 2 participantes activos). En `team`, permite agregar equipos y crear grupos mientras no haya llave ni partidos iniciados, y si el grupo tiene enfrentamientos faltantes ofrece "Generar enfrentamientos faltantes". Si el grupo tenía al menos 2 participantes y las bajas lo dejaron con 1 o 0 activos, indica que no necesita partidos: el único activo clasifica sin jugar o el grupo no aporta clasificados (regla 16).
- Mientras no haya bracket, permite quitar o mover participantes entre grupos (no en `team`).
- Permite cargar resultados de partidos (en `team`, cada enfrentamiento enlaza a su detalle, donde se definen alineaciones y se cargan los partidos internos).
- Permite marcar participantes activos como retirados/descalificados (modal) mientras no exista bracket y el torneo no esté finalizado; en singles/dobles también con partidos generados, en `team` solo sin enfrentamientos generados.
- Muestra badges de estado y elegibilidad de clasificación.
- Enlaza a la impresión de la planilla del grupo.
- En singles y dobles con fase de grupos, con `groups.manage` y con `capabilities.table_allocation_enabled` en true, muestra el panel «Mesa del grupo» (lectura de `GET /groups/{g}/table-status`): mesa asignada, turno en la espera, jugadores ocupados y dónde juegan, motivos por los que todavía no recibe mesa (incluido «sin partidos generados»), habilitación excepcional activa y advertencias. Permite trasladar el grupo a una mesa libre y conceder o revocar la habilitación excepcional; cada mutación reemplaza el estado con su respuesta. Se actualiza cada 30 segundos con una sola solicitud en curso, sin actualizar con modales abiertos (del panel o de la vista) ni con la pestaña oculta; al volver a la pestaña lee de inmediato, al cambiar de grupo descarta la lectura pendiente y ante errores conserva los últimos datos con su hora. Las acciones solo aparecen con el estado del torneo conocido y abierto (no mientras se carga ni con el torneo finalizado). Sin el permiso o sin la capacidad en true, la vista no monta el panel ni consulta la ruta. No existe reserva ni liberación manual de mesas.

### `TournamentTableAllocationView`

- Ruta `/tournaments/{id}/table-allocation` («Mesas en juego»), protegida con `groups.manage` y visible solo si `capabilities.table_allocation_enabled` es true. Se enlaza desde el catálogo de mesas del torneo y desde el panel del grupo. Si la capacidad no es true, el acceso directo vuelve al detalle del torneo y no se monta la vista.
- Lee `GET /tournaments/{t}/table-allocation`: estado de la pausa, resumen (libres, ocupadas, esperando, bloqueados, fuera de servicio), advertencias, mesas con su grupo y competencia, grupos en espera por orden de llegada (con los bloqueados y sus jugadores ocupados) y grupos con partidos pendientes que todavía no pueden recibir mesa. Los grupos sin fixture no aparecen.
- Se actualiza cada 25 segundos y con el botón «Actualizar», con una sola solicitud en curso; los ciclos automáticos se saltean con un modal abierto o la pestaña oculta y se detienen al salir de la vista. Muestra la hora de la última actualización (HH:MM:SS). Ante un error de conexión conserva los últimos datos e indica su hora.
- Acciones: trasladar un grupo (`groups.manage`); reportar falla de mesa con destino opcional, pausar, reanudar y recalcular (`tournaments.manage`). Todas piden confirmación; con el torneo finalizado no hay acciones.
- Con el motor apagado esta vista no se monta. El corte de endpoints, el flag y lo que sigue disponible están en [TABLES-3](#asignación-automática-de-mesas-tables-3).

### `CompetitionBracketView`

En singles y dobles, con permiso de carga de resultados y con el torneo abierto, al registrar un resultado la llave permanece en el modal y, si el partido quedó finalizado, abre el siguiente partido cargable de la misma ronda (orden de partido, incluyendo pendientes anteriores). Si esa ronda no tiene más candidatos, considera rondas posteriores ya existentes y no vuelve a rondas anteriores. No abre pases directos, partidos sin ambos participantes ni partidos de otra llave. Si termina la final y el partido por tercer puesto sigue cargable, abre ese partido; si termina el tercer puesto y la final sigue cargable, abre la final. La generación de la siguiente ronda sigue siendo manual: guardar un resultado no la dispara. En equipos, la carga consecutiva ocurre dentro del detalle del enfrentamiento y no salta a otros enfrentamientos.

### `CompetitionDetailView`

Panel de control de la fase de grupos. Por cada grupo muestra:

- empate manual pendiente;
- desempate manual aplicado;
- desempates stale;
- partidos o enfrentamientos pendientes;
- participantes con baja;
- grupo reducido por bajas sin partidos (**Clasifica sin jugar** con un activo, **Sin participantes activos** sin activos), que no bloquea la generación de la llave;
- grupo listo;
- una acción principal según el estado del grupo (**Resolver empate**, **Ver partidos**/**Ver enfrentamientos**, **Ver posiciones** en un modal rápido, o **Abrir grupo**) y acceso directo al grupo.

Antes de generar la llave, la vista muestra una estimación de clasificados (`cantidad de grupos × qualified_per_group`), tamaño de llave y pases directos; no filtra por elegibilidad. La elegibilidad real se aplica al generar el bracket.

**Nota:** `status_summary` a nivel competencia es orientativo. Indica `group_stage_attention_required` cuando un desempate pendiente afecta la clasificación o hay desempates stale; los empates que no afectan el corte solo se ven en el panel por grupo, que complementa esa información.

---

## 20. Corrección excepcional de resultados finalizados

Operación administrativa para corregir errores reales de carga **sin** modificar la carga normal append-only de sets.

### Endpoint

```http
POST /api/v1/games/{game}/corrections
```

Permiso: `matches.correct_result` (solo rol `admin`).

### Payload

```json
{
  "reason": "El árbitro informó que el segundo set fue cargado incorrectamente.",
  "sets": [
    { "player1_score": 11, "player2_score": 8 },
    { "player1_score": 9, "player2_score": 11 },
    { "player1_score": 11, "player2_score": 7 }
  ]
}
```

El cliente **no** envía `set_number`; el servidor asigna numeración correlativa `1..n` según el orden del array.

### Reglas

- Solo partidos **finalizados**, **no BYE**, con al menos un set cargado.
- Reemplazo **completo** del resultado: se eliminan los sets anteriores y se crean los nuevos.
- Motivo obligatorio (`min: 10`, `max: 500`).
- Mismas validaciones de marcador por set que la carga normal.
- No se permiten sets posteriores al set decisivo.
- El partido corregido debe quedar `finished` con un ganador válido.

### Restricciones por fase

| Contexto | Restricción |
|----------|-------------|
| Partido de grupo | Bloqueado si la competencia ya tiene bracket generado |
| Partido de llave | Si existe una ronda posterior, solo se permite propagar a la **ronda inmediata** cuando el partido destino está `pending`, sin sets, sin ganador y contiene al participante anterior en el slot esperado. Bloqueado si la llave avanzó más de una ronda o el destino ya comenzó. En semifinales con `third_place_mode = playoff`, una corrección puede propagar atómicamente el **ganador** a la Final y el **perdedor** al partido por tercer puesto, con las mismas reglas de seguridad en **cada** destino. Si la Final o el partido por tercer puesto (o ambos) ya comenzaron, tienen sets o ganador, la corrección se rechaza por completo. |
| Competencia | Bloqueada si ya existe una final terminada con ganador |

### Impacto

- **Grupos:** standings se recalculan automáticamente; desempates manuales previos pueden quedar **stale**; no se eliminan automáticamente.
- **Llave:** si la ronda inmediata está generada y pendiente, el ganador corregido puede propagarse automáticamente al slot correspondiente (`entry1_id` o `entry2_id`). En playoff, el perdedor corregido puede propagarse al partido por tercer puesto (SF1 → `entry1_id`, SF2 → `entry2_id`). La operación es **atómica**: o se actualizan source y todos los destinos seguros, o no cambia nada. No hay cascada multi-ronda ni reapertura de partidos ya jugados (reapertura administrativa fuera de alcance).
- **Equipos:** corregir un partido interno recalcula el resultado del enfrentamiento (partidos `not_needed` pueden reabrirse). Si el enfrentamiento está en la llave y cambia su ganador, la corrección se propaga a la ronda inmediata con las mismas restricciones de seguridad (no BYE, enfrentamiento finalizado, sin final terminada, sin avance de más de una ronda).
- **Auditoría:** una actividad `game.result_corrected` por operación exitosa.

### BYEs

Los partidos `is_bye = true` **no** son corregibles manualmente.

**Protección transitoria (BYE posterior):** si corregir un partido de la llave cambiaría el ganador que ya avanzó por BYE a la ronda siguiente, la corrección se rechaza (422 en `dependent_game`, o `dependent_team_tie` en `team`) sin escribir nada: «No se puede corregir el resultado porque cambiaría el ganador que ya avanzó por BYE a la ronda siguiente. La llave todavía no admite propagar esa corrección.» Una corrección que conserva el ganador (solo cambia el marcador) se permite y no toca el BYE.

---

## 21. Fuera de alcance actual (no implementado)

Explicitamente **no** está implementado hoy:

- walkover formal como estado propio de partido;
- abandono puntual de un solo partido;
- reactivación de participante retirado/descalificado;
- modificación automática de bracket ya creado por baja posterior;
- eliminación/reversión de desempates manuales desde UI;
- auditoría avanzada de quién aplicó cambios de estado o desempates;
- endpoint para listar o borrar desempates manuales;
- notificaciones automáticas al organizador por empates pendientes (solo UI al consultar);
- procedimiento aprobado para limpiar asignaciones, prioridades, pausa o habilitaciones que quedan al apagar el motor;
- procedimiento aprobado para reactivar operativamente ese motor. Poner `TABLE_ALLOCATION_ENABLED=true` no lo es.

---

## 22. Filosofía del dominio

El dominio prioriza:

- claridad de reglas,
- simplicidad operativa,
- modelado explícito,
- evolución incremental.

Se evita incorporar complejidad anticipada que todavía no aporta valor al MVP.
