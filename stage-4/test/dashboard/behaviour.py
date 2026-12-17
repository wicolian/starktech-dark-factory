"""Operates the dashboard in a browser and checks what it shows. Needs Playwright with Chromium.

  python3 behaviour.py http://127.0.0.1:8080

Resets the service. Each check prints one line; any failure exits 1. `ui_check.py --steps steps.json`
covers the plain path with screenshots; this covers what needs a changing fleet or a slow service.
"""
import json
import pathlib
import subprocess
import sys
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright

BASE = sys.argv[1]
SEED = pathlib.Path(__file__).with_name('seed.py')
FIGURES = ['day', 'open_exposures', 'overdue', 'exploited_open', 'risk']
FLEET = '[data-testid^="summary-"]:visible, [data-testid^="exposure-"]:visible'
failed = 0
posted = 0


def check(name, got, wanted):
    global failed
    good = got == wanted
    failed += not good
    print('ok  ' if good else 'FAIL', name, '' if good else f'\n     got    {got!r}\n     wanted {wanted!r}')


def call(method, path, token='', body=None):
    global posted
    posted += 1
    headers = {'Authorization': f'Bearer {token}', 'Idempotency-Key': f'behaviour-{posted}'}
    data = None if body is None else json.dumps(body).encode()
    with urllib.request.urlopen(urllib.request.Request(BASE + path, data, headers, method=method)) as answer:
        return json.loads(answer.read() or b'null')


def seed(size):
    subprocess.run([sys.executable, str(SEED), BASE, size], check=True)


def reset(**changes):
    call('POST', '/_test/reset', '', {
        'teams': [{'team_id': 't1', 'token': 'team'}],
        'deployments': [{'deployment_id': 'a:b.c-d_e', 'team_id': 't1', 'criticality': 5, 'windows': [0]}],
        'feed_token': 'feed', 'scanner_token': 'scanner', 'ops_token': 'ops', **changes})


def one_package(number, day=0, exploited=False):
    """Publishes a package with an advisory, for the deployment to run."""
    name = f'p{number}'
    for version in ('1.0.0', '2.0.0'):
        call('POST', '/releases', 'feed', {'ecosystem': 'plain', 'package': name, 'version': version, 'day': 0})
    call('POST', '/advisories', 'feed', {
        'advisory_id': f'ADV:{number:03}.x-1', 'ecosystem': 'plain', 'package': name,
        'ranges': [{'introduced': None, 'fixed': '2.0.0'}], 'severity': 50, 'likelihood': 10, 'day': day})
    return {'ecosystem': 'plain', 'package': name, 'version': '1.0.0'}


def scan(day, packages):
    call('POST', '/deployments/a:b.c-d_e/scans', 'scanner', {'day': day, 'packages': packages})


class Screen:
    def __init__(self, browser):
        self.page = browser.new_page()
        self.errors = []
        self.requests = []
        self.page.on('pageerror', lambda error: self.errors.append(str(error)))
        self.page.on('request', lambda request: self.requests.append(request.url))
        self.page.goto(BASE + '/dashboard')

    def named(self, name):
        return self.page.get_by_test_id(name)

    def open(self, token='ops'):
        self.named('dashboard-token').fill(token)
        self.named('dashboard-open').click()
        self.settle()

    def settle(self):
        self.page.wait_for_function("document.getElementById('progress').textContent === ''")

    def choose(self, ecosystem):
        self.named('exposures-ecosystem').select_option(ecosystem)
        self.settle()

    def refresh(self):
        self.named('dashboard-refresh').click()
        self.settle()

    def summary(self):
        return {name: self.named('summary-' + name.replace('_', '-')).inner_text() for name in FIGURES}

    def rows(self):
        """What each child of the container shows, in the order on screen."""
        return self.page.evaluate("""() => [...document.querySelector('[data-testid=exposures]').children].map((row) => {
            const name = row.dataset.testid;
            const text = (part) => row.querySelector(`[data-testid="${name}-${part}"]`).innerText;
            return [name, text('package'), text('version'), text('due'), text('state')];
        })""")

    def brought_in(self):
        """The line under each package name, empty where there is none."""
        return self.page.eval_on_selector_all(
            '[data-testid=exposures] > *', "rows => rows.map((row) => row.querySelector('.via')?.innerText ?? '')")

    def due_notes(self):
        """What stands beside each fix-by day, and the classes of it and of the state."""
        return self.page.eval_on_selector_all('[data-testid=exposures] > *', """rows => rows.map((row) => {
            const note = row.querySelector('.due span:last-child');
            return [note.innerText, note.className, row.querySelector('.state').className];
        })""")

    def fleet_parts(self):
        return self.page.locator(FLEET).count()


