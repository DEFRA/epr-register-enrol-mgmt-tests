import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import {
  ACCREDITATION_SUMMARY_INTRO,
  ACCREDITATION_SUMMARY_REGISTRATION_ONLY
} from '../support/accreditation-summary-copy.js'
import { submitOrsUpdateRequest } from '../support/update-overseas-site-api.js'

/**
 * RA-932. An update of a registered ORS (`selected` false) is for a
 * registration, which has no accreditation. Its Accreditation summary tab,
 * and the Accreditation block of its Related change applications tab, say so
 * with the text a new registered ORS shows, in place of "not available at the
 * moment" or an accreditation the registered site is not on. The related
 * change applications list is unchanged.
 *
 * Both requests are posted straight to management-be for an `e2e-` test
 * organisation (see support/update-overseas-site-api.js). For that
 * organisation management-be answers with its stable test accreditation
 * (ADR-0009), so an approved ORS update (`selected` true) still shows one:
 * the registered ORS update shows the registration-only text because it is
 * registered, not because there is no accreditation to read.
 *
 * Needs `TestOrganisations__Enabled` on in management-be, as the compose
 * stack has it.
 */

// The stub's fixed accreditation, as the Related change applications tab
// shows it (see ra-770-related-requests-tab).
const STUB_ACCREDITATION_ROWS = [
  ['Accreditation number', 'A26ER9999999999PL'],
  ['Accreditation status', 'Granted'],
  ['Accreditation start date', '1 January 2026'],
  ['Accreditation year', '2026']
]

describe('RA-932 the accreditation summary of an ORS update', () => {
  before(async () => {
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  describe('an update of a registered ORS', () => {
    let request
    let update

    before(async () => {
      request = await submitOrsUpdateRequest({
        organisationNamePrefix: 'RA932 Registered ORS Ltd',
        addCount: 0,
        updateCount: 2,
        selected: false
      })
      ;[update] = request.updates
    })

    it('shows the registration-only text on the Accreditation summary tab', async () => {
      await workItems.openWorkItem(update.workItem.id)
      await detail.gotoAccreditationSummary()

      await expect(detail.accreditationSummaryHeading()).toHaveText(
        'Accreditation summary'
      )
      await expect(detail.accreditationSummaryUnavailable()).toHaveText(
        ACCREDITATION_SUMMARY_REGISTRATION_ONLY
      )
      await expect(detail.accreditationSummaryIntro()).not.toExist()
      expect(await detail.accreditationSummaryRows()).toEqual([])
    })

    it('shows the same text in the Related change applications tab’s Accreditation block', async () => {
      await workItems.openWorkItem(update.workItem.id)
      await detail.gotoRelatedRequests()

      await expect(detail.relatedAccreditationUnavailable()).toHaveText(
        ACCREDITATION_SUMMARY_REGISTRATION_ONLY
      )
      expect(await detail.relatedAccreditationRows()).toEqual([])
    })

    it('still lists both updates as related change applications', async () => {
      await workItems.openWorkItem(update.workItem.id)
      await detail.gotoRelatedRequests()

      await expect(detail.relatedRequestsHeading()).toHaveText(
        'Related change applications (2)'
      )
      const rows = await detail.relatedRequestsRows()
      expect(rows.map((row) => row.reference).sort()).toEqual(
        request.updates
          .map(({ workItem }) => workItem.applicationReference)
          .sort()
      )
      for (const row of rows) {
        expect(row.type).toBe('Update registered ORS')
      }
    })
  })

  describe('an update of an approved ORS', () => {
    let update

    before(async () => {
      const request = await submitOrsUpdateRequest({
        organisationNamePrefix: 'RA932 Approved ORS Ltd',
        addCount: 0,
        updateCount: 1
      })
      ;[update] = request.updates
    })

    it('still shows the accreditation on the Accreditation summary tab', async () => {
      await workItems.openWorkItem(update.workItem.id)
      await detail.gotoAccreditationSummary()

      await expect(detail.accreditationSummaryIntro()).toHaveText(
        ACCREDITATION_SUMMARY_INTRO
      )
      await expect(detail.accreditationSummaryUnavailable()).not.toExist()
    })

    it('still shows the accreditation on the Related change applications tab', async () => {
      await workItems.openWorkItem(update.workItem.id)
      await detail.gotoRelatedRequests()

      expect(await detail.relatedAccreditationRows()).toEqual(
        STUB_ACCREDITATION_ROWS
      )
      await expect(detail.relatedAccreditationUnavailable()).not.toExist()
    })
  })
})
