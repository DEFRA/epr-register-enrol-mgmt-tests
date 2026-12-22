import { $, browser, expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import {
  confirmApplicantContact,
  dulyMake,
  logDecision,
  startAssessment
} from '../support/standard-lifecycle-journey.js'
import { raiseAddOrsQuery } from '../support/query-resubmission.js'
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
  NEW_APPROVED_ORS_CHARGE_PENCE,
  accreditationAnswers,
  getRegistrationView,
  interimSiteDetails,
  newOrsDetails,
  respondToNewOrsQuery,
  submitNewApprovedOrs,
  submitNewRegisteredOrs,
  waitForNewOrsItemStatus
} from '../support/operator-new-registered-ors.js'
import { SUBMISSION_REFERENCE } from '../support/work-item-api.js'

/** The UK calendar date of `date`, as yyyy-MM-dd. */
const ukIsoDate = (date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(date)

/** The ORS with `orsId` among a view's sites, if it is there. */
const siteWithOrsId = (view, orsId) =>
  view.sites.find((site) => site.orsId === orsId)

/**
 * RA-667. A new ORS added to the accreditation in the operator journey (a
 * "New approved ORS": the add-new-overseas-site type with the site selected),
 * and a query on a New registered ORS, decided in Case Management and applied
 * in the operator journey (org 50025, see
 * support/operator-new-registered-ors.js):
 *
 *   grant    the case carries the £328.00 charge; duly made with the payment
 *            date, approved with a Valid from date, then applicant contact
 *            confirmed: the item is Approved, valid from that date, and the
 *            operator sees the ORS as approved (selected) with its interim
 *            site
 *   refusal  duly made, refused and applicant contact confirmed: the item is
 *            Rejected and nothing is added, neither the registered ORS nor
 *            the accreditation's
 *   query    a New registered ORS, duly made and started, is queried; the
 *            operator renames it on the registration's item routes and
 *            resubmits; the regulator sees the response, continues the
 *            review and approves it: it is registered under the new name
 *
 * The fe-tests @monorepo specs ra-667-new-approved-ors (operator pages) and
 * new-approved-ors-query (the operator's query response pages) cover the
 * operator journey's own pages.
 *
 * Runs only against the monorepo's root stack with MONOREPO_MONGO_URL set;
 * skipped anywhere else. With it set, a missing seeded accreditation fails
 * the run rather than skipping it. ORDERING IS LOAD-BEARING: each step is
 * one-way.
 * Never run it alongside another 50025 spec.
 */
describeIfMonorepoMongo(
  'RA-667: a New approved ORS from the operator journey, granted and refused; a New registered ORS queried',
  () => {
    let applicationId

    async function reset() {
      await resetInYearUpdateOrganisation({ applicationId, sites: [] })
    }

    async function operatorSite(orsId) {
      return siteWithOrsId(
        await getChangeRequests(IN_YEAR_UPDATE_ORGANISATION_ID, applicationId),
        orsId
      )
    }

    // A new ORS joins the accreditation and the registration only when it is
    // granted (RA-667 AC10): until then neither lists its ORS id.
    async function expectNotAdded(orsId) {
      expect(await operatorSite(orsId)).toBeUndefined()
      expect(siteWithOrsId(await getRegistrationView(), orsId)).toBeUndefined()
    }

    before(async () => {
      applicationId = await findInYearUpdateAccreditation()
      if (!applicationId) {
        // MONOREPO_MONGO_URL is set (describeIfMonorepoMongo), so this is the
        // root stack: a missing seed must fail, not silently skip RA-667.
        throw new Error(
          `MONOREPO_MONGO_URL is set but org ${IN_YEAR_UPDATE_ORGANISATION_ID} has no seeded in-year update accreditation`
        )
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
      const interim = interimSiteDetails('Vigo Depot')
      let newOrs
      let validFrom

      before(async () => {
        newOrs = await submitNewApprovedOrs(
          newOrsDetails('Lisbon Approved Plastics Lda'),
          { interimSites: [interim] }
        )
      })

      it('raises a New approved ORS work item with its charge, accreditation answers and interim site', async () => {
        expect(newOrs.orsId).toMatch(/^\d{3}$/)
        expect(newOrs.reference).toMatch(/^IYC-ORS-\d{4}-\d{4}$/)
        const workItem = await getWorkItem(newOrs.id)
        expect(workItem.typeId).toBe(NEW_REGISTERED_ORS_TYPE_ID)
        expect(workItem.stateId).toBe('submitted')
        const { site } = workItem.payload
        expect(site.orsId).toBe(newOrs.orsId)
        expect(site.selected).toBe(true)
        expect(site.chargePence).toBe(NEW_APPROVED_ORS_CHARGE_PENCE)
        // The payload carries the Basel codes as code1-3 and the rejected
        // loads as repatriatedLoads, as an add-ORS's.
        expect(site.code1).toBe(accreditationAnswers.baselCodes[0])
        expect(site.repatriatedLoads).toBe(
          accreditationAnswers.rejectedLoadsArrangements
        )
        expect(
          (site.interimSiteChanges ?? []).map((c) => c.proposed?.siteName)
        ).toEqual([interim.siteName])
      })

      it('leaves the ORS off the accreditation and the registration while it is Submitted', async () => {
        await expectNotAdded(newOrs.orsId)
      })

      it('shows the case as a New approved ORS with its submission reference caption (RA-936) and £328.00 charge', async () => {
        const { submissionReference } = (await getWorkItem(newOrs.id)).payload
        expect(submissionReference).toMatch(SUBMISSION_REFERENCE)
        await workItems.openWorkItem(newOrs.id)
        await expect(detail.caseHeaderFieldByKey('title')).toHaveText(
          `${newOrs.details.siteName} (${newOrs.orsId})`
        )
        await expect(detail.caseHeaderCaption()).toHaveText(
          `Submission reference ${submissionReference}`
        )
        expect(await detail.caseHeaderMeta()).toEqual(
          expect.arrayContaining([
            'Application type: New approved ORS',
            'Application status: Not started',
            'Charge: £328.00'
          ])
        )
      })

      it('duly making, with the payment date, reaches the operator journey and still adds nothing', async () => {
        await dulyMake(newOrs.id)
        await waitForNewOrsItemStatus(newOrs.itemId, 'DulyMade')
        await expectNotAdded(newOrs.orsId)
      })

      it('approving with a Valid from date then confirming contact grants it from that date', async () => {
        await startAssessment(newOrs.id)
        // Today's UK date, taken once and entered as Valid from, so a run that
        // crosses midnight still expects the date it entered.
        validFrom = ukIsoDate(new Date())
        const [year, month, day] = validFrom.split('-')
        await logDecision(newOrs.id, 'approved', {
          effectiveDate: { day: String(+day), month: String(+month), year }
        })
        await confirmApplicantContact(newOrs.id)
        await workItems.openWorkItem(newOrs.id)
        await detail.assertReadOnlyOutcomePanel('Granted')

        const item = await waitForNewOrsItemStatus(newOrs.itemId, 'Approved')
        expect(String(item.validFrom).slice(0, 10)).toBe(validFrom)
      })

      it('the operator sees the ORS as approved on the accreditation, with its interim site', async () => {
        const approved = await operatorSite(newOrs.orsId)
        expect(approved).toBeDefined()
        expect(approved.accreditationStatus).toBe('Approved')
        expect(approved.pendingRequestId).toBeNull()
        expect(approved.site.siteName).toBe(newOrs.details.siteName)
        expect(approved.site.selected).toBe(true)
        expect(String(approved.site.validFrom).slice(0, 10)).toBe(validFrom)
        const interimSites = (approved.site.interimSites ?? []).filter(
          (s) => !s.removedAt
        )
        expect(interimSites.map((s) => s.siteName)).toEqual([interim.siteName])
      })

      it('the Granted case shows its interim site with the number the grant gave it', async () => {
        const approved = await operatorSite(newOrs.orsId)
        const [granted] = (approved.site.interimSites ?? []).filter(
          (s) => !s.removedAt
        )
        expect(granted.siteNumber).toMatch(/^\d{3}$/)
        const workItem = await getWorkItem(newOrs.id)
        expect(
          workItem.payload.site.interimSiteChanges.map(
            (c) => c.interimSiteNumber
          )
        ).toEqual([granted.siteNumber])

        await workItems.openWorkItem(newOrs.id)
        const card = $('[data-testid="interim-sites"]').$(
          '[data-testid="interim-site"]'
        )
        await expect(
          card.$('[data-testid="interim-site-site-number"]')
        ).toHaveText(granted.siteNumber)
      })
    })

    describe('refusal', () => {
      let newOrs

      before(async () => {
        newOrs = await submitNewApprovedOrs(
          newOrsDetails('Faro Approved Polymers Lda'),
          { interimSites: [interimSiteDetails('Huelva Depot')] }
        )
      })

      it('duly making reaches the operator journey', async () => {
        await dulyMake(newOrs.id)
        await waitForNewOrsItemStatus(newOrs.itemId, 'DulyMade')
      })

      it('refusing then confirming contact closes it as Refused and adds nothing', async () => {
        await startAssessment(newOrs.id)
        await logDecision(newOrs.id, 'refused')
        await confirmApplicantContact(newOrs.id)
        await workItems.openWorkItem(newOrs.id)
        await detail.assertReadOnlyOutcomePanel('Refused')

        await waitForNewOrsItemStatus(newOrs.itemId, 'Rejected')
        // Neither on the accreditation nor registered.
        await expectNotAdded(newOrs.orsId)
      })
    })

    describe('a New registered ORS query round trip', () => {
      const renamed = 'Lisbon Renamed Plastics Lda'
      let newOrs

      before(async () => {
        newOrs = await submitNewRegisteredOrs(
          newOrsDetails('Lisbon Queried Plastics Lda')
        )
        await dulyMake(newOrs.id, { paymentDate: false })
        await startAssessment(newOrs.id)
      })

      it('the regulator queries it after duly making, and the operator journey shows it Queried', async () => {
        await workItems.openWorkItem(newOrs.id)
        expect(await detail.hasAddOrsQueryCta()).toBe(true)
        await raiseAddOrsQuery(newOrs.id, {
          reason: 'Please confirm the name of the site.'
        })
        await waitForNewOrsItemStatus(newOrs.itemId, 'Queried')
      })

      it('the operator renames it and resubmits; the regulator sees the response', async () => {
        await respondToNewOrsQuery(newOrs.itemId, { siteName: renamed })
        await browser.waitUntil(
          async () => (await getWorkItem(newOrs.id))?.stateId === 'updated',
          {
            timeout: 30_000,
            timeoutMsg: `${newOrs.reference} never became Updated`
          }
        )
        await workItems.openWorkItem(newOrs.id)
        await detail.assertState('Updated')
        expect(await detail.hasOperatorResponse()).toBe(true)
        expect(await detail.operatorResponseChange('siteName')).toEqual({
          oldValue: newOrs.details.siteName,
          newValue: renamed
        })
      })

      it('continuing the review then approving registers it under the new name', async () => {
        await workItems.openWorkItem(newOrs.id)
        expect(await detail.hasAddOrsContinueReviewCta()).toBe(true)
        await detail.clickAddOrsContinueReview()
        await browser.waitUntil(
          async () => (await getWorkItem(newOrs.id))?.stateId !== 'updated',
          { timeout: 15_000, timeoutMsg: 'Continue review did not apply' }
        )
        await logDecision(newOrs.id, 'approved')
        await confirmApplicantContact(newOrs.id)

        await waitForNewOrsItemStatus(newOrs.itemId, 'Approved')
        const registered = await operatorSite(newOrs.orsId)
        expect(registered).toBeDefined()
        expect(registered.accreditationStatus).toBe('Registered')
        expect(registered.site.siteName).toBe(renamed)
      })
    })
  }
)
