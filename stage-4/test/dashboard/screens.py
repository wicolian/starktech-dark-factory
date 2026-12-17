"""Takes a desktop and a phone screenshot of every state of the dashboard. Resets the service.

  python3 screens.py http://127.0.0.1:8080 ../../screens
"""
import pathlib
import subprocess
import sys

from playwright.sync_api import sync_playwright

BASE, OUT = sys.argv[1], pathlib.Path(sys.argv[2])
WIDTHS = {'desktop': (1280, 800), 'phone': (375, 667)}


def seed(size):
    subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name('seed.py')), BASE, size], check=True)


def take(browser, theme, width):
    page = browser.new_page(viewport=dict(zip(('width', 'height'), WIDTHS[width])), color_scheme=theme)
    named = page.get_by_test_id

    def shot(name):
        page.wait_for_timeout(100)
        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'{name} scrolls sideways'
        page.screenshot(path=OUT / f'{name}-{theme}-{width}.png')

    def open_with(token):
        named('dashboard-token').fill(token)
        named('dashboard-open').click()

    seed('small')
    page.goto(BASE + '/dashboard')
    shot('1-start')
    open_with('ops')
    named('summary-day').wait_for()
    seed('big')
    named('dashboard-refresh').click()
    page.get_by_text('at the last read').first.wait_for()
    shot('3-changed-since-the-last-read')
    open_with('ops')
    named('summary-day').wait_for()
    shot('2-open')
    page.get_by_text('Open exposures', exact=True).last.scroll_into_view_if_needed()
    # On a phone the list starts with rows that nothing else brings in, so go on to one that has the line.
    start = 'h2' if width == 'desktop' else 'tr:has(.via)'
    page.evaluate(f"document.querySelector('{start}').scrollIntoView()")
    shot('2-open-list')
    held = []
    page.route('**/summary', lambda route: held.append(route))
    named('dashboard-refresh').click()
    page.evaluate('scrollTo(0, 0)')
    shot('4-reading-again')
    held[0].continue_()
    page.unroute_all(behavior='wait')
    named('exposures-ecosystem').select_option('crane')
    page.get_by_text('No open exposures in crane').scroll_into_view_if_needed()
    shot('5-no-match')
    named('exposures-ecosystem').select_option('')
    named('exposures').locator('> *').first.wait_for()
    open_with('team')
    named('dashboard-error').wait_for()
    shot('7-refused')
    open_with('ops')
    named('summary-day').wait_for()
    page.route('**/summary', lambda route: route.abort())
    named('dashboard-refresh').click()
    page.locator('#failure').wait_for()
    shot('8-service-down')
    page.unroute_all(behavior='ignoreErrors')
    seed('none')
    open_with('ops')
    page.get_by_text('Nothing is open').scroll_into_view_if_needed()
    shot('6-nothing-open')
    page.close()


OUT.mkdir(parents=True, exist_ok=True)
with sync_playwright() as playwright:
    chromium = playwright.chromium.launch()
    for theme in ('light', 'dark'):
        for width in WIDTHS:
            take(chromium, theme, width)
    chromium.close()
