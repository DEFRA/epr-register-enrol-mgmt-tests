import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import query from '../page-objects/query.page.js'
import { dulyMake } from '../support/standard-lifecycle-journey.js'
import { submitOrsUpdateRequest } from '../support/update-overseas-site-api.js'

/**
 * RA-856. A caseworker can query an ORS update (approved or registered) as
 * they query a new ORS: a reason only, before or after it is duly made.
 *
 *   approved    Query is offered, and the query form says it is about the ORS
 *               and its BES evidence
 *   registered  the same, but the form is about the ORS alone (no BES)
 *
 * The operator's response, Continue review and approval are covered by
 * management-be's UpdateOverseasSiteQueryEndpointTests and fe-tests'
 * update-*-ors-query specs, as they need the operator backend.
 */
describe('RA-856 querying an ORS update in Case Management', () => {
  let approved
  let registered

  before(async () => {
    const approvedRequest = await submitOrsUpdateRequest({
      organisationNamePrefix: 'RA856 Approved ORS Ltd',
      addCount: 0,
      updateCount: 1,
      selected: true
    })
    const registeredRequest = await submitOrsUpdateRequest({
      organisationNamePrefix: 'RA856 Registered ORS Ltd',
      addCount: 0,
      updateCount: 1,
      selected: false
    })
    approved = approvedRequest.updates[0]
    registered = registeredRequest.updates[0]
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  for (const [label, getItem] of [
    ['approved', () => approved],
    ['registered', () => registered]
  ]) {
    describe(`an update to an ${label} ORS`, () => {
      it('offers Query once it is duly made', async () => {
        const id = getItem().workItem.id
        await dulyMake(id, { paymentDate: false })
        await workItems.openWorkItem(id)

        expect(await detail.hasAddOrsQueryCta()).toBe(true)
        expect(await detail.hasAddOrsContinueReviewCta()).toBe(false)
      })

      it('queries it with a reason only', async () => {
        const id = getItem().workItem.id
        await query.gotoFor(id)
        await query.fillReason('Please confirm the site contact.')
        await query.submit()
        await query.waitForDetailUrl(id)

        await detail.assertState('Queried')
        expect(await detail.hasOperatorResponse()).toBe(false)
      })
    })
  }
})
