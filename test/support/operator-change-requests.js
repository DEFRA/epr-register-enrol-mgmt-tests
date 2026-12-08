/**
 * RA-495. Path B for add-ORS (`add-overseas-site`) work items: an in-year
 * change request built and submitted through the Registration & Accreditation
 * service backend (the operator journey backend), which raises the
 * case-management work item itself. Both systems then know the item, so
 * management-be's status pushes to that backend's change-request status route
 * are applied, and "Confirm applicant contact" can complete.
 *
 * A change request needs an Approved exporter accreditation with a registered
 * overseas reprocessing site (ORS) not yet on it, which no API creates: an
 * `e2e-` test organisation is a reprocessor with no ORSs. So these items use
 * org 50019 ("In-Year Change Exports Ltd"), which that backend's dev seed
 * (DevExporterAccreditationSeedService) gives such an accreditation, and only
 * in Development: the DEFRA/epr-register-enrol monorepo's root stack, which
 * also has in-year changes on and sends them to case management. Nowhere else
 * holds it, so `findInYearChangeAccreditation` returns null there and the
 * spec skips.
 *
 * Granting a site is one-way, and a request in progress locks its site, so
 * reruns need the organisation reset. That needs the stack's MongoDB, which
 * both backends share there: set MONOREPO_MONGO_URL (see
 * operator-journey-store.js). The fe-tests @monorepo
 * specs use the same organisation and reset it the same way; never run the
 * two suites at once.
 */

import { browser } from '@wdio/globals'

import {
  cdpUploaderRequest,
  expectStatus,
  operatorBackendRequest
} from './backend-api.js'
import { SIMULATED_DELIVERED_EMAIL } from './operator-backend-api.js'
import {
  FINAL_ITEM_STATUSES,
  OPERATOR_DATABASE,
  changesPath as organisationChangesPath,
  checkAccreditedSitesAgree,
  deleteChangeRequests,
  findSeededAccreditation,
  getChangeRequests as getOrganisationChangeRequests,
  rollBackGrants,
  storedItem as storedOrganisationItem,
  withMongo
} from './operator-journey-store.js'

export {
  describeIfMonorepoMongo,
  isMonorepoMongoConfigured
} from './operator-journey-store.js'

export const IN_YEAR_CHANGE_ORGANISATION_ID = '50019'

/**
 * Seeded on 50019's accreditation, registered only and complete, so it can be
 * added with no further answers. The fe-tests @monorepo specs use Lyon.
 */
export const ROTTERDAM = { siteId: 901914, orsId: '009' }

/**
 * RA-769. Seeded on 50019's accreditation, registered only and outside the EU
 * and OECD, so a request for it must carry its coordinates, operation codes,
 * Basel/OECD code and rejected-loads arrangements (RA-667: as re-accreditation
 * requires), and BES evidence. 50019 is a Plastic exporter, so (RA-667) it is never asked
 * about conditions of export, which only steel and aluminium answer. Granting
 * it writes all of those onto the site (and locks them), so a rerun needs them
 * taken off again: `pristine` is the seeded state that
 * resetInYearChangeOrganisation puts back.
 */
export const DELHI = {
  siteId: 901911,
  orsId: '006',
  siteName: 'Delhi Polymers Pvt',
  answers: {
    coordinates: '28.6139, 77.2090',
    operationCodes: ['R3'],
    baselCodes: ['B3011'],
    rejectedLoadsArrangements: 'Returned to the UK by the original carrier.'
  },
  pristine: {
    coordinates: null,
    operationCodes: [],
    code1: null,
    repatriatedLoads: null,
    conditionsOfExport: null,
    besEvidence: null
  }
}

const TYPE_ID = 'add-overseas-site'

const changesPath = (applicationId, suffix = '') =>
  organisationChangesPath(IN_YEAR_CHANGE_ORGANISATION_ID, applicationId, suffix)

/**
 * The seeded accreditation application's id, or null where that backend has
 * no such accreditation (or in-year changes are off).
 */
export const findInYearChangeAccreditation = () =>
  findSeededAccreditation(IN_YEAR_CHANGE_ORGANISATION_ID)

