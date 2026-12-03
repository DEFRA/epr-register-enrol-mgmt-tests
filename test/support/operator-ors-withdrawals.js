/**
 * RA-676. Path B for ORS withdrawal (`withdraw-overseas-site`) work items: an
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

import { ObjectId } from 'mongodb'

import { expectStatus, operatorBackendRequest } from './backend-api.js'
import { SIMULATED_DELIVERED_EMAIL } from './operator-backend-api.js'
import {
  FINAL_ITEM_STATUSES,
  OPERATOR_DATABASE,
  changesPath as organisationChangesPath,
  getChangeRequests,
  storedItem,
  withMongo
} from './operator-journey-store.js'
import { IN_YEAR_UPDATE_ORGANISATION_ID } from './operator-ors-updates.js'

export const WITHDRAW_ORS_TYPE_ID = 'withdraw-overseas-site'
export const ADD_ORS_TYPE_ID = 'add-overseas-site'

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
export const submitOrsWithdrawalChangeRequest = ({ applicationId, site }) =>
  submitOrsChangeRequest({
    applicationId,
    site,
    changeType: WITHDRAW_ORS_TYPE_ID,
    action: 'withdraw'
  })

/**
 * RA-676 Q9: as the operator, adds a withdrawn `site` back through the normal
 * add journey, with no new answers (its old ones stand), and submits it. It
 * is charged, so the submit carries a payment reference. Returns as
 * `submitOrsWithdrawalChangeRequest` does, for the add-ORS work item.
 */
export const submitOrsReAddChangeRequest = ({ applicationId, site }) =>
  submitOrsChangeRequest({
    applicationId,
    site,
    changeType: ADD_ORS_TYPE_ID,
    action: 'add back',
    paymentReference: 'E2E-IYC-PAYMENT'
  })

async function submitOrsChangeRequest({
  applicationId,
  site,
  changeType,
  action,
  paymentReference
}) {
  expectStatus(
    await operatorBackendRequest(
      'POST',
      changesPath(applicationId, '/requests/current/sites'),
      { body: { siteId: site.siteId, changeType } }
    ),
    [200, 201],
    `${action} ORS ${site.orsId} in a change request`
  )
  expectStatus(
    await operatorBackendRequest(
      'POST',
      changesPath(applicationId, '/requests/current/submit'),
      {
        body: {
          fullName: 'E2E Submitter',
          jobTitle: 'Tester',
          email: SIMULATED_DELIVERED_EMAIL,
          ...(paymentReference ? { paymentReference } : {})
        }
      }
    ),
    200,
    `submit the change request to ${action} ORS ${site.orsId}`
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
        s.changeType === changeType &&
        !FINAL_ITEM_STATUSES.has(s.status)
    )
  if (!item) {
    throw new Error(
      `No submitted change request to ${action} ORS ${site.orsId}`
    )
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

/**
 * RA-676 AC05: gives `site` on the accreditation application one Clean BES
 * evidence file, as if uploaded on the application, so a spec can check that a
 * withdrawal and an add back keep it. Only the legacy application; the
 * organisation's reset puts the site back without it.
 */
export async function setOrsBesEvidence({ applicationId, site, fileId }) {
  await withMongo(async (client) => {
    const { modifiedCount } = await client
      .db(OPERATOR_DATABASE)
      .collection('accreditationApplications')
      .updateOne(
        { _id: ObjectId.createFromHexString(applicationId) },
        {
          $set: {
            'overseasSites.sites.$[site].besEvidence': {
              doYouWantToUploadMoreEvidence: false,
              besEvidenceUploads: [
                {
                  fileId,
                  filename: `${fileId}.pdf`,
                  contentType: 'application/pdf',
                  scanStatus: 'Clean',
                  uploadedAt: new Date(),
                  s3Key: `bes/${fileId}`,
                  s3Bucket: 'e2e'
                }
              ]
            }
          }
        },
        { arrayFilters: [{ 'site.siteId': site.siteId }] }
      )
    if (modifiedCount !== 1) {
      throw new Error(`No BES evidence set on ORS ${site.orsId}`)
    }
  })
}
