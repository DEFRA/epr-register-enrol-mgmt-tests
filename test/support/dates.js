/**
 * Date helpers shared by the valid from (RA-800) and valid to (RA-812) specs.
 * A date is `{ day, month, year }`, numbers or numeric strings.
 */

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December'
]

const pad = (n) => String(n).padStart(2, '0')

/** As `YYYY-MM-DD`, as management-be stores it. */
export const isoDate = ({ day, month, year }) =>
  `${year}-${pad(month)}-${pad(day)}`

/**
 * GDS `d MMMM yyyy`, no leading zero: `5 June 2026`. RA-948: how the
 * Application summary, Application approval section, Change page "current"
 * line, Updated banner and audit log all write a valid from / to date.
 */
export const fullDate = ({ day, month, year }) =>
  `${Number(day)} ${MONTHS[Number(month) - 1]} ${year}`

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
