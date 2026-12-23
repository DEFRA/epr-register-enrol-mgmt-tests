/**
 * RA-948. The sentence of the "Application approved" / "Application refused"
 * banner shown while a determination awaits applicant contact. Its ending,
 * "confirm that you've contacted them", links to Confirm applicant contact.
 */
export const PENDING_CONTACT_SENTENCE = (outcome) =>
  `Contact the applicant to tell them that their application has been ${outcome} and then confirm that you've contacted them.`

/**
 * RA-948. The sentence of the Updated flash banner after a valid from / to
 * date change: `label` is "Valid from date" or "Valid to date", `date` as
 * the banner writes it ("1 December 2026"). Its ending links as above.
 */
export const UPDATED_BANNER_SENTENCE = (label, date) =>
  `${label} updated to ${date}. Contact the applicant to tell them and then confirm that you've contacted them.`
