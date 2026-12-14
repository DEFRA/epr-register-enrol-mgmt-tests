import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import {
  submitAddOverseasSiteRequest,
  submitTonnageBandUpgradeRequest
} from '../support/in-year-change-api.js'
import { uniqueOrganisationName } from '../support/unique-name.js'
import { submitOrsUpdateRequest } from '../support/update-overseas-site-api.js'
import { submitOrsWithdrawalRequest } from '../support/withdraw-overseas-site-api.js'
import { createWorkItemViaApi } from '../support/work-item-api.js'

/**
 * RA-863 (AC01–AC05). The Application type filter is one flat list of
 * checkboxes: the in-year change types (New ORS, Update ORS, Withdraw ORS,
 * Tonnage band upgrade) sit inline after Re-accreditation. The types with no
 * work item type yet (Accreditation, Registration application, Payment of
 * annual registration fee) are not offered, and their old values are
 * ignored. The old
 * "In-year change" option and the "In-year change" / "ORS management"
 * sections (RA-681, RA-739) are gone. The ticked options are OR'd: management-fe
 * sends the union of their typeIds, and nothing ticked sends no typeId.
 *
 * An add-ORS request, an ORS update request, an ORS withdrawal request, a
 * tonnage band upgrade (RA-499) and a (reprocessor) re-accreditation, each
 * under its own `e2e-` organisation, share an organisation name token, so an
 * organisation search lists exactly these five. The "Tonnage band upgrade"
 * option lists only the tonnage band upgrade (`upgrade-tonnage-band`).
 */
