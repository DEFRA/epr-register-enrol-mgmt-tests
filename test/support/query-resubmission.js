import detail from '../page-objects/work-item-detail.page.js'
import query from '../page-objects/query.page.js'
import { CASEWORKER_USER, managementBeRequest } from './backend-api.js'
import { SIMULATED_DELIVERED_EMAIL } from './operator-backend-api.js'

/**
 * RA-372 — driving the query → resubmission → continue-review lifecycle.
 *
 * Two of the three legs are ordinary browser journeys and stay in the page
 * objects. The middle leg is not: the `queried` → `updated` transition is
 * triggered by the OPERATOR backend calling
 * `POST /work-items/re-accreditation/{id}/resume-from-query` on
 * management-be. There is no case-management UI affordance for it (by
 * design — a caseworker cannot resubmit on the operator's behalf), so for a
 * case-management-only item (`work-item-api.js`) the suite makes that call
 * itself, as the operator's service, through `backend-api.js`. An item the
 * operator journey backend owns (`operator-backend-api.js`) must be
 * resubmitted through that backend instead, so the two stay consistent.
 *
 * These live in `support/` rather than a page object for the reason
 * `terminal-states.js` gives: they are journeys and service calls, not
 * knowledge about a screen.
 */

/**
 * The operator's answer to a query.
 *
 * `sectionKeys` must be real query sections (the backend validates against
 * the same list the query page offers) and `responderContactDetails` must
 * carry all three of fullName/email/role, or the call is a 400. `sections`
 * and `fileReferences` are opaque to management-be — this build deliberately
 * does not validate resubmission completeness — so a minimal object is
 * enough and keeps the fixture honest about what is actually exercised.
 * Callers that need to prove specific resubmitted values surface on the case
 * management summary (RA-291 regression) pass `sections` explicitly; every
 * other caller relies on the `{}` default.
 *
 * `sections`, if supplied, must be keyed by the operator backend's
 * `OperatorSection` enum name — `BusinessPlan` / `Prns` / `SamplingPlan` —
 * NOT by the kebab-case `sectionKeys` values. That is what
 * `HttpCaseWorkingApiAdapter.BuildSectionsPayload` actually sends in real
 * traffic, and `ReAccreditationResumeService`'s canonical-field merge looks
 * the key up verbatim (`Dictionary<string, JsonElement>`, ordinal-cased) — a
 * kebab-case key here silently fails to merge, exactly the bug this
 * fixture's callers exist to catch.
 */
function resubmissionBody(sectionKeys, sections, chargeAmountPence) {
  return {
    sectionKeys,
    sections,
    fileReferences: [],
    responderContactDetails: {
      fullName: 'Olivia Operator',
      email: SIMULATED_DELIVERED_EMAIL,
      role: 'Compliance Manager'
    },
    // RA-766: the charge the operator backend recalculated for the resubmitted
    // application, in pence. Left out of the body entirely when not given, as
    // the operator backend does when it cannot calculate one, so an omitted
    // charge is a real "not sent" and not a null.
    ...(chargeAmountPence === undefined ? {} : { chargeAmountPence })
  }
}

/**
 * Simulate the operator resubmitting a queried application, moving it from
 * `queried` to `updated`.
 *
 * Throws on anything other than 200 so a spec that fails later fails for its
 * own reason rather than silently asserting against an item that never
 * moved.
 *
 * @param {string} workItemId
 * @param {object} [options]
 * @param {string[]} [options.sectionKeys]
 * @param {object} [options.sections]
 * @param {number} [options.chargeAmountPence] RA-766: the recalculated charge,
 *   in pence. Left out of the request body when omitted, so "not sent" stays
 *   distinct from null.
 */
export async function resumeFromQuery(
  workItemId,
  { sectionKeys = ['business-plan'], sections = {}, chargeAmountPence } = {}
) {
  const result = await managementBeRequest(
    'POST',
    `/work-items/re-accreditation/${workItemId}/resume-from-query`,
    { body: resubmissionBody(sectionKeys, sections, chargeAmountPence) }
  )
  if (result.status !== 200) {
    throw new Error(
      `resume-from-query for ${workItemId} returned ${result.status}: ` +
        JSON.stringify(result.body)
    )
  }
  return result
}

/**
 * Call `continue-review` directly, without asserting the outcome.
 *
 * Used only by the guard specs, which are about the refusals the endpoint
 * itself ships — states it cannot be called from, unknown ids, missing
 * identity. The happy path goes through the UI affordance instead, because
 * that is what the AC is about.
 */
