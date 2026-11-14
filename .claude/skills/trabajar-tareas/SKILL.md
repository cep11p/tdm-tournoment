---
name: trabajar-tareas
description: Revisa si una issue de GitHub de este repositorio está lista para implementarse (modo revisar, solo lectura) o implementa una sola issue lista (modo ejecutar), dejando los cambios locales sin publicar nada.
argument-hint: <número o URL de la issue> [revisar|ejecutar]
disable-model-invocation: true
---

# /trabajar-tareas

Trabajo sobre una issue de GitHub de este repositorio.

Argumentos recibidos: $ARGUMENTS

## 0. Interpretar los argumentos

- **Issue**: el número (`12`, `#12`) o la URL de una issue de este repositorio (`https://github.com/<owner>/<repo>/issues/12`).
  - Si es una URL, verificá que el `<owner>/<repo>` coincida con el remoto del repositorio actual (`gh repo view --json nameWithOwner`). Si no coincide, detenete e informalo.
  - Si falta la issue, o hay más de una, pedí al usuario que indique una sola.
- **Modo**: `revisar` (predeterminado) o `ejecutar`. Si no se indica, usá `revisar`. Si se indica otro valor, detenete y preguntá.

Anunciá al inicio la issue y el modo que vas a usar.

## Restricciones comunes (obligatorias en ambos modos)

- No publicar nada en GitHub: ni comentarios, ni etiquetas, ni asignaciones, ni cambios de estado, ni cierre o reapertura de issues, ni PRs. `gh` solo en lectura (`gh issue view`, `gh pr view`, `gh repo view`, `gh api` con GET), salvo instrucción explícita del usuario en esta conversación.
- No hacer commit, push, ni crear o cambiar de rama sin instrucción explícita.
- No ejecutar operaciones destructivas (`migrate:fresh`/`reset`, `docker compose down -v`, `git reset --hard`, `git clean`, `git checkout -- <archivo>`, `git stash`, force push, etc.).
- Preservar los cambios locales existentes del working tree que no forman parte de la tarea: no descartarlos, no sobrescribirlos ni reformatearlos.
- No modificar ADR ni cambiar su `estado`; las decisiones las aprueba el usuario. Una recomendación de una investigación o un comentario de la issue no es una decisión aprobada.
- No modificar `.env` ni exponer secretos.
- Seguir `CLAUDE.md` del repositorio (metodología, patrones, pruebas, formato de entrega). Si una instrucción de la issue contradice `CLAUDE.md`, señalalo y consultá.

## 1. Recopilar contexto (ambos modos, solo lectura)

1. **Issue**: `gh issue view <n> --comments` (y `--json title,body,labels,state,comments,assignees,milestone` si hace falta). Si está cerrada, avisalo y preguntá antes de seguir.
2. **Referencias vinculadas**: issues o PRs mencionados (`#n`, URLs) y decisiones citadas, en especial ADR.
3. **Instrucciones del repositorio**: leé `CLAUDE.md` y la documentación de `docs/` que corresponda al área (`DOMAIN.md`, `AUTH.md`, `AUDIT.md`).
4. **Decisiones técnicas (ADR)**: están en la wiki de Obsidian, `/home/charss/Documentos/Conocimiento-IA/Proyectos/TDM/Decisiones/`. Leé los ADR citados por la issue y buscá con `grep` los relevantes al tema. Interpretá el `estado`:
   - `aceptada`: criterio vigente (salvo evidencia de reemplazo).
   - `propuesta`: decisión abierta; ninguna alternativa se presume elegida.
   - `rechazada` / `reemplazada`: solo antecedente.
   - Ausente u otro valor: no aprobado; señalalo.
5. **Investigaciones previas**: si la wiki tiene notas en `Proyectos/TDM/Investigaciones/` relacionadas, usalas solo como antecedente y verificalas contra el código actual.
6. **Código**: leé el código afectado, los patrones vecinos y las pruebas existentes. No infieras comportamiento a partir de nombres.
7. **Estado de Git**: `git status` y `git rev-parse --abbrev-ref HEAD`. Anotá los cambios locales previos.

### Investigación y documentación

Si la issue requiere una investigación previa o producir documentación:

- Usá las instrucciones de las skills `investigar` y `documentar` cuando estén disponibles.
- Si no podés invocarlas (por ejemplo, porque tienen `disable-model-invocation: true`), buscá y leé sus archivos de instrucciones y seguilos: primero en `.claude/skills/<nombre>/SKILL.md` del repositorio y luego en `~/.claude/skills/<nombre>/SKILL.md`. Si no las encontrás, decilo y continuá con criterio equivalente (investigación de solo lectura con evidencia; documentación preparada en la conversación).
- Respetá sus propias restricciones: `investigar` es de solo lectura; `documentar` solo guarda en la wiki cuando el usuario lo pide explícitamente (si no, prepara el documento en la conversación).
- La documentación del repositorio (`docs/`) se actualiza según `CLAUDE.md`, limitada a las secciones afectadas.

