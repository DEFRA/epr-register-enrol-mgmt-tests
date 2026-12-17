import { $, $$, browser, expect } from '@wdio/globals'
import {
  RE_ACCREDITATION,
  StandardLifecyclePage
} from './standard-lifecycle.page.js'

/**
 * RA-410 — the "Log decision" page.
 *
 * Replaces the task-driven route to a determination. The
 * `assessment-in-progress` tasks and the `record-decision-rationale` task
 * that used to gate `submit-for-decision` / `approve` are deleted, so the
 * ONLY way a caseworker records an outcome is:
 *
 *   1. Green "Log decision" CTA on the detail page (Duly made, started or
 *      Updated — `duly-made`, `assessment-started`, `assessment-in-progress`)
 *   2. GET  /work-items/re-accreditation/{id}/decision
 *   3. Pick Approved or Refused
 *   4. POST /work-items/re-accreditation/{id}/decision
 *
 * Same path for GET and POST, and NOTE THE `re-accreditation` SEGMENT: like
 * duly making, this is a module-specific route namespaced under
 * `/work-items/<type-id>/`, not a generic framework one.
 *
 * `awaiting-decision` still exists in the backend state machine but is an
 * internal hop applied server-side within this one call — the caseworker
 * never sees it and there is no affordance that parks an item there. A spec
 * asserting a visible `Awaiting decision` state is asserting the old design.
 *
 * "REFUSED" IS A LABEL CHANGE ONLY. The underlying state id is still
 * `rejected`, so backend/API assertions keep the old id while anything
 * user-visible reads "Refused". Do not "fix" one to match the other.
 *
 * RA-447 (CM8): copy-only changes throughout this page relabel "decision" as
 * "determination" — heading, warning text, radio legend, note label/hint and
 * submit button. The warning text and the note hint have no `data-testid`
 * of their own (RA-884 added one on the warning block, `warning()`, not its
 * text); both are selected by the GOV.UK component's own class/id convention
 * (see warningText() / noteHint() below), same approach as
 * work-item-detail.page.js's ra98ReferenceBanner().
 */
/** Today's Europe/London date as the three date-input boxes read it. */
export function todayInUk() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/London',
      day: 'numeric',
      month: 'numeric',
      year: 'numeric'
    })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value])
  )
  return { day: parts.day, month: parts.month, year: parts.year }
}

/**
 * RA-884. The page's blocks, by name, in the order `blockOrder()` reports
 * them. Every one is selected by its own testid except the H1.
 */
const DECISION_PAGE_BLOCKS = {
  heading: 'h1',
  'open-query-banner': '[data-testid="log-decision-open-query-banner"]',
  'error-summary': '[data-testid="log-decision-error-summary"]',
  warning: '[data-testid="log-decision-warning"]',
  form: '[data-testid="log-decision-form"]'
}

const squash = (text) => text.replace(/\s+/g, ' ').trim()

class DecisionPage extends StandardLifecyclePage {
  constructor() {
    super('decision')
  }

  async assertOnPage() {
    await expect($('[data-testid="log-decision-submit"]')).toBeDisplayed()
  }

  /**
   * The outcome radios, keyed by the logical outcome name.
   *
   * SELECTED BY TESTID, NOT BY `value=`. management-fe holds the value
   * attributes open pending management-be's payload contract, so selecting
   * by value would need re-pointing the moment that lands; the testids are
   * firm. This is also why there is no `selectByAttribute('value', ...)`
   * anywhere in this file.
   *
   * `refused` maps to the radio whose visible label reads "Refused" and
   * whose underlying state is `rejected` — see the class comment.
   */
  outcomeRadio(outcome) {
    const testIds = {
      approved: 'decision-approved',
      refused: 'decision-refused'
    }
    const testId = testIds[outcome]
    if (!testId) {
      throw new Error(
        `Unknown decision outcome "${outcome}" (expected "approved" or "refused")`
      )
    }
    return $(`[data-testid="${testId}"]`)
  }

  async hasOutcomeRadio(outcome) {
    return this.outcomeRadio(outcome).isExisting()
  }

