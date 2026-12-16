/**
 * RA-739. Add-ORS (`add-overseas-site`) submissions posted straight to
 * management-be's `POST /work-items`, the call the operator backend makes when
 * an operator submits a request to add overseas reprocessing sites.
 * management-be splits the request into one work item per site.
 *
 * Every submission is unique to its run: a fresh `operatorRequestId` (a
 * repeated one is a replay), a `uniqueOrganisationName` and an `e2e-`
 * organisation id, which marks a test organisation.
 */

import { randomBytes, randomInt } from 'node:crypto'

import { expectStatus, managementBeRequest } from './backend-api.js'
import { uniqueOrganisationName } from './unique-name.js'
import { listWorkItemsViaApi } from './work-item-api.js'

const ADD_ORS_TYPE_ID = 'add-overseas-site'

/**
 * Each site's own charge: the operator backend's per-site in-year ORS fee
 * (£328), in pence. The submission's `chargePence` is the total.
 */
export const ADD_ORS_SITE_CHARGE_PENCE = 32800

const hex = () => randomBytes(6).toString('hex')

/**
 * One `sites[]` entry as the operator backend sends it: re-accreditation's
 * overseas site shape (address, contact, codes, interim sites and BES files)
 * plus the site's own `chargePence`. One active interim site and one Clean BES
 * file with its valid-from and expiry dates.
 *
 * RA-681. `selected` is false, as the operator backend sends every add-ORS
 * site: its ORS is registered until the add is granted.
 */
function buildSite({ token, organisationName, number, suppliedFields }) {
  return {
    siteId: `e2e-site-${token}-${number}`,
    orsId: String(number).padStart(3, '0'),
    siteName: `${organisationName} site ${number}`,
    siteAddress: `${number} Rue du Port, Lyon, France`,
    addressLine1: `${number} Rue du Port`,
    addressLine2: 'Zone Industrielle',
    townOrCity: 'Lyon',
    country: 'France',
    coordinates: '45.7640, 4.8357',
    contactName: 'Marie Dubois',
    contactEmail: `site${number}@example.com`,
    contactPhone: '+33 4 11 22 33 44',
    operationCodes: ['R3'],
    code1: 'B3011',
    code2: 'B3020',
    repatriatedLoads: 'Rejected loads are returned to the UK exporter.',
    conditionsOfExport: true,
    isEu: true,
    isOecd: true,
    interimSites: [
      {
        // Unique across the submission's sites: 101, 201, ...
        siteId: number * 100 + 1,
        siteNumber: '001',
        isNewSite: false,
        country: 'Belgium',
        siteName: 'Antwerp Transfer Hub',
        addressLine1: '1 Quay Street',
        townOrCity: 'Antwerp',
        contactName: 'Alex Morgan',
        contactEmail: 'alex.morgan@example.com',
        contactPhone: '0123456789',
        operationCodes: ['R13'],
        createdAt: '2025-09-01T09:00:00Z'
      }
    ],
    besEvidence: {
      files: [
        {
          fileId: `e2e-bes-${token}-${number}`,
          filename: `bes-evidence-${number}.pdf`,
          contentType: 'application/pdf',
          uploadedAt: '2026-01-15T10:00:00Z',
          scanStatus: 'Clean',
          besEvidenceValidFromDate: '2026-01-01',
          besEvidenceExpiryDate: '2027-12-31',
          s3Key: `bes-evidence/e2e-bes-${token}-${number}`,
          s3Bucket: 'bes-evidence'
        }
      ]
    },
    suppliedFields,
    selected: false,
    chargePence: ADD_ORS_SITE_CHARGE_PENCE
  }
}

/** The operator who submits every request (`submittedBy`). */
export const ADD_ORS_SUBMITTED_BY = {
  fullName: 'Sam Submitter',
  jobTitle: 'Compliance Manager',
  email: 'sam.submitter@example.com'
}

/**
 * Build, without sending, an add-ORS request with `siteCount` sites:
 *
 *   { payload, organisationName, operatorOrgNumber, sites, token }
 *
 * `payload` is what `postAddOverseasSiteRequest` sends; `sites` is its
 * `sites[]`; `token` is the run-unique value its ids are built from, for a
 * caller that adds sites of its own (support/update-overseas-site-api.js). `suppliedFields` (RA-495) is each site's list of the fields
 * the operator answered on the request (e.g. `['coordinates']`); none by
 * default.
 *
 * Like the operator backend's (`BuildChangeRequestPayload` in
 * epr-register-enrol-backend's HttpCaseWorkingApiAdapter.cs), the payload
 * names the organisation, registration and accreditation the request is for:
 * `operatorOrganisationId`, `registrationReference` and
 * `accreditationReference`, by default ones unique to this request.
 * `references` (RA-755) replaces any of them, for a spec that needs several
 * requests for the same one.
 */