def wanted_summary():
    return {name: str(value) for name, value in call('GET', '/summary', 'ops').items() if name in FIGURES}


def wanted_rows(ecosystem=''):
    query = f'&ecosystem={ecosystem}' if ecosystem else ''
    rows = []
    for x in call('GET', f'/exposures?limit=50{query}', 'ops')['exposures']:
        state = 'exploited' if x['exploited'] else 'overdue' if x['overdue'] else 'open'
        rows.append([f"exposure-{x['deployment_id']}/{x['advisory_id']}", f"{x['ecosystem']} {x['package']}",
                     x['version'], str(x['fix_by']), state])
    return rows


def wanted_brought_in():
    texts = []
    for x in call('GET', '/exposures?limit=50', 'ops')['exposures']:
        by = 'by ' + ', '.join(x['via']) if x['via'] else 'only by packages that require each other'
        texts.append('' if x['via'] == [x['package']] else f'brought in {by}')
    return texts


def wanted_due_notes():
    today = call('GET', '/summary', 'ops')['day']
    notes = []
    for x in call('GET', '/exposures?limit=50', 'ops')['exposures']:
        left = x['fix_by'] - today
        days = f"{abs(left)} {'day' if abs(left) == 1 else 'days'}"
        state = 'exploited' if x['exploited'] else 'overdue' if x['overdue'] else 'open'
        if x['accepted_until'] is not None:
            notes.append([f"risk accepted until day {x['accepted_until']}", 'accepted note', 'state quiet'])
        else:
            text = 'today' if left == 0 else f'in {days}' if left > 0 else f'{days} late'
            notes.append([text, 'late' if x['overdue'] else 'left', f'state {state}'])
    return notes


def shows_the_service(browser):
    seed('big')
    screen = Screen(browser)
    check('nothing of the fleet before it is opened', screen.fleet_parts(), 0)
    check('no error before it is opened', screen.named('dashboard-error').is_visible(), False)
    check('the five options',
          screen.page.eval_on_selector_all('[data-testid=exposures-ecosystem] option', 'all => all.map((o) => o.value)'),
          ['', 'plain', 'wren', 'heron', 'crane'])
    screen.open()
    check('summary is that of the service', screen.summary(), wanted_summary())
    check('first 50 exposures in the order of the service', screen.rows(), wanted_rows())
    check('the packages that bring each one in', screen.brought_in(), wanted_brought_in())
    check('every way in is on screen', {text.split(' by ')[-1] for text in screen.brought_in()},
          {'', 'report-worker, storefront', 'packages that require each other'})
    check('what stands beside each fix-by day', screen.due_notes(), wanted_due_notes())
    check('three accepted exposures are on screen', sum(note[0].startswith('risk accepted') for note in screen.due_notes()), 3)
    check('50 rows of 59', (len(screen.rows()), '50 of 59' in screen.page.inner_text('#extent')), (50, True))
    check('every state is on screen', {row[4] for row in screen.rows()}, {'open', 'overdue', 'exploited'})
    for ecosystem in ('plain', 'wren', 'heron', 'crane', ''):
        screen.choose(ecosystem)
        check(f'rows of {ecosystem or "every ecosystem"}', screen.rows(), wanted_rows(ecosystem))
    screen.choose('crane')
    check('says that nothing matches', 'No open exposures in crane' in screen.page.inner_text('#list'), True)
    screen.page.get_by_role('button', name='Show every ecosystem').click()
    screen.settle()
    check('the way back clears the filter', (screen.named('exposures-ecosystem').input_value(), len(screen.rows())), ('', 50))
    check('asks this service only', {url.split('/')[2] for url in screen.requests if not url.startswith('data:')},
          {BASE.split('/')[2]})
    check('no script errors', screen.errors, [])


