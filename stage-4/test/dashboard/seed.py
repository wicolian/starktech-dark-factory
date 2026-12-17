"""Fill a running service with a fleet for looking at the dashboard. Resets the service first.

  python3 seed.py http://127.0.0.1:8080 [big|small|none]

big has more than 50 exposures in every state, three of them accepted, and the longest texts; small
has a few; none has deployments but no exposure. No fleet has an exposure in crane. The ops token is
`ops`, a team token is `team`.
"""
import itertools
import json
import sys
import urllib.request

base = sys.argv[1]
size = sys.argv[2] if len(sys.argv) > 2 else 'big'
keys = itertools.count()

DEPLOYMENTS = ['billing-api', 'checkout-web', 'data-export', 'edge-gateway', 'fraud-scoring', 'invoices', 'ledger',
               'mail-relay', 'notifications', 'orders', 'payments', 'search', 'sessions',
               'shipping.eu-west:production_replica-2']
LONG_NAME = 'a-package-name-of-64-characters-that-somebody-really-did-publish'
# ecosystem, package, version in use, fixed version, advisory, severity
PACKAGES = [
    ('wren', 'libz', '1.4.0-rc.2+exp.7', '1.5.0', 'ADV-2041', 92),
    ('heron', 'libz', '1!2.0.post3', '1!2.1', 'ADV-2055', 75),
    ('plain', 'httpd', '2.10.4', '2.11.0', 'ADV-2102', 55),
    ('heron', 'numeric-tools', '2.0rc1', '2.0', 'ADV-2110', 95),
    ('wren', LONG_NAME, '1.0.0-alpha.1.beta.2.gamma.3.delta.4.epsilon.5.zeta.6.eta.7.the8', '2.0.0',
     'ADV-2207:regression_in_the_decoder.since-4', 30),
]
# Packages without an advisory that bring others in: ecosystem, package, version, what it requires.
# heron libz comes in through two that also require each other, so no package on top brings it in.
CLIENTS = [
    ('wren', 'storefront', '3.2.0', {'libz': '1.4.0-rc.1'}),
    ('wren', 'report-worker', '0.9.1', {'libz': '1.0.0'}),
    ('heron', 'ledger-core', '4.0', {'libz': '1!1.0', 'ledger-rules': '1.0'}),
    ('heron', 'ledger-rules', '1.7', {'ledger-core': '3.0'}),
]


def post(path, token, body):
    headers = {'Authorization': f'Bearer {token}', 'Idempotency-Key': f'seed-{next(keys)}'}
    urllib.request.urlopen(urllib.request.Request(base + path, json.dumps(body).encode(), headers)).read()


deployments = DEPLOYMENTS if size == 'big' else DEPLOYMENTS[:2]
post('/_test/reset', '', {
    'teams': [{'team_id': 't1', 'token': 'team'}],
    'deployments': [{'deployment_id': name, 'team_id': 't1', 'criticality': i % 5 + 1, 'windows': [i % 7]}
                    for i, name in enumerate(deployments)],
    'feed_token': 'feed', 'scanner_token': 'scanner', 'ops_token': 'ops',
})
if size != 'none':
    for ecosystem, package, used, fixed, advisory, severity in PACKAGES:
        for version in (used, fixed):
            post('/releases', 'feed', {'ecosystem': ecosystem, 'package': package, 'version': version, 'day': 0})
        post('/advisories', 'feed', {
            'advisory_id': advisory, 'ecosystem': ecosystem, 'package': package,
            'ranges': [{'introduced': None, 'fixed': fixed}], 'severity': severity, 'likelihood': 100, 'day': 0})
    for ecosystem, package, version, requires in CLIENTS:
        post('/releases', 'feed', {
            'ecosystem': ecosystem, 'package': package, 'version': version, 'day': 0,
            'requires': [{'package': other, 'range': {'introduced': oldest, 'fixed': None}}
                         for other, oldest in requires.items()]})
    day = 0
    for i, name in enumerate(deployments):
        day = 2 * i if size == 'big' else 0
        runs = [{'ecosystem': p[0], 'package': p[1], 'version': p[2]} for k, p in enumerate(PACKAGES) if (i + k) % 6]
        runs += [{'ecosystem': p[0], 'package': p[1], 'version': p[2]} for p in CLIENTS if i % 3 or p[0] == 'wren']
        post(f'/deployments/{name}/scans', 'scanner', {'day': day, 'packages': runs})
    if size == 'big':
        post('/advisories/ADV-2055/exploited', 'feed', {'day': day})
        # Accepted: one past its fix-by day, one that is exploited, and one whose acceptance ends today.
        for name, advisory, until in (('fraud-scoring', 'ADV-2110', 40), ('billing-api', 'ADV-2055', day + 1),
                                      ('checkout-web', 'ADV-2041', day)):
            post('/acceptances', 'ops', {
                'deployment_id': name, 'advisory_id': advisory, 'until': until, 'day': day})
