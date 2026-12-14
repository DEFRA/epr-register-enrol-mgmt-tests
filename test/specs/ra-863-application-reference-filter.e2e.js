import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import { submitAddOverseasSiteRequest } from '../support/in-year-change-api.js'
import { uniqueOrganisationName } from '../support/unique-name.js'
import { submitOrsWithdrawalRequest } from '../support/withdraw-overseas-site-api.js'
import { searchWorkItemIds } from '../support/work-item-api.js'

/**
 * RA-863 (AC06–AC09). The Application reference filter: a text box labelled
 * "Application or submission reference" under an "Application reference"
 * heading, in its own section directly below Application type. Applying lists
 * only the work items whose application reference or submission reference
 * contains the text, in any case (every site of a split submission for a full
 * submission reference), ANDed with the other filters, with a removable chip
 * showing the text. It replaces the Submission reference dropdown.
 *
 * A two-site add-ORS submission, a single ORS withdrawal and a control
 * one-site add-ORS submission, each under its own `e2e-` organisation, share
 * an organisation name token, so an organisation search lists exactly these
 * four work items. Their references are the ones management-be generated.
 */
describe('RA-863 Application reference filter', () => {
  const token = uniqueOrganisationName('RA863 AppRef')
  let multi
  let single
  let control
  let multiIds
  let allIds

  const sorted = (ids) => [...ids].sort()

  before(async () => {
    multi = await submitAddOverseasSiteRequest({
      organisationNamePrefix: `${token} Multi`,
      siteCount: 2
    })
    single = await submitOrsWithdrawalRequest({
      organisationNamePrefix: `${token} Single`
    })
    control = await submitAddOverseasSiteRequest({
      organisationNamePrefix: `${token} Control`,
      siteCount: 1
    })
    multiIds = sorted(multi.workItems.map((w) => w.id))
    allIds = sorted([
      ...multiIds,
      single.withdrawals[0].workItem.id,
      control.workItems[0].id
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

  it('AC06: sits directly below Application type, with no Submission reference section', async () => {
    const sections = await workItems.filterSectionKeys()
    expect(sections.indexOf('application-reference')).toBe(
      sections.indexOf('application-type') + 1
    )
    expect(sections).not.toContain('submission-reference')
    await expect(
      workItems.filterSectionToggle('application-reference')
    ).toHaveText(expect.stringContaining('Application reference'))
    await workItems.expandSection('application-reference')
    await expect(workItems.applicationReferenceLabel()).toHaveText(
      'Application or submission reference'
    )
    expect(await workItems.applicationReferenceValue()).toBe('')
  })

  it('AC07: a full submission reference lists every site of a split submission and shows a chip', async () => {
    await workItems.enterApplicationReference(multi.submissionReference)
    await workItems.applyFilters()

    expect(sorted(await workItems.listedIds())).toEqual(multiIds)
    expect(await workItems.applicationReferenceValue()).toBe(
      multi.submissionReference
    )
    expect(await workItems.activeFilterLabels()).toContain(
      multi.submissionReference
    )
    await expect(
      workItems.filterSectionToggle('application-reference')
    ).toHaveText(expect.stringContaining('(filtered)'))
    // Both text-box sections read "(filtered)", not "(1 selected)".
    await expect(workItems.filterSectionToggle('organisation')).toHaveText(
      expect.stringContaining('(filtered)')
    )
  })

  it('AC07: a full application reference in another case, with padding spaces, lists that work item', async () => {
    const [site] = multi.workItems
    await workItems.enterApplicationReference(
      `  ${site.applicationReference.toLowerCase()}  `
    )
    await workItems.applyFilters()

    expect(await workItems.listedIds()).toEqual([site.id])
    expect(await workItems.applicationReferenceValue()).toBe(
      site.applicationReference.toLowerCase()
    )
  })

  it('AC07: part of an application reference lists the work items containing it', async () => {
    const [site] = control.workItems
    // Without its leading "IYC-", so only the application reference matches.
    const partial = site.applicationReference.slice(4)
    await workItems.enterApplicationReference(partial)
    await workItems.applyFilters()

    expect(await workItems.listedIds()).toEqual([site.id])
    expect(await workItems.activeFilterLabels()).toContain(partial)
  })

  it('AC07: ANDs with Application type', async () => {
    await workItems.enterApplicationReference(multi.submissionReference)
    await workItems.checkApplicationType('withdraw-ors')
    await workItems.applyFilters()
    expect(await workItems.listedIds()).toEqual([])

    await workItems.enterApplicationReference(single.submissionReference)
    await workItems.applyFilters()
    expect(await workItems.listedIds()).toEqual([
      single.withdrawals[0].workItem.id
    ])
  })

  it('keeps the reference when the session filters are restored', async () => {
    await workItems.enterApplicationReference(control.submissionReference)
    await workItems.applyFilters()

    await workItems.goto()

    expect(await workItems.listedIds()).toEqual([control.workItems[0].id])
    expect(await workItems.applicationReferenceValue()).toBe(
      control.submissionReference
    )
  })

  it('AC08: removing the chip drops the reference filter', async () => {
    await workItems.enterApplicationReference(multi.submissionReference)
    await workItems.applyFilters()

    await workItems.navigateAndWait(
      () =>
        workItems.removeActiveFilter(multi.submissionReference, {
          exact: true
        }),
      'removing the reference chip'
    )

    expect(sorted(await workItems.listedIds())).toEqual(allIds)
    expect(await workItems.applicationReferenceValue()).toBe('')
    expect(await workItems.activeFilterLabels()).not.toContain(
      multi.submissionReference
    )
  })

  it('AC08: emptying the box and applying drops the reference filter', async () => {
    await workItems.enterApplicationReference(single.submissionReference)
    await workItems.applyFilters()
    expect(await workItems.listedIds()).toEqual([
      single.withdrawals[0].workItem.id
    ])

    await workItems.enterApplicationReference('')
    await workItems.applyFilters()

    expect(sorted(await workItems.listedIds())).toEqual(allIds)
    expect(await workItems.activeFilterLabels()).not.toContain(
      single.submissionReference
    )
  })

  it('AC08: "Clear all filters" drops the reference filter', async () => {
    await workItems.enterApplicationReference(single.submissionReference)
    await workItems.applyFilters()

    await workItems.navigateAndWait(
      () => workItems.clearAllFilters(),
      '"Clear all filters"'
    )

    // Clear all lands on the RA-299 defaults (assigned to me), so the list
    // itself is not compared here.
    expect(await workItems.isSectionOpen('application-reference')).toBe(false)
    expect(await workItems.activeFilterLabels()).not.toContain(
      single.submissionReference
    )
    await workItems.expandSection('application-reference')
    expect(await workItems.applicationReferenceValue()).toBe('')
  })

  it('AC09: shows the no-results message when nothing matches', async () => {
    await workItems.enterApplicationReference(`${token}-no-such-reference`)
    await workItems.applyFilters()

    expect(await workItems.listedIds()).toEqual([])
    await expect(workItems.worklistSummary()).toHaveText(
      'No work items match your filters.'
    )
  })

  // Scoped to this spec's organisations, so a longer reference elsewhere
  // that happens to contain one of these cannot join the results.
  describe('management-be GET /work-items?applicationReference=', () => {
    it('lists every work item of a split submission', async () => {
      expect(
        sorted(
          await searchWorkItemIds({
            applicationReference: multi.submissionReference.toLowerCase(),
            organisation: token
          })
        )
      ).toEqual(multiIds)
    })

    it('ANDs with typeId', async () => {
      expect(
        await searchWorkItemIds({
          applicationReference: single.submissionReference,
          typeId: 'add-overseas-site',
          organisation: token
        })
      ).toEqual([])
    })

    it('treats a blank value as no filter', async () => {
      expect(
        sorted(
          await searchWorkItemIds({
            applicationReference: ' ',
            organisation: token
          })
        )
      ).toEqual(allIds)
    })
  })
})
