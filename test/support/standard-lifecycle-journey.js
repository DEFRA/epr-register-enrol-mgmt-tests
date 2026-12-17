import { browser, expect } from '@wdio/globals'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import dulyMaking from '../page-objects/duly-making.page.js'
import decision from '../page-objects/decision.page.js'
import confirmContact from '../page-objects/confirm-contact.page.js'
import { utcDateParts } from './uk-time.js'

/**
 * Shared Standard-lifecycle journey steps (RA-495: moved out of
 * `re-accreditation-journey.js`, which re-exports them, so any type on the
 * shared lifecycle can drive them; add-ORS does).
 *
 * THE CANONICAL LIFECYCLE FOR THE WHOLE SUITE. Most specs need a work item
 * parked in some particular state before they can assert anything
 * interesting, and getting a step wrong there fails the spec for a reason
 * with no connection to the behaviour under test — so the run-up lives here
 * once rather than being copied per spec.
 *
 * RA-410 removed Tasks entirely. The journey is now three green
 * call-to-action buttons and nothing else:
 *
 *   submitted              --[ "Duly make" + payment ref/date ]--> duly-made
 *   duly-made  --[ "Assign to yourself and start" ]--> assessment-started
 *   assessment-started --[ "Log decision" + Approved/Refused ]--> approved
 *                                                              / rejected
 *
 * RA-527's follow-up: the start lands on `assessment-started`, which still
 * reads "Duly made" with the purple badge (it used to land on
 * `assessment-in-progress`, "Updated"). A started case only becomes Updated
 * through a determination deadline change or a query response.
 *
 * RA-527 splits each outcome into two steps:
 *
 *   assessment-started --[ "Make determination" + Approved ]-->
 *     approved-pending-contact ("Approved")
 *       --[ "Confirm applicant contact" ]--> approved ("Granted")
 *
 *   assessment-started --[ "Make determination" + Refused ]-->
 *     rejected-pending-contact ("Refused", as the final state reads)
 *       --[ "Confirm applicant contact" ]--> rejected ("Refused")
 *
 * WHAT WENT, AND WHY THE CONSTANTS ARE DELETED RATHER THAN EMPTIED:
 * `DULY_MADE_TASKS`, `ASSESSMENT_TASKS` and `DECISION_TASK` are gone, as is
 * `completeTasks`. Emptying them would let `completeTasks(ASSESSMENT_TASKS)`
 * keep compiling and silently do nothing, stranding items and failing specs
 * several steps later for a reason with no connection to the cause. A
 * deleted export fails at import, immediately and legibly.
 *
 * `driveToAwaitingDecision` is deleted for a different reason: the state
 * still exists in management-be's machine but is an INTERNAL HOP applied
 * server-side inside the single decision call. No affordance parks an item
 * there, so a helper offering to do so would model a journey no caseworker
 * can take. Specs that used it want `driveToAssessmentStarted` (the
 * pre-decision state) or `driveToApproved` / `driveToRefused` (the outcome).
 *
 * All transitions are now UNGATED in management-be — `payment-received` no
 * longer fails with `IncompleteTasks` — so there is nothing to complete
 * before a step, only the step itself.
 */

/**
 * Step 1. Submitted -> Duly made, via the RA-316 CTA and payment-date page.
 *
 * The payment date defaults to TODAY, which is valid — the rule is "today
 * or in the past". Callers wanting a back-dated SLA clock pass `dayOffset`
 * (negative days); the floor is 12 months before today.
 *
 * NOTE FOR SLA ASSERTIONS: the 12-week clock runs from the ENTERED payment
 * date at midnight UTC, not from the moment of completion. An SLA
 * expectation computed from the test clock will be wrong by however far the
 * payment date is back-dated.
 */
export async function dulyMake(workItemId, options = {}) {
  await submitDulyMaking(workItemId, options)
  await detail.assertState('Duly made')
}

/**
 * RA-884. Duly make an item whose query, raised before it was duly made, is
 * still open. Same CTA and page as `dulyMake`, but duly making is a self-loop
 * on `queried` (`duly-make-during-query`): the query stays open, so the item
 * is still Queried afterwards, and Make Determination is then offered.
 */
export async function dulyMakeWhilstQueried(workItemId, options = {}) {
  await submitDulyMaking(workItemId, options)
  await detail.assertStateId('queried')
}

