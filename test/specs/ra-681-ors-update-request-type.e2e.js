import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItemDetail from '../page-objects/work-item-detail.page.js'
import workItems from '../page-objects/work-items.page.js'
import { uniqueOrganisationName } from '../support/unique-name.js'
import { submitOrsUpdateRequest } from '../support/update-overseas-site-api.js'
import { getRelatedWorkItemsViaApi } from '../support/work-item-api.js'

/**
 * RA-681. An ORS update request (`update-overseas-site`, RA-682) names its
 * request type from its site's `selected` flag, which the operator backend
 * sends: "Update approved ORS" for an approved ORS, "Update registered ORS" for a
 * registered one. The card, the case
 * header and the Related change applications row all show it. RA-782's specs
 * cover the rest of the update's case.
 *
 * Two single-site update requests share an organisation name token, so an
 * organisation search lists exactly these two.
 */
describe('RA-681 ORS update request type', () => {
  const token = uniqueOrganisationName('RA681 ORS Update')
  const requests = {}

  before(async () => {
    for (const [scope, selected] of [
      ['approved', true],
      ['registered', false]
    ]) {
      const submission = await submitOrsUpdateRequest({
        organisationNamePrefix: `${token} ${scope}`,
        addCount: 0,
        selected
      })
      const [{ site, workItem }] = submission.updates
      requests[scope] = {
        id: workItem.id,
        applicationReference: workItem.applicationReference,
        site
      }
    }
    await login.login()
  })

  after(async () => {
    await login.logout()
  })

  for (const scope of ['approved', 'registered']) {
    describe(`an update to ${scope === 'approved' ? 'an approved' : 'a registered'} ORS`, () => {
      beforeEach(async () => {
        await workItems.resetFilters()
        await workItems.searchByOrg(token)
      })

      it(`reads "Update ${scope} ORS" on its card, with the site line`, async () => {
        const { id, site } = requests[scope]

        await expect(workItems.tileField(id, 'request-type')).toHaveText(
          `Application type: Update ${scope} ORS`
        )
        await expect(workItems.tileField(id, 'application-site')).toHaveText(
          `${site.siteName} (${site.orsId})`
        )
        expect(await workItems.tileHasRegistrationNumber(id)).toBe(false)
      })

      // The Related change applications rows label a request from
      // management-be's related item, which carries the flag for this.
      it("is related with its site's selected flag, for its related row's label", async () => {
        const { id } = requests[scope]

        const related = await getRelatedWorkItemsViaApi(id)

        expect(
          related.items.map((item) => ({
            id: item.id,
            selected: item.selected
          }))
        ).toEqual([{ id, selected: scope === 'approved' }])
      })

      it(`opens a detail page whose header reads "Update ${scope} ORS"`, async () => {
        const { id, applicationReference, site } = requests[scope]

        await workItems.workItemLink(id).click()
        await expect(workItemDetail.updateOverseasSiteDetail()).toExist()
        await expect(
          workItemDetail.caseHeaderFieldByKey('request-type')
        ).toHaveText(`Update ${scope} ORS`)
        await expect(
          workItemDetail.caseHeaderField('accreditationRef')
        ).toHaveText(applicationReference)
        await expect(workItemDetail.caseHeaderFieldByKey('title')).toHaveText(
          `${site.siteName} (${site.orsId})`
        )
      })

      it(`reads "Update ${scope} ORS" on its Related change applications row`, async () => {
        const { id, applicationReference } = requests[scope]

        await workItems.openWorkItem(id)
        await workItemDetail.gotoRelatedRequests()

        expect(await workItemDetail.relatedRequestsRows()).toEqual([
          expect.objectContaining({
            reference: applicationReference,
            type: `Update ${scope} ORS`
          })
        ])
      })
    })
  }
})
