import { $, browser, expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import dulyMaking from '../page-objects/duly-making.page.js'
import {
  confirmApplicantContact,
  dulyMake,
  logDecision,
  startAssessment
} from '../support/standard-lifecycle-journey.js'
import { getWorkItem } from '../support/decision-api.js'
import {
  describeIfMonorepoMongo,
  getChangeRequests
} from '../support/operator-journey-store.js'
import {
  IN_YEAR_UPDATE_ORGANISATION_ID,
  NEW_REGISTERED_ORS_TYPE_ID,
  findInYearUpdateAccreditation,
  resetInYearUpdateOrganisation
} from '../support/operator-ors-updates.js'
import {
  getRegistrationView,
  newOrsDetails,
  submitNewRegisteredOrs,
  waitForNewOrsItemStatus
} from '../support/operator-new-registered-ors.js'

const ORGANISATION_NAME = 'In-Year Update Exports Ltd'

// A new registered ORS is never charged: no charge or payment date.
const NO_PAYMENT = '-'

/** The UK calendar date of `date`, as yyyy-MM-dd. */
const ukIsoDate = (date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(date)

/** The ORS with `orsId` among a view's sites, if it is there. */
const siteWithOrsId = (view, orsId) =>
  view.sites.find((site) => site.orsId === orsId)

/**
 * RA-659 / RA-796 / RA-797. A new registered ORS added to a registration in
 * the operator journey, decided in Case Management, and applied in the
 * operator journey (org 50025, see support/operator-new-registered-ors.js):
 *
 *   grant    listed under the "In-year change" application type as a "New
 *            registered ORS"; the header shows the Registration number and
 *            no charge or payment date; duly made with no payment date,
 *            approved, then applicant contact confirmed: the case closes as
 *            Granted, the item is Approved, valid from the grant date, and
 *            the operator's manage ORS page lists the site as Registered,
 *            with no Valid from (bnb.22: it is registered only), as does
 *            the registration view (bnb.23)
 *   refusal  duly made, refused and applicant contact confirmed: the case
 *            closes as Refused, the item is Rejected and the site is on no
 *            list; added again, it gets a new ORS id
 *
 * The fe-tests @monorepo spec add-new-registered-ors covers the operator's
 * own pages up to the Pending row.
 *
 * Runs only against the monorepo's root stack with MONOREPO_MONGO_URL set;
 * skipped anywhere else. ORDERING IS LOAD-BEARING: each step is one-way.
 */
describeIfMonorepoMongo(
  'RA-659: a new registered ORS from the operator journey, granted and refused',
  () => {
    let applicationId
    // The granted ORS's id, which the refusal checks the registration view by.
    let grantedOrsId

    async function reset() {
      await resetInYearUpdateOrganisation({ applicationId, sites: [] })
    }

    before(async function () {
      applicationId = await findInYearUpdateAccreditation()
      if (!applicationId) {
        // Not the monorepo's root stack: no seeded in-year update accreditation.
        this.skip()
      }
      await reset()
      await login.login()
    })

    after(async () => {
      if (applicationId) {
        await reset()
        await login.logout()
      }
    })

    describe('grant', () => {
      let newOrs
      let grantedOn

      before(async () => {
        newOrs = await submitNewRegisteredOrs(
          newOrsDetails('Lisbon Plastics Lda')
        )
        grantedOrsId = newOrs.orsId
      })

      it('raises a New registered ORS work item with its own ORS id and no charge', async () => {
        expect(newOrs.orsId).toMatch(/^\d{3}$/)
        expect(newOrs.reference).toMatch(/^IYC-ORS-\d{4}-\d{5}$/)
        const workItem = await getWorkItem(newOrs.id)
        expect(workItem.typeId).toBe(NEW_REGISTERED_ORS_TYPE_ID)
        expect(workItem.stateId).toBe('submitted')
        expect(workItem.payload.applicationReference).toBe(newOrs.reference)
        expect(workItem.payload.site.orsId).toBe(newOrs.orsId)
        expect(workItem.payload.site.selected).toBe(false)
      })

      it('RA-796 AC5: lists it under the "In-year change" application type', async () => {
        await workItems.resetFilters()
        await workItems.searchByOrgName(ORGANISATION_NAME)
        await workItems.checkApplicationType('in-year-change')
        await workItems.applyFilters()

        expect(await workItems.listedIds()).toContain(newOrs.id)
        await expect(workItems.workItemLink(newOrs.id)).toHaveText(
          newOrs.reference
        )
        await expect(workItems.tileField(newOrs.id, 'request-type')).toHaveText(
          'Application type: New registered ORS'
        )
        await expect(
          workItems.tileField(newOrs.id, 'application-site')
        ).toHaveText(`${newOrs.details.siteName} (${newOrs.orsId})`)
        await expect(
          workItems.tileField(newOrs.id, 'submission-reference')
        ).toHaveText(expect.stringMatching(/^SUB-\d{4}-\d{4,}/))
      })

      it('RA-797 AC1/AC2: shows the Registration number, no charge, and the requested details', async () => {
        const { registrationReference } = await getRegistrationView()
        await workItems.openWorkItem(newOrs.id)
        await expect(detail.caseHeaderFieldByKey('title')).toHaveText(
          `${newOrs.details.siteName} (${newOrs.orsId})`
        )
        expect(await detail.caseHeaderMeta()).toEqual(
          expect.arrayContaining([
            'Application type: New registered ORS',
            'Application status: Not started',
            `Registration number: ${registrationReference}`,
            `Charge: ${NO_PAYMENT}`,
            `Payment date: ${NO_PAYMENT}`
          ])
        )
        const { details } = newOrs
        const requested = {
          'ors-id': newOrs.orsId,
          'site-name': details.siteName,
          location: [
            details.addressLine1,
            details.townOrCity,
            details.stateOrRegion,
            details.postcode,
            details.country
          ].join(', '),
          coordinates: details.coordinates,
          'contact-name': details.contactName,
          'contact-email': details.contactEmail,
          'contact-phone': details.contactPhone,
          'recycling-operation': details.operationCodes.join(', ')
        }
        for (const [key, value] of Object.entries(requested)) {
          await expect(
            $(`[data-testid="requested-details-${key}"]`)
          ).toHaveText(value)
        }
      })

      it('RA-797 AC4(a) / RA-849: Duly make shows no charge, no payment date and the related application', async () => {
        await workItems.openWorkItem(newOrs.id)
        await detail.clickDulyMake()
        await dulyMaking.assertOnPage()
        await expect(dulyMaking.paymentDateGroup()).not.toExist()
        expect(await dulyMaking.chargeAmountText()).toBe(NO_PAYMENT)
        expect(await dulyMaking.paymentReferenceText()).toBe(NO_PAYMENT)
        // RA-849: a type that is never charged shows '-', not '£0.00'.
        expect(await dulyMaking.relatedRows()).toEqual([
          {
            reference: newOrs.reference,
            site: `${newOrs.details.siteName} (${newOrs.orsId})`,
            type: 'New registered ORS',
            charge: NO_PAYMENT,
            status: 'Not started'
          }
        ])
      })

      it('RA-797 AC4: duly making, with no payment date, reaches the operator journey', async () => {
        await dulyMake(newOrs.id, { paymentDate: false })
        await waitForNewOrsItemStatus(newOrs.itemId, 'DulyMade')
      })

      it('RA-797 AC5/AC6: approving then confirming contact grants it, valid from the grant date', async () => {
        await startAssessment(newOrs.id)
        await logDecision(newOrs.id, 'approved')
        await confirmApplicantContact(newOrs.id)
        // management-be dates the grant from when contact is confirmed.
        grantedOn = ukIsoDate(new Date())
        await workItems.openWorkItem(newOrs.id)
        await detail.assertReadOnlyOutcomePanel('Granted')
        await detail.gotoAudit()
        await detail.assertAuditEntry('Applicant contacted')

        const item = await waitForNewOrsItemStatus(newOrs.itemId, 'Approved')
        expect(String(item.validFrom).slice(0, 10)).toBe(grantedOn)
      })

      it('the operator sees the site as a Registered ORS, with no Valid from', async () => {
        // The accredited operator's manage ORS page lists the accreditation's
        // sites: the granted one is there, not selected, so Registered.
        const registered = siteWithOrsId(
          await getChangeRequests(
            IN_YEAR_UPDATE_ORGANISATION_ID,
            applicationId
          ),
          newOrs.orsId
        )
        expect(registered).toBeDefined()
        expect(registered.accreditationStatus).toBe('Registered')
        expect(registered.pendingRequestId).toBeNull()
        expect(registered.site.siteName).toBe(newOrs.details.siteName)
        expect(registered.site.selected).toBe(false)
        // bnb.22: Valid from applies only to an approved ORS, so a
        // registered-only one has none.
        expect(registered.site.validFrom ?? null).toBeNull()
      })

      it("bnb.23: a registration-only operator sees it on the registration's ORSs, with no Valid from", async () => {
        // The registration view lists the domain model's sites, which the
        // grant writes with DomainModel:DualWrite on (as the root stack and
        // the deployed environments have it).
        const registered = siteWithOrsId(
          await getRegistrationView(),
          newOrs.orsId
        )
        expect(registered).toBeDefined()
        expect(registered.accreditationStatus).toBe('Registered')
        expect(registered.pendingRequestId).toBeNull()
        expect(registered.site.siteName).toBe(newOrs.details.siteName)
        // bnb.22: registered only, so no Valid from.
        expect(registered.site.validFrom ?? null).toBeNull()
      })
    })

    describe('refusal', () => {
      let newOrs

      before(async () => {
        newOrs = await submitNewRegisteredOrs(
          newOrsDetails('Faro Polymers Lda')
        )
      })

      it('duly making reaches the operator journey', async () => {
        await dulyMake(newOrs.id, { paymentDate: false })
        await waitForNewOrsItemStatus(newOrs.itemId, 'DulyMade')
      })

      it('RA-797 AC7/AC8: refusing then confirming contact closes it as Refused, and adds no site', async () => {
        await startAssessment(newOrs.id)
        await logDecision(newOrs.id, 'refused')
        await confirmApplicantContact(newOrs.id)
        await workItems.openWorkItem(newOrs.id)
        await detail.assertReadOnlyOutcomePanel('Refused')
        await detail.gotoAudit()
        await detail.assertAuditEntry('Applicant contacted')

        await waitForNewOrsItemStatus(newOrs.itemId, 'Rejected')
        expect(
          siteWithOrsId(
            await getChangeRequests(
              IN_YEAR_UPDATE_ORGANISATION_ID,
              applicationId
            ),
            newOrs.orsId
          )
        ).toBeUndefined()
        // The registration view lists the granted ORS (bnb.23), not this one.
        const registrationView = await getRegistrationView()
        expect(siteWithOrsId(registrationView, grantedOrsId)).toBeDefined()
        expect(siteWithOrsId(registrationView, newOrs.orsId)).toBeUndefined()
      })

      it('added again, the site gets a new ORS id', async () => {
        const again = await submitNewRegisteredOrs(newOrs.details)
        expect(again.orsId).toMatch(/^\d{3}$/)
        expect(again.orsId).not.toBe(newOrs.orsId)
        // Case management may record it after the operator backend answers.
        await browser.waitUntil(
          async () => (await getWorkItem(again.id))?.stateId === 'submitted',
          { timeout: 15_000, timeoutMsg: `No work item for ${again.reference}` }
        )
      })
    })
  }
)