describe('RA-863 flat Application type filter', () => {
  const token = uniqueOrganisationName('RA863 AppType')
  let addOrsId
  let updateOrsId
  let withdrawOrsId
  let reAccreditationId
  let tonnageId
  let allIds

  const OPTIONS = [
    { value: 're-accreditation', label: 'Re-accreditation' },
    { value: 'new-ors', label: 'New ORS' },
    { value: 'update-ors', label: 'Update ORS' },
    { value: 'withdraw-ors', label: 'Withdraw ORS' },
    { value: 'tonnage-band-upgrade', label: 'Tonnage band upgrade' }
  ]

  const sorted = (ids) => [...ids].sort()

  before(async () => {
    const add = await submitAddOverseasSiteRequest({
      organisationNamePrefix: `${token} Add`,
      siteCount: 1
    })
    addOrsId = add.workItems[0].id
    const update = await submitOrsUpdateRequest({
      organisationNamePrefix: `${token} Update`,
      addCount: 0
    })
    updateOrsId = update.updates[0].workItem.id
    const withdraw = await submitOrsWithdrawalRequest({
      organisationNamePrefix: `${token} Withdraw`
    })
    withdrawOrsId = withdraw.withdrawals[0].workItem.id
    const reAccreditation = await createWorkItemViaApi({
      organisationNamePrefix: `${token} ReAcc`
    })
    reAccreditationId = reAccreditation.id
    const tonnage = await submitTonnageBandUpgradeRequest({
      organisationNamePrefix: `${token} Tonnage`
    })
    tonnageId = tonnage.workItem.id
    allIds = sorted([
      addOrsId,
      updateOrsId,
      withdrawOrsId,
      reAccreditationId,
      tonnageId
    ])
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  beforeEach(async () => {
    // A bare landing restores the session's filters and defaults to
    // "assigned to me" (RA-299); start from an explicit empty state.
    await workItems.resetFilters()
    await workItems.searchByOrg(token)
  })

  it('AC01: lists the five built options in order, inline, with no In-year change option or sections', async () => {
    await workItems.expandSection('application-type')

    expect(await workItems.applicationTypeOptions()).toEqual(OPTIONS)
    const sections = await workItems.filterSectionKeys()
    expect(sections).not.toContain('in-year-change')
    expect(sections).not.toContain('ors-management')
    // One fieldset: the in-year options have no sub-heading of their own.
    expect(await workItems.filterSectionFieldsetCount('application-type')).toBe(
      1
    )
  })

  it('AC01: ignores the removed unbuilt types in a URL', async () => {
    const removed = [
      'accreditation',
      'registration-application',
      'annual-fee-payment'
    ]
    const query = removed.map((value) => `applicationType=${value}`).join('&')
    await workItems.open(
      `/work-items?organisation=${encodeURIComponent(token)}&${query}&filtersApplied=1`
    )
    await workItems.worklistSummary().waitForDisplayed()

    expect(sorted(await workItems.listedIds())).toEqual(allIds)
    expect(await workItems.checkedApplicationTypes()).toEqual([])
    const labels = await workItems.activeFilterLabels()
    expect(labels).not.toContain('Accreditation')
    expect(labels).not.toContain('Registration application')
    expect(labels).not.toContain('Payment of annual registration fee')
  })

  it('AC02: lists every type, re-accreditation included, with nothing ticked', async () => {
    expect(sorted(await workItems.listedIds())).toEqual(allIds)
    expect(await workItems.checkedApplicationTypes()).toEqual([])
  })

  it('AC03: lists both kinds for "Re-accreditation" and "New ORS", with their chips', async () => {
    await workItems.checkApplicationType('re-accreditation')
    await workItems.checkApplicationType('new-ors')
    await workItems.applyFilters()

    expect(sorted(await workItems.listedIds())).toEqual(
      sorted([reAccreditationId, addOrsId])
    )
    const labels = await workItems.activeFilterLabels()
    expect(labels).toContain('Re-accreditation')
    expect(labels).toContain('New ORS')
    await expect(workItems.filterSectionToggle('application-type')).toHaveText(
      expect.stringContaining('(2 selected)')
    )
  })

  it('AC03: lists only the ORS update for "Update ORS"', async () => {
    await workItems.checkApplicationType('update-ors')
    await workItems.applyFilters()

    expect(await workItems.listedIds()).toEqual([updateOrsId])
  })

  it('AC03: lists only the ORS withdrawal for "Withdraw ORS"', async () => {
    await workItems.checkApplicationType('withdraw-ors')
    await workItems.applyFilters()

    expect(await workItems.listedIds()).toEqual([withdrawOrsId])
  })

  // RA-499: the option lists the tonnage band upgrade (`upgrade-tonnage-band`).
  it('AC03: lists only the tonnage band upgrade for "Tonnage band upgrade"', async () => {
    await workItems.checkApplicationType('tonnage-band-upgrade')
    await workItems.applyFilters()

    expect(await workItems.listedIds()).toEqual([tonnageId])
    expect(await workItems.activeFilterLabels()).toContain(
      'Tonnage band upgrade'
    )
  })

  it('ANDs with Applicant type', async () => {
    await workItems.checkType('re-accreditation')
    await workItems.checkApplicationType('re-accreditation')
    await workItems.checkApplicationType('new-ors')
    await workItems.applyFilters()

    expect(await workItems.listedIds()).toEqual([reAccreditationId])
  })

  it('AC04: lists the same as the default with every option ticked, and keeps the ticks', async () => {
    for (const { value } of OPTIONS) {
      await workItems.checkApplicationType(value)
    }
    await workItems.applyFilters()

    expect(sorted(await workItems.listedIds())).toEqual(allIds)
    expect(await workItems.checkedApplicationTypes()).toEqual(
      OPTIONS.map(({ value }) => value)
    )
    await expect(workItems.filterSectionToggle('application-type')).toHaveText(
      expect.stringContaining('(5 selected)')
    )
  })

  it('widens the list when a chip is removed', async () => {
    await workItems.checkApplicationType('update-ors')
    await workItems.checkApplicationType('withdraw-ors')
    await workItems.applyFilters()
    expect(sorted(await workItems.listedIds())).toEqual(
      sorted([updateOrsId, withdrawOrsId])
    )

    await workItems.navigateAndWait(
      () => workItems.removeActiveFilter('Withdraw ORS', { exact: true }),
      'removing the "Withdraw ORS" chip'
    )

    expect(await workItems.listedIds()).toEqual([updateOrsId])
    expect(await workItems.activeFilterLabels()).not.toContain('Withdraw ORS')
    expect(await workItems.checkedApplicationTypes()).toEqual(['update-ors'])
  })

  it('AC05: returns to the default when every option is unticked and applied', async () => {
    await workItems.checkApplicationType('new-ors')
    await workItems.applyFilters()
    expect(await workItems.listedIds()).toEqual([addOrsId])

    await workItems.uncheckApplicationType('new-ors')
    await workItems.applyFilters()

    expect(sorted(await workItems.listedIds())).toEqual(allIds)
    expect(await workItems.checkedApplicationTypes()).toEqual([])
    expect(await workItems.activeFilterLabels()).not.toContain('New ORS')
  })

  it('AC05: returns to the default with "Clear all filters"', async () => {
    await workItems.checkApplicationType('update-ors')
    await workItems.applyFilters()
    expect(await workItems.listedIds()).toEqual([updateOrsId])

    await workItems.navigateAndWait(
      () => workItems.clearAllFilters(),
      '"Clear all filters"'
    )
    // Clear all lands on the RA-299 defaults (assigned to me), so the list
    // itself is not compared here; AC02 covers the unfiltered list.
    expect(await workItems.activeFilterLabels()).not.toContain('Update ORS')
    expect(await workItems.checkedApplicationTypes()).toEqual([])
    expect(await workItems.isSectionOpen('application-type')).toBe(false)
  })
})
