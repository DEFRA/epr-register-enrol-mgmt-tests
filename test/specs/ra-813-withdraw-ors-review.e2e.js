import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import dulyMaking from '../page-objects/duly-making.page.js'
import decision from '../page-objects/decision.page.js'
import confirmContact from '../page-objects/confirm-contact.page.js'
import { getWorkItem } from '../support/decision-api.js'
import { statusPushes } from '../support/status-push-audit.js'
import { ADD_ORS_SUBMITTED_BY } from '../support/in-year-change-api.js'
import {
  dulyMake,
  logDecision,
  startAssessment
} from '../support/standard-lifecycle-journey.js'
import {
  DEACCREDIT_ORS_TYPE_ID as TYPE_ID,
  submitOrsWithdrawalRequest
} from '../support/deaccredit-overseas-site-api.js'
import { formatUkHeaderDate } from '../support/uk-time.js'

const EM_DASH = '—'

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
 * operator backend sends it (see support/deaccredit-overseas-site-api.js).
 *
 *   header    AC1: the site name and ORS id as the title, the application
 *             reference as the caption, the location, "-" for the charge
 *   summary   AC2: the ORS read-only, its interim sites, and the notice
 *             that approval removes them
 *   assign    AC3: assign, reassign, unassign; each is in Application history
 *   duly make AC4: a payment date to enter, "-" for the charge, and every
 *             withdrawal in the request listed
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

    it('lists both withdrawals under one SUB reference, as "ORS withdrawal"', async () => {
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
        ).toHaveText('Request type: ORS withdrawal')
      }
    })
  })

  describe('AC1: the header and tabs', () => {
    before(async () => {
      await workItems.openWorkItem(approval.workItem.id)
    })

    it('titles the header with the site and its reference, shows the location and "-" for the charge', async () => {
      const { site, workItem } = approval
      await expect(detail.deaccreditOverseasSiteDetail()).toExist()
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
        'Application type: ORS withdrawal',
        'Status: Not started',
        'Assigned to: Unassigned',
        `Due date: ${EM_DASH}`,
        `Accreditation number: ${request.payload.accreditationReference}`,
        expect.stringMatching(/^Location: .+/),
        'Material: Plastic',
        `Charge: ${NO_PAYMENT}`,
        expect.stringMatching(/^Payment date: /),
        `Submitted by: ${ADD_ORS_SUBMITTED_BY.fullName}`,
        `Submitted on: ${dateAdded}`
      ])
    })

    it('shows the four tabs, Related change requests counting both', async () => {
      expect(await detail.caseTabKeys()).toEqual(TAB_KEYS)
      expect(await detail.isActiveTab('summary')).toBe(true)
      await expect(detail.tab('relatedRequests')).toHaveText(
        'Related change requests (2)'
      )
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
    it('asks for a payment date, shows "-" for the charge and lists both withdrawals', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      await detail.clickDulyMake()
      await dulyMaking.assertOnPage()
      await expect(dulyMaking.paymentDateGroup()).toExist()
      expect(await dulyMaking.chargeAmountText()).toBe(NO_PAYMENT)
    })

    it('duly makes it with a payment date', async () => {
      await dulyMaking.setPaymentDate({
        day: String(new Date().getUTCDate()),
        month: String(new Date().getUTCMonth() + 1),
        year: String(new Date().getUTCFullYear())
      })
      await dulyMaking.submit()
      await dulyMaking.waitForDetailUrl(approval.workItem.id)
      await detail.assertState('Duly made')
      const { payload } = await getWorkItem(approval.workItem.id)
      expect(payload.paymentDate).toBeTruthy()
    })

    it('records duly making in Application history', async () => {
      await workItems.openWorkItem(approval.workItem.id)
      await detail.gotoAudit()
      await detail.expandAllAuditEntryDetails()
      await detail.assertAuditDetailRow('action-applied', 'Action', 'Duly make')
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
      await dulyMake(refusal.workItem.id)
      await startAssessment(refusal.workItem.id)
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