export function buildAddOverseasSiteRequest({
  organisationNamePrefix,
  siteCount,
  suppliedFields = [],
  references = {}
}) {
  const token = hex()
  const organisationName = uniqueOrganisationName(organisationNamePrefix)
  const operatorOrgNumber = randomInt(100000, 1000000)
  const sites = Array.from({ length: siteCount }, (_, index) =>
    buildSite({ token, organisationName, number: index + 1, suppliedFields })
  )
  const payload = {
    operatorRequestId: `e2e-request-${token}`,
    changeType: ADD_ORS_TYPE_ID,
    operatorOrganisationId: `e2e-${token}`,
    organisationName,
    operatorOrgNumber,
    material: 'Plastic',
    accreditationYear: new Date().getUTCFullYear(),
    registrationReference: `R26EX${operatorOrgNumber}PL`,
    accreditationReference: `A26EX${operatorOrgNumber}PL`,
    wasteProcessingType: 'Exporter',
    chargePence: ADD_ORS_SITE_CHARGE_PENCE * siteCount,
    paymentReference: `PR/PK/EXP/${operatorOrgNumber}`,
    submittedBy: ADD_ORS_SUBMITTED_BY,
    sites,
    ...references
  }
  return { payload, organisationName, operatorOrgNumber, sites, token }
}

/**
 * Post `payload` to management-be as an add-ORS submission and return the raw
 * `{ status, headers, body }`, whatever the status.
 */
export function postAddOverseasSiteRequest(payload) {
  return managementBeRequest('POST', '/work-items', {
    body: { typeId: ADD_ORS_TYPE_ID, source: 'mgmt-tests', payload }
  })
}

/**
 * Submit an add-ORS request with `siteCount` sites and return
 *
 *   { submissionReference, workItems: [{ siteId, id, applicationReference }],
 *     organisationName, operatorOrgNumber, sites, payload }
 *
 * `workItems` is management-be's response, in site order; `sites` is what
 * was submitted, in the same order.
 */
export async function submitAddOverseasSiteRequest({
  organisationNamePrefix,
  siteCount,
  suppliedFields,
  references
}) {
  const request = buildAddOverseasSiteRequest({
    organisationNamePrefix,
    siteCount,
    suppliedFields,
    references
  })
  const { body } = expectStatus(
    await postAddOverseasSiteRequest(request.payload),
    201,
    `submit add-ORS request for "${request.organisationName}"`
  )
  return {
    ...request,
    submissionReference: body.submissionReference,
    workItems: body.workItems
  }
}

/** The add-ORS work items management-be holds for `organisationName`. */
export async function listAddOverseasSiteWorkItems(organisationName) {
  const { body } = expectStatus(
    await listWorkItemsViaApi({
      typeId: ADD_ORS_TYPE_ID,
      orgName: organisationName,
      pageSize: '50'
    }),
    200,
    `list add-ORS work items for "${organisationName}"`
  )
  return body.items
}

/**
 * RA-600. Record a GOV.UK Pay card payment on an add-ORS work item, as the
 * operator backend does once GOV.UK Pay confirms one: `amountPence` is this
 * work item's charge, `totalPaidPence` what was paid for the whole submission.
 */
export async function recordCardPayment(
  workItemId,
  {
    amountPence = ADD_ORS_SITE_CHARGE_PENCE,
    totalPaidPence,
    paymentReference,
    paidAt,
    govUkPayPaymentId
  }
) {
  const { body } = expectStatus(
    await managementBeRequest(
      'POST',
      `/work-items/${workItemId}/card-payment`,
      {
        body: {
          amountPence,
          totalPaidPence,
          paymentReference,
          paidAt,
          govUkPayPaymentId
        }
      }
    ),
    200,
    `record a card payment on work item ${workItemId}`
  )
  return body
}

/**
 * RA-497 / RA-499. A tonnage band upgrade (`upgrade-tonnage-band`): one
 * operator request to move an Approved accreditation to a higher tonnage
 * band, posted to management-be's `POST /work-items` as the operator backend
 * sends it (`BuildTonnageBandUpgradePayload` in epr-register-enrol-backend's
 * HttpCaseWorkingApiAdapter.cs; the contract is management-be's
 * docs/work-items.md, "Tonnage band upgrade"). It is not split per site: one
 * request is one work item, and management-be answers with that work item,
 * not the split `{ submissionReference, workItems }` shape.
 */