/**
 * The ORSs the dev seed leaves registered only on 50019's accreditation,
 * which a grant accredits, with each one's `pristine` seeded answers that a
 * grant may have written over (the fe-tests @monorepo specs grant Lyon and
 * Izmir).
 */
const REGISTERED_ONLY_SITES = [
  { siteId: 901910, orsId: '005', pristine: {} },
  ROTTERDAM,
  DELHI,
  {
    siteId: 901912,
    orsId: '007',
    pristine: { operationCodes: [], conditionsOfExport: null }
  }
]
const REGISTERED_ONLY_ORS_IDS = REGISTERED_ONLY_SITES.map((site) => site.orsId)

/**
 * Deletes 50019's change requests, the add-ORS work items case management
 * raised for them and the submissions those came in, and puts every ORS the
 * seed leaves registered only (Lyon 005, Delhi 006, Izmir 007, Rotterdam 009)
 * back as the seed leaves it: on the accreditation applications, registered
 * only, with any answers and BES evidence a grant wrote taken off again
 * (RA-769: DELHI's `pristine`), and, when dual-write is on (as on the root
 * stack), in the domain model, by rolling those ORSs' versions and the
 * Accreditation's back to before the first grant
 * (epr-register-enrol-bnb.29). The Accreditation holds every ORS's grant, so
 * all of them are put back together, and the application and the model
 * agree again. Anything unexpected in the model, or any of those ORSs the two
 * still disagree on, is returned as `mismatches` and said in the run log.
 */
export async function resetInYearChangeOrganisation() {
  const organisationId = IN_YEAR_CHANGE_ORGANISATION_ID
  return withMongo(async (client) => {
    const operator = client.db(OPERATOR_DATABASE)
    const deleted = await deleteChangeRequests(client, organisationId, [
      TYPE_ID
    ])
    const applications = operator.collection('accreditationApplications')
    let applicationsChanged = 0
    for (const { siteId, pristine = {} } of REGISTERED_ONLY_SITES) {
      const pristineSet = Object.fromEntries(
        Object.entries(pristine).map(([field, value]) => [
          `overseasSites.sites.$[site].${field}`,
          value
        ])
      )
      applicationsChanged += (
        await applications.updateMany(
          { organisationId, 'overseasSites.sites.siteId': siteId },
          {
            $set: {
              'overseasSites.sites.$[site].selected': false,
              ...pristineSet
            },
            $unset: { 'overseasSites.sites.$[site].validFrom': '' }
          },
          { arrayFilters: [{ 'site.siteId': siteId }] }
        )
      ).modifiedCount
    }

    const mismatches = []
    let orsVersions = 0
    let accreditationVersions = 0
    const migrated = await applications
      .find({ organisationId, accreditationEntityId: { $exists: true } })
      .toArray()
    for (const application of migrated) {
      if (application.registrationEntityId) {
        for (const orsId of REGISTERED_ONLY_ORS_IDS) {
          orsVersions += await rollBackGrants(
            operator.collection('overseasSiteVersions'),
            { registrationId: application.registrationEntityId, orsId },
            `ORS ${orsId}`,
            mismatches
          )
        }
      }
      accreditationVersions += await rollBackGrants(
        operator.collection('accreditationVersions'),
        { entityId: application.accreditationEntityId },
        'Accreditation',
        mismatches
      )
      await checkAccreditedSitesAgree(
        operator,
        application._id,
        REGISTERED_ONLY_ORS_IDS,
        mismatches
      )
    }
    if (mismatches.length > 0) {
      // eslint-disable-next-line no-console -- say in the run log what the reset could not put right
      console.warn(
        `resetInYearChangeOrganisation: ${mismatches.length} domain model mismatch(es):\n  ${mismatches.join('\n  ')}`
      )
    }

    return {
      ...deleted,
      applications: applicationsChanged,
      orsVersions,
      accreditationVersions,
      mismatches
    }
  })
}

/**
 * That backend's own record of the item: its case-management work item id
 * and its status-push ordering watermark, which its API does not show.
 */
