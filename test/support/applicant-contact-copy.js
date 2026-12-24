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

/** RA-948 AC8. The one-time banner's title once contact is confirmed. */
export const CONTACTED_BANNER_TITLE = 'Applicant contacted'

/**
 * RA-948 AC8. The one-time "Applicant contacted" banner's sentence, by work
 * item type and outcome. The banner carries no link or reference, so
 * management-fe gives the sentence no testid: read it from `flashBannerText`.
 */
export const CONTACTED_BANNER_SENTENCE = Object.freeze({
  // Add registered ORS to accreditation.
  'add-overseas-site': Object.freeze({
    approved:
      'The applicant has been contacted. The overseas reprocessing site has been added to their accreditation.',
    refused:
      'The applicant has been contacted. The overseas reprocessing site has not been added to their accreditation.'
  }),
  // Withdraw approved ORS.
  'withdraw-overseas-site': Object.freeze({
    approved:
      'The applicant has been contacted. The overseas reprocessing site has been withdrawn from their accreditation.',
    refused:
      'The applicant has been contacted. The overseas reprocessing site has not been withdrawn from their accreditation.'
  })
})
