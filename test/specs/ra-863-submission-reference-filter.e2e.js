import { $$, browser, expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import { submitAddOverseasSiteRequest } from '../support/in-year-change-api.js'
import { uniqueOrganisationName } from '../support/unique-name.js'
import { submitOrsWithdrawalRequest } from '../support/withdraw-overseas-site-api.js'
import {
  expectInvalidWorkItemQuery,
  searchWorkItemIds
} from '../support/work-item-api.js'

/**
 * RA-863 (AC06–AC09). The Submission reference filter: a single-select
 * dropdown in its own section directly below Application type, listing every
 * submission reference newest first. Applying a reference lists only that
 * submission's work items (every site of a split submission), ANDed with the
 * other filters, with a removable chip. A reference management-be did not
 * list is ignored.
 *
 * A two-site add-ORS submission, a single ORS withdrawal and a control
 * one-site add-ORS submission, each under its own `e2e-` organisation, share
 * an organisation name token, so an organisation search lists exactly these
 * four work items. Their references are the ones management-be generated.
 */
describe('RA-863 Submission reference filter', () => {
  const token = uniqueOrganisationName('RA863 SubRef')
  let multi
  let single
  let control
  let multiIds
  let allIds

  const sorted = (ids) => [...ids].sort()

  // Follow a link that navigates and wait for the list it leads to, so the
  // next read sees the new page, not the old one.
  const navigateBy = async (action, description) => {
    const before = await browser.getUrl()
    await action()
    await browser.waitUntil(async () => (await browser.getUrl()) !== before, {
      timeoutMsg: `Expected ${description} to navigate`
    })
    await workItems.worklistSummary().waitForDisplayed()
  }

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

  it('AC06: sits directly below Application type and lists the references newest first', async () => {
    const sections = await Promise.all(
      [...(await $$('details[data-testid^="filter-section-"]'))].map(
        (section) => section.getAttribute('data-testid')
      )
    )
    expect(sections.indexOf('filter-section-submission-reference')).toBe(
      sections.indexOf('filter-section-application-type') + 1
    )

    const options = await workItems.submissionReferenceOptions()
    expect(options[0]).toEqual({ value: '', text: 'Select reference' })
    const values = options.map((o) => o.value)
    // Submitted in this order, so each later reference is newer.
    const positions = [
      control.submissionReference,
      single.submissionReference,
      multi.submissionReference
    ].map((reference) => values.indexOf(reference))
    expect(positions.every((p) => p > 0)).toBe(true)
    expect(positions).toEqual([...positions].sort((a, b) => a - b))
    expect(options.find((o) => o.value === multi.submissionReference)).toEqual({
      value: multi.submissionReference,
      text: multi.submissionReference
    })
    expect(await workItems.selectedSubmissionReference()).toBe('')
  })

  it('AC07: lists every site of a split submission, keeps the selection and shows a chip', async () => {
    await workItems.selectSubmissionReference(multi.submissionReference)
    await workItems.applyFilters()

    expect(sorted(await workItems.listedIds())).toEqual(multiIds)
    expect(await workItems.selectedSubmissionReference()).toBe(
      multi.submissionReference
    )
    expect(await workItems.activeFilterLabels()).toContain(
      multi.submissionReference
    )
    await expect(
      workItems.filterSectionToggle('submission-reference')
    ).toHaveText(expect.stringContaining('(1 selected)'))
  })

  it('AC07: ANDs with Application type', async () => {
    await workItems.selectSubmissionReference(multi.submissionReference)
    await workItems.checkApplicationType('withdraw-ors')
    await workItems.applyFilters()
    expect(await workItems.listedIds()).toEqual([])
    await expect(workItems.worklistSummary()).toHaveText(
      'No work items match your filters.'
    )

    await workItems.selectSubmissionReference(single.submissionReference)
    await workItems.applyFilters()
    expect(await workItems.listedIds()).toEqual([
      single.withdrawals[0].workItem.id
    ])
  })

  it('keeps the reference when the session filters are restored', async () => {
    await workItems.selectSubmissionReference(control.submissionReference)
    await workItems.applyFilters()

    await workItems.goto()

    expect(await workItems.listedIds()).toEqual([control.workItems[0].id])
    expect(await workItems.selectedSubmissionReference()).toBe(
      control.submissionReference
    )
  })

  it('AC08: removing the chip drops the reference filter', async () => {
    await workItems.selectSubmissionReference(multi.submissionReference)
    await workItems.applyFilters()

    await navigateBy(
      () =>
        workItems.removeActiveFilter(multi.submissionReference, {
          exact: true
        }),
      'removing the reference chip'
    )

    expect(sorted(await workItems.listedIds())).toEqual(allIds)
    expect(await workItems.selectedSubmissionReference()).toBe('')
    expect(await workItems.activeFilterLabels()).not.toContain(
      multi.submissionReference
    )
  })

  it('AC08: choosing "Select reference" and applying drops the reference filter', async () => {
    await workItems.selectSubmissionReference(single.submissionReference)
    await workItems.applyFilters()
    expect(await workItems.listedIds()).toEqual([
      single.withdrawals[0].workItem.id
    ])

    await workItems.selectSubmissionReference('')
    await workItems.applyFilters()

    expect(sorted(await workItems.listedIds())).toEqual(allIds)
    expect(await workItems.activeFilterLabels()).not.toContain(
      single.submissionReference
    )
  })

  it('AC08: "Clear all filters" drops the reference filter', async () => {
    await workItems.selectSubmissionReference(single.submissionReference)
    await workItems.applyFilters()

    await navigateBy(() => workItems.clearAllFilters(), '"Clear all filters"')

    // Clear all lands on the RA-299 defaults (assigned to me), so the list
    // itself is not compared here.
    expect(await workItems.selectedSubmissionReference()).toBe('')
    expect(await workItems.activeFilterLabels()).not.toContain(
      single.submissionReference
    )
    expect(await workItems.isSectionOpen('submission-reference')).toBe(false)
  })

  it('AC09: ignores a reference in the URL that is not listed', async () => {
    const params = new URLSearchParams({
      organisation: token,
      submissionReference: 'SUB-1999-99999',
      filtersApplied: '1'
    })
    await workItems.open(`/work-items?${params}`)
    await workItems.worklistSummary().waitForDisplayed()

    expect(sorted(await workItems.listedIds())).toEqual(allIds)
    expect(await workItems.selectedSubmissionReference()).toBe('')
    expect(await workItems.activeFilterLabels()).not.toContain('SUB-1999-99999')
  })

  describe('management-be GET /work-items?submissionReference=', () => {
    it('lists only the work items of that submission', async () => {
      expect(
        sorted(
          await searchWorkItemIds({
            submissionReference: multi.submissionReference
          })
        )
      ).toEqual(multiIds)
    })

    it('ANDs with typeId', async () => {
      expect(
        await searchWorkItemIds({
          submissionReference: single.submissionReference,
          typeId: 'add-overseas-site'
        })
      ).toEqual([])
    })

    it('refuses a blank reference', async () => {
      await expectInvalidWorkItemQuery(
        { submissionReference: ' ' },
        'submissionReference'
      )
    })

    it('refuses a reference sent more than once', async () => {
      await expectInvalidWorkItemQuery(
        new URLSearchParams([
          ['submissionReference', multi.submissionReference],
          ['submissionReference', single.submissionReference]
        ]),
        'submissionReference'
      )
    })

    it('refuses a reference over 50 characters', async () => {
      await expectInvalidWorkItemQuery(
        { submissionReference: `SUB-2026-${'1'.repeat(42)}` },
        'submissionReference'
      )
    })

    it('refuses a reference with a control character', async () => {
      await expectInvalidWorkItemQuery(
        { submissionReference: 'SUB-2026\u0000-0001' },
        'submissionReference'
      )
    })

    it('refuses a reference in the wrong format', async () => {
      await expectInvalidWorkItemQuery(
        { submissionReference: 'APP-2026-0001' },
        'submissionReference'
      )
    })
  })
})
