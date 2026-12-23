import { browser, expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import dulyMaking from '../page-objects/duly-making.page.js'
import decision from '../page-objects/decision.page.js'
import confirmContact from '../page-objects/confirm-contact.page.js'
import { expectStatus } from '../support/backend-api.js'
import { getWorkItem } from '../support/decision-api.js'
import { ukIsoDateOf } from '../support/dates.js'
import {
  TONNAGE_BAND_LABELS,
  TONNAGE_UPGRADE_TYPE_ID as TYPE_ID,
  buildTonnageBandUpgradeRequest,
  postTonnageBandUpgradeRequest,
  submitTonnageBandUpgradeRequest,
  tonnageUpgradeChargePence
} from '../support/in-year-change-api.js'
import {
  STARTING_BAND,
  describeIfMonorepoMongo,
  findTonnageUpgradeAccreditation,
  getTonnageUpgradeItem,
  getTonnageUpgradeStatus,
  resetTonnageUpgradeOrganisation,
  submitTonnageUpgradeRequest
} from '../support/operator-tonnage-upgrades.js'
import {
  confirmApplicantContact,
  dulyMake,
  logDecision,
  startAssessment
} from '../support/standard-lifecycle-journey.js'
import { statusPushes } from '../support/status-push-audit.js'
import { formatUkDateGds } from '../support/uk-time.js'
import { assertSubmissionReference } from '../support/work-item-api.js'

const NO_VALUE = '-'
const PAYMENT_NOT_RECEIVED = 'Not received'

const TAB_KEYS = [
  'application-summary',
  'accreditation-summary',
  'related-requests',
  'application-history'
]

// RA-497 decision 8: new references have a 4-digit sequence. The SUB
// sequence never wraps, so it grows past 9999 on a long-lived stack.
const APPLICATION_REFERENCE = /^IYC-TON-\d{4}-\d{4}$/
const SUBMISSION_REFERENCE = /^SUB-\d{4}-\d{4,}$/

/** Pence as the case header and duly making page show them: £1,738.00. */
const pounds = (pence) =>
  `£${(pence / 100).toLocaleString('en-GB', { minimumFractionDigits: 2 })}`

const PENDING_BANNER_SENTENCE = (outcome) =>
  `The application was ${outcome}. You now need to contact the applicant about the decision.`

/**
 * RA-499 and RA-838. A tonnage band upgrade (`upgrade-tonnage-band`) in Case
 * Management.
 *
 * Path A, posted straight to management-be as the operator backend sends it
 * (support/in-year-change-api.js), under `e2e-` organisations:
 *
 *   card      RA-499: "Upgrade tonnage", "SUB-… (1 request)", Not started,
 *             a 4-digit IYC-TON reference; listed under the Upgrade
 *             tonnage application type only; a re-send is one card; no
 *             registration or accreditation number or site line (as ORS)
 *   header    RA-838: the organisation, the eight meta items (charge from the
 *             request, payment date "Not received"; no submitted date)
 *   tabs      the four ORS tabs; Related change applications (1) lists the
 *             request itself; the Accreditation summary answers
 *   summary   "Application details" (RA-932): Tonnage band, Previous and Requested, no "Changed"
 *             tag (RA-497)
 *   duly make the payment date is asked for (the request is charged)
 *   decide    no valid from date; "Application approved" / "Application
 *             refused" banners with the Application reference (RA-932); no
 *             Query at any point
 *
 * Confirming applicant contact pushes the decision to the operator journey
 * first, which holds no request for an item posted straight to
 * management-be, so here the push fails with its 404 and the item stays
 * pending contact (as ra-813 shows for ORS withdrawals).
 *
 * Path B (the monorepo root stack only, with MONOREPO_MONGO_URL): requests
 * made and submitted through the operator journey backend
 * (support/operator-tonnage-upgrades.js), so Confirm applicant contact
 * completes: Granted moves the accreditation to the requested band from the
 * approval date to the end of the accreditation year; Refused changes
 * nothing and the operator can ask again.
 *
 * ORDERING IS LOAD-BEARING: each step is one-way.
 */
describe('RA-499 / RA-838 a tonnage band upgrade in Case Management', () => {
  let approval
  let refusal

  before(async () => {
    approval = await submitTonnageBandUpgradeRequest({
      organisationNamePrefix: 'RA499 Tonnage Upgrade Ltd',
      fromBand: 'UpTo500',
      toBand: 'UpTo5000'
    })
    refusal = await submitTonnageBandUpgradeRequest({
      organisationNamePrefix: 'RA838 Tonnage Refusal Ltd',
      fromBand: 'UpTo5000',
      toBand: 'UpTo10000'
    })
    assertSubmissionReference(
      refusal.submissionReference,
      'The tonnage band refusal request'
    )
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  describe('RA-499: the submission', () => {
    it('raises one work item with 4-digit IYC-TON and SUB references', async () => {
      expect(approval.workItem.applicationReference).toMatch(
        APPLICATION_REFERENCE
      )
      expect(approval.submissionReference).toMatch(SUBMISSION_REFERENCE)
      const { typeId, payload } = await getWorkItem(approval.workItem.id)
      expect(typeId).toBe(TYPE_ID)
      expect(payload.tonnageBand).toEqual({
        fromBand: 'UpTo500',
        toBand: 'UpTo5000'
      })
      expect(payload.chargePence).toBe(
        tonnageUpgradeChargePence('UpTo500', 'UpTo5000')
      )
    })

    it('replays a re-sent request: the same work item, no new reference', async () => {
      const replay = expectStatus(
        await postTonnageBandUpgradeRequest(approval.payload),
        [200, 201],
        're-send the tonnage band upgrade'
      )
      expect(replay.headers.get('x-idempotent-replay')).toBe('true')
      expect(replay.body.id).toBe(approval.workItem.id)
      expect(replay.body.payload.applicationReference).toBe(
        approval.workItem.applicationReference
      )
    })

    it('refuses a band that is not higher', async () => {
      const { payload } = buildTonnageBandUpgradeRequest({
        organisationNamePrefix: 'RA499 Tonnage Not Higher Ltd',
        fromBand: 'UpTo5000',
        toBand: 'UpTo5000'
      })
      const { body } = expectStatus(
        await postTonnageBandUpgradeRequest(payload),
        400,
        'submit a tonnage band upgrade to the same band'
      )
      expect(body.errorCode).toBe('invalid-tonnage-band')
    })
  })

  describe('RA-499: the Applications list', () => {
    before(async () => {
      await workItems.resetFilters()
      await workItems.searchByOrgName(approval.organisationName)
    })

    it('shows one "Upgrade tonnage" card for the request and its re-send', async () => {
      const { id } = approval.workItem
      expect(await workItems.listedIds()).toEqual([id])
      await expect(workItems.workItemLink(id)).toHaveText(
        approval.workItem.applicationReference
      )
      await expect(workItems.tileField(id, 'request-type')).toHaveText(
        'Application type: Upgrade tonnage'
      )
      await expect(workItems.tileField(id, 'submission-reference')).toHaveText(
        `${approval.submissionReference} (1 request)`
      )
      await expect(workItems.tileStatusBadge(id)).toHaveText('Not started')
      await expect(workItems.tileField(id, 'org-name')).toHaveText(
        approval.organisationName
      )
      await expect(workItems.tileField(id, 'org-id')).toHaveText(
        String(approval.operatorOrgNumber)
      )
      await expect(workItems.tileField(id, 'material')).toHaveText('Plastic')
      const { submittedAt } = await getWorkItem(id)
      await expect(workItems.tileField(id, 'submitted-on')).toHaveText(
        formatUkDateGds(new Date(submittedAt))
      )
      await expect(workItems.tileField(id, 'assigned-to')).toHaveText(
        'Unassigned'
      )
    })

    it('shows no registration number, accreditation number or site line, as an ORS card', async () => {
      const { id } = approval.workItem
      expect(await workItems.tileHasRegistrationNumber(id)).toBe(false)
      expect(await workItems.tileHasField(id, 'application-registration')).toBe(
        false
      )
      expect(await workItems.tileHasField(id, 'application-site')).toBe(false)
      expect(await workItems.tileFor(id).getText()).not.toContain(
        approval.payload.accreditationReference
      )
    })

    it('is listed under the "Upgrade tonnage" application type', async () => {
      await workItems.checkApplicationType('tonnage-band-upgrade')
      await workItems.applyFilters()
      expect(await workItems.listedIds()).toEqual([approval.workItem.id])
      expect(await workItems.activeFilterLabels()).toContain('Upgrade tonnage')
    })

    it('is not listed under another in-year change type', async () => {
      await workItems.resetFilters()
      await workItems.searchByOrgName(approval.organisationName)
      await workItems.checkApplicationType('update-ors')
      await workItems.applyFilters()
      expect(await workItems.listedIds()).toEqual([])
    })
  })

  describe('RA-838: the header and tabs', () => {
    before(async () => {
      await workItems.openWorkItem(approval.workItem.id)
    })

    it('heads the case with the organisation, the submission reference caption (RA-936) and the eight meta items, no submitted date', async () => {
      const { payload } = approval
      await expect(detail.upgradeTonnageBandDetail()).toExist()
      await expect(detail.caseHeaderCaption()).toHaveText(
        `Submission reference ${approval.submissionReference}`
      )
      await expect(detail.caseHeaderField('orgName')).toHaveText(
        payload.organisationName
      )
      expect(await detail.caseHeaderMeta()).toEqual([
        'Application type: Upgrade tonnage',
        'Application status: Not started',
        'Assigned to: Unassigned',
        `Due date: ${NO_VALUE}`,
        `Accreditation number: ${payload.accreditationReference}`,
        'Material: Plastic',
        `Charge: ${pounds(payload.chargePence)}`,
        `Payment date: ${PAYMENT_NOT_RECEIVED}`
      ])
    })

    it('shows the four tabs, Related change applications counting one', async () => {
      expect(await detail.caseTabKeys()).toEqual(TAB_KEYS)
      expect(await detail.isActiveTab('summary')).toBe(true)
      await expect(detail.tab('relatedRequests')).toHaveText(
        'Related change applications (1)'
      )
    })

    it('shows the requested band against the previous one, with no "Changed" tag', async () => {
      await expect(detail.applicationDetailsHeading()).toHaveText(
        'Application details'
      )
      expect(await detail.upgradeTonnageBandRowKeys()).toEqual(['tonnage-band'])
      expect(await detail.upgradeTonnageBandRow('tonnage-band')).toEqual({
        label: 'Tonnage band',
        changed: 'true',
        previous: TONNAGE_BAND_LABELS.UpTo500,
        requested: TONNAGE_BAND_LABELS.UpTo5000,
        tagged: false,
        tagText: null
      })
    })

    it('offers no Query', async () => {
      expect(await detail.hasAction('query')).toBe(false)
      expect(await detail.hasAddOrsQueryCta()).toBe(false)
    })

    it('lists the request itself, as plain text with no site line, on Related change applications', async () => {
      await detail.gotoRelatedRequests()
      expect(await detail.relatedRequestsColumnHeadings()).toEqual([
        'Application reference',
        'Type',
        'Charge',
        'Status'
      ])
      const rows = await detail.relatedRequestsRows()
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({
        reference: approval.workItem.applicationReference,
        link: null,
        site: null,
        type: 'Upgrade tonnage'
      })
    })

    it('shows the accreditation on the Accreditation summary tab', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      await detail.gotoAccreditationSummary()
      await expect(detail.accreditationSummaryHeading()).toHaveText(
        'Accreditation summary'
      )
      await expect(detail.accreditationSummaryUnavailable()).not.toExist()
    })
  })

  describe('RA-838: duly making', () => {
    it('asks for the payment date of the charge', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      await detail.clickDulyMake()
      await dulyMaking.assertOnPage()
      await expect(dulyMaking.paymentDateGroup()).toExist()
      expect(await dulyMaking.chargeAmountText()).toBe(
        pounds(approval.payload.chargePence)
      )
      expect(await dulyMaking.paymentReferenceText()).toBe(
        approval.payload.paymentReference
      )
      await dulyMaking.cancel()
      await dulyMaking.waitForDetailUrl(approval.workItem.id)
    })

    it('duly makes it with the payment date, which the header then shows', async () => {
      await dulyMake(approval.workItem.id)
      const { payload } = await getWorkItem(approval.workItem.id)
      expect(payload.paymentDate).toContain(ukIsoDateOf(new Date()))
      await workItems.openWorkItem(approval.workItem.id)
      await expect(detail.caseHeaderFieldByKey('payment-date')).not.toHaveText(
        PAYMENT_NOT_RECEIVED
      )
      expect((await detail.caseHeaderFieldText('dueOn')).trim()).not.toBe(
        NO_VALUE
      )
    })

    it('offers Make Determination and no Query once Duly made', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      expect(await detail.hasLogDecisionCta()).toBe(true)
      expect(await detail.hasAction('query')).toBe(false)
      expect(await detail.workItemActionIds()).toEqual([])
    })
  })

  describe('RA-838: approval', () => {
    before(async () => {
      await startAssessment(approval.workItem.id)
    })

    it('asks for no valid from date', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      await detail.clickLogDecision()
      await decision.waitForDecisionUrl(approval.workItem.id, TYPE_ID)
      await decision.assertOnPage()
      expect(await decision.hasOutcomeRadio('approved')).toBe(true)
      expect(await decision.hasOutcomeRadio('refused')).toBe(true)
      expect(await decision.hasEffectiveDate()).toBe(false)
      expect(await decision.hasNoteField()).toBe(true)
    })

    it('approves it, awaiting applicant contact, with the "Application approved" banner', async () => {
      await logDecision(approval.workItem.id, 'approved', {
        note: 'RA-838 the upgrade is in order'
      })
      await workItems.openWorkItem(approval.workItem.id)
      expect(await detail.stateTagText()).toBe('Approved')
      expect(await detail.pendingContactBannerTitle()).toBe(
        'Application approved'
      )
      expect(await detail.pendingContactBannerSentence()).toBe(
        PENDING_BANNER_SENTENCE('approved')
      )
      expect(await detail.pendingContactApplicationReferenceText()).toBe(
        `Application reference: ${approval.workItem.applicationReference}`
      )
      expect(await detail.pendingContactSubmissionReferenceText()).toBe(
        `Submission reference: ${approval.submissionReference}`
      )
      // Checks line order: Application reference, then Submission reference.
      expect(await detail.pendingContactBannerText()).toContain(
        `Application reference: ${approval.workItem.applicationReference} Submission reference: ${approval.submissionReference}`
      )
      expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
      expect(await detail.hasAction('query')).toBe(false)
    })

    it('records the determination and its note in Application history', async () => {
      await detail.gotoAudit()
      await detail.assertAuditEntry('Determination made: Approved')
      await detail.assertAuditEntry('Note added')
    })

    it('cannot confirm contact while the operator journey refuses the push', async () => {
      const { id } = approval.workItem
      await workItems.openWorkItem(id)
      await detail.clickConfirmApplicantContact()
      await confirmContact.waitForConfirmUrl(id, TYPE_ID)
      await confirmContact.tickContacted()
      await confirmContact.submit()
      await expect(confirmContact.failureBanner()).toBeDisplayed()
      expect((await getWorkItem(id)).stateId).toBe('approved-pending-contact')

      const pushes = (await statusPushes(id)).filter(
        (entry) => entry.details.actionId === 'confirm-contact-approved'
      )
      expect(pushes).toHaveLength(1)
      expect(pushes[0].action).toBe('status-push-failed')
      expect(pushes[0].details.errorMessage).toContain('returned 404 from ')
    })
  })

  describe('RA-838: refusal', () => {
    before(async () => {
      await dulyMake(refusal.workItem.id)
    })

    it('shows the requested band against the previous one', async () => {
      await workItems.openWorkItem(refusal.workItem.id)
      const row = await detail.upgradeTonnageBandRow('tonnage-band')
      expect(row.previous).toBe(TONNAGE_BAND_LABELS.UpTo5000)
      expect(row.requested).toBe(TONNAGE_BAND_LABELS.UpTo10000)
    })

    it('refuses it, awaiting applicant contact, with the "Application refused" banner', async () => {
      await logDecision(refusal.workItem.id, 'refused')
      await workItems.openWorkItem(refusal.workItem.id)
      expect(await detail.stateTagText()).toBe('Refused')
      expect(await detail.pendingContactBannerTitle()).toBe(
        'Application refused'
      )
      expect(await detail.pendingContactBannerSentence()).toBe(
        PENDING_BANNER_SENTENCE('refused')
      )
      expect(await detail.pendingContactApplicationReferenceText()).toBe(
        `Application reference: ${refusal.workItem.applicationReference}`
      )
      expect(await detail.pendingContactSubmissionReferenceText()).toBe(
        `Submission reference: ${refusal.submissionReference}`
      )
      // Checks line order: Application reference, then Submission reference.
      expect(await detail.pendingContactBannerText()).toContain(
        `Application reference: ${refusal.workItem.applicationReference} Submission reference: ${refusal.submissionReference}`
      )
      expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
    })

    it('records the determination in Application history', async () => {
      await detail.gotoAudit()
      await detail.assertAuditEntry('Determination made: Refused')
    })
  })
})