async function storedItem(itemId) {
  const item = await storedOrganisationItem(
    IN_YEAR_CHANGE_ORGANISATION_ID,
    itemId
  )
  if (!item) {
    throw new Error(`No change request item ${itemId} is stored`)
  }
  return item
}

/** The item's status-push ordering watermark, as a Date (null before any push). */
export async function itemStatusWatermark(itemId) {
  return (await storedItem(itemId)).statusUpdatedAt
}

/** The accreditation's sites and its change requests, newest first. */
const getChangeRequests = (applicationId) =>
  getOrganisationChangeRequests(IN_YEAR_CHANGE_ORGANISATION_ID, applicationId)

/**
 * The accreditation's site and the change request item, as that backend's
 * API shows them to the operator.
 */
export async function getChangeRequestItem({ applicationId, itemId, siteId }) {
  const body = await getChangeRequests(applicationId)
  const request = body.requests.find((r) =>
    r.sites.some((s) => s.itemId === itemId)
  )
  return {
    request,
    item: request?.sites.find((s) => s.itemId === itemId),
    site: body.sites.find((s) => s.siteId === siteId)
  }
}

/** Polls until management-be's background push has set the item's status. */
export async function waitForChangeRequestItemStatus(item, status) {
  let last
  await browser.waitUntil(
    async () => {
      last = await getChangeRequestItem(item)
      return last.item?.status === status
    },
    {
      timeout: 15_000,
      interval: 500,
      timeoutMsg: `Change request item ${item.itemId} never reached ${status}`
    }
  )
  return last
}

/**
 * As the operator: adds the registered `site` to a new change request on the
 * accreditation and submits it, so that backend raises its case-management
 * work item. Returns
 *
 *   { id, itemId, applicationId, siteId, submittedAt }
 *
 * where `id` is the case-management work item id.
 *
 * RA-770: `alsoSites` ([{ site, answers, besEvidence }]) are added to the
 * same request before the submit, so one submission raises several work
 * items; each is returned in `others`, as { id, itemId, applicationId, siteId,
 * submittedAt, besFile }.
 *
 * RA-769: a site that needs more than adding (DELHI) takes `answers`
 * (its coordinates, operation codes, Basel/OECD codes and rejected-loads
 * arrangements) and
 * `besEvidence` ({ filename, content }, one PDF uploaded through that
 * backend and cdp-uploader, as the operator's page does), sent before the
 * submit. The uploaded file's record is returned as `besFile`.
 */
