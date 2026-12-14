/**
 * RA-497 / RA-838. Path B for tonnage band upgrades (`upgrade-tonnage-band`):
 * a request made and submitted through the Registration & Accreditation
 * service backend (the operator journey backend), which raises the case
 * management work item itself. Both systems then know the item, so
 * management-be's confirm-contact push is applied there: a grant moves the
 * accreditation to the requested band, a refusal changes nothing.
 *
 * An upgrade needs the current year's Approved accreditation with a tonnage
 * band, which no API creates and no dev seed gives. So these use org 50020's
 * Plastic exporter accreditation (DevExporterAccreditationSeedService gives it
 * no change requests and no other spec grants anything on it) and set its band
 * in the stack's MongoDB first. That accreditation exists only on the
 * DEFRA/epr-register-enrol monorepo's root stack (Development dev seed), with
 * MONOREPO_MONGO_URL set (see operator-journey-store.js); anywhere else
 * `findTonnageUpgradeAccreditation` returns null and the spec skips.
 *
 * A grant is one-way, so `resetTonnageUpgradeOrganisation` deletes the
 * organisation's tonnage requests, the work items and submissions case
 * management raised for them, puts the band back and, where the first push
 * migrated the application into the domain model, rolls the Accreditation's
 * band changes back. The fe-tests @monorepo specs must not use the same
 * organisation's tonnage band at the same time.
 */

import { ObjectId } from 'mongodb'

import { expectStatus, operatorBackendRequest } from './backend-api.js'
import { SIMULATED_DELIVERED_EMAIL } from './operator-backend-api.js'
import {
  CASE_MANAGEMENT_DATABASE,
  OPERATOR_DATABASE,
  changesPath,
  findSeededAccreditation,
  getChangeRequests,
  guidString,
  rollBackGrants,
  withMongo
} from './operator-journey-store.js'
import { TONNAGE_UPGRADE_TYPE_ID } from './in-year-change-api.js'

export {
  describeIfMonorepoMongo,
  isMonorepoMongoConfigured
} from './operator-journey-store.js'

export const TONNAGE_UPGRADE_ORGANISATION_ID = '50020'

/** The band the reset puts the accreditation on: the lowest. */
export const STARTING_BAND = 'UpTo500'

// PlannedTonnageBand as the legacy application stores it (an int).
const STORED_BAND = { UpTo500: 0, UpTo5000: 1, UpTo10000: 2, Over10000: 3 }

// The version a grant writes on the domain model's Accreditation.
const TONNAGE_GRANT_REASONS = ['TonnageBandChanged']

const organisationId = TONNAGE_UPGRADE_ORGANISATION_ID

const tonnagePath = (applicationId, suffix = '') =>
  changesPath(organisationId, applicationId, `/tonnage-band-upgrade${suffix}`)

/**
 * The seeded accreditation application's id, or null where that backend has
 * no such accreditation (or in-year changes are off).
 */
export const findTonnageUpgradeAccreditation = () =>
  findSeededAccreditation(organisationId)

/**
 * Deletes the organisation's tonnage band upgrade requests, the work items
 * case management raised for them and the submissions those came in, puts
 * the accreditation on `band`, and rolls any grant's band change on the
 * domain model's Accreditation back. Fails on anything the rollback did not
 * expect, as later steps would otherwise start from a stale band.
 */
