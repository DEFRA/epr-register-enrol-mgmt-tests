import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import dulyMaking from '../page-objects/duly-making.page.js'
import {
  ADD_ORS_SITE_CHARGE_PENCE,
  recordCardPayment,
  submitAddOverseasSiteRequest
} from '../support/in-year-change-api.js'
import { formatUkDateGds, formatUkHeaderDate } from '../support/uk-time.js'

const TYPE_ID = 'add-overseas-site'

/**
 * RA-600 (RA-720, RA-723). Once GOV.UK Pay has confirmed a card payment, the
 * operator backend records it on each work item it covers, and the regulator
 * sees and duly makes it as paid by card (Figma: Case Management service Duly
 * Make - Payment date, card payment received):
 *
 *  - the case header keeps the site's Charge and shows the date it was paid
 *    (team decision, rather than Figma's "Paid by card");
 *  - the Duly make page shows the card payment, asks only for the documents
 *    to be confirmed and has no payment date to enter;
 *  - it refuses to duly make until the documents are confirmed, then duly
 *    makes it on the card payment's date.
 *
 * Submitted and paid straight through management-be, as the operator backend
 * does. Duly making is one-way, so the checks run in file order.
 */
describe('RA-600 card-paid duly making', () => {
  let submission
  let first
  let second
  // Midday UTC two days ago: the same calendar day in London all year, so the
  // expected date never depends on when the spec runs.
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000)
  const paidAt = new Date(
    Date.UTC(
      twoDaysAgo.getUTCFullYear(),
      twoDaysAgo.getUTCMonth(),
      twoDaysAgo.getUTCDate(),
      12
    )
  )

  before(async () => {
    submission = await submitAddOverseasSiteRequest({
      organisationNamePrefix: 'RA600 Card Paid Ltd',
      siteCount: 2
    })
    ;[first, second] = submission.workItems
    for (const workItem of submission.workItems) {
      await recordCardPayment(workItem.id, {
        totalPaidPence: ADD_ORS_SITE_CHARGE_PENCE * 2,
        paymentReference: submission.payload.paymentReference,
        paidAt: paidAt.toISOString(),
        govUkPayPaymentId: `e2e-${submission.submissionReference}`
      })
    }
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  it('shows the charge and the date it was paid by card', async () => {
    await workItems.openWorkItem(first.id)
    await detail.assertState('Not started')
    expect((await detail.caseHeaderFieldText('charge')).trim()).toBe('£328.00')
    expect(await detail.caseHeaderMeta()).toContain('Charge: £328.00')
    expect((await detail.caseHeaderFieldText('paymentDate')).trim()).toBe(
      formatUkHeaderDate(paidAt)
    )
  })

  it('records the card payment on the other site in the submission too', async () => {
    await workItems.openWorkItem(second.id)
    await detail.assertState('Not started')
    expect((await detail.caseHeaderFieldText('charge')).trim()).toBe('£328.00')
    expect((await detail.caseHeaderFieldText('paymentDate')).trim()).toBe(
      formatUkHeaderDate(paidAt)
    )
  })

  it('asks only for the documents to be confirmed on the Duly make page', async () => {
    await workItems.openWorkItem(first.id)
    await detail.selfAssign()
    await dulyMaking.gotoFor(first.id, TYPE_ID)
    await dulyMaking.assertOnPage()

    expect(await dulyMaking.lead().getText()).toContain(
      'Card payment has been received for this application.'
    )
    expect((await dulyMaking.chargeAmountText()).trim()).toBe('£328.00')
    expect((await dulyMaking.paymentReferenceText()).trim()).toBe(
      submission.payload.paymentReference
    )
    // RA-948: the card's date is GDS long form, unlike the header's.
    await expect(dulyMaking.cardPaymentDate()).toHaveText(
      formatUkDateGds(paidAt)
    )
    await expect(dulyMaking.documentsSubmittedCheckbox()).toBeExisting()
    await expect(dulyMaking.paymentDateGroup()).not.toBeExisting()
  })

  it('refuses to duly make until the documents are confirmed', async () => {
    await dulyMaking.gotoFor(first.id, TYPE_ID)
    await dulyMaking.submit()
    await dulyMaking.assertErrorSummary(
      'Confirm that all required documents have been submitted with this application'
    )
  })

  it('duly makes it on the card payment date once the documents are confirmed', async () => {
    await dulyMaking.gotoFor(first.id, TYPE_ID)
    await dulyMaking.confirmDocumentsSubmitted()
    await dulyMaking.submit()
    await dulyMaking.waitForDetailUrl(first.id)

    await workItems.openWorkItem(first.id)
    await detail.assertState('Duly made')
    expect((await detail.caseHeaderFieldText('paymentDate')).trim()).toBe(
      formatUkHeaderDate(paidAt)
    )
  })
})
