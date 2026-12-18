import test from 'node:test'
import assert from 'node:assert/strict'
import {
  SWIGGY_TAG_ALL,
  SWIGGY_TAG_SUPREME,
  SWIGGY_TAG_BAU,
  SWIGGY_TAG_MIXED,
  isSwiggyPlatform,
  isSupremeHarvestProduct,
  getLineProductTag,
  getPOProductTag,
  matchesSwiggyProductTag,
} from '../src/lib/dispatchBrandTag.js'

test('isSwiggyPlatform matches Swiggy and Instamart platform labels only', () => {
  assert.equal(isSwiggyPlatform('Swiggy'), true)
  assert.equal(isSwiggyPlatform('Swiggy Instamart'), true)
  assert.equal(isSwiggyPlatform('Swiggy OutSide TN'), true)
  assert.equal(isSwiggyPlatform('Amazon'), false)
  assert.equal(isSwiggyPlatform('Blinkit'), false)
  assert.equal(isSwiggyPlatform(''), false)
})

test('isSupremeHarvestProduct detects Supreme Harvest SKUs case-insensitively', () => {
  assert.equal(isSupremeHarvestProduct('SUPREME HARVEST Cold Pressed Groundnut Oil 500.00 ml'), true)
  assert.equal(isSupremeHarvestProduct('Supreme Harvest Kachi Ghani Mustard Oil 1 ltr'), true)
  assert.equal(isSupremeHarvestProduct("GEM'S GOLD Cold Pressed Groundnut Oil 1L"), false)
  assert.equal(isSupremeHarvestProduct('N.T.H Gingelly Oil 500ml'), false)
})

test('getLineProductTag tags Swiggy Supreme Harvest vs BAU and leaves other platforms blank', () => {
  assert.equal(
    getLineProductTag({ Platform: 'Swiggy', Product: 'SUPREME HARVEST Cold Pressed Sesame Oil 1L' }),
    SWIGGY_TAG_SUPREME,
  )
  assert.equal(
    getLineProductTag({ Platform: 'Swiggy', Product: "GEM'S GOLD Groundnut Oil 1L" }),
    SWIGGY_TAG_BAU,
  )
  assert.equal(
    getLineProductTag({ Platform: 'Amazon', Product: 'SUPREME HARVEST Cold Pressed Sesame Oil 1L' }),
    '',
  )
})

test('getPOProductTag handles pure Supreme Harvest, pure BAU, mixed Swiggy POs, and non-Swiggy POs', () => {
  assert.equal(
    getPOProductTag([
      { Product: 'SUPREME HARVEST Groundnut Oil 1L' },
      { Product: 'Supreme Harvest Mustard Oil 1L' },
    ], 'Swiggy'),
    SWIGGY_TAG_SUPREME,
  )
  assert.equal(
    getPOProductTag([
      { Product: "GEM'S GOLD Groundnut Oil 1L" },
      { Product: "GEM'S GOLD Sunflower Oil 1L" },
    ], 'Swiggy Instamart'),
    SWIGGY_TAG_BAU,
  )
  assert.equal(
    getPOProductTag([
      { Product: 'SUPREME HARVEST Groundnut Oil 1L' },
      { Product: "GEM'S GOLD Groundnut Oil 1L" },
    ], 'Swiggy'),
    SWIGGY_TAG_MIXED,
  )
  assert.equal(
    getPOProductTag([{ Product: "GEM'S GOLD Groundnut Oil 1L" }], 'Blinkit'),
    '',
  )
})

test('matchesSwiggyProductTag filters Swiggy Supreme Harvest and BAU rows cleanly', () => {
  const supremeRow = { Platform: 'Swiggy', Product: 'Supreme Harvest Cold Pressed Groundnut Oil 1L' }
  const bauRow = { Platform: 'Swiggy', Product: "GEM'S GOLD Groundnut Oil 1L" }
  const amazonRow = { Platform: 'Amazon', Product: 'Supreme Harvest Cold Pressed Groundnut Oil 1L' }

  assert.equal(matchesSwiggyProductTag(supremeRow, SWIGGY_TAG_ALL), true)
  assert.equal(matchesSwiggyProductTag(supremeRow, SWIGGY_TAG_SUPREME), true)
  assert.equal(matchesSwiggyProductTag(supremeRow, SWIGGY_TAG_BAU), false)

  assert.equal(matchesSwiggyProductTag(bauRow, SWIGGY_TAG_SUPREME), false)
  assert.equal(matchesSwiggyProductTag(bauRow, SWIGGY_TAG_BAU), true)

  assert.equal(matchesSwiggyProductTag(amazonRow, SWIGGY_TAG_SUPREME), false)
  assert.equal(matchesSwiggyProductTag(amazonRow, SWIGGY_TAG_BAU), false)
})
