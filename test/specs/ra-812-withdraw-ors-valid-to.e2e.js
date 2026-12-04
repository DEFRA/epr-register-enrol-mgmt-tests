import { $, expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import decision from '../page-objects/decision.page.js'
import confirmContact from '../page-objects/confirm-contact.page.js'
import changeValidFrom from '../page-objects/change-valid-from.page.js'
import {
  confirmApplicantContact,
  dulyMake,
  logDecision,
  startAssessment
} from '../support/standard-lifecycle-journey.js'
import { getWorkItem } from '../support/decision-api.js'
import {
  WITHDRAW_ORS_TYPE_ID,
  submitOrsWithdrawalRequest
} from '../support/withdraw-overseas-site-api.js'
import { describeIfMonorepoMongo } from '../support/operator-journey-store.js'
import {
  GDANSK,
  PORTO,
  findInYearUpdateAccreditation,
  getOrsUpdateItem,
  resetInYearUpdateOrganisation,
  waitForOrsUpdateItemStatus
} from '../support/operator-ors-updates.js'
import { submitOrsWithdrawalChangeRequest } from '../support/operator-ors-withdrawals.js'

const TYPE_ID = WITHDRAW_ORS_TYPE_ID
const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

const pad = (n) => String(n).padStart(2, '0')

/** `{ day, month, year }` as `YYYY-MM-DD`. */
const isoDate = ({ day, month, year }) => `${year}-${pad(month)}-${pad(day)}`

/** `{ day, month, year }` as the Change page and audit log write it. */
const slashDate = ({ day, month, year }) => `${pad(day)}/${pad(month)}/${year}`

/** `{ day, month, year }` as the Application summary writes it: `15 Jun 2026`. */
const summaryDate = ({ day, month, year }) =>
  `${pad(day)} ${MONTHS[month - 1]} ${year}`

const REASON = 'RA-812 the operator asked for a later date.'

/** The text of the first `action` audit entry, with its details expanded. */
async function auditEntryText(action) {
  await detail.expandAllAuditEntryDetails()
  const [entry] = await detail.auditEntriesForAction(action)
  expect(entry).toBeDefined()
  return entry.getText()
}

/** RA-812 AC11: the link sits first in the assignment panel. */
async function linkText() {
  return (await $('[data-testid="change-valid-from-link"]').getText()).trim()
}

/**
 * RA-812. The caseworker sets the date an ORS withdrawal takes effect, its
 * "Valid to date", when approving it (AC01-AC03), goes straight on to Confirm
 * applicant contact (AC04), and can change the date until contact is
 * confirmed (AC08, AC11). The approval names the request (Request ID) and
 * shows the valid to date on the Application summary (AC06). A refusal has
 * no valid to date (AC09, AC10).
 *
 * Submitted straight to management-be for the pages, validation and audit
 * checks. The closing journey (contact confirmed, the operator's item valid
 * to the changed date) needs the operator backend, so it runs against the
 * monorepo's root stack only.
 */
describe('RA-812 ORS withdrawal valid to date', () => {
  let approval
  let refusal
  let accreditationYear
  let original
  let corrected

  before(async () => {
    const request = await submitOrsWithdrawalRequest({
      organisationNamePrefix: 'RA812 Withdraw ORS Valid To Ltd',
      withdrawalCount: 2
    })
    ;[approval, refusal] = request.withdrawals.map((w) => w.workItem)
    accreditationYear = request.payload.accreditationYear
    original = { day: 15, month: 9, year: accreditationYear }
    corrected = { day: 30, month: 9, year: accreditationYear }

    await login.login()
    for (const item of [approval, refusal]) {
      await dulyMake(item.id)
      await startAssessment(item.id)
    }
  })

  after(async () => {
    await login.logout()
  })

  describe('the determination (AC01-AC04)', () => {
    it('asks for the "Valid to date", empty', async () => {
      await workItems.openWorkItem(approval.id)
      await detail.clickLogDecision()
      await decision.waitForDecisionUrl(approval.id, TYPE_ID)
      await decision.assertOnPage()
      await decision.selectOutcome('approved')
      expect(await decision.hasEffectiveDate()).toBe(true)
      expect(await decision.effectiveDateLabelText()).toBe('Valid to date')
      expect(await decision.readEffectiveDate()).toEqual({
        day: '',
        month: '',
        year: ''
      })
    })

    it('goes straight on to Confirm applicant contact once approved', async () => {
      await decision.setEffectiveDate({
        day: String(original.day),
        month: String(original.month),
        year: String(original.year)
      })
      await decision.submit()
      await confirmContact.waitForConfirmUrl(approval.id, TYPE_ID)
      await confirmContact.assertOnPage()
      expect((await getWorkItem(approval.id)).payload.effectiveDate).toContain(
        isoDate(original)
      )
    })

    it('Cancel there returns to the detail page, still awaiting contact', async () => {
      await confirmContact.cancel()
      await confirmContact.waitForDetailUrl(approval.id)
      await detail.assertStateId('approved-pending-contact')
      expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
    })
  })

  describe('awaiting contact (AC06, AC11)', () => {
    it('shows the request approved, with its Request ID', async () => {
      await workItems.openWorkItem(approval.id)
      expect(await detail.pendingContactBannerTitle()).toBe('Request approved')
      expect(await detail.pendingContactBannerSentence()).toBe(
        'The request was approved. You now need to contact the applicant about the decision.'
      )
      expect(await detail.pendingContactRequestIdText()).toBe(
        `Request ID: ${approval.applicationReference}`
      )
    })

    it('shows the valid to date on the Application summary', async () => {
      expect(await detail.validToRow()).toEqual({
        label: 'Valid to date',
        value: summaryDate(original)
      })
    })

    it('offers "Change valid to date"', async () => {
      expect(await changeValidFrom.hasLink()).toBe(true)
      expect(await linkText()).toBe('Change valid to date')
    })

    it('the Change page shows the current date and asks for the valid to date', async () => {
      await changeValidFrom.clickLink()
      await changeValidFrom.waitForChangeValidFromUrl(approval.id, TYPE_ID)
      await changeValidFrom.assertOnPage('Change valid to date')
      expect((await changeValidFrom.currentValidFromText()).trim()).toBe(
        `The current effective date is ${slashDate(original)}`
      )
      await changeValidFrom.setReason('A reason')
      await changeValidFrom.submit()
      await changeValidFrom.assertErrorSummary('Enter the valid to date')
    })

    it('rejects a date outside the accreditation year', async () => {
      await changeValidFrom.gotoFor(approval.id, TYPE_ID)
      await changeValidFrom.setValidFromDate({
        day: 1,
        month: 1,
        year: accreditationYear + 1
      })
      await changeValidFrom.setReason('A reason')
      await changeValidFrom.submit()
      await changeValidFrom.assertErrorSummary(
        `Valid to date must be on or before 31 December ${accreditationYear}`
      )
    })

    it('saves a changed date with the Updated banner and Request ID', async () => {
      await changeValidFrom.gotoFor(approval.id, TYPE_ID)
      await changeValidFrom.setValidFromDate(corrected)
      await changeValidFrom.setReason(REASON)
      await changeValidFrom.submit()
      await changeValidFrom.waitForDetailUrl(approval.id)
      await detail.assertFlashBanner()
      expect(await detail.flashBannerText()).toContain(
        `Valid to date updated to ${slashDate(corrected)}. You now need to contact the applicant about the decision.`
      )
      expect(await detail.flashBannerRequestIdText()).toBe(
        `Request ID: ${approval.applicationReference}`
      )
      expect((await detail.validToRow()).value).toBe(summaryDate(corrected))
      expect((await getWorkItem(approval.id)).payload.effectiveDate).toContain(
        isoDate(corrected)
      )
      await detail.assertStateId('approved-pending-contact')
    })
  })

  describe('Application history (AC08)', () => {
    it('records the determination valid to date and the change', async () => {
      await workItems.openWorkItem(approval.id)
      await detail.gotoAudit()

      const determination = await auditEntryText('determination-made')
      expect(determination).toContain('Valid to date')
      expect(determination).toContain(slashDate(original))

      const change = await auditEntryText('valid-from-changed')
      expect(change).toContain('Valid to date changed')
      expect(change).toContain(
        `${slashDate(original)} → ${slashDate(corrected)}`
      )
      expect(change).toContain('Previous valid to date')
      expect(change).toContain('New valid to date')
      expect(change).toContain(REASON)
    })
  })

  describe('a refusal (AC09, AC10)', () => {
    before(async () => {
      await logDecision(refusal.id, 'refused')
    })

    it('has no valid to date and no Change link', async () => {
      await workItems.openWorkItem(refusal.id)
      await detail.assertStateId('rejected-pending-contact')
      expect(await detail.pendingContactBannerTitle()).toBe('Request refused')
      expect(await detail.validToRow()).toBeNull()
      expect(await changeValidFrom.hasLink()).toBe(false)
    })
  })
})

/**
 * RA-812, closing the journey on the operator's side (org 50025, see
 * support/operator-ors-withdrawals.js): approved with one valid to date,
 * changed, then contact confirmed. The operator's item is valid to the
 * changed date, with no valid from date, and the granted case shows its
 * Application Approval section.
 */
describeIfMonorepoMongo(
  'RA-812: a changed valid to date reaches the operator',
  () => {
    let applicationId
    let withdrawal
    let original
    let corrected

    async function reset() {
      await resetInYearUpdateOrganisation({
        applicationId,
        sites: [GDANSK, PORTO]
      })
    }

    before(async function () {
      applicationId = await findInYearUpdateAccreditation()
      if (!applicationId) {
        // Not the monorepo's root stack: no seeded in-year update accreditation.
        this.skip()
      }
      await reset()
      await login.login()

      withdrawal = await submitOrsWithdrawalChangeRequest({
        applicationId,
        site: GDANSK
      })
      await dulyMake(withdrawal.id)
      await waitForOrsUpdateItemStatus(withdrawal, 'DulyMade')
      await startAssessment(withdrawal.id)
      const { payload } = await getWorkItem(withdrawal.id)
      original = { day: 15, month: 9, year: payload.accreditationYear }
      corrected = { day: 30, month: 9, year: payload.accreditationYear }
      await logDecision(withdrawal.id, 'approved', {
        effectiveDate: {
          day: String(original.day),
          month: String(original.month),
          year: String(original.year)
        }
      })
    })

    after(async () => {
      if (applicationId) {
        await reset()
        await login.logout()
      }
    })

    it('changes the valid to date while awaiting contact', async () => {
      await workItems.openWorkItem(withdrawal.id)
      await changeValidFrom.clickLink()
      await changeValidFrom.assertOnPage('Change valid to date')
      await changeValidFrom.setValidFromDate(corrected)
      await changeValidFrom.setReason(REASON)
      await changeValidFrom.submit()
      await changeValidFrom.waitForDetailUrl(withdrawal.id)
      expect((await detail.validToRow()).value).toBe(summaryDate(corrected))
    })

    it('confirming applicant contact grants it, with the Application Approval section', async () => {
      await confirmApplicantContact(withdrawal.id)
      await detail.assertState('Granted')
      expect(await changeValidFrom.hasLink()).toBe(false)
      expect(await detail.hasApprovalSummary()).toBe(true)
      const summary = await detail.approvalSummary()
      expect(summary.status).toBe('Granted')
      expect(summary.approvedBy).not.toBe('')
      expect(summary.date).toBe(summaryDate(corrected))
    })

    it('the operator item is valid to the changed date, with no valid from date', async () => {
      const { item, site } = await getOrsUpdateItem(withdrawal)
      expect(item.status).toBe('Approved')
      expect(String(item.validTo).slice(0, 10)).toBe(isoDate(corrected))
      expect(item.validFrom ?? null).toBeNull()
      expect(site.accreditationStatus).toBe('Registered')
    })
  }
)