def keeps_the_filter(browser):
    screen = Screen(browser)
    screen.open()
    screen.choose('heron')
    screen.refresh()
    check('refresh keeps the filter', (screen.named('exposures-ecosystem').input_value(), screen.rows()),
          ('heron', wanted_rows('heron')))
    check('the address holds the filter', screen.page.url.endswith('?ecosystem=heron'), True)
    screen.page.reload()
    check('a reload closes the fleet', screen.fleet_parts(), 0)
    screen.open()
    check('a reload keeps the filter', (screen.named('exposures-ecosystem').input_value(), screen.rows()),
          ('heron', wanted_rows('heron')))
    screen.page.goto(BASE + '/dashboard?ecosystem=other')
    screen.open()
    check('an unknown ecosystem in the address means every one',
          (screen.named('exposures-ecosystem').input_value(), len(screen.rows())), ('', 50))


def refuses(browser):
    screen = Screen(browser)
    for token in ('', 'team', 'feed', 'scanner', 'ops ops', 'unknown', 'naïve €', 'OPS', 'ops\0',
                  'ops' * 5_300, 'ops' * 5_500, 'ops' * 200_000):
        screen.page.reload()
        screen.open()
        name = repr(token) if len(token) < 20 else f'a token of {len(token)} characters'
        check(f'open before {name}', screen.fleet_parts() > 0, True)
        screen.open(token)
        check(f'{name} is refused', (screen.named('dashboard-error').is_visible(),
              screen.named('dashboard-error').inner_text() != '', screen.fleet_parts()), (True, True, 0))
        check(f'{name} leaves no exposure in the document', 'billing-api' in screen.page.content(), False)
    screen.open()
    check('the right token after a refusal', (screen.named('dashboard-error').is_visible(), screen.summary()),
          (False, wanted_summary()))


def follows_changes(browser):
    reset()
    screen = Screen(browser)
    screen.open()
    check('nothing open', (screen.summary(), screen.rows()), (wanted_summary(), []))
    check('says why nothing is open', 'Nothing is open' in screen.page.inner_text('#list'), True)
    packages = [one_package(number) for number in range(51)]
    scan(0, packages[:50])
    screen.refresh()
    check('refresh shows new exposures', (screen.summary(), screen.rows()), (wanted_summary(), wanted_rows()))
    check('50 of 50 is all', screen.page.inner_text('#extent').startswith('All 50'), True)
    check('the earlier value stands under a changed number', '0 at the last read, on day 0' in screen.page.inner_text('#summary'), True)
    scan(1, packages)
    screen.refresh()
    check('51 says first 50', (len(screen.rows()), screen.page.inner_text('#extent').startswith('First 50 of 51')), (50, True))
    call('POST', '/advisories/ADV:003.x-1/exploited', 'feed', {'day': 2})
    screen.refresh()
    check('an exploited one is marked', (screen.rows()[3][4], screen.rows()), ('exploited', wanted_rows()))
    screen.named('dashboard-token').fill('team')
    screen.refresh()
    check('refresh keeps the token that opened', screen.summary(), wanted_summary())
    reset(ops_token='new')
    screen.refresh()
    check('a token replaced since is refused on refresh',
          (screen.named('dashboard-error').is_visible(), screen.fleet_parts()), (True, 0))
    reset(ops_token='naïve €')
    screen.open('naïve €')
    check('an ops token outside ASCII opens', screen.summary(), {name: '0' for name in FIGURES})


