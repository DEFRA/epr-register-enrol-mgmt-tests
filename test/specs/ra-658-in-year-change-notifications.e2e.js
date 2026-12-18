import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import {
  ADD_ORS_SUBMITTED_BY,
  submitAddOverseasSiteRequest
} from '../support/in-year-change-api.js'
import { dulyMake } from '../support/standard-lifecycle-journey.js'

/**
 * RA-658. The GOV.UK Notify emails of an in-year ORS change are recorded in
 * Application history: each as a notification entry carrying the template,
 * recipient type and the email's content. The stack has no Notify API key, so
 * management-be's no-op client answers and nothing is sent, but the entries
 * are the ones a real send writes.
 *
 * A two-site add-ORS submission is two work items. Its two submission emails
 * are sent once for the whole submission and recorded on both items. Every
 * other email is for the one work item it concerns.
 *
 * The decision emails (approved, refused, withdrawn) go out when applicant
 * contact is confirmed, which needs the operator journey: they are asserted in
 * ra-495-add-ors-operator-journey.e2e.js and
 * ra-676-withdraw-ors-operator-journey.e2e.js.
 *
 * ORDERING IS LOAD-BEARING: each step is one-way.
 */
const OPERATOR_SUBMISSION = 'InYearSubmitted'
const REGULATOR_SUBMISSION = 'InYearRegulatorSubmission'
const DULY_MADE = 'InYearDulyMade'
const OFFICER_ASSIGNMENT = 'InYearOfficerAssignment'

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

describe('RA-658 in-year change notifications', () => {
  let first
  let second

  before(async () => {
    const submission = await submitAddOverseasSiteRequest({
      organisationNamePrefix: 'RA658 In Year Emails Ltd',
      siteCount: 2
    })
    ;[first, second] = submission.workItems
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  describe('submitting', () => {
    it('sends the operator confirmation to the submitter, once for the submission', async () => {
      await openHistory(first.id)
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
        '7c8fe6f6-b6b2-4203-9ea5-920f65dc909c'
      )
    })

    it('records the same submission emails on the other site of the submission', async () => {
      await openHistory(second.id)
      expect(
        (await detail.notificationSentEntriesForTemplate(OPERATOR_SUBMISSION))
          .length
      ).toBe(1)
      expect(await entriesFor(REGULATOR_SUBMISSION)).toBe(1)
    })

    it('records the regulator submission email on the first site', async () => {
      await openHistory(first.id)
      expect(await entriesFor(REGULATOR_SUBMISSION)).toBe(1)
    })
  })

  describe('duly making', () => {
    it('sends the operator the duly made email for that site only', async () => {
      await dulyMake(first.id)
      await openHistory(first.id)
      expect(
        (await detail.notificationSentEntriesForTemplate(DULY_MADE)).length
      ).toBe(1)
      await detail.assertNotificationDetailRowForTemplate(
        'notification-sent',
        DULY_MADE,
        'Recipient',
        ADD_ORS_SUBMITTED_BY.email
      )

      await openHistory(second.id)
      expect(
        (await detail.notificationSentEntriesForTemplate(DULY_MADE)).length
      ).toBe(0)
    })
  })

  describe('assigning', () => {
    it('emails the regulator when an officer is assigned and unassigned', async () => {
      await workItems.openWorkItem(first.id)
      await detail.assignTo('stub-caseworker-2')
      await detail.assertAssignedTo('Stub Caseworker Two')
      await detail.unassign()
      await detail.assertUnassigned()

      await openHistory(first.id)
      // One for the assignment, one for the unassignment.
      expect(await entriesFor(OFFICER_ASSIGNMENT)).toBe(2)
    })
  })
})