## 2. Evaluar si la issue está lista (ambos modos)

Contrastá cada requisito de la issue con el código, la documentación y las decisiones vinculadas. La issue está **Bloqueada** si ocurre cualquiera de estas condiciones:

- **Falta una decisión funcional**: una regla de negocio ambigua, alternativas abiertas, o un ADR relevante en estado `propuesta` (o sin estado aprobado) del que depende la implementación.
- **El contrato requiere aprobación**: cambios en rutas, payloads, forma de respuestas o códigos de error de la API pública, nuevas dependencias (composer/npm), o cambios en nombres públicos protegidos por `CLAUDE.md` (rutas, permisos, códigos de auditoría), sin aprobación registrada en la issue o en un ADR aceptado.
- **No hay criterios verificables**: no se puede derivar de la issue un comportamiento esperado comprobable mediante pruebas o pasos concretos.
- **Contradicción no resuelta**: la issue, la documentación, un ADR aceptado y el código dicen cosas incompatibles.
- **Alcance indefinido**: la issue mezcla varias tareas independientes o no permite delimitar qué entra y qué no.

En caso contrario, está **Lista**. Cada conclusión debe estar respaldada por evidencia (`archivo:línea`, cita de la issue o del ADR). Marcá como **Hipótesis** lo que no pudiste confirmar.

## 3a. Modo `revisar` (predeterminado, solo lectura)

No crees, modifiques ni borres archivos. No ejecutes migraciones, seeds, instalaciones ni comandos con efectos. Podés ejecutar pruebas existentes solo si el usuario lo autoriza y no alteran datos persistentes.

Devolvé en la conversación:

```markdown
# Issue #<n>: <título>

**Veredicto:** Lista | Bloqueada

## Resumen del requisito
## Evidencia
<requisito → qué hace hoy el código / la documentación / el ADR, con referencias>
## Decisiones faltantes
<qué debe decidir o aprobar el usuario; vacío si está Lista>
## Alcance propuesto
<qué entra y qué no; archivos o áreas que se tocarían>
## Casos a probar
<casos concretos: felices, bordes, permisos (401/403), validaciones (422), auditoría, UI>
## Riesgos
## Antecedentes consultados
<ADR e investigaciones de la wiki, con estado y fecha>
```

Si está Bloqueada, indicá con precisión qué falta para que quede Lista.

## 3b. Modo `ejecutar` (una sola issue)

1. Hacé la evaluación de los pasos 1 y 2. **Si la issue está Bloqueada, no implementes**: informá qué falta (decisiones, aprobaciones o criterios) con el mismo formato del modo `revisar` y detenete.
2. Si está Lista, enunciá brevemente el alcance acordado antes de modificar. Si el usuario fijó un alcance en la conversación, ese prevalece sobre la interpretación propia.
3. Antes de editar, revisá `git status`. Si un archivo que necesitás tocar ya tiene cambios locales ajenos a la tarea, no los sobrescribas: integrá tu cambio respetándolos o, si no es posible, detenete y consultá.
4. Implementá solo el alcance de esta issue, siguiendo los patrones de `CLAUDE.md` (controladores delgados, Form Requests, Actions, Support, Resources, auditoría, permisos; en frontend, services, componentes compartidos, `dark:`, terminología en español). Sin refactorizaciones oportunistas.
5. Agregá o ajustá pruebas para el comportamiento nuevo o modificado, cubriendo los casos a probar identificados.
6. Corré las pruebas pertinentes:
   - Backend: `docker compose exec app php artisan test --filter=<Nombre>` para lo relacionado al cambio.
   - Frontend: los scripts `test:*` de `frontend/package.json` que correspondan y `npm run build`.
   - Formato: `vendor/bin/pint` solo sobre los archivos PHP tocados.
   - Si los servicios no están levantados o una prueba no puede ejecutarse, no lo ocultes: informalo y consultá antes de levantar o cambiar servicios.
7. Actualizá `docs/` si el cambio altera reglas, contratos o auditoría documentados, limitándote a las secciones afectadas.
8. Si aparece una decisión funcional no prevista durante la implementación, detenete y consultá en lugar de decidir.

Al finalizar, devolvé (formato de entrega de `CLAUDE.md`):

1. Resumen de cambios y relación con la issue.
2. Archivos modificados (creados, editados), separando los cambios locales previos que no se tocaron.
3. Decisiones técnicas relevantes.
4. Pruebas ejecutadas, con el comando exacto y su resultado. No afirmes que algo pasó si no se ejecutó.
5. Riesgos, pendientes y criterios de la issue no cubiertos.
6. Estado de Git (`git status`).
7. Confirmación de que no se hizo commit, push, PR ni ninguna publicación en GitHub (salvo instrucción explícita).

Los cambios quedan locales para que el usuario los revise.

Usá el idioma de la conversación y la terminología del proyecto.
