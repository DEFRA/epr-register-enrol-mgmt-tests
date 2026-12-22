import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import slaExtend from '../page-objects/sla-extend.page.js'
import {
  ADD_ORS_SUBMITTED_BY,
  submitTonnageBandUpgradeRequest
} from '../support/in-year-change-api.js'
import { farFutureDeadline } from '../support/sla-extend-date.js'
import {
  dulyMake,
  startAssessment
} from '../support/standard-lifecycle-journey.js'

/**
 * RA-840. The GOV.UK Notify emails of a tonnage band upgrade are recorded in
 * Application history: each as a notification entry carrying the template,
 * recipient type and the email's content. The stack has no Notify API key, so
 * management-be's no-op client answers and nothing is sent, but the entries
 * are the ones a real send writes.
 *
 * The decision emails (approved, refused) go out when applicant contact is
 * confirmed, which needs the operator journey: they are asserted in
 * ra-499-838-tonnage-upgrade.e2e.js.
 *
 * ORDERING IS LOAD-BEARING: each step is one-way.
 */
const OPERATOR_SUBMISSION = 'TonnageSubmitted'
const REGULATOR_SUBMISSION = 'TonnageRegulatorSubmission'
const DULY_MADE = 'TonnageDulyMade'
const OFFICER_ASSIGNMENT = 'TonnageOfficerAssignment'
const SLA_EXTENDED = 'TonnageSlaExtended'

/** The entries for `template`, whether it was sent or skipped for want of an address. */
async function entriesFor(template) {
  const sent = await detail.notificationSentEntriesForTemplate(template)
  const skipped = await detail.notificationEntriesForTemplate(
    'notification-skipped',
    template
  )
  return sent.length + skipped.length
}

async function openHistory(workItemId) {
  await workItems.openWorkItem(workItemId)
  await detail.gotoAudit()
  await detail.expandAllAuditEntryDetails()
}

describe('RA-840 tonnage upgrade notifications', () => {
  let workItemId

  before(async () => {
    const submission = await submitTonnageBandUpgradeRequest({
      organisationNamePrefix: 'RA840 Tonnage Emails Ltd'
    })
    workItemId = submission.workItem.id
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  describe('submitting', () => {
    it('sends the operator confirmation to the submitter, once', async () => {
      await openHistory(workItemId)
      expect(
        (await detail.notificationSentEntriesForTemplate(OPERATOR_SUBMISSION))
          .length
      ).toBe(1)
      await detail.assertNotificationDetailRowForTemplate(
        'notification-sent',
        OPERATOR_SUBMISSION,
        'Recipient',
        ADD_ORS_SUBMITTED_BY.email
      )
      await detail.assertNotificationDetailRowForTemplate(
        'notification-sent',
        OPERATOR_SUBMISSION,
        'Recipient type',
        'Operator'
      )
    })

    it('records the Notify template the email was built from', async () => {
      await detail.assertNotificationDetailRowForTemplate(
        'notification-sent',
        OPERATOR_SUBMISSION,
        'Template ID',
        'b769560c-4836-473d-820b-d4d6fe6ae866'
      )
    })

    it('records the regulator submission email', async () => {
      expect(await entriesFor(REGULATOR_SUBMISSION)).toBe(1)
    })
  })

  describe('duly making', () => {
    it('sends the operator the duly made email', async () => {
      await dulyMake(workItemId)
      await openHistory(workItemId)
      expect(
        (await detail.notificationSentEntriesForTemplate(DULY_MADE)).length
      ).toBe(1)
      await detail.assertNotificationDetailRowForTemplate(
        'notification-sent',
        DULY_MADE,
        'Recipient',
        ADD_ORS_SUBMITTED_BY.email
      )
    })
  })

  describe('assigning', () => {
    it('emails the regulator when an officer is assigned and unassigned', async () => {
      await workItems.openWorkItem(workItemId)
      await detail.assignTo('stub-caseworker-2')
      await detail.assertAssignedTo('Stub Caseworker Two')
      await detail.unassign()
      await detail.assertUnassigned()
      await openHistory(workItemId)
      // One for the assignment, one for the unassignment.
      expect(await entriesFor(OFFICER_ASSIGNMENT)).toBe(2)
    })
  })

  describe('changing the deadline', () => {
    it('sends the operator the assessment period extended email', async () => {
      await startAssessment(workItemId)
      await slaExtend.changeDeadline(workItemId, {
        reason: 'RA-840 notification check',
        date: farFutureDeadline()
      })
      await openHistory(workItemId)
      expect(
        (await detail.notificationSentEntriesForTemplate(SLA_EXTENDED)).length
      ).toBe(1)
      await detail.assertNotificationDetailRowForTemplate(
        'notification-sent',
        SLA_EXTENDED,
        'Recipient',
        ADD_ORS_SUBMITTED_BY.email
      )
    })
  })
})
