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
import { changesPath, storedItem } from './operator-journey-store.js'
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

/**
 * The accreditation's ORSs, as the accredited operator's manage ORS page
 * lists them (it reads the accreditation-keyed view).
 */
export async function getAccreditationView(applicationId) {
  return expectStatus(
    await operatorBackendRequest(
      'GET',
      changesPath(IN_YEAR_UPDATE_ORGANISATION_ID, applicationId)
    ),
    200,
    `GET change requests for ${applicationId}`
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

/**
 * As the operator: adds a new ORS with `details` (newOrsDetails) to the
 * registration's change request and submits it, with nothing to pay, so that
 * backend gives it its ORS id and raises its New registered ORS work item.
 * Returns
 *
 *   { id, itemId, orsId, reference, details }
 *
 * where `id` is the case management work item id and `reference` its
 * IYC-ORS application reference.
 */
export async function submitNewRegisteredOrs(details) {
  const { siteName, ...rest } = details
  const started = expectStatus(
    await operatorBackendRequest(
      'POST',
      registrationPath('/requests/current/new-sites'),
      { body: { siteName } }
    ),
    [200, 201],
    `start new ORS ${siteName}`
  ).body
  const { itemId } = started
  expectStatus(
    await operatorBackendRequest(
      'PATCH',
      registrationPath(`/requests/current/new-sites/${itemId}`),
      { body: rest }
    ),
    200,
    `give new ORS ${siteName} its details`
  )
  expectStatus(
    await operatorBackendRequest(
      'POST',
      registrationPath('/requests/current/submit'),
      {
        body: {
          fullName: 'E2E Submitter',
          jobTitle: 'Tester',
          email: SIMULATED_DELIVERED_EMAIL
        }
      }
    ),
    200,
    `submit the change request for new ORS ${siteName}`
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
