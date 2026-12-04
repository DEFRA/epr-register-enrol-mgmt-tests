import { randomInt } from 'node:crypto'

import { expect } from '@wdio/globals'

import { adminUiSearch, describeIfAdminUi } from '../support/admin-ui-caller.js'
import { submitAddOverseasSiteRequest } from '../support/in-year-change-api.js'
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
 * The Admin UI's Linked records panel on an accreditation lists every Case
 * management work item for that accreditation: its re-accreditation, and the
 * overseas reprocessing site (ORS) changes the operator asked for against
 * it. A re-accreditation holds the accreditation number it issued in
 * `payload.accreditationId`; an ORS change request holds the number it is
 * for in `payload.accreditationReference`. RA-751's free-text `q` matches
 * the first only, and by substring, so management-be's `GET /work-items`
 * gains `accreditationNumber`:
 *
 *   - it matches an item whose `payload.accreditationId` or
 *     `payload.accreditationReference` equals the value exactly, in the same
 *     case, after trimming the value; never a substring;
 *   - it narrows alongside every other filter;
 *   - sent more than once, blank, longer than 50 characters after trimming,
 *     or holding a control character, it is a 400 "Invalid query" naming
 *     `accreditationNumber`; a well-formed number nothing holds is a 200
 *     with no items;
 *   - the Admin UI, a read-only caller, may use it, and gets the same
 *     reduced item view as for any other search (RA-751).
 *
 * The Admin UI's own panel is not here: the Admin UI does not run on this
 * suite's stack. This asserts the management-be contract it reads.
 *
 * Each run submits, for an accreditation number unique to the run, a
 * re-accreditation (with that number already issued) and an add, an update
 * and a withdrawal of an ORS. It also submits items that must NOT match: one
 * for another number, and two whose number starts or ends with the run's
 * number. The number being unique to the run keeps every search exact on a
 * database earlier runs have used.
 */

/** An accreditation number in the issued shape, unique to this run. */
const uniqueAccreditationNumber = () =>
  `A27ER${randomInt(1_000_000_000, 10_000_000_000)}PL`

