/**
 * RA-659. Path B for New registered ORS (`add-new-overseas-site`) work items:
 * an operator adds a brand-new overseas reprocessing site (ORS) to their
 * registration in-year and submits it through the Registration &
 * Accreditation service backend (the operator journey backend), which gives
 * it its ORS id and raises the case management work item itself. Both
 * systems then know the item, so management-be's status pushes are applied
 * there and "Confirm applicant contact" can complete: a grant adds the site
 * to the registration as a registered ORS.
 *
 * Uses org 50025 ("In-Year Update Exports Ltd"), as operator-ors-updates.js
 * does, so `resetInYearUpdateOrganisation` puts it back (deleting its change
 * requests and the work items they raised, and removing any new ORS a grant
 * added). It needs the stack's MongoDB (MONOREPO_MONGO_URL), and that
 * backend's dev seed: anywhere else `findInYearUpdateAccreditation` returns
 * null and the spec skips. Never run it alongside another 50025 spec.
 */

import { browser } from '@wdio/globals'

import { expectStatus, operatorBackendRequest } from './backend-api.js'
import { SIMULATED_DELIVERED_EMAIL } from './operator-backend-api.js'
import { storedItem } from './operator-journey-store.js'
import { IN_YEAR_UPDATE_ORGANISATION_ID } from './operator-ors-updates.js'

/** 50025's ReEx registration id, as the dev seed's stub registry shapes it. */
const REGISTRATION_ID = 'aaa000000000000000050025'

const MATERIAL = 'Plastic'

/** That backend's change requests route for 50025's registration. */
const registrationPath = (suffix = '') =>
  `/api/v1/accreditation-changes/${IN_YEAR_UPDATE_ORGANISATION_ID}/registrations/${REGISTRATION_ID}/${MATERIAL}${suffix}`

/** A complete new ORS, as the operator's new-ORS steps would save it. */
export const newOrsDetails = (siteName) => ({
  siteName,
  addressLine1: '1 Rua Nova',
  townOrCity: 'Lisbon',
  stateOrRegion: 'Lisboa',
  postcode: '1100-001',
  country: 'Portugal',
  coordinates: '38.7223, -9.1393',
  contactName: 'Ana Silva',
  contactEmail: 'ana.silva@example.com',
  contactPhone: '+351 21 000 0000',
  operationCodes: ['R3']
})

/**
 * The registration's ORSs and change requests, as that backend shows them to
 * a registration's manage pages.
 */
export async function getRegistrationView() {
  return expectStatus(
    await operatorBackendRequest('GET', registrationPath()),
    200,
    'GET the registration change requests view'
  ).body
}

/** The change request item with `itemId` in the registration view. */
export async function getNewOrsItem(itemId) {
  const body = await getRegistrationView()
  return body.requests
    .flatMap((request) => request.sites)
    .find((site) => site.itemId === itemId)
}

/** Polls until management-be's push has set the item's status. */
export async function waitForNewOrsItemStatus(itemId, status) {
  let item
  await browser.waitUntil(
    async () => {
      item = await getNewOrsItem(itemId)
      return item?.status === status
    },
    {
      timeout: 30_000,
      interval: 500,
      timeoutMsg: `New ORS item ${itemId} never reached ${status}`
    }
  )
  return item
}

/** RA-667: a New approved ORS's charge, in pence (£328.00). */
export const NEW_APPROVED_ORS_CHARGE_PENCE = 32800

/**
 * RA-667: the accreditation answers a New approved ORS needs on a Plastic
 * accreditation (no conditions of export, which are steel and aluminium only;
 * Portugal is in the EU, so no BES evidence either).
 */
export const accreditationAnswers = {
  baselCodes: ['B3011'],
  rejectedLoadsArrangements: 'Returned to the UK by the original carrier.'
}

/** RA-667: a complete interim site, as the operator's interim steps save it. */
export const interimSiteDetails = (siteName) => ({
  siteName,
  addressLine1: '1 Calle Mayor',
  townOrCity: 'Vigo',
  country: 'Spain',
  contactName: 'Luis Perez',
  contactEmail: 'luis.perez@example.com',
  contactPhone: '+34 986 000 000',
  operationCodes: ['R13']
})