  /**
   * Select an outcome.
   *
   * GOV.UK radios hide the real `<input>` behind a styled label, so a plain
   * `.click()` on the input can land on an element the browser considers
   * obscured. `.click()` on the input still works in headless Chrome because
   * the input is only visually hidden rather than `display: none`, but the
   * selection is verified afterwards rather than assumed — a silently
   * unselected radio would otherwise surface as a confusing validation error
   * several steps later, which is the exact failure this page's negative
   * spec is meant to produce deliberately.
   */
  async selectOutcome(outcome) {
    const radio = this.outcomeRadio(outcome)
    await radio.waitForExist({
      timeout: 10000,
      timeoutMsg: `Expected a "${outcome}" radio on the Log decision page`
    })
    await radio.click()
    await browser.waitUntil(async () => radio.isSelected(), {
      timeout: 10000,
      timeoutMsg: `Expected the "${outcome}" radio to be selected after clicking it`
    })
  }

  async isOutcomeSelected(outcome) {
    return this.outcomeRadio(outcome).isSelected()
  }

  /**
   * The visible label text for an outcome, so a spec can assert the RA-410
   * rename ("Refused", not "Rejected") on the control the caseworker reads
   * rather than on the state id underneath it.
   */
  async outcomeLabelText(outcome) {
    const testIds = {
      approved: 'decision-approved',
      refused: 'decision-refused'
    }
    return $(`label[for="${testIds[outcome]}"]`).getText()
  }

  // ── RA-203 / RA-410: the decision note ───────────────────────────────────── //

  /**
   * The optional decision-note textarea (a `govukCharacterCount`, 2000 chars).
   *
   * THIS IS NOT COSMETIC AND MUST NOT BE DROPPED AGAIN. management-be's
   * notification hook builds the Decision email's `decision_notes`
   * personalisation from the work item's LATEST note, falling back to an empty
   * string when there is none. That fallback means a missing note never errors
   * — Notify only rejects an ABSENT key, never a blank one — so the email
   * simply sends with a blank rationale and nothing anywhere reports it.
   *
   * RA-410 briefly removed this field with the approve interstitial, and
   * because the withdraw note is the only other note source in the service
   * (and a withdrawn item never reaches a Decision email), that left no path
   * at all that put a note on a work item before a decision. `decision_notes`
   * was silently dead. This page object is the e2e guard against a repeat.
   *
   * ORDERING IS LOAD-BEARING: management-fe posts the note to the notes
   * endpoint BEFORE `/decision`, because the notification hook fires during
   * the decision write and reads the latest note. Posted after, the email
   * would carry the previous note or none — which is why the spec asserts the
   * audit ordering rather than merely that both entries exist.
   */
  noteField() {
    return $('[data-testid="log-decision-note"]')
  }

  async hasNoteField() {
    return this.noteField().isExisting()
  }

  /**
   * Value operations go through the `id`, not the testid.
   *
   * `govukCharacterCount` wraps its textarea in a div that carries the
   * component's own markup, so depending on where the testid is stamped
   * `getValue()` on it may resolve to the wrapper and return an empty string —
   * a silent false pass for the "note survives validation" assertion, which is
   * precisely the case that needs to be trustworthy. The id is the textarea
   * itself and is also what the error-summary links target, so it is the
   * stabler handle. Same reasoning as the duly-making date inputs.
   */
  noteInput() {
    return $('#field-decisionNote')
  }

  /**
   * RA-447 (CM8). The note field's hint text, auto-id'd by GOV.UK's
   * `govukCharacterCount` macro as `${id}-hint` — same convention as the
   * `field-decisionNote` id itself above.
   */
  noteHint() {
    return $('#field-decisionNote-hint')
  }

  async noteHintText() {
    return this.noteHint().getText()
  }

  /**
   * RA-527. The note field's `<label>`, which govuk-frontend ties to the
   * textarea by `for`, so it is selected the same way.
   */
  async noteLabelText() {
    return $('label[for="field-decisionNote"]').getText()
  }

  /** RA-527. The page H1 (the base Page's `pageHeading`). */
  async headingText() {
    return this.pageHeading.getText()
  }

  /**
   * RA-447 (CM8). The GOV.UK warning text above the outcome radios ("This
   * determination is final..."). Selected by the component's own class: the
   * testid is on the enclosing block (`warning()`), not on the text itself.
   */
  warningText() {
    return $('.govuk-warning-text__text')
  }

