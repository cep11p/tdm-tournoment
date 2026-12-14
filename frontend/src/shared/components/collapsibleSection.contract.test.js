import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = dirname(fileURLToPath(import.meta.url))
const source = readFileSync(join(dir, 'CollapsibleSection.vue'), 'utf8')
const checkInSource = readFileSync(
  join(dir, '../../competitions/components/CompetitionCheckInSection.vue'),
  'utf8',
)

describe('CollapsibleSection', () => {
  it('expone aria-expanded, aria-controls y foco visible', () => {
    assert.match(source, /:aria-expanded="expanded \? 'true' : 'false'"/)
    assert.match(source, /:aria-controls="panelId"/)
    assert.match(source, /:id="panelId"/)
    assert.match(source, /focus-visible:ring-2/)
  })

  it('usa encabezado, botón nativo y panel asociado', () => {
    assert.match(source, /<h2[\s\S]*<button/)
    assert.match(source, /type="button"/)
    assert.match(source, /:id="`\$\{panelId\}-toggle`"/)
    assert.match(source, /role="region"/)
    assert.doesNotMatch(source, /<button[\s\S]*<button/)
  })

  it('conserva el contenido con v-show para no perder filtros ni formularios', () => {
    assert.match(source, /v-show="expanded"/)
    assert.match(checkInSource, /v-model="searchQuery"/)
    assert.match(checkInSource, /filter = option.id/)
  })

  it('aísla las acciones de cabecera del plegado', () => {
    assert.match(source, /@click\.stop/)
    assert.match(source, /<slot name="actions" \/>/)
  })
})