/** Drive the Duly make CTA and payment-date page; see `dulyMake`. */
async function submitDulyMaking(
  workItemId,
  { dayOffset = 0, paymentDate = true } = {}
) {
  await workItems.openWorkItem(workItemId)
  // The precondition is asserted as "the CTA is here", not as a state name,
  // because duly making has TWO entry points: `submitted`, and `updated`
  // where the application was queried during duly-making and then
  // resubmitted. Pinning a display name would make this helper unusable from
  // the second one — and "Updated" is ambiguous anyway, since
  // `assessment-in-progress` shares it (as "Duly made" is, since
  // `assessment-started` shares that).
  expect(await detail.hasDulyMakeCta()).toBe(true)
  await detail.clickDulyMake()
  await dulyMaking.assertOnPage()
  // RA-782: a type that is never charged (an ORS update) has no payment date
  // to enter: pass `paymentDate: false`.
  if (paymentDate) {
    await dulyMaking.setPaymentDate(utcDateParts(new Date(), dayOffset))
  }
  await dulyMaking.submit()
  await dulyMaking.waitForDetailUrl(workItemId)
}

/**
 * Step 2. Duly made -> started (`assessment-started`, which still reads "Duly
 * made"), via "Assign to yourself and start".
 *
 * REQUIRES THE ITEM TO BE HELD BY SOMEONE ELSE OR NOBODY — management-fe only
 * renders the self-assign button when the caller does not hold the case.
 *
 * RA-595 ("switch" step). The transition the button applies is now
 * `start-assessment` ("Assessment started"), not `payment-received`. The
 * old `startAssessmentViaAction` helper, which clicked a
 * `payment-received` action button, is gone: management-fe no longer
 * renders that button, and the self-assign flow is the one shared way in.
 *
 * Asserts the RAW state id rather than the display name, because RA-527's
 * follow-up gives `assessment-started` and `duly-made` the same display name
 * ("Duly made"): `assertState('Duly made')` cannot tell them apart and would
 * pass against the wrong one. (Before it, the start landed on
 * `assessment-in-progress`, "Updated".)
 */
export async function startAssessment(workItemId) {
  await workItems.openWorkItem(workItemId)
  expect(await detail.hasAssignmentControl('selfAssign')).toBe(true)
  await detail.selfAssignAndStart()
  await detail.assertStateId('assessment-started')
}

/**
 * Step 3. Started (or Updated) -> Approved (step 1) / Refused, via "Make
 * determination".
 *
 * `outcome` is `'approved'` or `'refused'` — the words on the RADIOS, which
 * is what a spec author is reading off the screen. "REFUSED" IS A LABEL
 * CHANGE ONLY: the state underneath is still `rejected`, which is why the
 * state-id assertion below maps the two. Do not "fix" that mapping to match.
 *
 * RA-527: an approval is now STEP 1 OF TWO. It lands in
 * `approved-pending-contact` (tagged "Approved"), with re-accreditation's number minted
 * (add-ORS mints none) but nothing applied — the operator still sees their old status. Granted needs
 * step 2, `confirmApplicantContact` below. A refusal is the same: it lands
 * in `rejected-pending-contact` (also tagged "Refused"), and the final
 * Refused needs step 2.
 *
 * One click covers both internal hops. management-be applies
 * `assessment-started` (or `assessment-in-progress`) `-> awaiting-decision
 * -> <outcome state>` inside
 * the single call, so there is no intermediate page and nothing to assert
 * between them.
 */
export async function logDecision(
  workItemId,
  outcome,
  { note, effectiveDate } = {}
) {
  const outcomeStateId = {
    approved: 'approved-pending-contact',
    refused: 'rejected-pending-contact'
  }[outcome]
  if (!outcomeStateId) {
    throw new Error(
      `Unknown decision outcome "${outcome}" (expected "approved" or "refused")`
    )
  }
  await workItems.openWorkItem(workItemId)
  expect(await detail.hasLogDecisionCta()).toBe(true)
  await detail.clickLogDecision()
  await decision.assertOnPage()
  const expectedLanding = landingAfterDecision(await currentTypeId(), outcome)
  await decision.selectOutcome(outcome)
  // RA-495 AC6: an approval needs its effective date ({ day, month, year }).
  // RA-854: re-accreditation's starts filled in, so that default is kept unless
  // the caller names a date; add-ORS starts empty and takes today.
  if (outcome === 'approved' && (await decision.hasEffectiveDate())) {
    const { day } = await decision.readEffectiveDate()
    if (effectiveDate || !day) {
      await decision.setEffectiveDate(effectiveDate)
    }
  }
  // The note is OPTIONAL and most callers omit it — they only want the item
  // parked in a decided state. RA-203 is the spec that cares, and it passes
  // one so the Decision email's `decision_notes` personalisation has something
  // to carry. See the ordering note on `decision.page.js`: management-fe posts
  // the note before the decision precisely so the notification hook reads it.
  if (note !== undefined) {
    await decision.setNote(note)
  }
  await decision.submit()
  // RA-812 AC04: an ORS withdrawal's approval goes straight on to Confirm
  // applicant contact; every other decision returns to the detail page.
  // Asserted, so neither can drift unnoticed. Callers expect to be left on
  // the detail page, so go back to it.
  const landed = await decision.waitForDetailOrConfirmContactUrl(workItemId)
  expect(landed).toBe(expectedLanding)
  if (landed === 'confirm-contact') {
    await workItems.openWorkItem(workItemId)
  }
  await detail.assertStateId(outcomeStateId)
}

