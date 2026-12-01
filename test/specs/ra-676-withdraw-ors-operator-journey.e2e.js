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
  ADD_ORS_TYPE_ID,
  WITHDRAW_ORS_TYPE_ID,
  setOrsBesEvidence,
  submitOrsReAddChangeRequest,
  submitOrsWithdrawalChangeRequest
} from '../support/operator-ors-withdrawals.js'

const BES_FILE_ID = 'e2e-ra676-bes'
const GDANSK_INTERIM_SITE_IDS = [902511, 902512]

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
 *   add back ORS 001 is added again through the normal, charged add journey
 *            and granted: it is Approved again, with its answers and BES
 *            file kept and its two interim sites back under their own ids
 *            (AC05)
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
        // AC05: a BES file the ORS holds, which must outlast the withdrawal.
        await setOrsBesEvidence({
          applicationId,
          site: GDANSK,
          fileId: BES_FILE_ID
        })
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
        expect(
          site.site.besEvidence.besEvidenceUploads.map((f) => f.fileId)
        ).toEqual([BES_FILE_ID])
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

      describe('adding it back (Q9, AC05)', () => {
        let reAdd

        before(async () => {
          reAdd = await submitOrsReAddChangeRequest({
            applicationId,
            site: GDANSK
          })
        })

        it('raises a charged add-ORS work item', async () => {
          const workItem = await getWorkItem(reAdd.id)
          expect(workItem.typeId).toBe(ADD_ORS_TYPE_ID)
          const [site] = workItem.payload.sites
          expect(site.orsId).toBe(GDANSK.orsId)
          expect(site.chargePence).toBe(32800)
        })

        it('granting it approves the ORS again, with its answers, BES file and interim sites back', async () => {
          await dulyMake(reAdd.id)
          await waitForOrsUpdateItemStatus(reAdd, 'DulyMade')
          await startAssessment(reAdd.id)
          await logDecision(reAdd.id, 'approved', {
            note: 'RA-676 the ORS is added back',
            effectiveDate: effective.fields
          })
          await confirmApplicantContact(reAdd.id)
          await workItems.openWorkItem(reAdd.id)
          await detail.assertReadOnlyOutcomePanel('Granted')

          const { item, site } = await getOrsUpdateItem(reAdd)
          expect(item.status).toBe('Approved')
          expect(site.accreditationStatus).toBe('Accredited')
          expect(site.site.selected).toBe(true)
          expect(site.site.validTo ?? null).toBeNull()
          expect(String(site.site.validFrom).slice(0, 10)).toBe(effective.iso)
          // Its answers and BES file, as they were before the withdrawal.
          expect(site.site.siteName).toBe(GDANSK.siteName)
          expect(site.site.coordinates).toBe('54.3520, 18.6466')
          expect(site.site.operationCodes).toEqual(['R3'])
          expect(
            site.site.besEvidence.besEvidenceUploads.map((f) => f.fileId)
          ).toEqual([BES_FILE_ID])
          // The interim sites the withdrawal took, back under their own ids.
          expect(site.site.interimSites.map((i) => i.siteId).sort()).toEqual(
            GDANSK_INTERIM_SITE_IDS
          )
          for (const interim of site.site.interimSites) {
            expect(interim.removedAt ?? null).toBeNull()
          }
        })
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
