import { expect } from './fixture.js'
import {
  fillSets,
  SPLIT_DECIDER,
  SPLIT_OPENING,
  STRAIGHT_SETS,
} from './recordSet.js'

export async function openFirstGroupResult(page) {
  await page.locator('details[open]').getByRole('button', { name: 'Cargar resultado' }).first().click()
}

export async function openBracketResult(article) {
  await article.locator('..').getByRole('button', { name: 'Cargar resultado' }).click()
}

export async function openScopedResult(scope) {
  await scope.getByRole('button', { name: 'Cargar resultado' }).click()
}

export async function saveStraightSets(dialog, winner) {
  await fillSets(dialog, STRAIGHT_SETS.map((set) => ({ ...set, winner })))
  await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
}

export async function saveSplitOpening(dialog, winner) {
  await fillSets(dialog, SPLIT_OPENING.map((set) => ({ ...set, winner })))
  await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
}

export async function saveSplitDecider(dialog, winner) {
  await fillSets(dialog, SPLIT_DECIDER.map((set) => ({ ...set, winner })), { fromSet: 3 })
  await dialog.getByRole('button', { name: 'Guardar resultado' }).click()
}

export async function closeRecordedGroupResult(dialog) {
  await dialog.getByRole('button', { name: 'Cancelar' }).click()
  await expect(dialog).toBeHidden()
}

export async function closeRecordedBracketResult(dialog) {
  await expect(dialog.getByText('Resultado registrado correctamente.')).toBeVisible()

  if (await dialog.isVisible()) {
    await dialog.getByRole('button', { name: 'Cancelar' }).click()
    await expect(dialog).toBeHidden()
  }
}
