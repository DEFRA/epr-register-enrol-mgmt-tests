/**
 * RA-676. Path B for ORS withdrawal (`deaccredit-overseas-site`) work items: an
 * in-year change request that withdraws an accredited overseas reprocessing
 * site (ORS), with its interim sites, from the accreditation, built and
 * submitted through the Registration & Accreditation service backend (the
 * operator journey backend), which raises the case management work item
 * itself. Both systems then know the item, so management-be's status pushes
 * are applied there and "Confirm applicant contact" can complete: an approval
 * takes the ORS off the accreditation from the effective date the caseworker
 * entered, and it stays on the registration, Registered.
 *
 * It uses org 50025 and its reset exactly as ORS updates do (see
 * operator-ors-updates.js): `resetInYearUpdateOrganisation` deletes the
 * organisation's change requests and work items, whatever their type, and puts
 * ORSs 001 and 002 back as the dev seed leaves them, rolling back the
 * domain model's withdrawal versions as well as its grants. The same
 * warnings apply: an approval changes the ORS for good, and the fe-tests
 * @monorepo specs on 50025 must not run at the same time.
 *
 * A withdrawal is never charged and holds no answers, so there is nothing to
 * patch: starting it and submitting it is the whole request.
 */

import { expectStatus, operatorBackendRequest } from './backend-api.js'
import { SIMULATED_DELIVERED_EMAIL } from './operator-backend-api.js'
import {
  FINAL_ITEM_STATUSES,
  changesPath as organisationChangesPath,
  getChangeRequests,
  storedItem
} from './operator-journey-store.js'
import { IN_YEAR_UPDATE_ORGANISATION_ID } from './operator-ors-updates.js'

export const DEACCREDIT_ORS_TYPE_ID = 'deaccredit-overseas-site'

const changesPath = (applicationId, suffix = '') =>
  organisationChangesPath(IN_YEAR_UPDATE_ORGANISATION_ID, applicationId, suffix)

/**
 * As the operator: withdraws the accredited `site` in a new change request
 * and submits it, so that backend raises its ORS withdrawal work item. Nothing
 * to pay. Returns
 *
 *   { id, itemId, applicationId, siteId, reference }
 *
 * where `id` is the case management work item id and `reference` its
 * IYC-ORS application reference.
 */
export async function submitOrsWithdrawalChangeRequest({
  applicationId,
  site
}) {
  expectStatus(
    await operatorBackendRequest(
      'POST',
      changesPath(applicationId, '/requests/current/sites'),
      { body: { siteId: site.siteId, changeType: DEACCREDIT_ORS_TYPE_ID } }
    ),
    [200, 201],
    `withdraw ORS ${site.orsId} in a change request`
  )
  expectStatus(
    await operatorBackendRequest(
      'POST',
      changesPath(applicationId, '/requests/current/submit'),
      {
        body: {
          fullName: 'E2E Submitter',
          jobTitle: 'Tester',
          email: SIMULATED_DELIVERED_EMAIL
        }
      }
    ),
    200,
    `submit the change request withdrawing ORS ${site.orsId}`
  )

  const body = await getChangeRequests(
    IN_YEAR_UPDATE_ORGANISATION_ID,
    applicationId
  )
  const item = body.requests
    .filter((r) => r.status === 'Submitted')
    .flatMap((r) => r.sites)
    .find(
      (s) =>
        s.siteId === site.siteId &&
        s.changeType === DEACCREDIT_ORS_TYPE_ID &&
        !FINAL_ITEM_STATUSES.has(s.status)
    )
  if (!item) {
    throw new Error(`No submitted change request withdraws ORS ${site.orsId}`)
  }
  const stored = await storedItem(IN_YEAR_UPDATE_ORGANISATION_ID, item.itemId)
  if (!stored?.workItemId) {
    throw new Error(
      `Change request item ${item.itemId} was submitted but has no case management work item`
    )
  }
  return {
    id: stored.workItemId,
    itemId: item.itemId,
    applicationId,
    siteId: site.siteId,
    reference: item.caseManagementReference
  }
}
