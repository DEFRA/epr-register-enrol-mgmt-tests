import { $, expect } from '@wdio/globals'
import login from '../page-objects/login.page.js'
import workItems from '../page-objects/work-items.page.js'
import detail from '../page-objects/work-item-detail.page.js'
import decision from '../page-objects/decision.page.js'
import changeValidFrom from '../page-objects/change-valid-from.page.js'
import {
  confirmApplicantContact,
  driveToAssessmentStarted
} from '../support/re-accreditation-journey.js'
import {
  createOperatorBackedWorkItem,
  getOperatorApplication
} from '../support/operator-backend-api.js'
import { getWorkItem } from '../support/decision-api.js'
import { ukIsoDateOf } from '../support/dates.js'

/**
 * RA-854. Approving an accreditation records a valid from date: pre-filled,
 * bounded by the accreditation year, correctable until applicant contact is
 * confirmed, and then the accreditation's start date.
 */
describe('RA-854 accreditation valid from date', () => {
  let workItem
  let year
  let expectedDefault

  const startDateRow = () =>
    $('[data-testid="re-accreditation-accreditation-start-date"]')
  const validFromRow = () =>
    $('[data-testid="re-accreditation-valid-from-date"]')

  before(async () => {
    await login.login()
    workItem = await createOperatorBackedWorkItem()
    year = (await getWorkItem(workItem.id)).payload.accreditationYear
    const today = ukIsoDateOf(Date.now())
    expectedDefault = year > Number(today.slice(0, 4)) ? `${year}-01-01` : today
    await driveToAssessmentStarted(workItem.id)
  })

  after(async () => {
    await login.logout()
  })

  it('pre-fills the date on Make determination', async () => {
    await workItems.openWorkItem(workItem.id)
    await detail.clickLogDecision()
    await decision.assertOnPage()
    await decision.selectOutcome('approved')

    const [y, month, day] = expectedDefault.split('-').map(Number)
    expect(await decision.readEffectiveDate()).toEqual({
      day: String(day),
      month: String(month),
      year: String(y)
    })
  })

  it('rejects a date before the accreditation year, keeping what was typed', async () => {
    const typed = { day: '31', month: '12', year: String(year - 1) }
    await decision.setEffectiveDate(typed)
    await decision.submit()

    await decision.assertErrorSummary(
      `Valid from date must be on or after 1 January ${year}`
    )
    expect(await decision.readEffectiveDate()).toEqual(typed)
  })

  it('records the entered date and shows it on the summary', async () => {
    await decision.setEffectiveDate({
      day: '1',
      month: '3',
      year: String(year)
    })
    await decision.submit()

    await detail.assertStateId('approved-pending-contact')
    await expect(validFromRow()).toHaveText(`1 March ${year}`)
  })

  it('lets the date be changed before contact is confirmed', async () => {
    await changeValidFrom.clickLink()
    await changeValidFrom.assertOnPage()
    await changeValidFrom.setValidFromDate({ day: 3, month: 5, year })
    await changeValidFrom.setReason('Queries resolved later')
    await changeValidFrom.submit()
    await changeValidFrom.waitForDetailUrl(workItem.id)

    await expect(validFromRow()).toHaveText(`3 May ${year}`)
  })

  it('starts the accreditation on that date once contact is confirmed', async () => {
    await confirmApplicantContact(workItem.id)

    await expect(startDateRow()).toHaveText(`3 May ${year}`)
    expect(await changeValidFrom.hasLink()).toBe(false)
  })

  it('records that date on the operator service (AC07)', async () => {
    const application = await getOperatorApplication(
      workItem.operatorOrganisationId,
      workItem.operatorApplicationId
    )

    expect(application.accreditedFrom).toBe(`${year}-05-03`)
  })
})
