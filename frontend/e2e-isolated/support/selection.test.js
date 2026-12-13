import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { assertGraphicalSession, selectPlaywrightArgs } from './selection.js'

const frontendDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

function selected(argv) {
  return selectPlaywrightArgs(argv, frontendDir)
}

test('acepta archivos, carpetas y grep de la suite aislada', () => {
  assert.deepEqual(
    selected([
      'e2e-isolated/smoke/initial-demo.spec.js',
      'e2e-isolated/smoke/create-tournament.spec.js:24',
      'e2e-isolated/smoke',
      '--grep',
      'demo',
      '--grep-invert=humo',
      '-g',
      'torneo',
    ]),
    {
      playwrightArgs: [
        'e2e-isolated/smoke/initial-demo.spec.js',
        'e2e-isolated/smoke/create-tournament.spec.js:24',
        'e2e-isolated/smoke',
        '--grep',
        'demo',
        '--grep-invert=humo',
        '-g',
        'torneo',
      ],
      headed: false,
      slowMo: 0,
    },
  )
})

test('acepta headed y slow-mo dentro del rango', () => {
  assert.deepEqual(selected(['--headed']), {
    playwrightArgs: [],
    headed: true,
    slowMo: 0,
  })
  assert.deepEqual(selected(['--headed', '--slow-mo=300']), {
    playwrightArgs: [],
    headed: true,
    slowMo: 300,
  })
  assert.deepEqual(
    selected([
      'e2e-isolated/scenarios/s1-singles-groups-knockout.spec.js',
      '--headed',
      '--slow-mo',
      '300',
    ]),
    {
      playwrightArgs: ['e2e-isolated/scenarios/s1-singles-groups-knockout.spec.js'],
      headed: true,
      slowMo: 300,
    },
  )
  assert.deepEqual(selected(['--slow-mo=1000', '--headed']), {
    playwrightArgs: [],
    headed: true,
    slowMo: 1000,
  })
  assert.deepEqual(selected(['--headed', '--slow-mo=1']), {
    playwrightArgs: [],
    headed: true,
    slowMo: 1,
  })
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
    '--ui',
    '--debug',
    '--trace',
    '--trace=on',
    '--reporter',
    '--reporter=html',
    '--reporter=json',
    '--add-reporter',
    '--add-reporter=html',
    '--output',
    '--output=/tmp/tdm-e2e-artifacts',
    '--ui-host',
    '--ui-port=0',
    '--timeout=0',
    '--global-timeout=0',
    '--headed=true',
    '--headless',
    'e2e/auth-route.spec.js',
    '../backend/tests/ExampleTest.php',
    '/tmp/otro.spec.js',
    'e2e-isolated/support/reset.js',
    'e2e-isolated/support',
    'e2e-isolated/smoke/../../e2e/auth-route.spec.js',
  ]) {
    assert.throws(() => selected([arg]), /suite aislada|fuera de la suite|support/)
  }
})

test('rechaza slow-mo sin headed, duplicados y valores inválidos', () => {
  assert.throws(() => selected(['--slow-mo=300']), /--headed/)
  assert.throws(() => selected(['--slow-mo', '300']), /--headed/)
  assert.throws(() => selected(['--headed', '--headed']), /duplicado/)
  assert.throws(() => selected(['--headed', '--slow-mo=300', '--slow-mo=100']), /duplicado/)
  assert.throws(() => selected(['--headed', '--slow-mo']), /Falta el valor/)
  assert.throws(() => selected(['--headed', '--slow-mo=']), /Falta el valor/)
  assert.throws(() => selected(['--headed', '--slow-mo=0']), /entero entre 1 y 1000/)
  assert.throws(() => selected(['--headed', '--slow-mo=1001']), /entero entre 1 y 1000/)
  assert.throws(() => selected(['--headed', '--slow-mo=30.5']), /entero entre 1 y 1000/)
  assert.throws(() => selected(['--headed', '--slow-mo=-1']), /Falta el valor|entero entre 1 y 1000/)
  assert.throws(() => selected(['--headed', '--slow-mo=abc']), /entero entre 1 y 1000/)
  assert.throws(() => selected(['--headed', '--slow-mo=01']), /entero entre 1 y 1000/)
})

test('un grep sin patrón se rechaza', () => {
  assert.throws(() => selected(['--grep']), /patrón/)
  assert.throws(() => selected(['--grep=']), /patrón/)
})

test('headed exige sesión gráfica', () => {
  assert.doesNotThrow(() => assertGraphicalSession(false, {}))
  assert.doesNotThrow(() => assertGraphicalSession(true, { DISPLAY: ':0' }))
  assert.doesNotThrow(() => assertGraphicalSession(true, { WAYLAND_DISPLAY: 'wayland-0' }))
  assert.throws(() => assertGraphicalSession(true, {}), /sesión gráfica/)
  assert.throws(() => assertGraphicalSession(true, { DISPLAY: '  ', WAYLAND_DISPLAY: '' }), /sesión gráfica/)
})

test('el wrapper fija el config y filtra antes de tomar el lock', () => {
  const source = readFileSync(new URL('../run.mjs', import.meta.url), 'utf8')
  const main = source.slice(source.indexOf('async function main'))

  assert.ok(main.indexOf('selectPlaywrightArgs') !== -1)
  assert.ok(main.indexOf('selectPlaywrightArgs') < main.indexOf('claimExclusiveRun'))
  assert.ok(main.indexOf('assertGraphicalSession') !== -1)
  assert.ok(main.indexOf('assertGraphicalSession') < main.indexOf('claimExclusiveRun'))
  assert.match(source, /'--config', 'playwright\.isolated\.config\.js', \.\.\.playwrightArgs/)
  assert.match(source, /delete childEnv\.PWDEBUG/)
  assert.match(source, /delete childEnv\.PW_TEST_REPORTER/)
  assert.match(source, /delete childEnv\.PLAYWRIGHT_HTML_REPORT/)
  assert.match(source, /E2E_SLOW_MO:/)
})

test('la fixture pide el reset y el humo conserva el suyo', () => {
  const fixture = readFileSync(new URL('./fixture.js', import.meta.url), 'utf8')
  const smoke = readFileSync(new URL('../smoke/create-tournament.spec.js', import.meta.url), 'utf8')
  const config = readFileSync(new URL('../../playwright.isolated.config.js', import.meta.url), 'utf8')

  assert.match(fixture, /prepareScenario\(\)/)
  assert.match(fixture, /auto:\s*true/)
  assert.match(smoke, /await resetDatabase\(\)/)
  assert.match(config, /isolatedTimeouts/)
  assert.match(config, /readSlowMo/)
  assert.match(config, /reporter:\s*\[\['list'\]\]/)
  assert.match(config, /screenshot:\s*'off'/)
  assert.match(config, /trace:\s*'off'/)
  assert.match(config, /video:\s*'off'/)
  assert.doesNotMatch(config, /html/)
})

test('los escenarios no calculan el timeout del modo visual', () => {
  for (const file of [
    '../scenarios/s1-singles-groups-knockout.spec.js',
    '../smoke/create-tournament.spec.js',
    '../smoke/initial-demo.spec.js',
  ]) {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8')
    assert.doesNotMatch(source, /test\.setTimeout/)
    assert.doesNotMatch(source, /slowMo|slow-mo|E2E_SLOW_MO/)
  }
})