export function continueReviewViaApi(workItemId) {
  return managementBeRequest(
    'POST',
    `/work-items/re-accreditation/${workItemId}/continue-review`,
    { user: CASEWORKER_USER }
  )
}

/**
 * Drive a freshly created application to `duly-made`.
 *
 * RA-316 replaced the task-driven route (tick both `submitted` tasks, let
 * the backend hook auto-transition) with the explicit "Duly make" CTA and a
 * payment-date page. Both those tasks and the hook are deleted, so this
 * delegates to the one canonical implementation rather than keeping a
 * second copy of the flow in sync.
 */
export { dulyMake as driveToDulyMade } from './standard-lifecycle-journey.js'

/**
 * Raise a query through the UI, leaving the application in `queried`.
 *
 * Goes through the query page rather than the API on purpose: the query is
 * the caseworker's own action and the affordance is part of what the
 * lifecycle spec is proving still works.
 */
export async function raiseQuery(
  workItemId,
  {
    sections = ['business-plan'],
    reason = 'Please resend the business plan.'
  } = {}
) {
  await query.gotoFor(workItemId)
  await query.selectSections(sections)
  await query.fillReason(reason)
  await query.submit()
  await query.waitForDetailUrl(workItemId)
  await detail.assertState('Queried')
}

/**
 * RA-698. Raise a query on an add-ORS (`add-overseas-site`) work item through
 * the UI, leaving it in `queried`.
 *
 * The form is the reason alone: an add-ORS item is one ORS, so the query is
 * implicitly the combined ORS + BES one and there are no section checkboxes.
 * management-be refuses a blank reason for add-ORS (the note is the whole
 * query, and is pushed to the operator), so a reason is always entered.
 */
export async function raiseAddOrsQuery(
  workItemId,
  {
    reason = 'Please confirm the site address and upload the BES evidence.'
  } = {}
) {
  await query.gotoFor(workItemId)
  await query.fillReason(reason)
  await query.submit()
  await query.waitForDetailUrl(workItemId)
  await detail.assertState('Queried')
}

/**
 * RA-698. Simulate the operator answering an add-ORS query (or, RA-935, an
 * ORS update's: see `typeId` below): the call the operator backend makes to
 * `POST /work-items/add-overseas-site/{id}/resume-from-query` (the add-ORS
 * route is typed, unlike the type-less query and continue-review routes).
 * Moves the item from `queried` to `updated`.
 *
 * `site` holds the changed ORS values and each `interimSites[]` entry the
 * changed values of one interim site (matched on `siteNumber`), by the
 * editable fields only: name, address lines, contact details and, for the ORS,
 * `rejectedLoadsArrangements`. Country, coordinates and recycling operations
 * are locked and refused with a 400. `besEvidenceFiles` are the NEW files.
 * The response must change something.
 *
 * Throws on anything other than 200, as `resumeFromQuery` does.
 *
 * RA-935. `typeId` `update-overseas-site` makes the call for an ORS update
 * instead (the same body), whose `site` may also add `baselCodes`
 * (comma-joined), `operationCodes` (comma-joined) and `conditionsOfExport`
 * ("true"/"false") the approved ORS holds none of.
 */
export async function resumeOrsFromQuery(
  workItemId,
  {
    site = { siteName: 'Renamed in response to query' },
    interimSites = [],
    besEvidenceFiles = [],
    typeId = 'add-overseas-site'
  } = {}
) {
  const result = await managementBeRequest(
    'POST',
    `/work-items/${typeId}/${workItemId}/resume-from-query`,
    {
      body: {
        responderContactDetails: {
          fullName: 'Olivia Operator',
          email: SIMULATED_DELIVERED_EMAIL,
          role: 'Compliance Manager'
        },
        submittedAt: new Date().toISOString(),
        site,
        interimSites,
        besEvidenceFiles
      }
    }
  )
  if (result.status !== 200) {
    throw new Error(
      `${typeId} resume-from-query for ${workItemId} returned ${result.status}: ` +
        JSON.stringify(result.body)
    )
  }
  return result
}

/**
 * RA-698. `POST /work-items/{id}/continue-review` for an add-ORS item,
 * without asserting the outcome (for the guard cases: a state it cannot be
 * called from). The happy path goes through the "Continue review" button.
 */
export function continueAddOrsReviewViaApi(workItemId) {
  return managementBeRequest(
    'POST',
    `/work-items/${workItemId}/continue-review`,
    {
      user: CASEWORKER_USER
    }
  )
}
