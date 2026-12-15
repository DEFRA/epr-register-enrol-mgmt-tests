import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import decision from '../page-objects/decision.page.js'
import confirmContact from '../page-objects/confirm-contact.page.js'
import { submitAddOverseasSiteRequest } from '../support/in-year-change-api.js'
import { getWorkItem } from '../support/decision-api.js'
import {
  statusPushes,
  waitForStatusPushOf
} from '../support/status-push-audit.js'
import {
  createOperatorBackedWorkItem,
  waitForOperatorApplicationStatus
} from '../support/operator-backend-api.js'
import {
  confirmApplicantContact,
  createReAccreditation,
  dulyMake,
  dulyMakeWhilstQueried,
  logDecision
} from '../support/re-accreditation-journey.js'
import {
  raiseAddOrsQuery,
  raiseQuery,
  resumeFromQuery
} from '../support/query-resubmission.js'

/**
 * RA-884 — duly make and make a determination whilst a query is open.
 *
 * A queried application no longer stalls until the operator replies. While
 * it is Queried the regulator sees the CTA its pre-query stage would show:
 *
 *   - queried BEFORE duly making: Duly make only (AC05/AC10/grill 11). Duly
 *     making is a self-loop on `queried` (`duly-make-during-query`), so the
 *     query stays open (grill 12) and Make Determination is then offered;
 *   - queried AFTER duly making: Make Determination (grill 13).
 *
 * The Make determination page shows a GOV.UK "Important" banner while a query
 * is open, directly under the H1, with the "final" warning kept below it
 * (AC01/AC04/grill 14), and no banner otherwise (AC03). Submitting closes the
 * query (AC06): the history records "Query closed by determination"
 * (`queried → awaiting-decision`) and management-be flags the determination
 * `queryOpen: "true"` (AC08). The operator can no longer respond.
 *
 * WHY RE-ACCREDITATION IS CREATED THROUGH THE OPERATOR BACKEND (Path B):
 * management-be closes the query and records the determination in ONE write,
 * then tells the operator backend the query is closed (audited as
 * `status-push-sent`, `-skipped` or `-failed`). Confirm applicant contact
 * pushes an undelivered close again first, and fails until it lands, because
 * the operator backend refuses the outcome while its query is open. Only an
 * item that backend holds can take the close, so only such an item can be
 * granted or refused (see the add-ORS block below for one it cannot take).
 *
 * WHY ADD-ORS STOPS SHORT OF CONFIRMING CONTACT: the suite can seed an
 * independent add-ORS item only straight into management-be (Path A,
 * `submitAddOverseasSiteRequest`). The operator journey holds no change
 * request for it, so the close push is refused (404): the determination
 * stands with the failed push recorded, and confirm applicant contact fails
 * on the undelivered close, changing nothing. An operator-journey add-ORS
 * item exists only on the shared seeded in-year change organisation, which
 * serial specs reset and reuse, so it is deliberately not used here. The
 * add-ORS block covers the CTAs, the banner, the determination's close and
 * that an undelivered close blocks confirm applicant contact.
 *
 * ORDERING IS LOAD-BEARING within each block: its `it`s share one work item
 * and each step is one-way. Every block seeds its own items.
 */

const OPEN_QUERY_BANNER_TEXT =
  'There is an open query on this application. If you make a determination, the query will be closed and the operator will no longer be able to respond.'
const FINAL_WARNING = 'This determination is final and it cannot be changed.'
const QUERY_CLOSED = 'Query closed by determination'
const CLOSE_QUERY_ACTION_ID = 'close-query-for-determination'
const DULY_MAKE_WHILST_QUERIED_ACTION_ID = 'duly-make-during-query'
const ADD_ORS = 'add-overseas-site'

/**
 * Open the Make determination page from the detail page's CTA and assert the
 * open-query banner: its title and confirmed copy, directly under the H1,
 * with the "final" warning still there below it and above the form.
 */
