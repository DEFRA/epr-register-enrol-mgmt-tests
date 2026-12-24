import allure from 'allure-commandline'
import { seedCookieConsentOnNavigation } from './test/support/cookie-consent.js'
import {
  freshBrowser,
  noteStartingWindow
} from './test/support/fresh-browser.js'
import {
  e2eSessions,
  onSpecFileChange,
  specGroups
} from './test/support/wdio-specs.js'

const oneMinute = 60 * 1000

// The test runner (this Node process, not the browser) creates work items and
// plays the operator's service through the backends' published ports, signed
// with the secrets docker/config/*.env give the mgmt-tests caller. Set before
// any spec loads; the worker processes inherit them. See
// test/support/backend-api.js.
process.env.MANAGEMENT_BE_URL ??= 'http://localhost:8085'
process.env.OPERATOR_BACKEND_URL ??= 'http://localhost:8080'
process.env.CDP_UPLOADER_URL ??= 'http://localhost:7337'
process.env.MANAGEMENT_BE_SHARED_SECRET ??= 'E2eComposeMgmtTestsToManagementBe'
process.env.OPERATOR_BACKEND_SHARED_SECRET ??=
  'E2eComposeMgmtTestsToOperatorBackend'
// RA-527: on this stack the suite may play management-be towards the operator
// backend, signed with the AUTH_SHARED_SECRET__MANAGEMENT_BE in
// docker/config/operator-backend.env. Never set on CDP.
process.env.CASE_MANAGEMENT_PUSH_ENABLED ??= 'true'
process.env.CASE_MANAGEMENT_PUSH_SECRET ??=
  'E2eComposeManagementBeToOperatorBackend'
// RA-764: docker/config/management-be.env enables management-be's one-off
// organisation-name migration on this stack. Never set on CDP.
process.env.RA764_ORGANISATION_NAME_MIGRATION_ENABLED ??= 'true'
// RA-751: on this stack the suite may play the Admin UI towards
// management-be, signed with the AUTH_SHARED_SECRET__ADMIN_UI in
// docker/config/management-be.env. Never set on CDP.
process.env.ADMIN_UI_CALLER_ENABLED ??= 'true'
process.env.ADMIN_UI_SHARED_SECRET ??= 'E2eComposeAdminUiToManagementBe'
// RA-752: docker/config/management-be.env points management-be's real ReEx
// client at docker/stubs/external-services-stub.mjs, which has no record of
// any organisation and is unavailable for `reex-unavailable-` ones. Never set
// on CDP, where ReEx is real.
process.env.REEX_COMPOSE_STUB_ENABLED ??= 'true'
// The compose stack runs the Entra ID stub, as CDP test does (RA-537).
process.env.ENTRA_STUB_LOGIN ??= 'true'
// The stub's origin as the browser (in the compose network) reaches it, for
// test/support/fresh-browser.js to clear its SSO session.
process.env.ENTRA_STUB_ORIGIN ??= 'http://epr-register-enrol-entra-stub:3010'

const baseUrl =
  process.env.BASE_URL || `http://epr-register-enrol-management-fe:3000`

// RA-941: E2E_SESSIONS, which also sets selenium's sessions (compose.yml).
const sessions = e2eSessions()

// RA-941: between two spec files of a group, give the next file the browser
// a worker of its own would (test/support/fresh-browser.js). One per worker
// process: each loads this file.
const freshBrowserForEachSpecFile = onSpecFileChange(() =>
  freshBrowser(browser, [
    ...(process.env.ENTRA_STUB_LOGIN === 'true'
      ? [process.env.ENTRA_STUB_ORIGIN]
      : []),
    baseUrl
  ])
)