def follows_accepted_risk(browser):
    reset()
    scan(0, [one_package(0)])
    call('POST', '/freezes', 'ops', {'deployment_id': 'a:b.c-d_e', 'from': 100, 'until': 100, 'day': 100})
    screen = Screen(browser)
    screen.open()
    check('late before its risk is accepted', (screen.summary()['overdue'], screen.due_notes()),
          ('1', [['10 days late', 'late', 'state overdue']]))
    call('POST', '/acceptances', 'team',
         {'deployment_id': 'a:b.c-d_e', 'advisory_id': 'ADV:000.x-1', 'until': 101, 'day': 100})
    for day in (100, 101):
        scan(day, [{'ecosystem': 'plain', 'package': 'p0', 'version': '1.0.0'}])
        screen.refresh()
        check(f'accepted on day {day}: not late, and no risk', (screen.summary(), screen.rows()[0][3:], screen.due_notes()),
              ({'day': str(day), 'open_exposures': '1', 'overdue': '0', 'exploited_open': '0', 'risk': '0'},
               ['90', 'open'], [['risk accepted until day 101', 'accepted note', 'state quiet']]))
    scan(102, [{'ecosystem': 'plain', 'package': 'p0', 'version': '1.0.0'}])
    screen.refresh()
    check('late again on the day after', (screen.summary(), screen.due_notes()),
          (wanted_summary(), [['12 days late', 'late', 'state overdue']]))


def survives_a_bad_service(browser):
    seed('big')
    screen = Screen(browser)
    screen.open()
    held = []
    screen.page.route('**/exposures?*ecosystem=wren*', lambda route: held.append(route))
    screen.named('exposures-ecosystem').select_option('wren')
    screen.page.wait_for_timeout(200)
    check('old values lose their names while new ones are read', screen.fleet_parts(), 0)
    screen.choose('plain')
    for route in held:
        try:
            route.continue_()
        except Exception:  # the page gave the request up
            pass
    screen.page.wait_for_timeout(300)
    check('a late answer does not replace a newer one', (len(held), screen.rows()), (1, wanted_rows('plain')))
    screen.page.unroute('**/exposures?*ecosystem=wren*')

    screen.page.route('**/summary', lambda route: route.fulfill(status=500, body='{}'))
    screen.refresh()
    check('a failing service hides the fleet and is not a token error',
          (screen.fleet_parts(), screen.named('dashboard-error').is_visible(), screen.page.locator('#failure').is_visible()),
          (0, False, True))
    screen.page.unroute('**/summary')
    screen.open()
    check('it opens again afterwards', (screen.summary(), screen.page.locator('#failure').is_visible()), (wanted_summary(), False))
    screen.page.route('**/exposures?*', lambda route: route.abort())
    screen.refresh()
    check('a lost connection hides the fleet', (screen.fleet_parts(), screen.page.locator('#failure').is_visible()), (0, True))
    screen.page.unroute('**/exposures?*')
    screen.open()
    screen.page.route('**/summary', lambda route: held.append(route))
    screen.named('dashboard-refresh').click()
    screen.page.locator('#failure').wait_for(timeout=12_000)
    check('no answer in 10 seconds is a failure', screen.fleet_parts(), 0)
    held[-1].abort()
    check('no script errors', screen.errors, [])


def works_by_keyboard(browser):
    screen = Screen(browser)
    press = screen.page.keyboard.press
    focus = "document.activeElement.dataset.testid"
    press('Tab')
    check('first stop is the token', screen.page.evaluate(focus), 'dashboard-token')
    screen.page.keyboard.type('ops')
    press('Enter')
    screen.named('summary-day').wait_for()
    stops = []
    for _ in range(3):
        press('Tab')
        stops.append(screen.page.evaluate(focus))
        ring = screen.page.evaluate("getComputedStyle(document.activeElement).outlineWidth")
        check(f'focus ring on {stops[-1]}', ring, '3px')
    check('order of the stops', stops, ['dashboard-open', 'dashboard-refresh', 'exposures-ecosystem'])
    screen.page.keyboard.type('heron')
    screen.page.wait_for_function("location.search === '?ecosystem=heron'")
    screen.settle()
    check('the filter works by keyboard', screen.rows(), wanted_rows('heron'))