async function assertDecisionPageWithOpenQueryBanner(workItemId, typeId) {
  await workItems.openWorkItem(workItemId)
  await detail.clickLogDecision()
  await decision.waitForDecisionUrl(workItemId, typeId)
  await decision.assertOnPage()
  expect(await decision.hasOpenQueryBanner()).toBe(true)
  expect(await decision.openQueryBannerTitle()).toBe('Important')
  expect(await decision.openQueryBannerText()).toBe(OPEN_QUERY_BANNER_TEXT)
  await expect(decision.warning()).toBeDisplayed()
  expect(await decision.warningTextText()).toBe(FINAL_WARNING)
  expect(await decision.blockOrder()).toEqual([
    'heading',
    'open-query-banner',
    'warning',
    'form'
  ])
}

/**
 * AC03. The same page with no open query: no banner. The warning and the
 * order of what remains are the positive hooks, so the absence cannot pass
 * against a page that failed to render.
 */
async function assertDecisionPageWithoutOpenQueryBanner(workItemId, typeId) {
  await workItems.openWorkItem(workItemId)
  await detail.clickLogDecision()
  await decision.waitForDecisionUrl(workItemId, typeId)
  await decision.assertOnPage()
  expect(await decision.warningTextText()).toBe(FINAL_WARNING)
  expect(await decision.hasOpenQueryBanner()).toBe(false)
  expect(await decision.blockOrder()).toEqual(['heading', 'warning', 'form'])
}

/** Queried and never duly made: Duly make only, no Make Determination. */
async function assertOnlyDulyMakeOffered(workItemId) {
  await workItems.openWorkItem(workItemId)
  await detail.assertStateId('queried')
  expect(await detail.hasDulyMakeCta()).toBe(true)
  expect(await detail.hasLogDecisionCta()).toBe(false)
}

/** Queried and duly made: Make Determination, and Duly make no longer. */
async function assertMakeDeterminationOffered(workItemId) {
  await workItems.openWorkItem(workItemId)
  await detail.assertStateId('queried')
  expect(await detail.hasLogDecisionCta()).toBe(true)
  expect(await detail.hasDulyMakeCta()).toBe(false)
}

/**
 * AC06/AC08. The determination closed the query: the history shows the close
 * as its own applied action, and management-be flagged the determination as
 * made whilst a query was open (a detail the history page does not render,
 * so it is read from management-be).
 */
async function assertQueryClosedByDetermination(workItemId) {
  await workItems.openWorkItem(workItemId)
  await detail.gotoAudit()
  expect(await detail.appliedActionNames()).toContain(QUERY_CLOSED)
  expect(await detail.appliedTransitions()).toContain(
    'queried → awaiting-decision'
  )

  const { auditLog } = await getWorkItem(workItemId)
  const determination = auditLog.find(
    (entry) => entry.action === 'determination-made'
  )
  expect(determination?.details?.queryOpen).toBe('true')
}

/**
 * AC06. The query is closed: Query is not offered on the pending-contact item
 * (Confirm applicant contact is, so the page did render), and management-be
 * refuses the operator's response with a 409.
 *
 * The response is sent straight to management-be as the operator service.
 * Elsewhere a Path B item is resubmitted through the operator backend, to keep
 * the two consistent; a refused call changes nothing, and it is management-be's
 * refusal that is under test.
 */
async function assertQueryNoLongerAnswerable(workItemId) {
  await workItems.openWorkItem(workItemId)
  expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
  expect(await detail.hasAction('query')).toBe(false)
  await expect(resumeFromQuery(workItemId)).rejects.toThrow(/returned 409/)
}

/**
 * The `status-push-failed` entries for the determination's close of the query:
 * the operator journey refused it (as a Path A item, 404).
 */
async function closePushFailures(workItemId) {
  return (await statusPushes(workItemId)).filter(
    (entry) =>
      entry.action === 'status-push-failed' &&
      entry.details?.actionId === CLOSE_QUERY_ACTION_ID &&
      entry.details?.toStateId === 'awaiting-decision'
  )
}