  /**
   * Confirmed against a live run: govukWarningText renders a visually-hidden
   * "Warning" prefix (`.govuk-warning-text__assistive`) INSIDE this element
   * for screen readers, so `getText()` returns "Warning\n<the real copy>".
   * Stripped here so callers can assert the visible copy exactly rather than
   * every caller having to know about the assistive prefix.
   */
  async warningTextText() {
    const text = await this.warningText().getText()
    return text.replace(/^Warning\s*/, '').trim()
  }

  /**
   * RA-884. The "final" warning block itself, by the testid management-fe
   * stamps on it. `warningText()` above reads its copy.
   */
  warning() {
    return $('[data-testid="log-decision-warning"]')
  }

  // ── RA-884: the open-query banner ───────────────────────────────────────── //

  /**
   * RA-884 (AC01, AC04, grill 14). The GOV.UK "Important" notification banner
   * shown while a query is open: making the determination closes the query.
   * Rendered only in `queried` (AC03), directly under the H1 and above the
   * "final" warning, which stays.
   */
  openQueryBanner() {
    return $('[data-testid="log-decision-open-query-banner"]')
  }

  async hasOpenQueryBanner() {
    return this.openQueryBanner().isExisting()
  }

  async openQueryBannerTitle() {
    return (
      await this.openQueryBanner()
        .$('.govuk-notification-banner__title')
        .getText()
    ).trim()
  }

  /** The banner body, whitespace-collapsed. */
  async openQueryBannerText() {
    return squash(
      await this.openQueryBanner()
        .$('.govuk-notification-banner__content')
        .getText()
    )
  }

  /**
   * RA-884. The page's blocks present, in document order, by the names in
   * `DECISION_PAGE_BLOCKS` (for example `['heading', 'open-query-banner',
   * 'warning', 'form']`), so a spec can assert placement: what comes directly
   * under the H1, and what comes before the radios.
   */
  async blockOrder() {
    return browser.execute((blocks) => {
      const names = Object.keys(blocks)
      const selector = Object.values(blocks).join(', ')
      return Array.from(document.querySelectorAll(selector)).map((element) =>
        names.find((name) => element.matches(blocks[name]))
      )
    }, DECISION_PAGE_BLOCKS)
  }

  /**
   * RA-495 AC6: the add-ORS effective date group (re-accreditation's page
   * has none). Shown before a choice and on Approved; hidden by CSS on
   * Refused.
   */
  effectiveDateGroup() {
    return $('[data-testid="log-decision-effective-date-group"]')
  }

  async hasEffectiveDate() {
    return this.effectiveDateGroup().isExisting()
  }

  async isEffectiveDateDisplayed() {
    return this.effectiveDateGroup().isDisplayed()
  }

  /** RA-812. The date's legend: "Valid to date" on an ORS withdrawal. */
  async effectiveDateLabelText() {
    return (
      await $(
        '[data-testid="log-decision-effective-date-group"] legend'
      ).getText()
    ).trim()
  }

  /** RA-812 AC02. What the three boxes hold, as { day, month, year }. */
  async readEffectiveDate() {
    return {
      day: await $('#effective-date-day').getValue(),
      month: await $('#effective-date-month').getValue(),
      year: await $('#effective-date-year').getValue()
    }
  }

  /** Fill the three boxes; `date` defaults to today's UK date. */
  async setEffectiveDate(date = todayInUk()) {
    await $('#effective-date-day').setValue(date.day)
    await $('#effective-date-month').setValue(date.month)
    await $('#effective-date-year').setValue(date.year)
  }

  async effectiveDateErrorText() {
    return $('[data-testid="effective-date-error"]').getText()
  }

  async setNote(text) {
    await this.noteInput().setValue(text)
  }

  async noteText() {
    return this.noteInput().getValue()
  }

  async submit() {
    await $('[data-testid="log-decision-submit"]').click()
  }

  /**
   * The submit button's visible label — renamed from "Log decision" to
   * "Make Determination" (RA-447 CM7), then sentence-cased to
   * "Make determination" (RA-447 CM8) for GOV.UK style consistency. The
   * `data-testid` is unchanged, so this reads text rather than existence to
   * guard the rename itself.
   */
  async submitButtonText() {
    return $('[data-testid="log-decision-submit"]').getText()
  }