describe('RA-755 Work items by accreditation number', () => {
  const accreditationNumber = uniqueAccreditationNumber()
  const otherAccreditationNumber = uniqueAccreditationNumber()
  // The ids `accreditationNumber=<accreditationNumber>` must return.
  const matching = {}
  // The id of the one item for `otherAccreditationNumber`.
  let otherAccreditationItem

  before(async () => {
    const reAccreditation = await createWorkItemViaApi({
      organisationNamePrefix: 'RA-755 re-accreditation',
      fields: { accreditationId: accreditationNumber }
    })
    // Stored as sent: the item holds the number as approval would issue it.
    expect(reAccreditation.payload.accreditationId).toBe(accreditationNumber)
    matching.reAccreditation = reAccreditation.id

    const addOrs = await submitAddOverseasSiteRequest({
      organisationNamePrefix: 'RA-755 add ORS',
      siteCount: 1,
      accreditationReference: accreditationNumber
    })
    matching.addOrs = addOrs.workItems[0].id

    const orsUpdate = await submitOrsUpdateRequest({
      organisationNamePrefix: 'RA-755 update ORS',
      addCount: 0,
      updateCount: 1,
      accreditationReference: accreditationNumber
    })
    matching.orsUpdate = orsUpdate.updates[0].workItem.id

    const orsWithdrawal = await submitOrsWithdrawalRequest({
      organisationNamePrefix: 'RA-755 withdraw ORS',
      accreditationReference: accreditationNumber
    })
    matching.orsWithdrawal = orsWithdrawal.withdrawals[0].workItem.id

    // None of these is for `accreditationNumber`.
    const other = await submitAddOverseasSiteRequest({
      organisationNamePrefix: 'RA-755 other accreditation',
      siteCount: 1,
      accreditationReference: otherAccreditationNumber
    })
    otherAccreditationItem = other.workItems[0].id
    await createWorkItemViaApi({
      organisationNamePrefix: 'RA-755 number starts with it',
      fields: { accreditationId: `${accreditationNumber}0` }
    })
    await submitAddOverseasSiteRequest({
      organisationNamePrefix: 'RA-755 number ends with it',
      siteCount: 1,
      accreditationReference: `0${accreditationNumber}`
    })
  })

  const allMatching = () => Object.values(matching).sort()

  describe('accreditationNumber', () => {
    it('returns the re-accreditation and every ORS change request for the accreditation, and nothing else', async () => {
      const ids = await searchWorkItemIds({ accreditationNumber })
      expect(ids.sort()).toEqual(allMatching())
    })

    it('returns only the item for another accreditation number for that number', async () => {
      expect(
        await searchWorkItemIds({
          accreditationNumber: otherAccreditationNumber
        })
      ).toEqual([otherAccreditationItem])
    })

    it('ignores spaces around the number', async () => {
      const ids = await searchWorkItemIds({
        accreditationNumber: `  ${accreditationNumber} `
      })
      expect(ids.sort()).toEqual(allMatching())
    })

    it('does not match the number in another case', async () => {
      expect(
        await searchWorkItemIds({
          accreditationNumber: accreditationNumber.toLowerCase()
        })
      ).toEqual([])
    })

    it('does not match part of a number', async () => {
      expect(
        await searchWorkItemIds({
          accreditationNumber: accreditationNumber.slice(0, -2)
        })
      ).toEqual([])
      expect(
        await searchWorkItemIds({
          accreditationNumber: accreditationNumber.slice(1)
        })
      ).toEqual([])
    })

    it('returns no items for a number nothing holds', async () => {
      expect(
        await searchWorkItemIds({
          accreditationNumber: uniqueAccreditationNumber()
        })
      ).toEqual([])
    })

    it('narrows alongside the work item type filter', async () => {
      expect(
        await searchWorkItemIds({
          accreditationNumber,
          typeId: 're-accreditation'
        })
      ).toEqual([matching.reAccreditation])
      expect(
        await searchWorkItemIds({
          accreditationNumber,
          typeId: 'add-overseas-site'
        })
      ).toEqual([matching.addOrs])
    })

    it('accepts a number of 50 characters, not counting surrounding spaces', async () => {
      expect(
        await searchWorkItemIds({
          accreditationNumber: ` ${'A'.repeat(50)} `
        })
      ).toEqual([])
    })

    it('refuses a number longer than 50 characters', async () => {
      await expectInvalidWorkItemQuery(
        { accreditationNumber: 'A'.repeat(51) },
        'accreditationNumber'
      )
    })

    it('refuses a blank number', async () => {
      await expectInvalidWorkItemQuery(
        { accreditationNumber: '' },
        'accreditationNumber'
      )
      await expectInvalidWorkItemQuery(
        { accreditationNumber: '   ' },
        'accreditationNumber'
      )
    })

    // Within the number: a control character that is whitespace, such as a
    // line feed, at either end is trimmed like a space.
    it('refuses a number holding a control character', async () => {
      const withinNumber = (character) =>
        `${accreditationNumber.slice(0, 5)}${character}${accreditationNumber.slice(5)}`
      await expectInvalidWorkItemQuery(
        { accreditationNumber: withinNumber('\u0000') },
        'accreditationNumber'
      )
      await expectInvalidWorkItemQuery(
        { accreditationNumber: withinNumber('\n') },
        'accreditationNumber'
      )
    })

    it('refuses a number sent more than once', async () => {
      await expectInvalidWorkItemQuery(
        new URLSearchParams([
          ['accreditationNumber', accreditationNumber],
          ['accreditationNumber', otherAccreditationNumber]
        ]),
        'accreditationNumber'
      )
    })
  })

  describeIfAdminUi('the Admin UI caller', () => {
    // RA-751's reduced view, which this filter adds no field to; an item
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
    const ADMIN_UI_PAYLOAD_FIELDS = [
      'applicationReference',
      'operatorOrganisationId',
      'organisationName'
    ]

    it('may list the work items for an accreditation, seeing only the fields it needs', async () => {
      const body = await adminUiSearch({ accreditationNumber })
      expect(body.items.map((item) => item.id).sort()).toEqual(allMatching())
      for (const item of body.items) {
        expect(ADMIN_UI_ITEM_FIELDS).toEqual(
          expect.arrayContaining(Object.keys(item))
        )
        expect(Object.keys(item.payload).sort()).toEqual(
          [...ADMIN_UI_PAYLOAD_FIELDS].sort()
        )
      }
    })
  })
})