export async function submitAddOverseasSiteChangeRequest({
  applicationId,
  site,
  answers,
  besEvidence,
  alsoSites = []
}) {
  const besFile = await addSiteToChangeRequest({
    applicationId,
    site,
    answers,
    besEvidence
  })
  const extraBesFiles = []
  for (const extraSite of alsoSites) {
    extraBesFiles.push(
      await addSiteToChangeRequest({ applicationId, ...extraSite })
    )
  }
  expectStatus(
    await operatorBackendRequest(
      'POST',
      changesPath(applicationId, '/requests/current/submit'),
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
    `submit the change request for ORS ${site.orsId}`
  )

  const body = await getChangeRequests(applicationId)
  // Newest first. Only an item still being decided: a site requested again
  // after a refusal has its old item too.
  const request = body.requests.find(
    (r) =>
      r.status === 'Submitted' &&
      r.sites.some(
        (s) => s.siteId === site.siteId && !FINAL_ITEM_STATUSES.has(s.status)
      )
  )
  if (!request) {
    throw new Error(`No submitted change request holds ORS ${site.orsId}`)
  }
  const submittedItem = async (siteId) => {
    const item = request.sites.find((s) => s.siteId === siteId)
    const { workItemId } = await storedItem(item.itemId)
    if (!workItemId) {
      throw new Error(
        `Change request item ${item.itemId} was submitted but has no case-management work item`
      )
    }
    return {
      id: workItemId,
      itemId: item.itemId,
      applicationId,
      siteId,
      submittedAt: request.submittedAt
    }
  }
  const others = []
  for (const [index, extraSite] of alsoSites.entries()) {
    others.push({
      ...(await submittedItem(extraSite.site.siteId)),
      besFile: extraBesFiles[index]
    })
  }
  return { ...(await submittedItem(site.siteId)), besFile, others }
}

/**
 * As the operator: adds `site` to the open change request, answers its
 * questions and uploads its BES evidence when given. Returns the uploaded
 * file, if any.
 */
async function addSiteToChangeRequest({
  applicationId,
  site,
  answers,
  besEvidence
}) {
  expectStatus(
    await operatorBackendRequest(
      'POST',
      changesPath(applicationId, '/requests/current/sites'),
      { body: { siteId: site.siteId } }
    ),
    [200, 201],
    `add ORS ${site.orsId} to a change request`
  )
  if (answers) {
    expectStatus(
      await operatorBackendRequest(
        'PATCH',
        changesPath(applicationId, `/requests/current/sites/${site.siteId}`),
        { body: answers }
      ),
      200,
      `answer ORS ${site.orsId}'s questions`
    )
  }
  return besEvidence
    ? uploadBesEvidence({ applicationId, site, ...besEvidence })
    : undefined
}

/**
 * RA-769. Upload one PDF as BES evidence for `site` on the open change
 * request, the way the operator's page does: that backend starts the upload
 * with cdp-uploader, the file is posted to cdp-uploader (whose mock scan then
 * calls that backend back), and the scanned file is attached to the site. The
 * object lands in the BES bucket, so a download from case management
 * after the grant streams it for real. Returns the file as that backend now
 * holds it: { fileId, filename, s3Key, s3Bucket, ... }.
 */
async function uploadBesEvidence({ applicationId, site, filename, content }) {
  const initiated = expectStatus(
    await operatorBackendRequest(
      'POST',
      changesPath(applicationId, '/requests/current/bes-evidence/initiate'),
      {
        body: {
          redirectUrl: '/',
          s3Bucket:
            process.env.FILE_UPLOAD_S3_BUCKET ??
            'epr-register-enrol-file-uploads',
          s3Path: `mgmt-tests/${Date.now()}`,
          mimeTypes: ['application/pdf'],
          maxFileSize: 10 * 1024 * 1024
        }
      }
    ),
    200,
    `initiate a BES evidence upload for ORS ${site.orsId}`
  ).body

  const form = new FormData()
  form.append(
    'file',
    new Blob([content], { type: 'application/pdf' }),
    filename
  )
  // The upload URL names the uploader as that backend reaches it; the runner
  // reaches the same service at CDP_UPLOADER_URL.
  expectStatus(
    await cdpUploaderRequest('POST', new URL(initiated.uploadUrl).pathname, {
      body: form
    }),
    [200, 201, 302, 303],
    `cdp-uploader upload of ${filename}`
  )

  // That backend's own status route, which the callback completes.
  const statusPath = new URL(initiated.statusUrl).pathname
  let status
  await browser.waitUntil(
    async () => {
      status = (await operatorBackendRequest('GET', statusPath)).body
      return status?.processingStatus === 'validated'
    },
    {
      timeout: 30_000,
      interval: 500,
      timeoutMsg: `The BES evidence upload ${filename} was never validated (last status ${JSON.stringify(status)})`
    }
  )

  const year = new Date().getUTCFullYear()
  const body = expectStatus(
    await operatorBackendRequest(
      'POST',
      changesPath(
        applicationId,
        `/requests/current/sites/${site.siteId}/bes-evidence/files`
      ),
      {
        body: {
          fileUploadId: initiated.fileUploadId,
          besEvidenceValidFromDate: `${year}-01-01`,
          besEvidenceExpiryDate: `${year + 2}-12-31`
        }
      }
    ),
    [200, 201],
    `attach ${filename} to ORS ${site.orsId}`
  ).body
  const attached = body.sites
    .find((s) => s.siteId === site.siteId)
    ?.besEvidence?.besEvidenceUploads?.find((f) => f.filename === filename)
  if (!attached) {
    throw new Error(`${filename} is not on ORS ${site.orsId}'s request`)
  }
  return attached
}
