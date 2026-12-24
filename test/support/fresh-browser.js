import { restoreWindow } from '../page-objects/page.js'
import { setCookieConsentSeeding } from './cookie-consent.js'

// RA-941. wdio.github.conf.js runs the spec files in groups, one worker and
// one browser session per group (test/support/wdio-specs.js). A spec must
// still start with the browser a worker of its own would give it, so between
// two files of a group this undoes what a spec can leave behind:
//   - cookies: the management-fe session (a spec that never signed out, or
//     failed before it did) and the Entra ID stub's own SSO session, which
//     would sign the next login straight back in as the same user (see
//     EntraStubLoginPage.clearSession);
//   - the window size and any emulated viewport (setViewport, setWindowSize);
//   - the cookie banner answer: seeding back on (setCookieConsentSeeding).
// WebDriver deletes cookies only for the page's origin, hence the hop to
// each origin's open /health route. Module state in test/support and the
// page objects is otherwise shared by the files of a group: keep it to caches
// that hold for the whole run, or reset it here. Not reset (no spec uses them
// today): localStorage and sessionStorage, windows or tabs a spec opened
// beyond the first, and an alert left open. A spec that starts using one
// must clean up after itself or have it reset here.

let startingWindow

/** Notes the window size of a new session, to restore between files. */
export async function noteStartingWindow(browser) {
  const { width, height } = await browser.getWindowRect()
  startingWindow = { width, height }
}

/**
 * @param {WebdriverIO.Browser} browser
 * @param {string[]} origins every origin a spec can leave cookies on
 */
export async function freshBrowser(browser, origins) {
  setCookieConsentSeeding(true)
  if (startingWindow) {
    await restoreWindow(browser, startingWindow)
  }
  for (const origin of origins) {
    await browser.url(`${origin}/health`)
    await browser.deleteCookies()
  }
}
