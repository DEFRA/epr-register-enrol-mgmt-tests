import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import dulyMaking from '../page-objects/duly-making.page.js'
import decision from '../page-objects/decision.page.js'
import confirmContact from '../page-objects/confirm-contact.page.js'
import slaExtend from '../page-objects/sla-extend.page.js'
import { getWorkItem } from '../support/decision-api.js'
import { statusPushes } from '../support/status-push-audit.js'
import { ADD_ORS_SUBMITTED_BY } from '../support/in-year-change-api.js'
import {
  dulyMake,
  logDecision,
  startAssessment
} from '../support/standard-lifecycle-journey.js'
import {
  WITHDRAW_ORS_TYPE_ID as TYPE_ID,
  submitOrsWithdrawalRequest
} from '../support/withdraw-overseas-site-api.js'
import { farFutureDeadline } from '../support/sla-extend-date.js'
import { formatUkHeaderDate } from '../support/uk-time.js'

const NO_VALUE = '-'

// What an ORS withdrawal shows for its charge: it is never charged (AC4a).
const NO_PAYMENT = '-'

const TAB_KEYS = [
  'application-summary',
  'accreditation-summary',
  'related-requests',
  'application-history'
]

/**
 * RA-813. An ORS withdrawal in Case Management: an operator request holding
 * two ORS withdrawals, posted straight to management-be in one POST as the
 * operator backend sends it (see support/withdraw-overseas-site-api.js).
 *
 *   header    AC1: the site name and ORS id as the title, the application
 *             reference as the caption, the location, "-" for the charge
 *   summary   AC2: the ORS read-only, its interim sites, and the notice
 *             that approval removes them
 *   assign    AC3: assign, reassign, unassign, and change the due date; each
 *             is in Application history
 *   duly make AC4: no payment date to enter, "-" for the charge and payment
 *             reference, the related change requests, then "-" for the
 *             payment date and the due date (12 weeks from the day it is
 *             duly made) in the header
 *   approve   AC5: the caseworker enters the effective date, which may be
 *             in the future
 *   refuse    AC7: refuse the other withdrawal
 *
 * Confirming applicant contact pushes the decision to the operator journey
 * first. It holds no change request for an item posted straight to
 * management-be, so here the push fails with its 404 and the item stays
 * pending contact (as ra-495-add-ors-status-push shows for add-ORS). The
 * granted journey (AC6) and the ORS staying Approved after a refusal (AC8)
 * start from the operator journey and are RA-676's to cover.
 *
 * ORDERING IS LOAD-BEARING: each step is one-way.
 */