/**
 * Polls that backend until the request's item has `status` (management-be's
 * pushes after duly making are sent in the background).
 */
async function waitForTonnageItemStatus(applicationId, requestId, status) {
  let last
  await browser.waitUntil(
    async () => {
      last = await getTonnageUpgradeItem(applicationId, requestId)
      return last.status === status
    },
    {
      timeout: 15_000,
      interval: 500,
      timeoutMsg: `Tonnage band upgrade ${requestId} never reached ${status}`
    }
  )
  return last
}

describeIfMonorepoMongo(
  'RA-838: a tonnage band upgrade from the operator journey, granted and refused',
  () => {
    let applicationId
    const year = new Date().getUTCFullYear()

    before(async function () {
      applicationId = await findTonnageUpgradeAccreditation()
      if (!applicationId) {
        // Not the monorepo's root stack: no seeded accreditation.
        this.skip()
      }
      await resetTonnageUpgradeOrganisation(applicationId)
      await login.login()
    })

    after(async () => {
      if (applicationId) {
        await resetTonnageUpgradeOrganisation(applicationId)
        await login.logout()
      }
    })

    describe('grant', () => {
      let grant

      before(async () => {
        grant = await submitTonnageUpgradeRequest({
          applicationId,
          toBand: 'UpTo10000'
        })
      })

      it('raises an IYC-TON work item charged the band difference and the admin fee', async () => {
        expect(grant.applicationReference).toMatch(APPLICATION_REFERENCE)
        expect(grant.submissionReference).toMatch(SUBMISSION_REFERENCE)
        const { typeId, payload } = await getWorkItem(grant.id)
        expect(typeId).toBe(TYPE_ID)
        expect(payload.applicationReference).toBe(grant.applicationReference)
        expect(payload.tonnageBand).toEqual({
          fromBand: STARTING_BAND,
          toBand: 'UpTo10000'
        })
        expect(payload.chargePence).toBe(
          tonnageUpgradeChargePence(STARTING_BAND, 'UpTo10000')
        )
        expect(grant.chargePence).toBe(payload.chargePence)
        expect((await getTonnageUpgradeStatus(applicationId)).state).toBe(
          'Unpaid'
        )
      })

      it('duly making with the payment date reaches the operator journey', async () => {
        await dulyMake(grant.id)
        await waitForTonnageItemStatus(
          applicationId,
          grant.requestId,
          'DulyMade'
        )
        expect((await getTonnageUpgradeStatus(applicationId)).state).toBe(
          'Pending'
        )
      })

      it('approving leaves the band as it was until contact is confirmed', async () => {
        await startAssessment(grant.id)
        await logDecision(grant.id, 'approved')
        expect((await getTonnageUpgradeStatus(applicationId)).currentBand).toBe(
          STARTING_BAND
        )
      })

      it('confirming applicant contact grants it, with the "Applicant contacted" banner', async () => {
        await confirmApplicantContact(grant.id)
        await detail.assertState('Granted')
        await detail.assertFlashBanner()
        const banner = await detail.flashBannerText()
        expect(banner).toContain('Applicant contacted')
        expect(banner).not.toContain('Request granted')
        expect(banner).toContain(
          'The applicant has been contacted and the tonnage band has been updated on their accreditation.'
        )
        expect(await detail.hasPendingContactBanner()).toBe(false)
        expect(await detail.hasConfirmApplicantContactCta()).toBe(false)
      })

      // RA-932 section 4: granted, the Application approval section leads the
      // tab, with no date row (an upgrade takes no date).
      it('shows the Application approval section, with no date row', async () => {
        expect(await detail.hasApprovalSummary()).toBe(true)
        expect(await detail.approvalSummaryLeadsTab()).toBe(true)
        const summary = await detail.approvalSummary()
        expect(summary.heading).toBe('Application approval')
        expect(summary.status).toBe('Granted')
        expect(summary.approvedBy).not.toBe('')
        expect(summary.date).toBeNull()
      })

      // RA-840: the approval email, and the approval date in Application history.
      it('records the approval email and the approval date in Application history', async () => {
        await detail.gotoAudit()
        await detail.expandAllAuditEntryDetails()
        expect(
          (await detail.notificationSentEntriesForTemplate('TonnageApproved'))
            .length
        ).toBe(1)
        await detail.assertNotificationDetailRowForTemplate(
          'notification-sent',
          'TonnageApproved',
          'Recipient type',
          'Operator'
        )
        const [isoYear, isoMonth, isoDay] = ukIsoDateOf(new Date()).split('-')
        await detail.assertAuditDetailRow(
          'applicant-contacted',
          'Approval date',
          `${isoDay}/${isoMonth}/${isoYear}`
        )
      })

      it('moves the accreditation to the requested band from the approval date to the end of the year', async () => {
        const status = await getTonnageUpgradeStatus(applicationId)
        expect(status.currentBand).toBe('UpTo10000')
        expect(status.state).toBe('None')
        expect(status.higherBands).toEqual(['Over10000'])
        const item = await getTonnageUpgradeItem(applicationId, grant.requestId)
        expect(item.status).toBe('Approved')
        expect(item.validFrom).toContain(ukIsoDateOf(new Date()))
        expect(item.validTo).toContain(`${year}-12-31`)
      })
    })

    describe('refusal', () => {
      let refused

      before(async () => {
        refused = await submitTonnageUpgradeRequest({
          applicationId,
          toBand: 'Over10000'
        })
      })

      it('asks from the band the grant applied', async () => {
        const { payload } = await getWorkItem(refused.id)
        expect(payload.tonnageBand).toEqual({
          fromBand: 'UpTo10000',
          toBand: 'Over10000'
        })
      })

      it('confirming applicant contact on a refusal makes it Refused, with the "Applicant contacted" banner and no Application approval section', async () => {
        await dulyMake(refused.id)
        await logDecision(refused.id, 'refused')
        await confirmApplicantContact(refused.id)
        expect(await detail.stateTagText()).toBe('Refused')
        await detail.assertFlashBanner()
        expect(await detail.hasApprovalSummary()).toBe(false)
        expect(await detail.flashBannerText()).toContain('Applicant contacted')
        expect(await detail.flashBannerText()).toContain(
          'The applicant has been contacted and the tonnage band stays as it was.'
        )
      })

      // RA-840: the refusal email.
      it('records the refusal email in Application history', async () => {
        await workItems.openWorkItem(refused.id)
        await detail.gotoAudit()
        await detail.expandAllAuditEntryDetails()
        expect(
          (await detail.notificationSentEntriesForTemplate('TonnageRefused'))
            .length
        ).toBe(1)
        await detail.assertNotificationDetailRowForTemplate(
          'notification-sent',
          'TonnageRefused',
          'Recipient type',
          'Operator'
        )
      })

      it('changes nothing, and the operator can ask again', async () => {
        const item = await getTonnageUpgradeItem(
          applicationId,
          refused.requestId
        )
        expect(item.status).toBe('Rejected')
        const status = await getTonnageUpgradeStatus(applicationId)
        expect(status.currentBand).toBe('UpTo10000')
        expect(status.state).toBe('None')
      })
    })
  }
)
