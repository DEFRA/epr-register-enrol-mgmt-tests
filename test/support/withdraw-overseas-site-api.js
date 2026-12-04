/**
 * RA-813. ORS withdrawal (`withdraw-overseas-site`) submissions posted
 * straight to management-be's `POST /work-items`, as the operator backend
 * sends them when an operator withdraws approved ORSs.
 *
 * A withdrawal is never charged: each site's `chargePence` is 0 and the
 * request has no `paymentReference`, which the operator backend leaves out of
 * the JSON it sends. Each site is the ORS as it stands (add-ORS's site shape)
 * with its interim sites; approving the withdrawal removes them all.
 *
 * Every submission is unique to its run (`e2e-` organisation, fresh request
 * id, unique organisation name), so the operator backend holds no change
 * request for it: confirming applicant contact on one of these fails its
 * status push (see ra-495-add-ors-status-push). The granted journey, where
 * the ORS leaves the accreditation, starts from the operator backend and is
 * RA-676's.
 */

import { expectStatus, managementBeRequest } from './backend-api.js'
import { buildAddOverseasSiteRequest } from './in-year-change-api.js'

export const WITHDRAW_ORS_TYPE_ID = 'withdraw-overseas-site'

const interimSite = (siteId, siteNumber, siteName) => ({
  siteId,
  siteNumber,
  isNewSite: false,
  country: 'Poland',
  siteName,
  addressLine1: '1 Quay Street',
  townOrCity: 'Gdynia',
  contactName: 'Alex Morgan',
  contactEmail: 'alex.morgan@example.com',
  contactPhone: '0123456789',
  operationCodes: ['R3', 'R13']
})

function buildWithdrawalSite({ token, organisationName, number }) {
  return {
    typeId: WITHDRAW_ORS_TYPE_ID,
    siteId: `e2e-site-${token}-w${number}`,
    orsId: String(number).padStart(3, '0'),
    siteName: `${organisationName} ORS ${number}`,
    addressLine1: `${number} Harbour Estate`,
    townOrCity: 'Gdansk',
    siteAddress: `${number} Harbour Estate, Gdansk, Poland`,
    country: 'Poland',
    coordinates: '54.3520, 18.6466',
    contactName: 'Site Manager',
    contactEmail: `ors${number}@example.com`,
    contactPhone: '01632 960000',
    operationCodes: ['R3'],
    code1: 'B3011',
    conditionsOfExport: true,
    isEu: true,
    isOecd: true,
    repatriatedLoads: 'Rejected loads are returned to the UK exporter.',
    interimSites: [
      interimSite(number * 100 + 1, '001', 'Gdynia Transfer Hub'),
      interimSite(number * 100 + 2, '002', 'Szczecin Sorting')
    ],
    chargePence: 0
  }
}

/**
 * Build, without sending, one operator request withdrawing `withdrawalCount`
 * ORSs, as the operator backend sends it. `accreditationReference` (RA-755) is
 * as for `buildAddOverseasSiteRequest`.
 */
export function buildOrsWithdrawalRequest({
  organisationNamePrefix,
  withdrawalCount = 1,
  accreditationReference
}) {
  const request = buildAddOverseasSiteRequest({
    organisationNamePrefix,
    siteCount: 0,
    accreditationReference
  })
  const { token, organisationName, operatorOrgNumber } = request
  const withdrawalSites = Array.from({ length: withdrawalCount }, (_, index) =>
    buildWithdrawalSite({ token, organisationName, number: index + 1 })
  )
  const payload = {
    ...request.payload,
    changeType: WITHDRAW_ORS_TYPE_ID,
    chargePence: 0,
    sites: withdrawalSites
  }
  // Nothing to pay: no payment reference.
  delete payload.paymentReference
  return {
    typeId: WITHDRAW_ORS_TYPE_ID,
    payload,
    organisationName,
    operatorOrgNumber,
    withdrawalSites
  }
}

/**
 * Submit one operator request (see `buildOrsWithdrawalRequest`) and return
 *
 *   { submissionReference, workItems, organisationName, operatorOrgNumber,
 *     withdrawals: [{ site, workItem }], typeId, payload }
 *
 * where each `workItem` is the one management-be raised for its `site`.
 */
export async function submitOrsWithdrawalRequest({
  organisationNamePrefix,
  withdrawalCount = 1,
  accreditationReference
}) {
  const request = buildOrsWithdrawalRequest({
    organisationNamePrefix,
    withdrawalCount,
    accreditationReference
  })
  const { body } = expectStatus(
    await managementBeRequest('POST', '/work-items', {
      body: {
        typeId: request.typeId,
        source: 'mgmt-tests',
        payload: request.payload
      }
    }),
    201,
    `submit the ORS withdrawal request for "${request.organisationName}"`
  )
  const withdrawals = request.withdrawalSites.map((site) => {
    const workItem = body.workItems.find((w) => w.siteId === site.siteId)
    if (!workItem) {
      throw new Error(`management-be raised no work item for ${site.siteId}`)
    }
    return { site, workItem }
  })
  return {
    ...request,
    submissionReference: body.submissionReference,
    workItems: body.workItems,
    withdrawals
  }
}