describe('RA-884 duly make and determination whilst a query is open', () => {
  before(async () => {
    await login.login()
    // RA-299: a bare landing defaults to assigned-to-me, which would hide a
    // freshly created, unassigned item.
    await workItems.resetFilters()
  })

  after(async () => {
    await login.logout()
  })

  describe('re-accreditation queried before it was duly made: duly make, then approve', () => {
    let application
    let workItemId

    before(async () => {
      application = await createOperatorBackedWorkItem()
      workItemId = application.id
      await raiseQuery(workItemId, {
        reason: 'RA-884: please resend the business plan.'
      })
    })

    it('offers only Duly make while it is queried and not duly made', async () => {
      await assertOnlyDulyMakeOffered(workItemId)
    })

    it('duly making leaves the query open', async () => {
      await dulyMakeWhilstQueried(workItemId)
      await detail.assertState('Queried')
      await detail.gotoAudit()
      expect(await detail.appliedTransitions()).toContain('queried → queried')
      // The self-loop is duly making's, not some other action on `queried`.
      expect(await detail.appliedActionNames()).toContain('Duly make')
      const { auditLog } = await getWorkItem(workItemId)
      expect(
        auditLog.some(
          (entry) =>
            entry.action === 'action-applied' &&
            entry.details?.actionId === DULY_MAKE_WHILST_QUERIED_ACTION_ID
        )
      ).toBe(true)
    })

    it('then offers Make Determination instead of Duly make', async () => {
      await assertMakeDeterminationOffered(workItemId)
    })

    it('shows the open-query banner directly under the heading, above the final warning', async () => {
      await assertDecisionPageWithOpenQueryBanner(workItemId)
    })

    it('approves it, closing the query', async () => {
      // Duly making's post-commit push runs in the background; let it land
      // first, so it cannot reach the operator backend after the close.
      await waitForStatusPushOf(workItemId, DULY_MAKE_WHILST_QUERIED_ACTION_ID)
      // `logDecision` asserts the item lands in `approved-pending-contact`.
      await logDecision(workItemId, 'approved')
      await detail.assertState('Approved')
    })

    it('records "Query closed by determination" and flags the determination', async () => {
      await assertQueryClosedByDetermination(workItemId)
    })

    it('no longer offers Query, and refuses the operator response', async () => {
      await assertQueryNoLongerAnswerable(workItemId)
    })

    it('told the operator backend, whose application now awaits the decision', async () => {
      await waitForOperatorApplicationStatus(application, 'AwaitingDecision')
    })

    it('confirming applicant contact grants it', async () => {
      // The close reached the operator backend first, so step 2's approval
      // push is accepted rather than refused as "still queried".
      await confirmApplicantContact(workItemId)
      await detail.assertState('Granted')
    })
  })

  describe('re-accreditation queried after it was duly made: refuse', () => {
    let application
    let workItemId

    before(async () => {
      application = await createOperatorBackedWorkItem()
      workItemId = application.id
      await dulyMake(workItemId)
      // As ra-606: let the duly-made push land before querying.
      await waitForOperatorApplicationStatus(application, 'DulyMade')
      await raiseQuery(workItemId, {
        reason: 'RA-884: please confirm the PRN tonnage.'
      })
      await waitForOperatorApplicationStatus(application, 'Queried')
    })

    it('offers Make Determination while it is queried, and not Duly make', async () => {
      await assertMakeDeterminationOffered(workItemId)
    })

    it('shows the open-query banner directly under the heading, above the final warning', async () => {
      await assertDecisionPageWithOpenQueryBanner(workItemId)
    })

    it('refuses it, closing the query', async () => {
      // `logDecision` asserts the item lands in `rejected-pending-contact`.
      await logDecision(workItemId, 'refused')
      await detail.assertState('Refused')
    })

    it('records "Query closed by determination" and flags the determination', async () => {
      await assertQueryClosedByDetermination(workItemId)
    })

    it('no longer offers Query, and refuses the operator response', async () => {
      await assertQueryNoLongerAnswerable(workItemId)
    })

    it('told the operator backend, whose application is no longer queried', async () => {
      await waitForOperatorApplicationStatus(application, 'AwaitingDecision')
    })
  })

  describe('re-accreditation with no open query: no banner', () => {
    it('shows no banner on a duly made application', async () => {
      const { id } = await createReAccreditation('RA-884 No Query Ltd')
      await dulyMake(id)
      await assertDecisionPageWithoutOpenQueryBanner(id)
    })

    it('shows no banner once the operator has answered the query', async () => {
      // Queried after duly making, then answered: it resumes straight to
      // assessment (RA-523), and the query is no longer open.
      const { id } = await createReAccreditation('RA-884 Answered Query Ltd')
      await dulyMake(id)
      await raiseQuery(id, { reason: 'RA-884: please resend the plan.' })
      await resumeFromQuery(id)
      await workItems.openWorkItem(id)
      await detail.assertStateId('assessment-in-progress')
      await assertDecisionPageWithoutOpenQueryBanner(id)
    })
  })

  describe('add-ORS (in-year change)', () => {
    let queriedFirst
    let queriedAfter
    let noQuery

    before(async () => {
      const submission = await submitAddOverseasSiteRequest({
        organisationNamePrefix: 'RA884 Add ORS Open Query Ltd',
        siteCount: 3
      })
      ;[queriedFirst, queriedAfter, noQuery] = submission.workItems
      await dulyMake(queriedAfter.id)
      await dulyMake(noQuery.id)
      await raiseAddOrsQuery(queriedFirst.id, {
        reason: 'RA-884: please confirm the ORS address.'
      })
      await raiseAddOrsQuery(queriedAfter.id, {
        reason: 'RA-884: please upload the BES certificate.'
      })
    })

    it('offers only Duly make while it is queried and not duly made', async () => {
      await assertOnlyDulyMakeOffered(queriedFirst.id)
    })

    it('duly making leaves the query open, then offers Make Determination', async () => {
      await dulyMakeWhilstQueried(queriedFirst.id)
      await assertMakeDeterminationOffered(queriedFirst.id)
    })

    it('shows the open-query banner once duly made whilst queried', async () => {
      await assertDecisionPageWithOpenQueryBanner(queriedFirst.id, ADD_ORS)
    })

    it('offers Make Determination, with the banner, when queried after duly making', async () => {
      await assertMakeDeterminationOffered(queriedAfter.id)
      await assertDecisionPageWithOpenQueryBanner(queriedAfter.id, ADD_ORS)
    })

    it('shows no banner with no open query', async () => {
      await assertDecisionPageWithoutOpenQueryBanner(noQuery.id, ADD_ORS)
    })

    it('an undelivered close blocks confirm applicant contact', async () => {
      // Path A: the operator journey holds no change request for this item,
      // so it refuses (404) the close the determination pushes after its
      // write. The determination stands; the close is recorded as undelivered.
      // `logDecision` asserts the item lands in `rejected-pending-contact`.
      await logDecision(queriedAfter.id, 'refused')
      await assertQueryClosedByDetermination(queriedAfter.id)
      expect(await closePushFailures(queriedAfter.id)).toHaveLength(1)

      // Confirm applicant contact pushes the close again first, which is
      // refused again, so it fails with nothing changed: no outcome push, no
      // contact recorded, still pending contact.
      await workItems.openWorkItem(queriedAfter.id)
      await detail.clickConfirmApplicantContact()
      await confirmContact.waitForConfirmUrl(queriedAfter.id, ADD_ORS)
      await confirmContact.tickContacted()
      await confirmContact.submit()
      await expect(confirmContact.failureBanner()).toBeDisplayed()

      expect(await closePushFailures(queriedAfter.id)).toHaveLength(2)
      const { stateId, auditLog } = await getWorkItem(queriedAfter.id)
      expect(stateId).toBe('rejected-pending-contact')
      expect(
        auditLog.filter(
          (entry) =>
            entry.action === 'applicant-contacted' ||
            (entry.action.startsWith('status-push') &&
              entry.details?.actionId === 'confirm-contact-rejected')
        )
      ).toEqual([])
    })
  })
})