  async cancel() {
    await $('[data-testid="log-decision-cancel"]').click()
  }

  /**
   * Selected by testid, not by `.govuk-error-summary`, so this cannot latch
   * onto some other error summary that happens to be on the page — and so a
   * restyle of the GOV.UK component does not silently break the assertion.
   * Mirrors the duly-making page object for the same reason.
   */
  errorSummary() {
    return $('[data-testid="log-decision-error-summary"]')
  }

  async hasErrorSummary() {
    return this.errorSummary().isExisting()
  }

  /**
   * Wait for the error summary rather than reading it straight away: the
   * POST re-renders the page, so a bare read can race the navigation and
   * return the pre-submit DOM.
   */
  async assertErrorSummary(expectedMessage) {
    await browser.waitUntil(async () => this.hasErrorSummary(), {
      timeout: 10000,
      timeoutMsg:
        'Expected a GOV.UK error summary after submitting the Log decision form'
    })
    await expect(this.errorSummary()).toHaveText(
      expect.stringContaining('There is a problem')
    )
    if (expectedMessage) {
      await expect(this.errorSummary()).toHaveText(
        expect.stringContaining(expectedMessage)
      )
    }
  }

  /** The inline error message rendered against the radio group itself. */
  inlineError() {
    return $('[data-testid="decision-error"]')
  }

  async hasInlineError() {
    return this.inlineError().isExisting()
  }

  /**
   * Every error link's href. GOV.UK convention points the summary link at the
   * FIRST radio in the group (`#decision-approved`), so asserting it stops a
   * regression where the summary renders but its links go nowhere useful.
   */
  async errorSummaryLinkHrefs() {
    const links = await $$('[data-testid="log-decision-error-summary"] a')
    const hrefs = []
    for (const link of links) {
      hrefs.push(await link.getAttribute('href'))
    }
    return hrefs
  }

  /**
   * `timeout` defaults to 10s, which is right for a decision that lands
   * quickly — the happy path, where the Registration & Accreditation service push is acknowledged at once. The
   * Registration & Accreditation service FAILURE path is different: the push is a pre-commit gate that retries
   * (5 retries / ~28s worst case per management-be) BEFORE the request returns
   * 500 and management-fe PRG-redirects here, so that caller passes a longer
   * timeout. Kept as one method rather than two so the redirect target stays
   * defined in a single place.
   */
  async waitForDetailUrl(workItemId, { timeout = 10000 } = {}) {
    await browser.waitUntil(
      async () => {
        const url = new URL(await browser.getUrl())
        return url.pathname === `/work-items/${workItemId}`
      },
      {
        timeout,
        timeoutMsg: `Expected to land on /work-items/${workItemId} after logging a decision`
      }
    )
  }

  /**
   * RA-812 AC04. After a decision: the detail page, or (an ORS withdrawal's
   * approval) the type's Confirm applicant contact page. Resolves to which,
   * `'detail'` or `'confirm-contact'`.
   */
  async waitForDetailOrConfirmContactUrl(workItemId, { timeout = 10000 } = {}) {
    let landed = null
    await browser.waitUntil(
      async () => {
        const { pathname } = new URL(await browser.getUrl())
        if (pathname === `/work-items/${workItemId}`) {
          landed = 'detail'
        } else if (pathname.endsWith(`/${workItemId}/confirm-contact`)) {
          landed = 'confirm-contact'
        }
        return landed !== null
      },
      {
        timeout,
        timeoutMsg: `Expected to land on /work-items/${workItemId} or its Confirm applicant contact page after logging a decision`
      }
    )
    return landed
  }

  async waitForDecisionUrl(workItemId, typeId = RE_ACCREDITATION) {
    await browser.waitUntil(
      async () => {
        const url = new URL(await browser.getUrl())
        return url.pathname === this.path(workItemId, typeId)
      },
      {
        timeout: 10000,
        timeoutMsg: `Expected to stay on ${this.path(workItemId, typeId)}`
      }
    )
  }
}

export default new DecisionPage()