// Adds a new ORS with `details` to the registration's draft change request,
// returning its item id.
async function addNewOrs(details) {
  const { siteName, ...rest } = details
  const { itemId } = expectStatus(
    await operatorBackendRequest(
      'POST',
      registrationPath('/requests/current/new-sites'),
      { body: { siteName } }
    ),
    [200, 201],
    `start new ORS ${siteName}`
  ).body
  expectStatus(
    await operatorBackendRequest(
      'PATCH',
      registrationPath(`/requests/current/new-sites/${itemId}`),
      { body: rest }
    ),
    200,
    `give new ORS ${siteName} its details`
  )
  return itemId
}

// Submits the registration's draft (with `paymentReference` when it has a
// charge) and returns the submitted item with `itemId`, with its case
// management work item id.
async function submitNewOrs(itemId, details, { paymentReference } = {}) {
  expectStatus(
    await operatorBackendRequest(
      'POST',
      registrationPath('/requests/current/submit'),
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
    `submit the change request for new ORS ${details.siteName}`
  )

  const item = await getNewOrsItem(itemId)
  if (item?.status !== 'Submitted') {
    throw new Error(
      `New ORS item ${itemId} was not submitted: ${JSON.stringify(item)}`
    )
  }
  const id = (await storedItem(IN_YEAR_UPDATE_ORGANISATION_ID, itemId))
    ?.workItemId
  if (!id) {
    throw new Error(
      `New ORS item ${itemId} was submitted but has no case management work item`
    )
  }
  return {
    id,
    itemId,
    orsId: item.orsId,
    reference: item.caseManagementReference,
    details
  }
}

/**
 * As the operator: adds a new ORS with `details` (newOrsDetails) to the
 * registration's change request, answers No to "add it to an existing
 * accreditation?" (50025 is accredited, so the answer is required: RA-667
 * po9.19), and submits it, with nothing to pay, so that backend gives it its
 * ORS id and raises its New registered ORS work item.
 * Returns
 *
 *   { id, itemId, orsId, reference, details }
 *
 * where `id` is the case management work item id and `reference` its
 * IYC-ORS application reference.
 */
export async function submitNewRegisteredOrs(details) {
  return submitNewOrs(await addNewOrs({ ...details, selected: false }), details)
}

/**
 * RA-667. As the operator: adds a new ORS with `details` (newOrsDetails),
 * answers Yes to "add it to an existing accreditation?" (`selected`), gives
 * it the accreditation answers and `interimSites` (interimSiteDetails), and
 * submits it with a payment reference for its £328.00, so that backend
 * raises its New approved ORS work item. Returns what
 * submitNewRegisteredOrs does, plus the `paymentReference`.
 */
export async function submitNewApprovedOrs(
  details,
  { interimSites = [] } = {}
) {
  const itemId = await addNewOrs(details)
  expectStatus(
    await operatorBackendRequest(
      'PATCH',
      registrationPath(`/requests/current/new-sites/${itemId}`),
      { body: { selected: true, ...accreditationAnswers } }
    ),
    200,
    `add new ORS ${details.siteName} to the accreditation`
  )
  for (const interim of interimSites) {
    expectStatus(
      await operatorBackendRequest(
        'POST',
        registrationPath(`/requests/current/new-sites/${itemId}/interim-sites`),
        { body: interim }
      ),
      200,
      `add interim site ${interim.siteName} to new ORS ${details.siteName}`
    )
  }
  const paymentReference = `E2E-IYC-${Date.now()}`
  return {
    ...(await submitNewOrs(itemId, details, { paymentReference })),
    paymentReference
  }
}

/**
 * RA-667. As the operator: answers a query on a new ORS item, on the
 * registration's item routes (a new ORS isn't on an accreditation until it is
 * granted), changing `answers` (editable ORS fields only), then resubmits it.
 */
export async function respondToNewOrsQuery(itemId, answers) {
  expectStatus(
    await operatorBackendRequest(
      'PATCH',
      registrationPath(`/items/${itemId}/answers`),
      { body: answers }
    ),
    200,
    `answer the query on new ORS item ${itemId}`
  )
  expectStatus(
    await operatorBackendRequest(
      'POST',
      registrationPath(`/items/${itemId}/resubmit`),
      {
        body: {
          fullName: 'E2E Responder',
          jobTitle: 'Tester',
          email: SIMULATED_DELIVERED_EMAIL
        }
      }
    ),
    200,
    `resubmit queried new ORS item ${itemId}`
  )
}
