import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import snapshot from './fixtures/salesLegacy.snapshot.json' with { type: 'json' }

test('preserves the existing Sales-tab monthly KPI snapshot', async () => {
  const source = (await readFile(new URL('../src/tabs/SalesTab.jsx', import.meta.url), 'utf8')).replaceAll(',', '')
  const expectedValues = [...snapshot.overallMonthlyGMV, ...snapshot.groundnutMonthlyGMV, ...snapshot.adsSpend].filter(value => value !== 0)
  for (const value of expectedValues) assert.ok(source.includes(String(value)), `Legacy Sales value ${value} should remain present`)
})
