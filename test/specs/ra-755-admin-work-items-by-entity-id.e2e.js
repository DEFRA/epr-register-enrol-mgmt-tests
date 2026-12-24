import { randomInt } from 'node:crypto'

import { expect } from '@wdio/globals'

import { adminUiSearch, describeIfAdminUi } from '../support/admin-ui-caller.js'
import { submitAddOverseasSiteRequest } from '../support/in-year-change-api.js'
import { uniqueOrganisationIdGroup } from '../support/operator-backend-api.js'
import { submitOrsUpdateRequest } from '../support/update-overseas-site-api.js'
import { submitOrsWithdrawalRequest } from '../support/withdraw-overseas-site-api.js'
import {
  createWorkItemViaApi,
  expectInvalidWorkItemQuery,
  searchWorkItemIds
} from '../support/work-item-api.js'

/**
 * RA-755 — Link to related records by Entity IDs (epic RA-639).
 *
 * The Admin UI's Linked records panels list the Case management work items
 * for an accreditation, a registration and an organisation: the
 * re-accreditation, and the overseas reprocessing site (ORS) changes the
 * operator asked for. Each work item type holds those ids in its own payload
 * fields, so management-be's `GET /work-items` gains three exact filters:
 *
 *   accreditationNumber     `payload.accreditationId` (re-accreditation, the
 *                           number approval issued) or
 *                           `payload.accreditationReference` (ORS requests)
 *   registrationNumber      `payload.registrationNumber` (re-accreditation)
 *                           or `payload.registrationReference` (ORS requests)
 *   operatorOrganisationId  `payload.operatorOrganisationId` (every type)
 *
 * Each one:
 *
 *   - matches an item whose field equals the value exactly, in the same
 *     case, after trimming the value; never a substring;
 *   - narrows alongside every other filter, the other two included;
 *   - sent more than once, blank, longer than 50 characters after trimming,
 *     or holding a control character after trimming, is a 400 "Invalid
 *     query" naming the parameter; a well-formed value nothing holds is a
 *     200 with no items;
 *   - may be used by the Admin UI, a read-only caller, which gets the same
 *     reduced item view as for any other search (RA-751).
 *
 * The Admin UI's own panels are not here: the Admin UI does not run on this
 * suite's stack. This asserts the management-be contract they read.
 *
 * Each run submits, for one accreditation, registration and organisation
 * unique to the run, a re-accreditation (with its accreditation number
 * already issued) and an add, an update and a withdrawal of an ORS. It also
 * submits items that must NOT match: one for other ids, one whose ids start
 * with the run's, and one whose accreditation and registration numbers end
 * with the run's. The ids being unique to the run keeps every search exact
 * on a database earlier runs have used.
 */

const randomDigits = () => randomInt(1_000_000_000, 10_000_000_000)

/** Ids in the shapes the operator backend issues, unique to this run. */
const uniqueIds = () => ({
  accreditationNumber: `A27ER${randomDigits()}PL`,
  registrationNumber: `R27ER${randomDigits()}PL`,
  // `e2e-` marks a test organisation, so management-be answers its ReEx
  // lookups from its stub (see support/work-item-api.js).
  operatorOrganisationId: `${uniqueOrganisationIdGroup()}ra755`
})

/** The re-accreditation payload fields that hold `ids`. */
const reAccreditationFields = (ids) => ({
  accreditationId: ids.accreditationNumber,
  registrationNumber: ids.registrationNumber,
  operatorOrganisationId: ids.operatorOrganisationId
})

/** The ORS request payload fields that hold `ids`. */
const orsReferences = (ids) => ({
  accreditationReference: ids.accreditationNumber,
  registrationReference: ids.registrationNumber,
  operatorOrganisationId: ids.operatorOrganisationId
})

/** `value` in the other case: upper case if it has no capitals, else lower. */
const inOtherCase = (value) =>
  value === value.toLowerCase() ? value.toUpperCase() : value.toLowerCase()

const FILTERS = [
  'accreditationNumber',
  'registrationNumber',
  'operatorOrganisationId'
]