export async function resetTonnageUpgradeOrganisation(
  applicationId,
  band = STARTING_BAND
) {
  return withMongo(async (client) => {
    const operator = client.db(OPERATOR_DATABASE)
    const caseManagement = client.db(CASE_MANAGEMENT_DATABASE)
    const workItemFilter = {
      typeId: TONNAGE_UPGRADE_TYPE_ID,
      'payload.operatorOrganisationId': organisationId
    }
    const requestIds = await caseManagement
      .collection('workItems')
      .distinct('payload.operatorRequestId', workItemFilter)
    const submissions = await caseManagement
      .collection('submissions')
      .deleteMany({ _id: { $in: requestIds } })
    const workItems = await caseManagement
      .collection('workItems')
      .deleteMany(workItemFilter)
    const changeRequests = await operator
      .collection('accreditationChangeRequests')
      .deleteMany({ organisationId, tonnageBandUpgrade: { $ne: null } })

    const applications = operator.collection('accreditationApplications')
    const _id = new ObjectId(applicationId)
    await applications.updateOne(
      { _id },
      { $set: { 'prns.plannedTonnageBand': STORED_BAND[band] } }
    )

    const mismatches = []
    let accreditationVersions = 0
    const application = await applications.findOne({ _id })
    if (application?.accreditationEntityId) {
      accreditationVersions = await rollBackGrants(
        operator.collection('accreditationVersions'),
        { entityId: application.accreditationEntityId },
        'Accreditation',
        mismatches,
        TONNAGE_GRANT_REASONS
      )
    }
    if (mismatches.length > 0) {
      throw new Error(
        `resetTonnageUpgradeOrganisation left org ${organisationId} with ${mismatches.length} domain model mismatch(es):\n  ${mismatches.join('\n  ')}`
      )
    }
    return {
      changeRequests: changeRequests.deletedCount,
      workItems: workItems.deletedCount,
      submissions: submissions.deletedCount,
      accreditationVersions
    }
  })
}

/**
 * What the landing page's "Upgrade tonnage" link reads:
 * { state, requestId, currentBand, higherBands }.
 */
export async function getTonnageUpgradeStatus(applicationId) {
  return expectStatus(
    await operatorBackendRequest('GET', tonnagePath(applicationId)),
    200,
    `GET the tonnage band upgrade status of ${applicationId}`
  ).body
}

/** The request's tonnage band upgrade item, as that backend's API shows it. */
export async function getTonnageUpgradeItem(applicationId, requestId) {
  const body = await getChangeRequests(organisationId, applicationId)
  const request = body.requests.find((r) => r.requestId === requestId)
  if (!request?.tonnageBandUpgrade) {
    throw new Error(`No tonnage band upgrade request ${requestId} is listed`)
  }
  return request.tonnageBandUpgrade
}

/**
 * As the operator: asks for `toBand` and submits, so that backend raises the
 * case management work item. Returns
 *
 *   { id, requestId, itemId, applicationReference, submissionReference,
 *     chargePence, submittedAt }
 *
 * where `id` is the case management work item id, which that backend's API
 * does not show.
 */
export async function submitTonnageUpgradeRequest({ applicationId, toBand }) {
  expectStatus(
    await operatorBackendRequest(
      'POST',
      tonnagePath(applicationId, '/requests/current'),
      { body: { requestedBand: toBand } }
    ),
    [200, 201],
    `start a tonnage band upgrade to ${toBand}`
  )
  const submitted = expectStatus(
    await operatorBackendRequest(
      'POST',
      tonnagePath(applicationId, '/requests/current/submit'),
      {
        body: {
          fullName: 'E2E Submitter',
          jobTitle: 'Tester',
          email: SIMULATED_DELIVERED_EMAIL,
          paymentReference: 'E2E-IYC-PAYMENT'
        }
      }
    ),
    200,
    `submit the tonnage band upgrade to ${toBand}`
  ).body

  const stored = await withMongo((client) =>
    client
      .db(OPERATOR_DATABASE)
      .collection('accreditationChangeRequests')
      .findOne({ _id: submitted.requestId })
  )
  const workItemId = stored?.tonnageBandUpgrade?.caseManagementWorkItemId
  if (!workItemId) {
    throw new Error(
      `Tonnage band upgrade ${submitted.requestId} was submitted but has no case-management work item`
    )
  }
  return {
    id: guidString(workItemId),
    requestId: submitted.requestId,
    itemId: submitted.tonnageBandUpgrade.itemId,
    applicationReference: submitted.tonnageBandUpgrade.caseManagementReference,
    submissionReference: submitted.submissionReference,
    chargePence: submitted.tonnageBandUpgrade.charge.totalPence,
    submittedAt: submitted.submittedAt
  }
}