/** The type id in the Make determination page's URL: `/work-items/{typeId}/{id}/decision`. */
async function currentTypeId() {
  const { pathname } = new URL(await browser.getUrl())
  return decodeURIComponent(pathname.split('/')[2])
}

/**
 * RA-812 AC04 (decision 3): only an ORS withdrawal's approval goes on to
 * Confirm applicant contact.
 */
function landingAfterDecision(typeId, outcome) {
  return typeId === 'withdraw-overseas-site' && outcome === 'approved'
    ? 'confirm-contact'
    : 'detail'
}

/**
 * Submitted -> Duly made -> started (`assessment-started`, still "Duly
 * made"). Renamed from `driveToAssessmentInProgress` by RA-527's follow-up,
 * because the start no longer reaches `assessment-in-progress`.
 *
 * Leaves the browser on the detail page with the "Log decision" CTA
 * available and the case assigned to the logged-in user.
 */
export async function driveToAssessmentStarted(workItemId) {
  await dulyMake(workItemId)
  await startAssessment(workItemId)
}

/**
 * RA-527. The whole journey through step 1 of an approval:
 * `approved-pending-contact` ("Approved" on screen). For re-accreditation
 * the accreditation number is minted and shown to the regulator. The persistent "Application
 * approved" banner and the "Confirm applicant contact" button are on the
 * page, and the operator's status is unchanged.
 *
 * Leaves the browser on the detail page.
 */
export async function driveToApprovedPendingContact(workItemId) {
  await driveToAssessmentStarted(workItemId)
  await logDecision(workItemId, 'approved')
  await detail.assertState('Approved')
  expect(await detail.hasPendingContactBanner()).toBe(true)
  expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
}

/**
 * RA-527. The whole journey through step 1 of a refusal:
 * `rejected-pending-contact` ("Refused" on screen, the same label as the
 * final `rejected`, so the state id, which `logDecision` asserts, is what
 * tells them apart). No number is minted, the persistent "Application
 * refused" banner and the "Confirm applicant contact" button are on the
 * page, and the operator's status is unchanged.
 *
 * Leaves the browser on the detail page.
 */
export async function driveToRefusedPendingContact(workItemId) {
  await driveToAssessmentStarted(workItemId)
  await logDecision(workItemId, 'refused')
  await detail.assertState('Refused')
  expect(await detail.hasPendingContactBanner()).toBe(true)
  expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
}

// RA-527. Where step 2 lands from each step 1 state.
const CONFIRMED_STATE_IDS = {
  'approved-pending-contact': 'approved',
  'rejected-pending-contact': 'rejected'
}

/**
 * RA-527. Step 2, for either outcome: Approved (pending contact) -> Granted,
 * or Refused (pending contact) -> Refused, via "Confirm applicant contact",
 * ticking "I have contacted the applicant about the decision" and "Confirm
 * and continue".
 *
 * THIS is the moment the outcome is applied: the operator journey is told
 * (its status becomes Approved / Rejected, shown to the operator as GRANTED
 * / REFUSED) and the SLA clock stops. For a re-accreditation approval
 * publishing is queued and the Decision email is sent; a refusal sends no
 * email. The detail page
 * then shows the one-time "Applicant contacted" flash.
 *
 * The redirect wait is long because management-be pushes to the operator
 * journey BEFORE it writes, retrying for up to ~28s when that is slow.
 *
 * Leaves the browser on the detail page.
 */
export async function confirmApplicantContact(workItemId) {
  await workItems.openWorkItem(workItemId)
  const pendingStateId = await detail.stateId()
  const confirmedStateId = CONFIRMED_STATE_IDS[pendingStateId]
  if (!confirmedStateId) {
    throw new Error(
      `Work item ${workItemId} is not pending applicant contact (state "${pendingStateId}")`
    )
  }
  expect(await detail.hasConfirmApplicantContactCta()).toBe(true)
  await detail.clickConfirmApplicantContact()
  await confirmContact.assertOnPage()
  await confirmContact.tickContacted()
  await confirmContact.submit()
  await confirmContact.waitForDetailUrl(workItemId)
  await detail.assertStateId(confirmedStateId)
}

/**
 * The whole journey through to `approved` ("Granted" on screen): step 1
 * (`driveToApprovedPendingContact`) then step 2 (`confirmApplicantContact`).
 */
export async function driveToApproved(workItemId) {
  await driveToApprovedPendingContact(workItemId)
  await confirmApplicantContact(workItemId)
}

/**
 * The whole journey through to `rejected` ("Refused" on screen): step 1
 * (`driveToRefusedPendingContact`) then step 2 (`confirmApplicantContact`).
 */
export async function driveToRefused(workItemId) {
  await driveToRefusedPendingContact(workItemId)
  await confirmApplicantContact(workItemId)
}
