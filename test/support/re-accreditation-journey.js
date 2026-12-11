import workItems from '../page-objects/work-items.page.js'

/**
 * Shared re-accreditation journey steps: creating a re-accreditation, plus
 * every Standard-lifecycle step (`standard-lifecycle-journey.js`), re-exported
 * so re-accreditation specs import their whole run-up from one place.
 */
export * from './standard-lifecycle-journey.js'

/**
 * Create a re-accreditation work item and return
 * `{ id, organisationName }` — the name is `namePrefix` plus the suffix
 * `createWorkItem` appends (see `unique-name.js`).
 *
 * `material` is fixed to `plastic` below. The site postcode is left to
 * `createWorkItem`'s collision-safe default (see `unique-postcode.js`).
 *
 * `chargeAmountPence` (RA-316) is optional and passed straight through.
 *
 * Omitted, the item gets the page object's default charge (RA-893: a payment
 * date is taken only when there is one; see `workItems.createWorkItem`). Pass
 * `null` for an item with no charge recorded, which takes no payment date.
 *
 * Supply it when the spec asserts on the rendered charge, and VARY IT
 * between specs: the duly-making page divides by 100 to display, and a
 * factor-of-100 slip is only conspicuous when different items show
 * different figures. Keep any value at or above 50000 pence — below that,
 * an undivided render still lands under the £50,000 ceiling in
 * `ra-316-duly-making.e2e.js` and the check silently loses its power.
 */
export async function createReAccreditation(
  namePrefix,
  { chargeAmountPence } = {}
) {
  await workItems.goto()
  const { id, organisationName } = await workItems.createWorkItem({
    organisationNamePrefix: namePrefix,
    siteAddressLine1: '1 Decision Street',
    siteAddressTown: 'London',
    material: 'plastic',
    tonnageBand: '0-500',
    chargeAmountPence
  })
  return { id, organisationName }
}