describe('RA-813 an ORS withdrawal reviewed in Case Management', () => {
  let request
  let approval
  let refusal
  let dateAdded
  let effectiveYear

  before(async () => {
    request = await submitOrsWithdrawalRequest({
      organisationNamePrefix: 'RA813 Withdraw ORS Ltd',
      withdrawalCount: 2
    })
    ;[approval, refusal] = request.withdrawals
    dateAdded = formatUkHeaderDate(new Date())
    effectiveYear = String(request.payload.accreditationYear)
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  describe('the Applications list', () => {
    before(async () => {
      await workItems.resetFilters()
      await workItems.searchByOrgName(request.organisationName)
    })

    it('lists both withdrawals under one SUB reference, as "Withdraw approved ORS"', async () => {
      expect(await workItems.getTileCount()).toBe(2)
      for (const { site, workItem } of request.withdrawals) {
        await expect(
          workItems.tileField(workItem.id, 'submission-reference')
        ).toHaveText(`${request.submissionReference} (2 requests)`)
        await expect(
          workItems.tileField(workItem.id, 'application-site')
        ).toHaveText(`${site.siteName} (${site.orsId})`)
        await expect(
          workItems.tileField(workItem.id, 'request-type')
        ).toHaveText('Application type: Withdraw approved ORS')
      }
    })
  })

  describe('AC1: the header and tabs', () => {
    before(async () => {
      await workItems.openWorkItem(approval.workItem.id)
    })

    it('titles the header with the site and its reference, shows the location and "-" for the charge', async () => {
      const { site, workItem } = approval
      await expect(detail.withdrawOverseasSiteDetail()).toExist()
      await expect(detail.caseHeaderFieldByKey('title')).toHaveText(
        `${site.siteName} (${site.orsId})`
      )
      await expect(detail.caseHeaderFieldByKey('caption')).toHaveText(
        workItem.applicationReference
      )
      await expect(detail.caseHeaderFieldByKey('location')).toHaveText(
        expect.stringContaining(site.addressLine1)
      )
      await expect(detail.caseHeaderFieldByKey('charge')).toHaveText(NO_PAYMENT)
      expect(await detail.caseHeaderMeta()).toEqual([
        'Application type: Withdraw approved ORS',
        'Status: Not started',
        'Assigned to: Unassigned',
        `Due date: ${NO_VALUE}`,
        `Accreditation number: ${request.payload.accreditationReference}`,
        expect.stringMatching(/^Location: .+/),
        'Material: Plastic',
        `Charge: ${NO_PAYMENT}`,
        `Payment date: ${NO_PAYMENT}`,
        `Submitted by: ${ADD_ORS_SUBMITTED_BY.fullName}`,
        `Submitted on: ${dateAdded}`
      ])
    })

    it('shows the four tabs, Related change applications counting both', async () => {
      expect(await detail.caseTabKeys()).toEqual(TAB_KEYS)
      expect(await detail.isActiveTab('summary')).toBe(true)
      await expect(detail.tab('relatedRequests')).toHaveText(
        'Related change applications (2)'
      )
    })

    it('lists both withdrawals on the Related change applications tab', async () => {
      await detail.gotoRelatedRequests()
      const rows = await detail.relatedRequestsRows()
      expect(rows.map((row) => row.reference).sort()).toEqual(
        request.withdrawals
          .map(({ workItem }) => workItem.applicationReference)
          .sort()
      )
      for (const row of rows) {
        expect(row.type).toBe('Withdraw approved ORS')
      }
    })
  })

  describe('AC2: the Application summary', () => {
    before(async () => {
      await workItems.openWorkItem(approval.workItem.id)
    })

    it('says which ORS the operator wants to withdraw', async () => {
      await expect(detail.withdrawOrsIntro()).toHaveText(
        `The operator wants to withdraw ORS ${approval.site.orsId} from their ${effectiveYear} accreditation.`
      )
    })

    it('shows the ORS read-only', async () => {
      await expect(detail.withdrawOrsDetailValue('site-name')).toHaveText(
        approval.site.siteName
      )
      await expect(detail.withdrawOrsDetailValue('contact-name')).toHaveText(
        approval.site.contactName
      )
    })

    it('lists its interim sites under a notice that approval removes them all', async () => {
      expect(await detail.withdrawOrsInterimSiteNames()).toEqual([
        expect.stringContaining('Gdynia Transfer Hub'),
        expect.stringContaining('Szczecin Sorting')
      ])
      await expect(detail.withdrawOrsInterimSitesNotice()).toHaveText(
        expect.stringContaining('all of its interim sites')
      )
    })
  })

  // AC3. The duly make step below assigns the caller only while nobody holds
  // the item: so this ends unassigned.
  describe('AC3: assignment', () => {
    before(async () => {
      await workItems.openWorkItem(approval.workItem.id)
    })

    it('assigns it to yourself', async () => {
      await detail.assertUnassigned()
      await detail.selfAssign()
      await detail.assertState('Not started')
    })

    it('reassigns it to someone else', async () => {
      await detail.assignTo('stub-caseworker-2')
      await detail.assertAssignedTo('Stub Caseworker Two')
    })

    it('unassigns it', async () => {
      await detail.unassign()
      await detail.assertUnassigned()
    })

    it('records each change in Application history', async () => {
      await detail.gotoAudit()
      await detail.waitForAuditEntryCount('assigned', 2)
      await detail.waitForAuditEntryCount('unassigned', 1)
    })
  })

  describe('AC4: duly making', () => {
    it('asks for no payment date, shows "-" for the charge', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      await detail.clickDulyMake()
      await dulyMaking.assertOnPage()
      await expect(dulyMaking.paymentDateGroup()).not.toExist()
      await expect(dulyMaking.lead()).toHaveText(
        'There is no charge for this application, so there is no payment date to add.'
      )
      expect(await dulyMaking.chargeAmountText()).toBe(NO_PAYMENT)
      expect(await dulyMaking.paymentReferenceText()).toBe(NO_PAYMENT)
    })

    it('lists both withdrawals as related change applications', async () => {
      const rows = await dulyMaking.relatedRows()
      expect(rows.map((row) => row.reference).sort()).toEqual(
        request.withdrawals
          .map(({ workItem }) => workItem.applicationReference)
          .sort()
      )
      for (const row of rows) {
        expect(row.type).toBe('Withdraw approved ORS')
      }
    })

    it('duly makes it with nothing entered', async () => {
      await dulyMaking.submit()
      await dulyMaking.waitForDetailUrl(approval.workItem.id)
      await detail.assertState('Duly made')
      const { payload } = await getWorkItem(approval.workItem.id)
      expect(payload.paymentDate ?? null).toBeNull()
    })

    // AC4b: no payment date shows in the header, and the SLA clock (the same
    // 12 weeks as re-accreditation) starts on the day it is duly made, so the
    // due date is no longer blank.
    it('shows "-" for the payment date and the due date in the header', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      await expect(detail.caseHeaderFieldByKey('payment-date')).toHaveText(
        NO_PAYMENT
      )
      expect((await detail.caseHeaderFieldText('dueOn')).trim()).not.toBe(
        NO_VALUE
      )
    })

    it('records duly making in Application history', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      await detail.gotoAudit()
      await detail.expandAllAuditEntryDetails()
      await detail.assertAuditDetailRow('action-applied', 'Action', 'Duly make')
      await detail.waitForAuditEntryCount('sla-clock-started', 1)
    })
  })

  describe('AC5: approval', () => {
    before(async () => {
      await startAssessment(approval.workItem.id)
    })

    it('asks for the effective date', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      await detail.clickLogDecision()
      await decision.waitForDecisionUrl(approval.workItem.id, TYPE_ID)
      await decision.assertOnPage()
      expect(await decision.hasOutcomeRadio('approved')).toBe(true)
      expect(await decision.hasEffectiveDate()).toBe(true)
    })

    it('approves it with a date later in the accreditation year', async () => {
      await logDecision(approval.workItem.id, 'approved', {
        note: 'RA-813 the withdrawal is in order',
        effectiveDate: { day: '31', month: '12', year: effectiveYear }
      })
      await workItems.openWorkItem(approval.workItem.id)
      expect(await detail.stateTagText()).toBe('Approved')
      expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
      const { payload } = await getWorkItem(approval.workItem.id)
      expect(payload.effectiveDate).toContain(`${effectiveYear}-12-31`)
    })

    it('records the determination in Application history', async () => {
      await detail.gotoAudit()
      await detail.assertAuditEntry('Determination made: Approved')
      await detail.assertAuditEntry('Note added')
    })

    it('cannot confirm contact while the operator journey refuses the push', async () => {
      const id = approval.workItem.id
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

  describe('AC7: refusal', () => {
    before(async () => {
      await dulyMake(refusal.workItem.id, { paymentDate: false })
    })

    // AC3: changing the due date from Duly made assigns the caller and starts
    // assessment (RA-595), so the refusal below has nothing left to start.
    it('changes the due date', async () => {
      const id = refusal.workItem.id
      await workItems.openWorkItem(id)
      const previous = (await detail.caseHeaderFieldText('dueOn')).trim()
      await slaExtend.changeDeadline(id, {
        reason: 'RA-813 ORS withdrawal deadline change',
        date: farFutureDeadline()
      })
      expect(await detail.waitForDueOnToChangeFrom(previous)).not.toBe(previous)
      await detail.assertStateId('assessment-in-progress')
    })

    it('records the due date change in Application history', async () => {
      await workItems.openWorkItem(refusal.workItem.id)
      await detail.gotoAudit()
      await detail.waitForAuditEntryCount('sla-extended', 1)
      await detail.expandAllAuditEntryDetails()
      await detail.assertAuditDetailRow(
        'sla-extended',
        'Reason for change',
        'RA-813 ORS withdrawal deadline change'
      )
    })

    it('refuses the other withdrawal, awaiting applicant contact', async () => {
      await logDecision(refusal.workItem.id, 'refused')
      await workItems.openWorkItem(refusal.workItem.id)
      expect(await detail.stateTagText()).toBe('Refused')
      expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
    })

    it('records the determination in Application history', async () => {
      await detail.gotoAudit()
      await detail.assertAuditEntry('Determination made: Refused')
    })
  })
})
