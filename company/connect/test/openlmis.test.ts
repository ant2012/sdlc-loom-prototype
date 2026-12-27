import assert from 'node:assert/strict'
import { test } from 'node:test'
import { askedAndApproved, orderedAndSent } from '../src/clinics.ts'

const orderable = (id: string) => ({ id, productCode: id, fullProductName: id.toUpperCase() })
const l = (id: string, more: object) => ({ orderable: orderable(id), requestedQuantity: null, calculatedOrderQuantityIsa: null, calculatedOrderQuantity: null, approvedQuantity: null, skipped: false, remarks: null, ...more })

test('what the clinic asked for is its own quantity, or else the one worked out for it', () => {
  const lines = askedAndApproved([
    l('own', { requestedQuantity: 50, calculatedOrderQuantity: 40, approvedQuantity: 30, remarks: 'few' }),
    l('worked-out', { calculatedOrderQuantity: 40, approvedQuantity: 30 }),
    l('moved', { requestedQuantity: 50, approvedQuantity: 0, skipped: true }),   // To a request of its own for a partner.
    l('no-column', { requestedQuantity: 50 }),
  ])
  assert.deepEqual(lines.map((x) => [x.code, x.asked, x.approved, x.remark]), [['own', 50, 30, 'few'], ['worked-out', 40, 30, undefined]])
})

test('all brands of a product count together', () => {
  const lines = orderedAndSent(
    [{ orderable: orderable('box'), orderedQuantity: 30 }, { orderable: orderable('syringe'), orderedQuantity: 5 }],
    [{ orderable: { id: 'brand-a' }, quantityShipped: 10 }, { orderable: { id: 'brand-a' }, quantityShipped: 5 }, { orderable: { id: 'brand-b' }, quantityShipped: 10 }, { orderable: { id: 'box' }, quantityShipped: 5 }],
    { box: { canFulfillForMe: ['brand-a', 'brand-b'] } },
  )
  assert.deepEqual(lines.map((x) => [x.code, x.ordered, x.sent]), [['box', 30, 30], ['syringe', 5, 0]])
})
