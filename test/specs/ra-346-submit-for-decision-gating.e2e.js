import { browser, expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import decision from '../page-objects/decision.page.js'
import {
  createReAccreditation,
  driveToAssessmentStarted
} from '../support/re-accreditation-journey.js'
import { raiseQuery } from '../support/query-resubmission.js'

/**
 * RA-346 (issue 1), re-pointed by RA-410 — the route to a determination is
 * gated on STATE, not on task completion.
 *
 * WHAT THIS SPEC USED TO ASSERT: that "Submit for decision" was withheld
 * until every `assessment-in-progress` task was complete, that completing two
 * of three did not unlock it, and that a direct POST to
 * `/actions/submit-for-decision` returned 409 while any task was outstanding.
 *
 * WHY IT CHANGED: RA-410 deleted Tasks, so `requiresAllTasksComplete` is gone
 * from every transition and there is no task gate left to test. The file is
 * kept rather than deleted because the UNDERLYING concern survives and is
 * still worth an end-to-end regression: a caseworker must not reach a
 * determination from a state that has no business producing one, and hiding a
 * button is not a control if the route behind it still answers.
 *
 * WHAT IT ASSERTS NOW:
 *   1. `submit-for-decision` is no longer caller-invocable — absent from
 *      `availableActions`, and the generic apply-action route refuses it.
 *   2. The "Log decision" CTA appears once the case is started
 *      (`assessment-started`), not before, and (RA-884 AC13) stays while
 *      the duly made item is queried.
 *   3. The Log decision route itself refuses from the wrong state, not just
 *      the CTA.
 *
 * management-be now applies `assessment-started` (or
 * `assessment-in-progress`) `-> awaiting-decision -> approved/rejected` inside
 * one call, so `submit-for-decision` has no caller left to invoke it: a manual
 * button parking an item in `awaiting-decision` would strand it.
 *
 * RA-527's follow-up: "Assign to yourself and start" now lands on
 * `assessment-started` (still "Duly made"), not `assessment-in-progress`, so
 * this spec's started case — and the refused direct POST — are exercised from
 * `assessment-started`.
 */
describe('RA-346/RA-410 The decision route is gated on state, not on tasks', () => {
  let workItemId

  before(async () => {
    await login.login()
    ;({ id: workItemId } = await createReAccreditation(
      'Submit For Decision Gate'
    ))
  })

  after(async () => {
    await login.logout()
  })

  describe('while the item is still in submitted', () => {
    it('does not offer the Log decision CTA', async () => {
      await workItems.openWorkItem(workItemId)
      expect(await detail.hasLogDecisionCta()).toBe(false)
    })

    it('still offers the actions that belong to this state', async () => {
      // Negative control. "Log decision is missing" only means the gate works
      // if the page rendered its actions at all — otherwise a template that
      // failed to render would satisfy every assertion in this file. Query is
      // the positive anchor in `submitted` (RA-317 removed the withdraw action
      // that used to serve as it), so its presence proves the panel rendered.
      const actionIds = await detail.availableActionIds()
      expect(actionIds).toContain('query')
      expect(actionIds).not.toContain('submit-for-decision')
      // RA-317: withdraw is no longer a case-management action.
      expect(actionIds).not.toContain('withdraw')
    })

    it('refuses a direct GET to the Log decision route', async () => {
      // Hiding a CTA is not a control: the route is guessable and has to
      // refuse on its own account.
      await decision.gotoFor(workItemId)

      await expect(browser).not.toHaveUrl(expect.stringContaining('/decision'))
      expect(await decision.hasOutcomeRadio('approved')).toBe(false)
    })

    it('leaves the work item in submitted after the refused GET', async () => {
      await workItems.openWorkItem(workItemId)
      await detail.assertStateId('submitted')
    })
  })

  describe('once the item is started (assessment-started)', () => {
    before(async () => {
      await driveToAssessmentStarted(workItemId)
    })

    it('offers the Log decision CTA', async () => {
      expect(await detail.hasLogDecisionCta()).toBe(true)
    })

    it('still does not offer submit-for-decision or reject as actions', async () => {
      // The transition management-be applies internally must not ALSO be
      // exposed as a button. Two routes to `awaiting-decision`, one of which
      // strands the item there, is the failure mode this guards.
      //
      // Render anchor: RA-317 removed the withdraw action that used to prove
      // the page rendered its affordances (a started case projects only the
      // Query link, `action-query`, since RA-527's follow-up), so the Log
      // decision CTA is the positive control instead — without it these
      // absences could pass vacuously.
      expect(await detail.hasLogDecisionCta()).toBe(true)
      const actionIds = await detail.availableActionIds()
      expect(actionIds).not.toContain('submit-for-decision')
      expect(actionIds).not.toContain('reject')
      // RA-317: withdraw is no longer a case-management action.
      expect(actionIds).not.toContain('withdraw-during-assessment')
    })

    it('refuses a direct POST to the submit-for-decision apply-action route', async () => {
      // Defence in depth. The action is no longer declared caller-invocable,
      // so the generic route must refuse it rather than quietly applying a
      // transition no affordance offers.
      //
      // The exact status is deliberately not pinned: management-be may treat
      // an undeclared action as a 400 (unknown action) or a 409 (not
      // invocable from here) and both are correct refusals. What this suite is
      // entitled to assert is that it did not succeed.
      //
      // IF THIS FAILS, THE FIX BELONGS IN management-be, NOT management-fe.
      // management-fe's declaration filter governs RENDERING only; the generic
      // `POST /work-items/{id}/actions/{actionId}` route forwards straight
      // through without consulting `canApplyAction`, deliberately and by the
      // framework rule documented in its `core/engine.js`: the backend is
      // authoritative for state changes and the frontend must not
      // re-implement authorisation. So this request reaches management-be and
      // ITS guard is the only thing that can refuse it.
      //
      // A 200 here therefore means a missing backend guard. "Fixing" it by
      // adding a check to management-fe would make the spec green while
      // putting an authorisation decision in the wrong tier — and would leave
      // the route just as open to any other caller.
      const { status } = await detail.postFromPage(
        `/work-items/${workItemId}/actions/submit-for-decision`
      )

      expect(status).toBeGreaterThanOrEqual(400)
    })

    it('leaves the work item in assessment after the rejected POST', async () => {
      // The status code above proves the request was refused; this proves the
      // refusal happened BEFORE any transition was applied.
      await workItems.openWorkItem(workItemId)
      await detail.assertStateId('assessment-started')
    })
  })

  describe('once the item is queried away from assessment', () => {
    // RA-884 AC13: a query no longer withdraws the CTA. An item queried after
    // being duly made can still be determined, so Make Determination stays.
    before(async () => {
      // Not `triggerAction('query-during-assessment')`: management-fe collapses
      // every `query-*` variant into ONE secondary link with the fixed testid
      // `action-query` (detail.njk), so the per-variant testid never exists.
      // `raiseQuery` drives the real affordance — the query page — which is
      // also what the caseworker actually does.
      await raiseQuery(workItemId)
    })

    it('keeps the Log decision CTA while queried, as the item was duly made', async () => {
      await workItems.openWorkItem(workItemId)
      // State anchor: `assessment-started` also shows the CTA, so without
      // this a query that never landed would pass vacuously.
      await detail.assertStateId('queried')
      expect(await detail.hasLogDecisionCta()).toBe(true)
    })
  })
})