describe('RA-755 Work items by accreditation, registration and organisation', () => {
  const ids = uniqueIds()
  const otherIds = uniqueIds()
  // The ids every filter for `ids` must return.
  const matching = {}
  // The id of the one item for `otherIds`.
  let otherItem

  before(async () => {
    const reAccreditation = await createWorkItemViaApi({
      organisationNamePrefix: 'RA-755 re-accreditation',
      fields: reAccreditationFields(ids)
    })
    // Stored as sent: the item holds the number as approval would issue it.
    expect(reAccreditation.payload.accreditationId).toBe(
      ids.accreditationNumber
    )
    matching.reAccreditation = reAccreditation.id

    const addOrs = await submitAddOverseasSiteRequest({
      organisationNamePrefix: 'RA-755 add ORS',
      siteCount: 1,
      references: orsReferences(ids)
    })
    matching.addOrs = addOrs.workItems[0].id

    const orsUpdate = await submitOrsUpdateRequest({
      organisationNamePrefix: 'RA-755 update ORS',
      addCount: 0,
      updateCount: 1,
      references: orsReferences(ids)
    })
    matching.orsUpdate = orsUpdate.updates[0].workItem.id

    const orsWithdrawal = await submitOrsWithdrawalRequest({
      organisationNamePrefix: 'RA-755 withdraw ORS',
      references: orsReferences(ids)
    })
    matching.orsWithdrawal = orsWithdrawal.withdrawals[0].workItem.id

    // None of these is for `ids`.
    const other = await submitAddOverseasSiteRequest({
      organisationNamePrefix: 'RA-755 other ids',
      siteCount: 1,
      references: orsReferences(otherIds)
    })
    otherItem = other.workItems[0].id
    await createWorkItemViaApi({
      organisationNamePrefix: 'RA-755 ids start with them',
      fields: reAccreditationFields({
        accreditationNumber: `${ids.accreditationNumber}0`,
        registrationNumber: `${ids.registrationNumber}0`,
        operatorOrganisationId: `${ids.operatorOrganisationId}0`
      })
    })
    // Its organisation id is its own: one that did not start `e2e-` would
    // not be a test organisation. `${id}0` above already holds the run's
    // organisation id as a substring.
    await submitAddOverseasSiteRequest({
      organisationNamePrefix: 'RA-755 numbers end with them',
      siteCount: 1,
      references: {
        accreditationReference: `0${ids.accreditationNumber}`,
        registrationReference: `0${ids.registrationNumber}`
      }
    })
  })

  const allMatching = () => Object.values(matching).sort()

  for (const filter of FILTERS) {
    describe(filter, () => {
      it('returns the re-accreditation and every ORS change request that names it, and nothing else', async () => {
        const found = await searchWorkItemIds({ [filter]: ids[filter] })
        expect(found.sort()).toEqual(allMatching())
      })

      it('returns only the item for another value for that value', async () => {
        expect(await searchWorkItemIds({ [filter]: otherIds[filter] })).toEqual(
          [otherItem]
        )
      })

      it('ignores spaces around the value', async () => {
        const found = await searchWorkItemIds({
          [filter]: `  ${ids[filter]} `
        })
        expect(found.sort()).toEqual(allMatching())
      })

      it('does not match the value in another case', async () => {
        expect(
          await searchWorkItemIds({ [filter]: inOtherCase(ids[filter]) })
        ).toEqual([])
      })

      it('does not match part of a value', async () => {
        expect(
          await searchWorkItemIds({ [filter]: ids[filter].slice(0, -2) })
        ).toEqual([])
        expect(
          await searchWorkItemIds({ [filter]: ids[filter].slice(1) })
        ).toEqual([])
      })

      it('returns no items for a value nothing holds', async () => {
        expect(
          await searchWorkItemIds({ [filter]: uniqueIds()[filter] })
        ).toEqual([])
      })

      it('narrows alongside the work item type filter', async () => {
        expect(
          await searchWorkItemIds({
            [filter]: ids[filter],
            typeId: 're-accreditation'
          })
        ).toEqual([matching.reAccreditation])
        expect(
          await searchWorkItemIds({
            [filter]: ids[filter],
            typeId: 'add-overseas-site'
          })
        ).toEqual([matching.addOrs])
      })

      it('accepts a value of 50 characters, not counting surrounding spaces', async () => {
        expect(
          await searchWorkItemIds({ [filter]: ` ${'A'.repeat(50)} ` })
        ).toEqual([])
      })

      it('refuses a value longer than 50 characters', async () => {
        await expectInvalidWorkItemQuery({ [filter]: 'A'.repeat(51) }, filter)
      })

      it('refuses a blank value', async () => {
        await expectInvalidWorkItemQuery({ [filter]: '' }, filter)
        await expectInvalidWorkItemQuery({ [filter]: '   ' }, filter)
      })

      // Within the value: a control character that is whitespace, such as a
      // line feed, at either end is trimmed like a space.
      it('refuses a value holding a control character', async () => {
        const withinValue = (character) =>
          `${ids[filter].slice(0, 5)}${character}${ids[filter].slice(5)}`
        await expectInvalidWorkItemQuery(
          { [filter]: withinValue('\u0000') },
          filter
        )
        await expectInvalidWorkItemQuery(
          { [filter]: withinValue('\n') },
          filter
        )
      })

      it('refuses a value sent more than once', async () => {
        await expectInvalidWorkItemQuery(
          new URLSearchParams([
            [filter, ids[filter]],
            [filter, otherIds[filter]]
          ]),
          filter
        )
      })
    })
  }

  describe('the three filters together', () => {
    it('return the items that match all of them', async () => {
      const found = await searchWorkItemIds({
        accreditationNumber: ids.accreditationNumber,
        registrationNumber: ids.registrationNumber,
        operatorOrganisationId: ids.operatorOrganisationId
      })
      expect(found.sort()).toEqual(allMatching())
    })

    it('return nothing when one of them names other items', async () => {
      expect(
        await searchWorkItemIds({
          accreditationNumber: ids.accreditationNumber,
          registrationNumber: otherIds.registrationNumber
        })
      ).toEqual([])
      expect(
        await searchWorkItemIds({
          registrationNumber: ids.registrationNumber,
          operatorOrganisationId: otherIds.operatorOrganisationId
        })
      ).toEqual([])
    })
  })

  describeIfAdminUi('the Admin UI caller', () => {
    // RA-751's reduced view, which these filters add no field to; an item
    // with no assignee may leave its assignee fields out.
    const ADMIN_UI_ITEM_FIELDS = [
      'id',
      'typeId',
      'stateId',
      'lastModifiedAt',
      'assignedToId',
      'assignedToName',
      'payload'
    ]
    // RA-947: an ORS in-year change item may also carry site.selected, and
    // nothing else from the site.
    const ADMIN_UI_PAYLOAD_FIELDS = [
      'applicationReference',
      'operatorOrganisationId',
      'organisationName'
    ]

    for (const filter of FILTERS) {
      it(`may list the work items by ${filter}, seeing only the fields it needs`, async () => {
        const body = await adminUiSearch({ [filter]: ids[filter] })
        expect(body.items.map((item) => item.id).sort()).toEqual(allMatching())
        for (const item of body.items) {
          expect(ADMIN_UI_ITEM_FIELDS).toEqual(
            expect.arrayContaining(Object.keys(item))
          )
          const { site, ...payload } = item.payload
          expect(Object.keys(payload).sort()).toEqual(
            [...ADMIN_UI_PAYLOAD_FIELDS].sort()
          )
        }
        const byId = Object.fromEntries(
          body.items.map((item) => [item.id, item.payload])
        )
        // The add-ORS request sends selected false; the update sends true;
        // the withdrawal sends none, so management-be saves its type's
        // default, true. The re-accreditation has no site.
        expect(byId[matching.addOrs].site).toStrictEqual({ selected: false })
        expect(byId[matching.orsUpdate].site).toStrictEqual({ selected: true })
        expect(byId[matching.orsWithdrawal].site).toStrictEqual({
          selected: true
        })
        expect(byId[matching.reAccreditation]).not.toHaveProperty('site')
      })
    }
  })
})
