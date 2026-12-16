/**
 * What the Path B helpers share (operator-change-requests.js for add-ORS,
 * operator-ors-updates.js for ORS updates): the monorepo root stack's
 * MongoDB, which the operator journey backend and management-be share there
 * (MONOREPO_MONGO_URL; wdio.local.conf.js defaults it to the root stack's
 * published port), and that backend's change requests API for one seeded
 * organisation.
 */

import { Binary, MongoClient } from 'mongodb'

import { expectStatus, operatorBackendRequest } from './backend-api.js'

/** The operator journey backend's database. */
export const OPERATOR_DATABASE = 'epr'

/** management-be's database. */
export const CASE_MANAGEMENT_DATABASE = 'epr-register-case-management'

/** Items no longer being decided: granted, refused or withdrawn. */
export const FINAL_ITEM_STATUSES = new Set([
  'Approved',
  'Rejected',
  'Withdrawn'
])

export const isMonorepoMongoConfigured = () =>
  Boolean(process.env.MONOREPO_MONGO_URL)

/** `describe` where the monorepo Mongo is configured, `describe.skip` anywhere else. */
export const describeIfMonorepoMongo = (name, suite) =>
  (isMonorepoMongoConfigured() ? describe : describe.skip)(name, suite)

export async function withMongo(work) {
  const client = new MongoClient(process.env.MONOREPO_MONGO_URL)
  try {
    await client.connect()
    return await work(client)
  } finally {
    await client.close()
  }
}

/** A .NET Guid as that backend stores it (a UUID binary), as a string. */
export function guidString(value) {
  return value instanceof Binary ? value.toUUID().toHexString() : String(value)
}

/** That backend's change requests route for the organisation's accreditation. */
export const changesPath = (organisationId, applicationId, suffix = '') =>
  `/api/v1/accreditation-changes/${organisationId}/${applicationId}${suffix}`

/**
 * The organisation's seeded accreditation application's id ("a", the year,
 * then the org id padded to 19 digits), for the year the seed ran in (this
 * year, or last year for a stack started before 1 January), or null where
 * that backend has no such accreditation (or in-year changes are off).
 */
export async function findSeededAccreditation(organisationId) {
  const year = new Date().getUTCFullYear()
  for (const candidate of [year, year - 1]) {
    const applicationId = `a${candidate}${organisationId.padStart(19, '0')}`
    const result = await operatorBackendRequest(
      'GET',
      changesPath(organisationId, applicationId)
    )
    if (result.status === 200) {
      return applicationId
    }
  }
  return null
}

/** The accreditation's sites and its change requests, newest first. */
export async function getChangeRequests(organisationId, applicationId) {
  return expectStatus(
    await operatorBackendRequest(
      'GET',
      changesPath(organisationId, applicationId)
    ),
    200,
    `GET change requests for ${applicationId}`
  ).body
}

/**
 * That backend's own record of a change request item: its case management
 * work item id and its status-push ordering watermark, which its API does not
 * show. Null when no request of the organisation holds the item.
 *
 * @returns {Promise<{ workItemId: string | null, statusUpdatedAt: Date | null } | null>}
 */
export async function storedItem(organisationId, itemId) {
  return withMongo(async (client) => {
    const requests = await client
      .db(OPERATOR_DATABASE)
      .collection('accreditationChangeRequests')
      .find({ organisationId })
      .toArray()
    const item = requests
      .flatMap((request) => request.sites)
      .find((site) => guidString(site.itemId) === itemId)
    if (!item) {
      return null
    }
    return {
      workItemId: item.caseManagementWorkItemId
        ? guidString(item.caseManagementWorkItemId)
        : null,
      statusUpdatedAt: item.caseManagementStatusUpdatedAt ?? null
    }
  })
}

/**
 * Deletes the organisation's change requests, the work items of `typeIds`
 * case management raised for them and the submissions those came in.
 * `changeRequestFilter` narrows which change requests are deleted (RA-497:
 * only the tonnage band upgrades).
 *
 * @returns {Promise<{ changeRequests: number, workItems: number, submissions: number }>}
 */
