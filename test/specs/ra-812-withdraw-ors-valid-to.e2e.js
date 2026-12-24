import { browser, expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail, { squash } from '../page-objects/work-item-detail.page.js'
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
import { dateBoxes, fullDate, isoDate, ukIsoDateOf } from '../support/dates.js'
import {
  WITHDRAW_ORS_TYPE_ID,
  submitOrsWithdrawalRequest
} from '../support/withdraw-overseas-site-api.js'
import { describeIfMonorepoMongo } from '../support/operator-journey-store.js'
import {
  CONTACTED_BANNER_SENTENCE,
  CONTACTED_BANNER_TITLE,
  PENDING_CONTACT_SENTENCE,
  UPDATED_BANNER_SENTENCE
} from '../support/applicant-contact-copy.js'
import { assertSubmissionReference } from '../support/work-item-api.js'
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

const REASON = 'RA-812 the operator asked for a later date.'

/** The date and time on an audit entry, e.g. "— 7 December 2026 at 9:05am". */
const AUDIT_WHEN = /— \d{1,2} [A-Z][a-z]+ \d{4} at \d{1,2}:\d{2}(am|pm)/

/** The text of the first `action` audit entry, with its details expanded. */
async function auditEntryText(action) {
  await detail.expandAllAuditEntryDetails()
  const [entry] = await detail.auditEntriesForAction(action)
  expect(entry).toBeDefined()
  return entry.getText()
}

/** RA-812 AC11: the link sits first in the assignment panel. */
async function linkText() {
  return (await changeValidFrom.link().getText()).trim()
}

/** Who holds the case: the logged-in caseworker, once the assessment starts. */
async function assigneeName() {
  return (await detail.caseHeaderFieldText('assignedTo')).trim()
}

/**
 * RA-812. The caseworker sets the date an ORS withdrawal takes effect, its
 * "Valid to date", when approving it (AC01-AC03), returns to the application
 * page and goes on to Confirm applicant contact from its button (AC04; RA-932
 * section 4, no longer straight there), and can change the date until contact is
 * confirmed (AC08, AC11). The approval names the application reference
 * (RA-932) and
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
  let submissionReference
  let accreditationYear
  let original
  let corrected
  let caseworker

  before(async () => {
    const request = await submitOrsWithdrawalRequest({
      organisationNamePrefix: 'RA812 Withdraw ORS Valid To Ltd',
      withdrawalCount: 2
    })
    ;[approval, refusal] = request.withdrawals.map((w) => w.workItem)
    submissionReference = request.submissionReference
    assertSubmissionReference(submissionReference, 'The ORS withdrawal request')
    accreditationYear = request.payload.accreditationYear
    // AC03: 1 January of the accreditation year is before the submission
    // date whenever the run happens.
    original = { day: 1, month: 1, year: accreditationYear }
    corrected = { day: 30, month: 9, year: accreditationYear }

    await login.login()
    for (const item of [approval, refusal]) {
      await dulyMake(item.id, { paymentDate: false })
      await startAssessment(item.id)
    }
    await workItems.openWorkItem(approval.id)
    caseworker = await assigneeName()
  })

  after(async () => {
    await login.logout()
  })

  describe('the determination (AC01-AC04)', () => {
    let stateBefore

    it('asks for the "Valid to date", empty (AC02)', async () => {
      stateBefore = (await getWorkItem(approval.id)).stateId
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

    it('refuses an approval with no valid to date, recording nothing (AC01)', async () => {
      await decision.submit()
      await decision.assertErrorSummary('Enter the valid to date')
      await decision.waitForDecisionUrl(approval.id, TYPE_ID)
      expect((await getWorkItem(approval.id)).stateId).toBe(stateBefore)
    })

    it('refuses a date before 1 January of the accreditation year (AC03)', async () => {
      await decision.selectOutcome('approved')
      await decision.setEffectiveDate(
        dateBoxes({ day: 31, month: 12, year: accreditationYear - 1 })
      )
      await decision.submit()
      await decision.assertErrorSummary(
        `Valid to date must be on or after 1 January ${accreditationYear}`
      )
      expect((await getWorkItem(approval.id)).stateId).toBe(stateBefore)
    })

    it('refuses a date after 31 December of the accreditation year (AC03)', async () => {
      await decision.selectOutcome('approved')
      await decision.setEffectiveDate(
        dateBoxes({ day: 1, month: 1, year: accreditationYear + 1 })
      )
      await decision.submit()
      await decision.assertErrorSummary(
        `Valid to date must be on or before 31 December ${accreditationYear}`
      )
      expect((await getWorkItem(approval.id)).stateId).toBe(stateBefore)
    })

    it('accepts a date before the submission date and returns to the application page (AC03; RA-932 section 4)', async () => {
      await decision.selectOutcome('approved')
      await decision.setEffectiveDate(dateBoxes(original))
      await decision.submit()
      await decision.waitForDetailUrl(approval.id)
      const { payload, submittedAt } = await getWorkItem(approval.id)
      expect(payload.effectiveDate).toContain(isoDate(original))
      expect(isoDate(original) <= ukIsoDateOf(submittedAt)).toBe(true)
    })

    it('the application page shows the application approved, with its Application and Submission references and Confirm applicant contact (RA-932 section 4)', async () => {
      await detail.assertStateId('approved-pending-contact')
      expect(await detail.pendingContactBannerTitle()).toBe(
        'Application approved'
      )
      expect(await detail.pendingContactApplicationReferenceText()).toBe(
        `Application reference: ${approval.applicationReference}`
      )
      expect(await detail.pendingContactSubmissionReferenceText()).toBe(
        `Submission reference: ${submissionReference}`
      )
      // Checks line order: Application reference, then Submission reference.
      expect(await detail.pendingContactBannerText()).toContain(
        `Application reference: ${approval.applicationReference} Submission reference: ${submissionReference}`
      )
      expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
    })

    it('Confirm applicant contact goes on from the application page; its Cancel returns there, still awaiting contact (AC04)', async () => {
      await detail.clickConfirmApplicantContact()
      await confirmContact.waitForConfirmUrl(approval.id, TYPE_ID)
      await confirmContact.assertOnPage()
      expect(await confirmContact.captionText()).toBe(
        `Application reference ${approval.applicationReference}`
      )
      // RA-936 (B1): then the Submission reference line.
      expect(await confirmContact.submissionCaptionText()).toBe(
        `Submission reference ${submissionReference}`
      )
      await confirmContact.cancel()
      await confirmContact.waitForDetailUrl(approval.id)
      await detail.assertStateId('approved-pending-contact')
    })
  })

  describe('awaiting contact (AC06, AC11)', () => {
    it('shows the application approved, with its Application and Submission references', async () => {
      await workItems.openWorkItem(approval.id)
      expect(await detail.pendingContactBannerTitle()).toBe(
        'Application approved'
      )
      expect(await detail.pendingContactBannerSentence()).toBe(
        PENDING_CONTACT_SENTENCE('approved')
      )
      expect(await detail.pendingContactBannerLinkHref()).toContain(
        confirmContact.path(approval.id, TYPE_ID)
      )
      expect(await detail.pendingContactApplicationReferenceText()).toBe(
        `Application reference: ${approval.applicationReference}`
      )
      expect(await detail.pendingContactSubmissionReferenceText()).toBe(
        `Submission reference: ${submissionReference}`
      )
      // Checks line order: Application reference, then Submission reference.
      expect(await detail.pendingContactBannerText()).toContain(
        `Application reference: ${approval.applicationReference} Submission reference: ${submissionReference}`
      )
    })

    it('shows the valid to date on the Application summary', async () => {
      expect(await detail.validToRow()).toEqual({
        label: 'Valid to date',
        value: fullDate(original)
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
        `The current valid to date is ${fullDate(original)}`
      )
      // RA-936 (B1): the Submission reference line under the Application
      // reference caption.
      expect(await changeValidFrom.captionText()).toBe(
        `Application reference ${approval.applicationReference}`
      )
      expect(await changeValidFrom.submissionCaptionText()).toBe(
        `Submission reference ${submissionReference}`
      )
      await changeValidFrom.setReason('A reason')
      await changeValidFrom.submit()
      await changeValidFrom.assertErrorSummary('Enter the valid to date')
    })

    it("asks for a reason in the valid to date's words", async () => {
      await changeValidFrom.gotoFor(approval.id, TYPE_ID)
      await changeValidFrom.setValidFromDate(corrected)
      await changeValidFrom.submit()
      await changeValidFrom.assertErrorSummary(
        'Enter a reason for the valid to date change'
      )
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

    it('saves a changed date with the Updated banner and Application and Submission references', async () => {
      await changeValidFrom.gotoFor(approval.id, TYPE_ID)
      await changeValidFrom.setValidFromDate(corrected)
      await changeValidFrom.setReason(REASON)
      await changeValidFrom.submit()
      await changeValidFrom.waitForDetailUrl(approval.id)
      await detail.assertFlashBanner()
      expect(await detail.flashBannerSentence()).toBe(
        UPDATED_BANNER_SENTENCE('Valid to date', fullDate(corrected))
      )
      expect(await detail.flashBannerLinkHref()).toContain(
        confirmContact.path(approval.id, TYPE_ID)
      )
      expect(await detail.flashBannerApplicationReferenceText()).toBe(
        `Application reference: ${approval.applicationReference}`
      )
      expect(await detail.flashBannerSubmissionReferenceText()).toBe(
        `Submission reference: ${submissionReference}`
      )
      // Checks line order: Application reference, then Submission reference.
      expect(squash(await detail.flashBannerText())).toContain(
        `Application reference: ${approval.applicationReference} Submission reference: ${submissionReference}`
      )
      expect((await detail.validToRow()).value).toBe(fullDate(corrected))
      expect((await getWorkItem(approval.id)).payload.effectiveDate).toContain(
        isoDate(corrected)
      )
      await detail.assertStateId('approved-pending-contact')
    })
  })

  describe('Application history (AC08)', () => {
    it('records the determination valid to date and the change, with who changed it', async () => {
      await workItems.openWorkItem(approval.id)
      await detail.gotoAudit()

      const determination = await auditEntryText('determination-made')
      await detail.assertAuditDetailRowValue(
        'determination-made',
        'Valid to date',
        fullDate(original)
      )
      expect(determination).toContain(`${caseworker} — `)
      expect(determination).toMatch(AUDIT_WHEN)

      const change = await auditEntryText('valid-from-changed')
      expect(change).toContain('Valid to date changed')
      expect(change).toContain(`${fullDate(original)} → ${fullDate(corrected)}`)
      expect(change).toContain('Previous valid to date')
      expect(change).toContain('New valid to date')
      expect(change).toContain('Changed by')
      expect(change).toContain(caseworker)
      expect(change).toContain(REASON)
    })
  })

  describe('a refusal (AC09, AC10)', () => {
    it('hides the date once Refused is chosen (AC09)', async () => {
      await workItems.openWorkItem(refusal.id)
      await detail.clickLogDecision()
      await decision.waitForDecisionUrl(refusal.id, TYPE_ID)
      await decision.selectOutcome('approved')
      expect(await decision.isEffectiveDateDisplayed()).toBe(true)
      await decision.setEffectiveDate(dateBoxes(corrected))
      await decision.selectOutcome('refused')
      expect(await decision.isEffectiveDateDisplayed()).toBe(false)
    })

    it('clears the date typed before Refused was chosen (AC09)', async () => {
      await decision.selectOutcome('approved')
      expect(await decision.isEffectiveDateDisplayed()).toBe(true)
      expect(await decision.readEffectiveDate()).toEqual({
        day: '',
        month: '',
        year: ''
      })
    })

    it('lands on the detail page: "Application refused", with its Application and Submission references (RA-937)', async () => {
      await logDecision(refusal.id, 'refused')
      expect(await detail.pendingContactBannerTitle()).toBe(
        'Application refused'
      )
      expect(await detail.pendingContactBannerSentence()).toBe(
        PENDING_CONTACT_SENTENCE('refused')
      )
      expect(await detail.pendingContactBannerLinkHref()).toContain(
        confirmContact.path(refusal.id, TYPE_ID)
      )
      expect(await detail.pendingContactApplicationReferenceText()).toBe(
        `Application reference: ${refusal.applicationReference}`
      )
      expect(await detail.pendingContactSubmissionReferenceText()).toBe(
        `Submission reference: ${submissionReference}`
      )
      // Checks line order: Application reference, then Submission reference.
      expect(await detail.pendingContactBannerText()).toContain(
        `Application reference: ${refusal.applicationReference} Submission reference: ${submissionReference}`
      )
    })

    // RA-932 section 4. The Make determination page is still in the browser
    // history (`logDecision` went there from the application page).
    it('browser Back to Make determination returns to the application page with no error banner (RA-932 section 4)', async () => {
      await browser.back()
      await decision.waitForDetailUrl(refusal.id)
      await detail.assertNoFlashBanner()
      expect(await detail.pendingContactBannerTitle()).toBe(
        'Application refused'
      )
    })

    it('has no valid to date and no Change link (AC10)', async () => {
      await detail.assertStateId('rejected-pending-contact')
      expect(await detail.validToRow()).toBeNull()
      expect(await changeValidFrom.hasLink()).toBe(false)
    })

    it('records the submission date, not a valid to date (AC10)', async () => {
      const { payload, submittedAt } = await getWorkItem(refusal.id)
      expect(payload.effectiveDate).toContain(ukIsoDateOf(submittedAt))
    })

    it('records the refusal in Application history', async () => {
      await detail.gotoAudit()
      const determination = await auditEntryText('determination-made')
      expect(determination).toContain('Determination made: Refused')
      expect(determination).toContain(`${caseworker} — `)
      expect(determination).toMatch(AUDIT_WHEN)
    })
  })
})

/**
 * RA-812, closing the journey on the operator's side (org 50025, see
 * support/operator-ors-withdrawals.js): approved with one valid to date,
 * changed, then contact confirmed. The operator's item is valid to the
 * changed date, with no valid from date, and the granted case shows its
 * Application approval section, which then carries the date.
 */
describeIfMonorepoMongo(
  'RA-812: a changed valid to date reaches the operator',
  () => {
    let applicationId
    let withdrawal
    let original
    let corrected
    let caseworker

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
      await dulyMake(withdrawal.id, { paymentDate: false })
      await waitForOrsUpdateItemStatus(withdrawal, 'DulyMade')
      await startAssessment(withdrawal.id)
      await workItems.openWorkItem(withdrawal.id)
      caseworker = await assigneeName()
      const { payload } = await getWorkItem(withdrawal.id)
      original = { day: 15, month: 9, year: payload.accreditationYear }
      corrected = { day: 30, month: 9, year: payload.accreditationYear }
      await logDecision(withdrawal.id, 'approved', {
        effectiveDate: dateBoxes(original)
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
      expect((await detail.validToRow()).value).toBe(fullDate(corrected))
    })

    it('confirming applicant contact grants it, with the "Applicant contacted" banner and the Application approval section', async () => {
      await confirmApplicantContact(withdrawal.id)
      await detail.assertState('Granted')
      await detail.assertFlashBanner()
      const banner = await detail.flashBannerText()
      expect(banner).toContain(CONTACTED_BANNER_TITLE)
      // RA-948 AC8.
      expect(banner).toContain(CONTACTED_BANNER_SENTENCE[TYPE_ID].approved)
      expect(await changeValidFrom.hasLink()).toBe(false)
      expect(await detail.hasApprovalSummary()).toBe(true)
      const summary = await detail.approvalSummary()
      expect(summary.heading).toBe('Application approval')
      expect(await detail.approvalSummaryLeadsTab()).toBe(true)
      expect(summary.status).toBe('Granted')
      expect(summary.approvedBy).toBe(caseworker)
      expect(summary.date).toBe(fullDate(corrected))
      // The section carries the date, so the separate row is gone.
      expect(await detail.validToRow()).toBeNull()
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