export const config = {
  //
  // ====================
  // Runner Configuration
  // ====================
  // WebdriverIO supports running e2e tests as well as unit and component tests.
  runner: 'local',
  //
  // Set a base URL in order to shorten url command calls. If your `url` parameter starts
  // with `/`, the base url gets prepended, not including the path portion of your baseUrl.
  // If your `url` parameter starts without a scheme or `/` (like `some/path`), the base url
  // gets prepended directly.
  baseUrl,

  // Connection to remote chromedriver
  hostname: process.env.CHROMEDRIVER_URL || '127.0.0.1',
  // parseInt, not a bare `||`: WebdriverIO validates `port` as a number and
  // aborts the whole run with `Expected option "port" to be type of number but
  // was string` when CHROMEDRIVER_PORT is set, since env vars are always
  // strings. The default path (env var unset) yields the number 4444 and
  // works, which is why this survived — the documented knob was simply broken
  // for anyone who used it. wdio.conf.js already does it this way.
  port: Number.parseInt(process.env.CHROMEDRIVER_PORT, 10) || 4444,

  // Tests to run: every spec file, in groups that each run in one worker and
  // browser session, one file after another (test/support/wdio-specs.js). A
  // new spec file joins a group by itself. `--spec` on the command line
  // still runs just the files it names.
  specs: specGroups({
    rootDir: import.meta.dirname,
    pattern: 'test/specs/**/*.js',
    sessions
  }),
  // Tests to exclude
  exclude: [],
  // Runs groups in parallel against the selenium-chrome container, which
  // compose.yml gives the same number of sessions (E2E_SESSIONS, default 4).
  maxInstances: sessions,

  capabilities: [
    {
      browserName: 'chrome',
      'goog:chromeOptions': {
        args: [
          '--no-sandbox',
          '--disable-infobars',
          '--headless',
          '--disable-gpu',
          '--window-size=1920,1080',
          '--enable-features=NetworkService,NetworkServiceInProcess',
          '--password-store=basic',
          '--use-mock-keychain',
          '--dns-prefetch-disable',
          '--disable-background-networking',
          '--disable-remote-fonts',
          '--ignore-certificate-errors',
          '--disable-dev-shm-usage'
        ]
      }
    }
  ],

  execArgv: ['--loader', 'esm-module-alias/loader'],

  logLevel: 'info',

  logLevels: {
    webdriver: 'error'
  },

  // Number of failures before the test suite bails.
  bail: 0,
  waitforTimeout: 10000,
  waitforInterval: 200,
  connectionRetryTimeout: 120000,
  connectionRetryCount: 3,

  framework: 'mocha',

  reporters: [
    [
      // Spec reporter provides rolling output to the logger so you can see it in-progress
      'spec',
      {
        addConsoleLogs: true,
        realtimeReporting: true,
        color: false
      }
    ],
    [
      // Allure is used to generate the final HTML report
      'allure',
      {
        outputDir: 'allure-results'
      }
    ]
  ],

  // Options to be passed to Mocha.
  // See the full list at http://mochajs.org/
  mochaOpts: {
    ui: 'bdd',
    timeout: oneMinute
  },
  //
  // =====
  // Hooks
  // =====
  // WebdriverIO provides several hooks you can use to interfere with the test process in order to enhance
  // it and to build services around it. You can either apply a single function or an array of
  // methods to it. If one of them returns with a promise, WebdriverIO will wait until that promise got
  // resolved to continue.
  /**
   * Gets executed once before all workers get launched.
   * @param {object} config wdio configuration object
   * @param {Array.<Object>} capabilities list of capabilities details
   */
  // onPrepare: function (config, capabilities) {},
  /**
   * Gets executed before a worker process is spawned and can be used to initialise specific service
   * for that worker as well as modify runtime environments in an async fashion.
   * @param  {string} cid      capability id (e.g 0-0)
   * @param  {object} caps     object containing capabilities for session that will be spawn in the worker
   * @param  {object} specs    specs to be run in the worker process
   * @param  {object} args     object that will be merged with the main configuration once worker is initialized
   * @param  {object} execArgv list of string arguments passed to the worker process
   */
  // onWorkerStart: function (cid, caps, specs, args, execArgv) {},
  /**
   * Gets executed just after a worker process has exited.
   * @param  {string} cid      capability id (e.g 0-0)
   * @param  {number} exitCode 0 - success, 1 - fail
   * @param  {object} specs    specs to be run in the worker process
   * @param  {number} retries  number of retries used
   */
  // onWorkerEnd: function (cid, exitCode, specs, retries) {},
  /**
   * Gets executed just before initialising the webdriver session and test framework. It allows you
   * to manipulate configurations depending on the capability or spec.
   * @param {object} config wdio configuration object
   * @param {Array.<Object>} capabilities list of capabilities details
   * @param {Array.<String>} specs List of spec file paths that are to be run
   * @param {string} cid worker id (e.g. 0-0)
   */
  // beforeSession: function (config, capabilities, specs, cid) {},
  /**
   * Gets executed before test execution begins. At this point you can access to all global
   * variables like `browser`. It is the perfect place to define custom commands.
   * @param {Array.<Object>} capabilities list of capabilities details
   * @param {Array.<String>} specs        List of spec file paths that are to be run
   * @param {object}         browser      instance of created browser/device session
   */
  // Answer the cookie banner up front so it doesn't sit over every journey.
  before: async function () {
    seedCookieConsentOnNavigation(browser)
    await noteStartingWindow(browser)
  },
  /**
   * Runs before a WebdriverIO command gets executed.
   * @param {string} commandName hook command name
   * @param {Array} args arguments that command would receive
   */
  // beforeCommand: function (commandName, args) {},
  /**
   * Hook that gets executed before the suite starts
   * @param {object} suite suite details
   */
  // beforeSuite: function (suite) {},
  /**
   * Function to be executed before a test (in Mocha/Jasmine) starts.
   */
  beforeTest: function (test) {
    return freshBrowserForEachSpecFile(test.file)
  },
  /**
   * Hook that gets executed _before_ a hook within the suite starts (e.g. runs before calling
   * beforeEach in Mocha)
   */
  // RA-941: the first hook or test of each spec file after the first in a
  // group starts with a fresh browser (see freshBrowserForEachSpecFile).
  beforeHook: function (test) {
    return freshBrowserForEachSpecFile(test.file)
  },
  /**
   * Hook that gets executed _after_ a hook within the suite starts (e.g. runs after calling
   * afterEach in Mocha)
   */
  // afterHook: function (
  //   test,
  //   context,
  //   { error, result, duration, passed, retries }
  // ) {},
  /**
   * Function to be executed after a test (in Mocha/Jasmine only)
   * @param {object}  test             test object
   * @param {object}  context          scope object the test was executed with
   * @param {Error}   result.error     error object in case the test fails, otherwise `undefined`
   * @param {*}       result.result    return object of test function
   * @param {number}  result.duration  duration of test
   * @param {boolean} result.passed    true if test has passed, otherwise false
   * @param {object}  result.retries   information about spec related retries, e.g. `{ attempts: 0, limit: 0 }`
   */
  afterTest: async function (_test, _context, { error }) {
    if (error) {
      await browser.takeScreenshot()
    }
  },

  /**
   * Hook that gets executed after the suite has ended
   * @param {object} suite suite details
   */
  // afterSuite: function (suite) {},
  /**
   * Runs after a WebdriverIO command gets executed
   * @param {string} commandName hook command name
   * @param {Array} args arguments that command would receive
   * @param {number} result 0 - command success, 1 - command error
   * @param {object} error error object if any
   */
  // afterCommand: function (commandName, args, result, error) {},
  /**
   * Gets executed after all tests are done. You still have access to all global variables from
   * the test.
   * @param {number} result 0 - test pass, 1 - test fail
   * @param {Array.<Object>} capabilities list of capabilities details
   * @param {Array.<String>} specs List of spec file paths that ran
   */
  // after: function (result, capabilities, specs) {},
  /**
   * Gets executed right after terminating the webdriver session.
   * @param {object} config wdio configuration object
   * @param {Array.<Object>} capabilities list of capabilities details
   * @param {Array.<String>} specs List of spec file paths that ran
   */
  // afterSession: function (config, capabilities, specs) {},
  /**
   * Gets executed after all workers got shut down and the process is about to exit. An error
   * thrown in the onComplete hook will result in the test run failing.
   * @param {object} exitCode 0 - success, 1 - fail
   * @param {object} config wdio configuration object
   * @param {Array.<Object>} capabilities list of capabilities details
   * @param {<Object>} results object containing test results
   */
  onComplete: function (_exitCode, _config, _capabilities, results) {
    if (results?.failed && results.failed > 0) {
      const reportError = new Error('Could not generate Allure report')
      const generation = allure(['generate', 'allure-results', '--clean'])

      return new Promise((resolve, reject) => {
        const generationTimeout = setTimeout(
          () => reject(reportError),
          oneMinute
        )

        generation.on('exit', function (generationExitCode) {
          clearTimeout(generationTimeout)

          if (generationExitCode !== 0) {
            return reject(reportError)
          }

          resolve()
        })
      })
    }
  }
  /**
   * Gets executed when a refresh happens.
   * @param {string} oldSessionId session ID of the old session
   * @param {string} newSessionId session ID of the new session
   */
  // onReload: function (oldSessionId, newSessionId) {}
}
