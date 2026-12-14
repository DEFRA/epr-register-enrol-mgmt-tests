import { randomInt } from 'node:crypto'
import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import { createWorkItemViaApi } from '../support/work-item-api.js'

/**
 * RA-898. The Applications list's "Organisation name or ID" search finds an
 * application by the org ID regulators see on its case: the operator's
 * organisation number (`payload.operatorOrgNumber`, e.g. 522940), which is
 * not the operator's internal organisation id (`operatorOrganisationId`).
 * The org ID is matched exactly, so the first four digits of it do not find
 * the application; the organisation name is still matched partially.
 *
 * The item is submitted straight to management-be with an
 * `operatorOrganisationId` (`e2e-<hex>`) that is not its org number, so only
 * a search on the org number itself can find it by those digits.
 */

const PARTIAL_LENGTH = 4

/**
 * A six-digit org number whose first four digits are not in
 * `organisationName`, so the partial search below cannot find the item by
 * its name either.
 */
function orgNumberNotIn(organisationName) {
  let orgNumber
  do {
    orgNumber = randomInt(100000, 1000000)
  } while (
    organisationName.includes(String(orgNumber).slice(0, PARTIAL_LENGTH))
  )
  return orgNumber
}

describe('RA-898 Applications list — search by organisation ID', () => {
  let item
  let orgNumber

  before(async () => {
    item = await createWorkItemViaApi({
      organisationNamePrefix: 'RA-898 Org Number',
      fields: (base) => ({
        ...base,
        operatorOrgNumber: orgNumberNotIn(base.organisationName)
      })
    })
    orgNumber = String(item.payload.operatorOrgNumber)
    // A fixture check, not a test: were the org number inside the
    // organisation id, the id could not show that the org number is searched.
    expect(item.operatorOrganisationId).not.toContain(orgNumber)
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  beforeEach(async () => {
    // A bare landing defaults to "assigned to me" (RA-299), which would hide
    // this unassigned item.
    await workItems.resetFilters()
  })

  it('lists the application when searched by its org number', async () => {
    await workItems.searchByOrgId(orgNumber)
    await expect(workItems.workItemLink(item.id)).toExist()
  })

  it('does not list the application for part of its org number', async () => {
    const partial = orgNumber.slice(0, PARTIAL_LENGTH)
    await workItems.searchByOrgId(partial)
    // The search was applied, so the item's absence is the filter's doing.
    // The organisation filter's tag is labelled with the searched text alone.
    expect(await workItems.activeFilterLabels()).toContain(partial)
    await expect(workItems.workItemLink(item.id)).not.toExist()
  })
})
