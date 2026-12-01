import { expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import {
  confirmApplicantContact,
  dulyMake,
  logDecision,
  startAssessment
} from '../support/standard-lifecycle-journey.js'
import { getWorkItem } from '../support/decision-api.js'
import { describeIfMonorepoMongo } from '../support/operator-journey-store.js'
import {
  GDANSK,
  PORTO,
  findInYearUpdateAccreditation,
  getOrsUpdateItem,
  resetInYearUpdateOrganisation,
  waitForOrsUpdateItemStatus
} from '../support/operator-ors-updates.js'
import {
  WITHDRAW_ORS_TYPE_ID,
  submitOrsWithdrawalChangeRequest
} from '../support/operator-ors-withdrawals.js'

/** The UK calendar date of `date`, as { day, month, year } strings, and yyyy-MM-dd. */
function ukDate(date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    })
      .formatToParts(date)
      .map(({ type, value }) => [type, value])
  )
  return {
    fields: { day: parts.day, month: parts.month, year: parts.year },
    iso: `${parts.year}-${parts.month}-${parts.day}`
  }
}

/**
 * RA-676 (with RA-813). An ORS withdrawal submitted in the operator journey,
 * decided in Case Management, and applied in the operator journey (org 50025,
 * see support/operator-ors-withdrawals.js):
 *
 *   grant    ORS 001, with its two interim sites, is withdrawn: submitted
 *            (free, no payment reference), duly made, approved with the
 *            effective date the caseworker enters, then applicant contact
 *            confirmed: the case closes as Granted, the item is Approved and
 *            valid from that date, the ORS is Registered (no longer
 *            Approved) and still listed, its interim sites are withdrawn,
 *            and it can be added again with its answers editable (Q9)
 *   refusal  ORS 002 is withdrawn, duly made, refused and applicant contact
 *            confirmed: the case closes as Refused, the item is Rejected and
 *            the ORS is still Approved and free to change again
 *
 * Until the regulator decides, the ORS stays Approved (Q5): the operator's
 * journey reads it as Accredited with a pending request.
 *
 * Runs only against the monorepo's root stack with MONOREPO_MONGO_URL set;
 * skipped anywhere else. ORDERING IS LOAD-BEARING: each step is one-way.
 */
describeIfMonorepoMongo(
  'RA-676: an ORS withdrawal from the operator journey, granted and refused',
  () => {
    let applicationId

    async function reset() {
      await resetInYearUpdateOrganisation({
        applicationId,
        sites: [GDANSK, PORTO]
      })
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
      let withdrawal
      const effective = ukDate(new Date())

      before(async () => {
        withdrawal = await submitOrsWithdrawalChangeRequest({
          applicationId,
          site: GDANSK
        })
      })

      it('raises a free ORS withdrawal work item carrying the ORS and its interim sites', async () => {
        const workItem = await getWorkItem(withdrawal.id)
        expect(workItem.typeId).toBe(WITHDRAW_ORS_TYPE_ID)
        expect(workItem.payload.applicationReference).toBe(withdrawal.reference)
        expect(workItem.payload.chargePence).toBe(0)
        expect(workItem.payload).not.toHaveProperty('paymentReference')
        const [site] = workItem.payload.sites
        expect(site.typeId).toBe(WITHDRAW_ORS_TYPE_ID)
        expect(site.orsId).toBe(GDANSK.orsId)
        expect(site.chargePence).toBe(0)
        // RA-681: only an approved ORS can be withdrawn, so it is sent selected.
        expect(site.selected).toBe(true)
        expect(site.interimSites.map((i) => i.siteName).sort()).toEqual([
          'Gdynia Transfer Hub',
          'Szczecin Sorting Centre'
        ])
      })

      it('holds the ORS, which stays Approved until the regulator decides', async () => {
        const { item, site } = await getOrsUpdateItem(withdrawal)
        expect(item.status).toBe('Submitted')
        expect(item.changeType).toBe(WITHDRAW_ORS_TYPE_ID)
        expect(site.accreditationStatus).toBe('Accredited')
        expect(site.pendingRequestStatus).toBe('Submitted')
      })

      it('duly making reaches the operator journey, and the ORS is still Approved', async () => {
        await dulyMake(withdrawal.id)
        const { site } = await waitForOrsUpdateItemStatus(
          withdrawal,
          'DulyMade'
        )
        expect(site.accreditationStatus).toBe('Accredited')
        expect(site.site.selected).toBe(true)
      })

      it('approving with an effective date changes nothing until contact is confirmed', async () => {
        await startAssessment(withdrawal.id)
        await logDecision(withdrawal.id, 'approved', {
          note: 'RA-676 the withdrawal is in order',
          effectiveDate: effective.fields
        })
        const { payload } = await getWorkItem(withdrawal.id)
        expect(payload.effectiveDate).toContain(effective.iso)
        const { item, site } = await getOrsUpdateItem(withdrawal)
        expect(item.status).toBe('DulyMade')
        expect(site.accreditationStatus).toBe('Accredited')
      })

      it('confirming contact grants it: the ORS is Registered, ended on the effective date, with its interim sites withdrawn', async () => {
        await confirmApplicantContact(withdrawal.id)
        await workItems.openWorkItem(withdrawal.id)
        await detail.assertReadOnlyOutcomePanel('Granted')

        const { item, site } = await getOrsUpdateItem(withdrawal)
        expect(item.status).toBe('Approved')
        expect(String(item.validFrom).slice(0, 10)).toBe(effective.iso)
        // AC03/AC04: off the accreditation from the effective date, and
        // Registered; it stays on the registration, with its answers kept.
        expect(site.accreditationStatus).toBe('Registered')
        expect(site.pendingRequestId).toBeNull()
        expect(site.site.selected).toBe(false)
        expect(String(site.site.validTo).slice(0, 10)).toBe(effective.iso)
        expect(site.site.siteName).toBe(GDANSK.siteName)
        expect(site.site.operationCodes).toEqual(['R3'])
        // AC07: its interim sites are withdrawn, not deleted.
        expect(site.site.interimSites).toHaveLength(2)
        for (const interim of site.site.interimSites) {
          expect(String(interim.removedAt).slice(0, 10)).toBe(effective.iso)
        }
      })

      it('lets the operator add the ORS again, with no answers locked (Q9)', async () => {
        const { site } = await getOrsUpdateItem(withdrawal)
        expect(site.lockedFields).toEqual([])
      })
    })

    describe('refusal', () => {
      let withdrawal

      before(async () => {
        withdrawal = await submitOrsWithdrawalChangeRequest({
          applicationId,
          site: PORTO
        })
      })

      it('duly making reaches the operator journey', async () => {
        await dulyMake(withdrawal.id)
        await waitForOrsUpdateItemStatus(withdrawal, 'DulyMade')
      })

      it('confirming contact on a refusal: the item is Rejected and the ORS still Approved', async () => {
        await startAssessment(withdrawal.id)
        await logDecision(withdrawal.id, 'refused')
        await confirmApplicantContact(withdrawal.id)
        await workItems.openWorkItem(withdrawal.id)
        await detail.assertReadOnlyOutcomePanel('Refused')

        const { item, site } = await getOrsUpdateItem(withdrawal)
        expect(item.status).toBe('Rejected')
        // AC: a refusal leaves the ORS exactly as it was, and free to change.
        expect(site.accreditationStatus).toBe('Accredited')
        expect(site.pendingRequestId).toBeNull()
        expect(site.site.selected).toBe(true)
        expect(site.site.validTo ?? null).toBeNull()
        expect(site.site.siteName).toBe(PORTO.siteName)
      })
    })
  }
)