# Contrast of every text on screen with the ground behind it, as WCAG counts it.
CONTRAST = """() => {
  const light = ([r, g, b]) => [r, g, b].map((v) => v / 255)
    .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const colour = (text) => text.match(/[\\d.]+/g).map(Number);
  const ground = (e) => {
    for (; e; e = e.parentElement) {
      const c = colour(getComputedStyle(e).backgroundColor);
      if (c.length < 4 || c[3] > 0) return c;
    }
    return [255, 255, 255];
  };
  const low = [];
  for (const e of document.querySelectorAll('body *')) {
    if (!e.offsetParent || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    const [a, b] = [light(colour(getComputedStyle(e).color)), light(ground(e))].sort((x, y) => y - x);
    const ratio = (a + 0.05) / (b + 0.05);
    if (ratio < 4.5) low.push(`${e.tagName} ${e.className} ${ratio.toFixed(2)}`);
  }
  return [...new Set(low)];
}"""


def is_readable(browser):
    for theme in ('light', 'dark'):
        screen = Screen(browser)
        screen.page.emulate_media(color_scheme=theme)
        check(f'contrast at the start, {theme}', screen.page.evaluate(CONTRAST), [])
        screen.open()
        check(f'contrast of the open fleet, {theme}', screen.page.evaluate(CONTRAST), [])
        screen.open('team')
        check(f'contrast of an error, {theme}', screen.page.evaluate(CONTRAST), [])


# Rows whose state label runs into the due day. On a phone the two share a line.
OVERLAPS = """() => [...document.querySelectorAll('tbody tr')].filter((row) => {
  const a = row.querySelector('.state').getBoundingClientRect();
  const b = row.querySelector('.due').getBoundingClientRect();
  return Math.min(a.right, b.right) > Math.max(a.left, b.left) && Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top);
}).map((row) => row.innerText)"""


def fits_the_width(browser):
    """The longest ids, names and versions, and the latest days: one exposure just found, one very late."""
    long_id = 'Az09_.:-' * 8
    last_day = 999_999_999
    runs = {'ecosystem': 'crane', 'package': 'p' * 64, 'version': '1' + 'a' * 63}
    reset(deployments=[{'deployment_id': name, 'team_id': 't1', 'criticality': 5, 'windows': [0]}
                       for name in ('-', long_id)])
    call('POST', '/releases', 'feed', {**runs, 'day': 0})
    call('POST', '/advisories', 'feed', {
        'advisory_id': long_id, 'ecosystem': 'crane', 'package': runs['package'],
        'ranges': [{'introduced': None, 'fixed': None}], 'severity': 100, 'likelihood': 100, 'day': 0})
    for name, day in (('-', 0), (long_id, last_day)):
        call('POST', f'/deployments/{name}/scans', 'scanner', {'day': day, 'packages': [runs]})
    screen = Screen(browser)
    for accepted in (False, True):
        if accepted:
            for name in ('-', long_id):
                call('POST', '/acceptances', 'ops',
                     {'deployment_id': name, 'advisory_id': long_id, 'until': last_day + 1, 'day': last_day})
        texts = 'the longest texts' + (', accepted' if accepted else '')
        for width in (320, 375, 720, 721, 1280):
            screen.page.set_viewport_size({'width': width, 'height': 700})
            screen.open()
            check(f'no sideways scroll at {width} px with {texts}',
                  (len(screen.rows()), screen.page.evaluate('document.documentElement.scrollWidth')), (2, width))
            check(f'the state and the due day stay apart at {width} px with {texts}', screen.page.evaluate(OVERLAPS), [])


with sync_playwright() as playwright:
    chromium = playwright.chromium.launch()
    for group in (shows_the_service, keeps_the_filter, refuses, follows_changes, follows_accepted_risk, survives_a_bad_service,
                  works_by_keyboard, is_readable, fits_the_width):
        print(f'\n{group.__name__.replace("_", " ")}')
        group(chromium)
    chromium.close()
print(f'\n{failed} failed')
sys.exit(1 if failed else 0)
