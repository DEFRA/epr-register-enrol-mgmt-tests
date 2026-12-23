import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import query from '../page-objects/query.page.js'
import { resumeOrsFromQuery } from '../support/query-resubmission.js'
import { dulyMake } from '../support/standard-lifecycle-journey.js'
import {
  UPDATE_ORS_TYPE_ID,
  submitOrsUpdateRequest
} from '../support/update-overseas-site-api.js'

const NO_VALUE = '-'

// As an approved ORS imported from Re/Ex without them holds: no Basel codes
// and an empty list of recycling operations.
const HELD_NONE = { code1: undefined, operationCodes: [] }

// The conditions of export every update site holds (`conditionsOfExport:
// true` in support/update-overseas-site-api.js), as the summary shows it.
const HELD_CONDITIONS_OF_EXPORT = 'Yes'

/**
 * RA-935. An approved ORS imported from Re/Ex may hold no Basel codes or
 * recycling operations; the operator can now add them when updating the ORS,
 * or when answering a query on the update. An operator request of two ORS
 * updates, posted straight to management-be as the operator backend sends it
 * (see support/update-overseas-site-api.js):
 *
 *   added    the first update adds Basel codes and recycling operations to
 *            an ORS that held none: the operator backend sends them only in
 *            `proposed` (code1..code3, operationCodes), never in `previous`.
 *            The Application summary marks both rows changed, blank to the
 *            added value; conditions of export, which the ORS holds, stays
 *            unmarked.
 *   query    the second update leaves the ORS's missing Basel codes alone;
 *            the caseworker queries it and the operator's response adds them
 *            (the operator backend's call to management-be's update-ORS
 *            resume-from-query route). The operator response shows them as
 *            "Basel/OECD codes", blank to the added codes.
 */
describe('RA-935 Basel codes and recycling operations an approved ORS update adds', () => {
  let added
  let queried

  before(async () => {
    const request = await submitOrsUpdateRequest({
      organisationNamePrefix: 'RA935 Added Answers Ltd',
      addCount: 0,
      updateCount: 2,
      overrides: [
        {
          held: HELD_NONE,
          proposed: {
            code1: 'B1010',
            code2: 'B1020',
            operationCodes: ['R3', 'R4']
          }
        },
        { held: HELD_NONE }
      ]
    })
    ;[added, queried] = request.updates
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  describe('an update that adds them', () => {
    before(async () => {
      await workItems.openWorkItem(added.workItem.id)
    })

    it('marks the Basel codes changed, from blank to the codes added', async () => {
      expect(await detail.updateOrsRow('basel-codes')).toEqual({
        changed: 'true',
        current: NO_VALUE,
        requested: 'B1010, B1020',
        tagged: true
      })
    })

    it('marks the recycling operations changed, from blank to the operations added', async () => {
      expect(await detail.updateOrsRow('recycling-operation')).toEqual({
        changed: 'true',
        current: NO_VALUE,
        requested: 'R3, R4',
        tagged: true
      })
    })

    it('leaves the conditions of export the ORS holds unmarked', async () => {
      expect(await detail.updateOrsRow('conditions-of-export')).toEqual({
        changed: 'false',
        current: HELD_CONDITIONS_OF_EXPORT,
        requested: HELD_CONDITIONS_OF_EXPORT,
        tagged: false
      })
    })
  })

  describe('a query response that adds them', () => {
    it('shows the Basel codes unmarked and blank before the query', async () => {
      await workItems.openWorkItem(queried.workItem.id)
      expect(await detail.updateOrsRow('basel-codes')).toEqual({
        changed: 'false',
        current: NO_VALUE,
        requested: NO_VALUE,
        tagged: false
      })
    })

    it('queries the update with a reason only', async () => {
      const id = queried.workItem.id
      await dulyMake(id, { paymentDate: false })
      await query.gotoFor(id)
      await query.fillReason('Please add the Basel codes.')
      await query.submit()
      await query.waitForDetailUrl(id)
      await detail.assertState('Queried')
    })

    it('shows the Basel codes the operator adds in the operator response', async () => {
      const id = queried.workItem.id
      await resumeOrsFromQuery(id, {
        typeId: UPDATE_ORS_TYPE_ID,
        site: { baselCodes: 'B1010,B1020' }
      })
      await workItems.openWorkItem(id)

      expect(await detail.hasOperatorResponse()).toBe(true)
      expect(await detail.operatorResponseLabel('baselCodes')).toBe(
        'Basel/OECD codes'
      )
      expect(await detail.operatorResponseChange('baselCodes')).toEqual({
        oldValue: NO_VALUE,
        newValue: 'B1010, B1020'
      })
    })
  })
})
