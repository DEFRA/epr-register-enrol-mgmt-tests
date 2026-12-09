import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import { getWorkItem } from '../support/decision-api.js'
import {
  dulyMake,
  logDecision,
  startAssessment
} from '../support/standard-lifecycle-journey.js'
import {
  UPDATE_ORS_TYPE_ID as TYPE_ID,
  submitOrsUpdateRequest
} from '../support/update-overseas-site-api.js'

// What an ORS update shows for its charge and payment date: it is never paid for.
const NO_PAYMENT = '-'

/**
 * RA-683. An update to a registered ORS's details in Case Management, posted
 * straight to management-be as the operator backend sends it: two registered
 * ORS updates (`selected` false) with no accreditation.
 *
 *   list      the card reads "Update registered ORS"
 *   header    the same label, the registration number in place of an
 *             accreditation number, and no charge or payment date
 *   summary   the registered intro; the location, coordinates and recycling
 *             operations are compared and marked changed too; no rejected
 *             loads row, BES evidence or interim sites
 *   decide    approve one and refuse the other, as for any update
 *
 * ORDERING IS LOAD-BEARING: each step is one-way.
 */
describe('RA-683 a registered ORS update reviewed in Case Management', () => {
  let approval
  let refusal

  before(async () => {
    const request = await submitOrsUpdateRequest({
      organisationNamePrefix: 'RA683 Registered ORS Ltd',
      addCount: 0,
      updateCount: 2,
      selected: false
    })
    ;[approval, refusal] = request.updates
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  it('reads "Update registered ORS" on its card', async () => {
    await workItems.resetFilters()
    await workItems.searchByOrg('RA683 Registered ORS Ltd')

    await expect(
      workItems.tileField(approval.workItem.id, 'request-type')
    ).toHaveText('Application type: Update registered ORS')
  })

  it('shows the label, the registration number and no charge in its header', async () => {
    await workItems.openWorkItem(approval.workItem.id)

    await expect(detail.caseHeaderFieldByKey('request-type')).toHaveText(
      'Update registered ORS'
    )
    await expect(detail.caseHeaderFieldByKey('registration-number')).toExist()
    await expect(
      detail.caseHeaderFieldByKey('accreditation-number')
    ).not.toExist()
    await expect(detail.caseHeaderFieldByKey('charge')).toHaveText(NO_PAYMENT)
    await expect(detail.caseHeaderFieldByKey('payment-date')).toHaveText(
      NO_PAYMENT
    )
  })

  it('compares the registered ORS`s details, including the ones an approved ORS locks', async () => {
    await workItems.openWorkItem(approval.workItem.id)

    await expect(detail.updateOrsIntro()).toHaveText(
      expect.stringContaining('registered ORS')
    )
    const location = await detail.updateOrsRow('location')
    expect(location.changed).toBe('true')
    expect(location.tagged).toBe(true)
    expect(location.requested).toContain('Germany')
    const coordinates = await detail.updateOrsRow('coordinates')
    expect(coordinates.changed).toBe('true')
    expect(coordinates.requested).toContain('52.5200, 13.4050')
    const operations = await detail.updateOrsRow('recycling-operation')
    expect(operations.changed).toBe('true')
    expect(operations.requested).toContain('R4')
    expect((await detail.updateOrsRow('site-name')).changed).toBe('true')
    expect((await detail.updateOrsRow('contact-name')).changed).toBe('false')
  })

  it('has no rejected loads row, BES evidence or interim sites', async () => {
    await workItems.openWorkItem(approval.workItem.id)

    await expect(
      $('[data-testid="update-ors-row-repatriated-loads"]')
    ).not.toExist()
    await expect($('[data-testid="update-ors-bes-evidence"]')).not.toExist()
    await expect($('[data-testid="interim-sites"]')).not.toExist()
  })

  it('approves one update with no valid from date to enter', async () => {
    await dulyMake(approval.workItem.id, { paymentDate: false })
    await startAssessment(approval.workItem.id)
    await logDecision(approval.workItem.id, 'approved')

    expect((await getWorkItem(approval.workItem.id)).stateId).toBe(
      'approved-pending-contact'
    )
  })

  it('refuses the other', async () => {
    await dulyMake(refusal.workItem.id, { paymentDate: false })
    await startAssessment(refusal.workItem.id)
    await logDecision(refusal.workItem.id, 'refused')

    const item = await getWorkItem(refusal.workItem.id)
    expect(item.typeId).toBe(TYPE_ID)
    expect(item.stateId).toBe('rejected-pending-contact')
  })

  it('records the determination in Application history', async () => {
    await workItems.openWorkItem(approval.workItem.id)
    await detail.gotoAudit()
    await detail.assertAuditEntry('Determination made: Approved')
  })
})
