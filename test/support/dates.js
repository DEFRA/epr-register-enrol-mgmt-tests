/**
 * Date helpers shared by the valid from (RA-800) and valid to (RA-812) specs.
 * A date is `{ day, month, year }`, numbers.
 */

const MONTHS = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')

const pad = (n) => String(n).padStart(2, '0')

/** As `YYYY-MM-DD`, as management-be stores it. */
export const isoDate = ({ day, month, year }) =>
  `${year}-${pad(month)}-${pad(day)}`

/** As the Change page and audit log write it: `15/06/2026`. */
export const slashDate = ({ day, month, year }) =>
  `${pad(day)}/${pad(month)}/${year}`

/** As the Application summary writes it: `15 Jun 2026`. */
export const summaryDate = ({ day, month, year }) =>
  `${pad(day)} ${MONTHS[month - 1]} ${year}`

/** The Europe/London calendar date of an instant, as `YYYY-MM-DD`. */
export const ukIsoDateOf = (instant) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(
    new Date(instant)
  )

/** As the Make determination page's three boxes take it: strings. */
export const dateBoxes = ({ day, month, year }) => ({
  day: String(day),
  month: String(month),
  year: String(year)
})
