import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { selectPlaywrightArgs } from './selection.js'

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

test('acepta archivos, carpetas y grep de la suite aislada', () => {
  assert.deepEqual(
    selectPlaywrightArgs(
      [
        'e2e-isolated/smoke/initial-demo.spec.js',
        'e2e-isolated/smoke/create-tournament.spec.js:24',
        'e2e-isolated/smoke',
        '--grep',
        'demo',
        '--grep-invert=humo',
        '-g',
        'torneo',
      ],
      frontendDir,
    ),
    [
      'e2e-isolated/smoke/initial-demo.spec.js',
      'e2e-isolated/smoke/create-tournament.spec.js:24',
      'e2e-isolated/smoke',
      '--grep',
      'demo',
      '--grep-invert=humo',
      '-g',
      'torneo',
    ],
  )
})

test('rechaza config, workers y rutas fuera de la suite', () => {
  for (const arg of [
    '--config',
    '--config=playwright.config.js',
    '-c',
    '--workers',
    '--workers=4',
    '-j',
    '-j=2',
    '--shard=1/2',
    '--project=chromium',
    '--repeat-each=2',
    '--headed',
    'e2e/auth-route.spec.js',
    '../backend/tests/ExampleTest.php',
    '/tmp/otro.spec.js',
    'e2e-isolated/support/reset.js',
    'e2e-isolated/support',
    'e2e-isolated/smoke/../../e2e/auth-route.spec.js',
  ]) {
    assert.throws(() => selectPlaywrightArgs([arg], frontendDir), /suite aislada|fuera de la suite|support/)
  }
})

test('un grep sin patrón se rechaza', () => {
  assert.throws(() => selectPlaywrightArgs(['--grep'], frontendDir), /patrón/)
  assert.throws(() => selectPlaywrightArgs(['--grep='], frontendDir), /patrón/)
})

test('el wrapper fija el config y filtra antes de tomar el lock', () => {
  const source = readFileSync(new URL('../run.mjs', import.meta.url), 'utf8')
  const main = source.slice(source.indexOf('async function main'))

  assert.ok(main.indexOf('selectPlaywrightArgs') !== -1)
  assert.ok(main.indexOf('selectPlaywrightArgs') < main.indexOf('claimExclusiveRun'))
  assert.match(source, /'--config', 'playwright\.isolated\.config\.js', \.\.\.playwrightArgs/)
})

test('la fixture pide el reset y el humo conserva el suyo', () => {
  const fixture = readFileSync(new URL('./fixture.js', import.meta.url), 'utf8')
  const smoke = readFileSync(new URL('../smoke/create-tournament.spec.js', import.meta.url), 'utf8')

  assert.match(fixture, /prepareScenario\(\)/)
  assert.match(fixture, /auto:\s*true/)
  assert.match(smoke, /await resetDatabase\(\)/)
})
