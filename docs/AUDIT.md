# Auditoría de operaciones críticas

Este documento describe la estrategia de auditoría explícita (Slices 2.5A–2.5C) y la consulta protegida de actividades (Slice 2.5B).

## Objetivo

Registrar **una actividad legible por acción funcional confirmada**, incluso cuando la operación cree, actualice o elimine muchos registros internamente. La auditoría cubre operaciones administrativas y deportivas que modifican el estado del torneo.

## Paquete

- **Paquete:** [`spatie/laravel-activitylog`](https://github.com/spatie/laravel-activitylog) v4.12.x
- **Compatibilidad:** PHP 8.3, Laravel 13
- **Tabla:** `activity_log` (migraciones publicadas desde el vendor)

## Estrategia: registro explícito desde Actions

Toda auditoría pasa por `App\Support\Audit\AuditLogger`, invocado **desde las Actions** al finalizar los cambios de dominio dentro de la misma transacción.

Componentes:

| Componente | Responsabilidad |
|------------|-----------------|
| `AuditAction` | Códigos estables de operación y labels |
| `AuditEntry` | DTO con action, logName, subject, context, old, new, summary, reason |
| `AuditContext` | Resuelve usuario, Keycloak ID, IP y user agent |
| `AuditContextBuilder` | Construye contexto deportivo y administrativo (torneo, competencia, jugador, etc.) |
| `AuditChangeResolver` | Resuelve `old`/`new` desde campos dirty con normalización |
| `AuditLogger` | Wrapper sobre Spatie; persiste `properties` con contrato uniforme |
| `ListAuditLogsAction` | Consulta paginada con filtros |
| `AuditLogSubjectPresenter` | Resuelve subject público con fallback histórico |

## Por qué no hay traits automáticos (`LogsActivity`)

Los modelos deportivos (`Group`, `GroupPlayer`, `Game`, `GameSet`, `Bracket`, `Registration`, `GroupManualTiebreak`) **no** usan `LogsActivity` de Spatie porque:

- Una operación funcional puede tocar decenas de filas; el trait generaría ruido (N actividades por partido, por jugador, etc.).
- El contrato de auditoría requiere metadata agregada (`summary`, contadores, old/new semánticos) que el trait no produce.
- Las validaciones fallidas no deben auditarse; los traits no distinguen intentos de éxito confirmado.

## Estructura de `properties`

Todas las actividades guardan:

```json
{
  "schema_version": 1,
  "context": {
    "tournament_id": null,
    "tournament_name": null,
    "competition_id": null,
    "competition_name": null,
    "registration_id": null,
    "player_id": null,
    "player_name": null,
    "group_id": null,
    "group_name": null,
    "bracket_id": null,
    "game_id": null
  },
  "old": {},
  "new": {},
  "summary": {},
  "reason": null,
  "actor": {
    "keycloak_id": null
  },
  "request": {
    "ip_address": null,
    "user_agent": null
  }
}
```

**No se guardan:** tokens, headers completos, claims JWT completos, modelos Eloquent serializados ni payloads gigantes.

El campo `description` de Spatie almacena el **código estable** (`AuditAction`). La API devuelve `action_label` traducido desde backend.

## Códigos de acción

| Código | Label |
|--------|-------|
| `tournament.created` | Creación de torneo |
| `tournament.updated` | Actualización de torneo |
| `tournament.closed` | Cierre de torneo |
| `tournament.published` | Publicación de torneo |
| `tournament.unpublished` | Despublicación de torneo |
| `competition.created` | Creación de competencia |
| `competition.updated` | Actualización de competencia |
| `player.created` | Creación de jugador |
| `player.updated` | Actualización de jugador |
| `player.deactivated` | Desactivación de jugador |
| `player.deleted` | Eliminación de jugador |
| `registration.created` | Inscripción de jugador |
| `registration.bulk_created` | Inscripción masiva |
| `groups.generated` | Generación de grupos |
| `group.created` | Creación de grupo |
| `group.player_assigned` | Asignación de jugador a grupo |
| `group.player_removed` | Quitar jugador de grupo |
| `group.player_moved` | Mover jugador de grupo |
| `groups.round_robin_generated` | Generación de todos contra todos |
| `groups.regenerated` | Regeneración de grupos |
| `bracket.created` | Generación de llave |
| `bracket.round_advanced` | Avance de ronda |
| `game.created` | Creación de partido |
| `game.deleted` | Eliminación de partido |
| `game.set_recorded` | Registro de set |
| `game.result_corrected` | Corrección de resultado |
| `groups.player_status_changed` | Cambio de estado de jugador |
| `groups.manual_tiebreak_applied` | Desempate manual |
| `group.playing_table_assigned` | Asignación de mesa a grupo |
| `group.playing_table_released` | Liberación de mesa de grupo |
| `group.playing_table_moved` | Traslado de grupo de mesa |
| `group.check_in_exception_granted` | Habilitación excepcional de grupo |
| `group.check_in_exception_revoked` | Revocación de habilitación excepcional |
| `tournament.playing_table_failure_reported` | Falla de mesa |
| `tournament.table_allocation_paused` | Pausa de asignación de mesas |
| `tournament.table_allocation_resumed` | Reanudación de asignación de mesas |
| `rating_system.created` | Creación de sistema de rating |
| `rating_system.updated` | Actualización de sistema de rating |
| `rating_system.activated` | Activación de sistema de rating |
| `rating_system.deactivated` | Desactivación de sistema de rating |

## Log names (módulos)

| log_name | Uso |
|----------|-----|
| `tournaments` | CRUD de torneos |
| `competitions` | CRUD de competencias |
| `players` | CRUD y baja de jugadores |
| `registrations` | Inscripciones individual y masiva |
| `groups` | Grupos y operaciones de fase de grupos |
| `bracket` | Llave eliminatoria |
| `games` | Partidos y resultados |
| `rating_systems` | Alta, edición y activación de sistemas de rating |

## Operaciones incluidas

### Administración (Slice 2.5C-1)

| Action | log_name | Subject |
|--------|----------|---------|
| `CreateTournamentAction` | `tournaments` | `Tournament` |
| `UpdateTournamentAction` | `tournaments` | `Tournament` |
| `CloseTournamentAction` | `tournaments` | `Tournament` |
| `CreateCompetitionAction` | `competitions` | `Competition` |
| `UpdateCompetitionAction` | `competitions` | `Competition` |
| `CreatePlayerAction` | `players` | `Player` |
| `UpdatePlayerAction` | `players` | `Player` |
| `DeletePlayerAction` | `players` | `Player` |
| `RegisterCompetitionEntryAction` | `registrations` | `Competition` |
| `BulkRegisterPlayersToCompetitionAction` | `registrations` | `Competition` |

`PersistRegistrationAction` persiste inscripciones sin auditar; la usa el flujo individual y el bulk.

### Deportivas (Slices 2.5A–2.5B)

| Action | log_name | Subject |
|--------|----------|---------|
| `GenerateRandomGroupsForCompetitionAction` | `groups` | `Competition` |
| `RegenerateRandomGroupsForCompetitionAction` | `groups` | `Competition` |
| `CreateGroupAction` | `groups` | `Group` |
| `AssignPlayerToGroupAction` | `groups` | `Group` |
| `RemoveEntryFromGroupAction` | `groups` | `Group` |
| `MoveCompetitionEntryBetweenGroupsAction` | `groups` | `Group` |
| `GenerateGroupRoundRobinGamesAction` | `groups` | `Group` |
| `CreateManualGameAction` | `games` | `Game` |
| `DeleteManualGameAction` | `games` | `Game` |
| `CreateBracketKnockoutAction` | `bracket` | `Competition` |
| `GenerateBracketNextRoundAction` | `bracket` | `Bracket` |
| `RecordGameSetAction` | `games` | `Game` |
| `CorrectFinishedGameResultAction` | `games` | `Game` |
| `SetGroupPlayerStatusAction` | `groups` | `Group` |
| `ApplyGroupManualTiebreakAction` | `groups` | `Group` |
| `MoveGroupPlayingTableAction` | `groups` | `Group` |
| `GrantGroupCheckInExceptionAction` | `groups` | `Group` |
| `RevokeGroupCheckInExceptionAction` | `groups` | `Group` |
| `ReconcileTournamentTableAllocationAction` | `groups` | `Group` |
| `ReportPlayingTableFailureAction` | `tournaments` | `Tournament` |
| `PauseTableAllocationAction` | `tournaments` | `Tournament` |
| `ResumeTableAllocationAction` | `tournaments` | `Tournament` |

`CreateGameAction` y `DeleteGameAction` persisten partidos **sin auditar**. `BuildGroupRoundRobinGamesAction` genera partidos round robin **sin auditar**; solo `GenerateGroupRoundRobinGamesAction` (endpoint HTTP) registra `groups.round_robin_generated`. Los invocadores automáticos de grupos usan el builder silencioso.

En `team`, `BuildGroupRoundRobinTeamTiesAction` es el builder silencioso y `GenerateGroupRoundRobinTeamTiesAction` registra `groups.round_robin_generated` (también cuando una asignación tardía completa los enfrentamientos faltantes, antes de `group.player_assigned`). Solo se audita si se creó al menos un enfrentamiento. `summary`: `schedule_type: "team_tie"`, `teams_assigned`, `team_ties_created`, `existing_team_ties_before`, `team_ties_total_after`; `new`: `team_ties_count`, `team_ties_total_after`.

### Llave (`bracket.created`)

`CreateBracketKnockoutAction` la registra dentro de la transacción, después de guardar la llave, los orígenes, los partidos o enfrentamientos y los cruces vacíos. `new`: `bracket_id`, `bracket_size`, `round` (1). `summary`:

| Campo | Significado |
|---|---|
| `qualified_players` | Clasificados efectivamente ubicados en la llave. Con cruces vacíos no equivale a `bracket_size - byes_count`. |
| `bracket_size` | Posiciones estructurales de la llave. |
| `byes_count` | BYE de la primera ronda. Un cruce vacío no es BYE. |
| `games_created` | Partidos creados en la primera ronda (incluye BYE). En `team` conserva el valor histórico: la cantidad de enfrentamientos. |
| `empty_matches_count` | Cruces vacíos (`BracketEmptyMatch`) guardados al crear la llave. 0 si no hay. |
| `match_entity`, `team_ties_created` | Solo en `team`: `"team_tie"` y la cantidad de enfrentamientos creados. |

Los cruces vacíos no generan `game.created` ni otra actividad propia.

### Avance de ronda (`bracket.round_advanced`)

`GenerateBracketNextRoundAction` la registra dentro de la transacción, después de crear los partidos, BYE y cruces vacíos de la ronda (y el partido por tercer puesto, si corresponde). `old`: `current_round`. `new`: `generated_round`. `summary`:

| Campo | Significado |
|---|---|
| `source_round`, `generated_round` | Ronda de origen y ronda generada. |
| `games_created` | Partidos creados en la ronda generada, incluidos los BYE. No cuenta los cruces vacíos ni el tercer puesto. |
| `players_advanced` | Participantes que avanzaron: 2 por partido normal y 1 por BYE. Un cruce vacío no aporta. |
| `byes_created` | BYE creados en la ronda generada. 0 si no hay. |
| `empty_matches_created` | Cruces vacíos (`BracketEmptyMatch`) creados en la ronda generada. 0 si no hay. |
| `match_entity`, `team_ties_created` | Solo en `team`: `"team_tie"` y el mismo valor que `games_created`. |
| `third_place_game_created`, `third_place_game_id`, `third_place_team_tie_id` | Solo al generar la final: si se creó el partido por tercer puesto y su id. |

En rondas sin vacantes los valores coinciden con los históricos (`byes_created` y `empty_matches_created` en 0). Los cruces vacíos no generan actividad propia.

### Asignación automática de mesas (TABLES-3)

La escribe `TableAllocationAuditor` dentro de la transacción, después del cambio. Con el motor apagado el auditor no agrega filas nuevas de estos códigos. Las filas ya guardadas permanecen.

El contrato manual usaba `group.playing_table_reserved`, `game.called` y `game.call_cancelled`. Esos códigos no están en `AuditAction`. `group.playing_table_released` se conserva, con la forma de abajo.

| Código | `logName` | Subject | `old` / `new` | `summary` |
|---|---|---|---|---|
| `group.playing_table_assigned` | `groups` | `Group` | `new`: mesa (`playing_table_id`, `playing_table_display_name`) | grupo, competencia, mesa, `queued_at`, `queue_position`, `check_in_exception`, `trigger`, `skipped_groups` |
| `group.playing_table_released` | `groups` | `Group` | `old`: mesa | grupo, mesa, `assigned_at`, `reason`, `trigger` |
| `group.playing_table_moved` | `groups` | `Group` | `old` mesa de origen, `new` mesa de destino | grupo, origen, destino, `reason`. Conserva la prioridad y `table_assigned_at` |
| `tournament.playing_table_failure_reported` | `tournaments` | `Tournament` | `old`/`new`: `active` | mesa, grupo afectado, `outcome`, destino, motivo |
| `tournament.table_allocation_paused` | `tournaments` | `Tournament` | `new`: `paused_at` | `tournament_id` |
| `tournament.table_allocation_resumed` | `tournaments` | `Tournament` | `old`: `paused_at` | `tournament_id`, `assignments_count` |
| `group.check_in_exception_granted` | `groups` | `Group` | `new`: `check_in_exception_at` | grupo, `missing_check_ins`, `disputable_games_count`, motivo |
| `group.check_in_exception_revoked` | `groups` | `Group` | `old`: `check_in_exception_at`, `check_in_exception_by` | grupo, `trigger`, `was_queued`, `remains_queued`; el motivo solo si el trigger es manual |

`game.set_recorded` y `groups.player_status_changed` no informan la mesa. La liberación de la mesa del grupo, cuando ocurre, es una actividad propia. Con el motor encendido, la regeneración de grupos registra `group.playing_table_released` por cada mesa que suelta, además de `groups.regenerated`. Con el motor apagado toma los mismos locks y no libera ni audita mesas.

### Granularidad agregada (Slice 2.5C-2)

| Operación funcional | Actividad | No genera |
|---------------------|-----------|-----------|
| Generación inicial aleatoria de grupos | `groups.generated` (1) | `group.created`, `group.player_assigned`, `groups.round_robin_generated`, `game.created` |
| Regeneración de grupos | `groups.regenerated` (1) | logs hijos por grupo/jugador/partido |
| Round robin por grupo | `groups.round_robin_generated` (1) | `game.created` por partido |
| Asignar integrante a grupo con fixture | `groups.round_robin_generated` (1, si se crearon partidos o enfrentamientos) + `group.player_assigned` (1) | `game.created` por partido |
| Quitar integrante de grupo | `group.player_removed` (1) | `game.deleted`, `groups.round_robin_generated` |
| Mover integrante entre grupos | `group.player_moved` (1) | `group.player_removed`, `group.player_assigned`, `groups.round_robin_generated`, `game.deleted` |
| Llave y avance de ronda | `bracket.created`, `bracket.round_advanced` | `game.created` |
| Creación manual de partido (HTTP) | `game.created` (1) | — |
| Eliminación manual de partido (HTTP) | `game.deleted` (1) | — |

### Sistemas de rating (R1)

| Action | log_name | Subject |
|--------|----------|---------|
| `CreateRatingSystemAction` | `rating_systems` | `RatingSystem` |
| `UpdateRatingSystemAction` | `rating_systems` | `RatingSystem` |

`UpdateRatingSystemAction` registra `rating_system.activated` o `rating_system.deactivated` cuando cambia `active`. Si el mismo cambio también modifica otros campos, el evento sigue siendo el de activación o desactivación y `summary.changed_fields` lista todos los campos dirty. Un alta inactiva solo registra `rating_system.created`. Un update sin cambios no audita.

## Consulta de auditoría (Slice 2.5B)

### Permiso requerido

- **`audit.view`** — asignado únicamente al rol `admin` (ver [AUTH.md](./AUTH.md)).
- No se usa el rol directamente en backend ni frontend; solo el permiso.

### Endpoints

| Método | Ruta | Descripción |
|--------|------|-------------|
| `GET` | `/api/v1/audit-logs` | Listado paginado |
| `GET` | `/api/v1/audit-logs/{activity}` | Detalle de una actividad |

Middleware efectivo:

```text
auth.keycloak
permission:audit.view
```

### Filtros del listado

| Parámetro | Tipo | Descripción |
|-----------|------|-------------|
| `page` | integer ≥ 1 | Página (default: 1) |
| `per_page` | integer 1–100 | Tamaño (default: 25) |
| `action` | `AuditAction` | Filtra por `description` |
| `log_name` | `tournaments`, `competitions`, `players`, `registrations`, `groups`, `bracket`, `games`, `rating_systems` | Módulo |
| `actor_id` | integer | Usuario local (`causer`) |
| `tournament_id` | integer | `properties.context.tournament_id` |
| `competition_id` | integer | `properties.context.competition_id` |
| `group_id` | integer | `properties.context.group_id` |
| `game_id` | integer | `properties.context.game_id` |
| `subject_type` | alias público | Ver tabla de aliases |
| `subject_id` | integer | ID del subject |
| `from` | date | Inicio del día (`APP_TIMEZONE`) |
| `to` | date | Fin del día (`APP_TIMEZONE`) |
| `search` | string ≤ 150 | Búsqueda limitada |

Orden estable: `created_at desc`, `id desc`.

### Aliases públicos de subject

| Alias | Modelo interno |
|-------|----------------|
| `tournament` | `App\Models\Tournament` |
| `competition` | `App\Models\Competition` |
| `player` | `App\Models\Player` |
| `group` | `App\Models\Group` |
| `bracket` | `App\Models\Bracket` |
| `game` | `App\Models\Game` |
| `rating_system` | `App\Models\RatingSystem` |
| `unknown` | Tipo no reconocido |

Las inscripciones usan **`Competition`** como subject (no existe alias `registration`).

No se exponen nombres PHP como contrato de API.

### Búsqueda limitada

La búsqueda (`search`) opera sobre:

- `description` (código de acción)
- `causer.name`
- `causer.email`
- `properties.context.tournament_name`
- `properties.context.competition_name`
- `properties.context.group_name`
- `properties.context.player_name`

**No** busca en `old`, `new`, `summary` completo ni JSON arbitrario.

### Subject eliminado

Si la entidad fue eliminada después del registro:

1. El listado/detalle tolera `subject = null`.
2. El label prioriza: modelo vivo → nombres en `properties.context`/`summary` → `"Tipo #ID"` → `"Entidad eliminada"`.
3. El campo `subject.exists` indica si el modelo sigue disponible.

### Contrato de listado

Campos expuestos:

```json
{
  "id": 25,
  "action": "groups.regenerated",
  "action_label": "Regeneración de grupos",
  "category_label": "Grupos",
  "log_name": "groups",
  "occurred_at": "2026-07-16T23:45:00-03:00",
  "actor": {
    "id": 8,
    "name": "Carlos Pérez",
    "email": "carlos@example.com",
    "keycloak_id": "..."
  },
  "subject": {
    "type": "competition",
    "id": 3,
    "label": "Primera Caballeros",
    "exists": true
  },
  "context": { "...": "..." },
  "summary": {}
}
```

**No incluye:** `old`, `new`, `reason`, IP, user agent ni `properties` completo.

### Contrato de detalle

Incluye todo lo anterior más:

```json
{
  "old": {},
  "new": {},
  "reason": null,
  "request": {
    "ip_address": "127.0.0.1",
    "user_agent": "..."
  },
  "schema_version": 1
}
```

### Ejemplo de respuesta paginada

```json
{
  "data": [],
  "links": {
    "first": "...",
    "last": "...",
    "prev": null,
    "next": null
  },
  "meta": {
    "current_page": 1,
    "per_page": 25,
    "total": 0
  }
}
```

Los intentos fallidos no deben auditarse.

### Ejemplo: `tournament.closed`

```json
{
  "old": {
    "status": "in_progress",
    "closed_at": null
  },
  "new": {
    "status": "finished",
    "closed_at": "2026-07-18T21:00:00-03:00"
  },
  "summary": {
    "tournament_id": 1,
    "tournament_name": "Apertura 2026",
    "competitions_count": 3,
    "completed_competitions": 2,
    "unused_competitions": 1,
    "games_count": 48,
    "results": [
      {
        "competition_id": 1,
        "competition_name": "Primera",
        "champion_id": 10,
        "champion_name": "Juan Pérez",
        "runner_up_id": 11,
        "runner_up_name": "Pedro Gómez"
      }
    ]
  }
}
```

`tournament.published` y `tournament.unpublished` se registran solo cuando `published_at` cambia. `logName` es `tournaments` y el sujeto es el torneo. `old`/`new` contienen `published_at`. `summary` incluye `tournament_id`, `tournament_name` y `public_id`. Repetir publicar sobre un torneo ya publicado, o despublicar uno que no lo está, no agrega otra fila. El actor queda en `properties.actor.keycloak_id`. No se guardan tokens.

### Ejemplo: `game.result_corrected`

```json
{
  "reason": "El árbitro informó que el segundo set fue cargado incorrectamente.",
  "old": {
    "status": "finished",
    "winner_id": 12,
    "winner_name": "Juan Pérez",
    "finished_at": "2026-07-17T15:00:00-03:00",
    "sets": [
      { "set_number": 1, "player1_score": 11, "player2_score": 9 },
      { "set_number": 2, "player1_score": 11, "player2_score": 7 }
    ],
    "sets_won": { "player1": 2, "player2": 0 }
  },
  "new": {
    "status": "finished",
    "winner_id": 15,
    "winner_name": "Pedro Gómez",
    "finished_at": "2026-07-17T16:00:00-03:00",
    "sets": [
      { "set_number": 1, "player1_score": 11, "player2_score": 8 },
      { "set_number": 2, "player1_score": 9, "player2_score": 11 },
      { "set_number": 3, "player1_score": 11, "player2_score": 7 }
    ],
    "sets_won": { "player1": 2, "player2": 1 }
  },
  "summary": {
    "winner_changed": true,
    "old_winner_id": 12,
    "new_winner_id": 15,
    "sets_count_before": 2,
    "sets_count_after": 3,
    "propagation": {
      "applied": true,
      "destination_game_id": 88,
      "destination_round": "Semifinal",
      "destination_bracket_round": 2,
      "destination_bracket_match": 1,
      "slot": "player1_id",
      "old_player_id": 12,
      "new_player_id": 15,
      "before": {
        "player1_id": 12,
        "player2_id": 20,
        "status": "pending"
      },
      "after": {
        "player1_id": 15,
        "player2_id": 20,
        "status": "pending"
      }
    }
  }
}
```

Si no hubo ronda siguiente generada:

```json
"propagation": { "applied": false }
```

Si el ganador no cambió pero existía destino:

```json
"propagation": { "applied": false, "reason": "winner_unchanged" }
```

## Políticas de auditoría administrativa (Slice 2.5C-1)

### Updates sin cambios (no-op)

Si un update no modifica ningún campo auditables (`getDirty()` vacío), **no se genera actividad**. La petición HTTP sigue siendo exitosa.

### Inscripción masiva agregada

`registration.bulk_created` produce **una sola actividad** por petición bulk exitosa, aunque cree decenas de filas. No se emiten `registration.created` individuales durante bulk.

Metadata de bulk:

- Siempre: `requested_count`, `created_count`, `skipped_count`
- Si `total ≤ 20`: `created_player_ids`, `skipped_player_ids`
- Si `total > 20`: `sample_created_names`, `sample_skipped_names` (máx. 5 cada una)

Un bulk idempotente (`created = 0`, `skipped = N`) **sí audita** con contadores.

### Desactivación vs eliminación de jugador

- **`active = false`** vía PATCH → `player.deactivated` (prioritario aunque haya otros cambios).
- **`DELETE /players/{id}`** → `player.deleted` (eliminación física; solo jugadores huérfanos).

### Datos sensibles excluidos

El modelo `Player` no tiene email, teléfono ni documento. La auditoría registra nombre, apodo, categoría, club y estado activo.

No se auditan: `sets_to_win` (derivado legacy en competencias), `status_summary`, timestamps.

### Subject eliminado

Tras `player.deleted`, el morph en `activity_log` conserva `subject_type`/`subject_id`; el presenter usa `properties.context.player_name` como fallback histórico.

Tras `game.deleted`, el partido ya no existe pero la actividad conserva `subject_type`/`subject_id`. El presenter prioriza nombres de jugadores en `context`/`summary` (`"Juan Pérez vs Pedro Gómez"`) antes de `"Partido #ID"`. El detalle expone `old.sets` en formato compacto.

## Operaciones excluidas (por ahora)

- Desasignación de jugadores de grupos; eliminación de grupos
- Motivo obligatorio en eliminación de partidos
- Lecturas (GET)
- Intentos fallidos (422, 401, etc.)
- Observers genéricos y auditoría automática por modelos (`LogsActivity`)
- Exportación, borrado y edición de auditorías
- Retención automática programada
- Correlación por `batch_uuid`
- Estadísticas y dashboard
- Filtro `player_id` en listado de auditoría
- `player.reactivated`; propagación automática de ganadores tras corrección

## Actor Keycloak

- **Usuario local:** `Auth::user()` (sincronizado por `AuthenticateKeycloak`).
- **Keycloak ID:** claim `sub` desde `AuthenticatedContext` (sin re-decodificar el JWT).
- **Fallback:** `User.keycloak_id` cuando no hay contexto HTTP.
- **Fuera de HTTP** (seeders, jobs, tests directos): valores `null`; el logger no falla.

## IP y user agent

Obtenidos de `request()->ip()` y `request()->userAgent()` cuando hay request activo. Fuera de HTTP: `null`.

## Transacciones

La actividad se escribe:

1. Dentro de la misma `DB::transaction` que los cambios de dominio.
2. Después de completar correctamente los cambios.
3. Inmediatamente antes del `return`.

Si la transacción hace rollback, **no** queda fila en `activity_log`. No se auditan intentos fallidos.

## Retención

- **Config:** `config/activitylog.php` → `delete_records_older_than_days` (default conservador: 3650 días vía `ACTIVITY_LOGGER_DELETE_OLDER_THAN_DAYS`).
- **Estado:** no hay job ni comando programado que ejecute limpieza automática.
- **Decisión pendiente:** definir política de retención operativa y, si aplica, schedule del comando `activitylog:clean` de Spatie.

## Configuración relevante

| Clave | Valor |
|-------|-------|
| `default_log_name` | `default` |
| `default_auth_driver` | `null` (usa guard Laravel actual) |
| `activity_model` | `Spatie\Activitylog\Models\Activity` |
| `database_connection` | conexión por defecto del proyecto |
| `table_name` | `activity_log` |

## Frontend

- Ruta: `/audit-logs`
- Permiso UI: `audit.view`
- Navegación: ítem **Auditoría** visible solo para admin
- Detalle: modal con valores old/new, motivo, IP y user agent

## Documentación relacionada

- [AUTH.md](./AUTH.md) — autenticación Keycloak y permiso `audit.view`