export const TONNAGE_UPGRADE_TYPE_ID = 'upgrade-tonnage-band'

/**
 * The operator backend's tonnage band fees, in pence: a copy of
 * `TonnageFeesPounds` in epr-register-enrol-backend's
 * AccreditationChargeCalculator.cs (lines 32-38), which nothing here checks.
 * Update both together, or the charges asserted here go silently stale.
 */
const TONNAGE_BAND_FEE_PENCE = {
  UpTo500: 54600,
  UpTo5000: 218400,
  UpTo10000: 327600,
  Over10000: 396500
}

/** The admin fee on every tonnage band upgrade (£100), in pence. */
export const TONNAGE_UPGRADE_ADMIN_FEE_PENCE = 10000

/** The charge for an upgrade: the band fee difference plus the admin fee. */
export const tonnageUpgradeChargePence = (fromBand, toBand) =>
  TONNAGE_BAND_FEE_PENCE[toBand] -
  TONNAGE_BAND_FEE_PENCE[fromBand] +
  TONNAGE_UPGRADE_ADMIN_FEE_PENCE

/** How management-fe labels each band (the re-accreditation summary's labels). */
export const TONNAGE_BAND_LABELS = {
  UpTo500: 'Up to 500 tonnes',
  UpTo5000: 'Up to 5,000 tonnes',
  UpTo10000: 'Up to 10,000 tonnes',
  Over10000: 'More than 10,000 tonnes'
}

/**
 * Build, without sending, a tonnage band upgrade request from `fromBand` to
 * `toBand`:
 *
 *   { payload, organisationName, operatorOrgNumber, token }
 *
 * Unique to its run as the add-ORS request is: a fresh `operatorRequestId`
 * and an `e2e-` organisation id, so the Accreditation summary tab is answered
 * from management-be's stable test accreditation (TestOrganisations). The
 * accreditation application id is top level (there is no site), which that
 * tab reads. `chargePence` is top level too: the band fee difference plus the
 * admin fee.
 */
export function buildTonnageBandUpgradeRequest({
  organisationNamePrefix,
  fromBand = 'UpTo500',
  toBand = 'UpTo5000',
  material = 'Plastic',
  wasteProcessingType = 'Exporter'
}) {
  const token = hex()
  const organisationName = uniqueOrganisationName(organisationNamePrefix)
  const operatorOrgNumber = randomInt(100000, 1000000)
  const payload = {
    operatorRequestId: `e2e-request-${token}`,
    operatorOrganisationId: `e2e-${token}`,
    organisationName,
    operatorOrgNumber,
    material,
    nation: 'England',
    accreditationYear: new Date().getUTCFullYear(),
    accreditationApplicationId: `e2e-accreditation-${token}`,
    registrationId: `e2e-registration-${token}`,
    registrationReference: `R26EX${operatorOrgNumber}PL`,
    accreditationReference: `A26EX${operatorOrgNumber}PL`,
    wasteProcessingType,
    chargePence: tonnageUpgradeChargePence(fromBand, toBand),
    paymentReference: `PR/PK/EXP/${operatorOrgNumber}`,
    submittedBy: ADD_ORS_SUBMITTED_BY,
    tonnageBand: { fromBand, toBand }
  }
  return { payload, organisationName, operatorOrgNumber, token }
}

/**
 * Post `payload` to management-be as a tonnage band upgrade and return the
 * raw `{ status, headers, body }`, whatever the status.
 */
export function postTonnageBandUpgradeRequest(payload) {
  return managementBeRequest('POST', '/work-items', {
    body: { typeId: TONNAGE_UPGRADE_TYPE_ID, source: 'mgmt-tests', payload }
  })
}

/**
 * Submit a tonnage band upgrade request (see `buildTonnageBandUpgradeRequest`)
 * and return
 *
 *   { workItem: { id, applicationReference }, submissionReference,
 *     organisationName, operatorOrgNumber, payload }
 */
export async function submitTonnageBandUpgradeRequest(options) {
  const request = buildTonnageBandUpgradeRequest(options)
  const { body } = expectStatus(
    await postTonnageBandUpgradeRequest(request.payload),
    201,
    `submit the tonnage band upgrade for "${request.organisationName}"`
  )
  return {
    ...request,
    submissionReference: body.payload.submissionReference,
    workItem: {
      id: body.id,
      applicationReference: body.payload.applicationReference
    }
  }
}