export async function deleteChangeRequests(
  client,
  organisationId,
  typeIds,
  changeRequestFilter = {}
) {
  const operator = client.db(OPERATOR_DATABASE)
  const caseManagement = client.db(CASE_MANAGEMENT_DATABASE)
  const workItemFilter = {
    typeId: { $in: typeIds },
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
    .deleteMany({ ...changeRequestFilter, organisationId })

  return {
    changeRequests: changeRequests.deletedCount,
    workItems: workItems.deletedCount,
    submissions: submissions.deletedCount
  }
}

// The versions a grant writes: an add or an update (ChangeRequestGranted) and,
// RA-676, a withdrawal (ChangeRequestWithdrawalGranted).
const GRANTED_REASONS = [
  'ChangeRequestGranted',
  'ChangeRequestWithdrawalGranted'
]
const CURRENT_VALID_TO = new Date('9999-12-31T23:59:59.999Z')

/**
 * Rolls a domain model entity (`filter` picks its versions) back to the
 * version before its first grant one (ChangeRequestGranted or, RA-676, ChangeRequestWithdrawalGranted): deletes that grant and
 * every version after it (a version written on top of a grant carries the
 * grant's changes) and makes the version before current again. Returns how
 * many it deleted. Anything unexpected (a non-grant version on top of a
 * grant, no version before the grant, not exactly one current version, a
 * current version that is itself a grant) is pushed onto `mismatches`. An
 * entity with no versions (not migrated) is left alone. RA-497: `reasons`
 * names the grant versions instead (a tonnage band grant's
 * TonnageBandChanged).
 */
export async function rollBackGrants(
  versions,
  filter,
  label,
  mismatches,
  reasons = GRANTED_REASONS
) {
  if ((await versions.countDocuments(filter)) === 0) {
    return 0
  }
  let deleted = 0
  const [firstGrant] = await versions
    .find({ ...filter, 'lastChange.reason': { $in: reasons } })
    .sort({ version: 1 })
    .limit(1)
    .toArray()
  if (firstGrant) {
    const onTop = await versions
      .find({
        ...filter,
        version: { $gt: firstGrant.version },
        'lastChange.reason': { $nin: reasons }
      })
      .toArray()
    for (const version of onTop) {
      mismatches.push(
        `${label} version ${version.version} (${version.lastChange?.reason}) was written on top of a grant and is deleted with it`
      )
    }
    deleted = (
      await versions.deleteMany({
        ...filter,
        version: { $gte: firstGrant.version }
      })
    ).deletedCount
    const [before] = await versions
      .find(filter)
      .sort({ version: -1 })
      .limit(1)
      .toArray()
    if (before) {
      await versions.updateOne(
        { _id: before._id },
        { $set: { isCurrent: true, validTo: CURRENT_VALID_TO } }
      )
    } else {
      mismatches.push(`${label} has no version before its first grant`)
    }
  }
  const current = await versions.find({ ...filter, isCurrent: true }).toArray()
  if (current.length !== 1) {
    mismatches.push(`${label} has ${current.length} current versions`)
  } else if (reasons.includes(current[0].lastChange?.reason)) {
    mismatches.push(
      `${label} version ${current[0].version}, now current, is a grant`
    )
  }
  return deleted
}

/**
 * epr-register-enrol-bnb.29: where the application has been migrated to the
 * domain model, pushes onto `mismatches` each of its ORSs with `orsIds` that
 * the legacy application and the model's current Accreditation disagree on:
 * selected (accredited) on the one but with no entry on the other, or the
 * other way round.
 */
export async function checkAccreditedSitesAgree(
  operator,
  applicationId,
  orsIds,
  mismatches
) {
  const application = await operator
    .collection('accreditationApplications')
    .findOne({ _id: applicationId })
  if (!application?.accreditationEntityId) {
    return
  }
  const accreditation = await operator
    .collection('accreditationVersions')
    .findOne({ entityId: application.accreditationEntityId, isCurrent: true })
  const entries = accreditation?.accreditationOverseasSites ?? []
  for (const site of application.overseasSites?.sites ?? []) {
    if (!orsIds.includes(site.orsId) || !site.overseasSiteEntityId) {
      continue
    }
    const inModel = entries.some((entry) =>
      entry.overseasSiteId?.equals(site.overseasSiteEntityId)
    )
    if (inModel !== (site.selected === true)) {
      mismatches.push(
        `ORS ${site.orsId} is ${site.selected ? '' : 'not '}selected on the application but ${inModel ? 'is' : 'is not'} on the Accreditation`
      )
    }
  }
}
