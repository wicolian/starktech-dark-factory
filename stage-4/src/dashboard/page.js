const ROWS = 50;
const TIME_LIMIT_MS = 10_000;
/** The service takes 16 KB of headers, so a longer token is never the ops token. */
const TOKEN_BYTES = 16_384;
const UNKNOWN_TOKEN = 'The service does not know this token. Enter the current ops token.';

const [form, token, error, failure, welcome, progress, fleet, day, refresh, summary, ecosystem, extent, list] = [
  'open-form', 'token', 'error', 'failure', 'welcome', 'progress', 'fleet', 'day', 'refresh', 'summary', 'ecosystem',
  'extent', 'list',
].map((id) => document.getElementById(id));

/** The parts that hold values read from the service. */
const VALUES = [day, summary, extent, list];

/** The token that opened the fleet on screen; null while none is open. */
let openedWith = null;
/** The summary on screen, to show what a newer one changed. */
let shown = null;
/** The newest read. An older one that answers late is ignored. */
let newest = null;

class TokenRefused extends Error {}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  takeDown();
  readFleet(token.value);
});
refresh.addEventListener('click', () => readFleet(openedWith));
ecosystem.addEventListener('change', () => choose(ecosystem.value));

ecosystem.value = new URLSearchParams(location.search).get('ecosystem') ?? '';
if (ecosystem.selectedIndex < 0) ecosystem.value = '';

// Reading

async function readFleet(withToken) {
  newest?.abort();
  const reading = new AbortController();
  newest = reading;
  const timer = setTimeout(() => reading.abort(), TIME_LIMIT_MS);
  markOld();
  progress.textContent = 'Reading the fleet…';
  try {
    if (withToken === '') throw new TokenRefused('Enter the ops token to open the fleet.');
    // The summary comes first: it answers the ops token only, so no other caller's exposures are read.
    const figures = await get('/summary', withToken, reading.signal);
    const query = new URLSearchParams({ limit: ROWS });
    if (ecosystem.value) query.set('ecosystem', ecosystem.value);
    const page = await get(`/exposures?${query}`, withToken, reading.signal);
    if (reading === newest) show(withToken, figures, page);
  } catch (problem) {
    if (reading === newest) {
      takeDown();
      explain(problem);
    }
  } finally {
    clearTimeout(timer);
    if (reading === newest) progress.textContent = '';
  }
}

async function get(path, withToken, signal) {
  const headers = authorization(withToken);
  const answer = await fetch(path, { headers, signal, cache: 'no-store' });
  // 431: the token made the headers too long.
  if (answer.status === 401 || answer.status === 431) throw new TokenRefused(UNKNOWN_TOKEN);
  if (answer.status === 403) {
    throw new TokenRefused('This token belongs to another caller. Only the ops token opens the fleet.');
  }
  if (!answer.ok) throw new Error(`${path} answered ${answer.status}`);
  return answer.json();
}

/** A header carries bytes, so the token travels as UTF-8. A token that no header can carry is refused here. */
function authorization(withToken) {
  const bytes = new TextEncoder().encode(withToken);
  if (bytes.length > TOKEN_BYTES || bytes.includes(0)) throw new TokenRefused(UNKNOWN_TOKEN);
  return { Authorization: `Bearer ${Array.from(bytes, (byte) => String.fromCharCode(byte)).join('')}` };
}

/** Shows one ecosystem, or every one for ''. The address keeps the choice. */
function choose(value) {
  ecosystem.value = value;
  const address = new URL(location.href);
  if (value) address.searchParams.set('ecosystem', value);
  else address.searchParams.delete('ecosystem');
  history.replaceState(null, '', address);
  readFleet(openedWith);
}

// Showing

/** Takes the fleet and any message off the page. */
function takeDown() {
  openedWith = null;
  shown = null;
  for (const part of [fleet, error, failure]) part.hidden = true;
  for (const part of VALUES) part.replaceChildren();
  token.removeAttribute('aria-invalid');
}

function explain(problem) {
  welcome.hidden = true;
  if (problem instanceof TokenRefused) {
    error.textContent = problem.message;
    error.hidden = false;
    token.setAttribute('aria-invalid', 'true');
    token.focus();
  } else {
    failure.textContent = 'The fleet could not be read. Check that the service is running, then open the fleet again.';
    failure.hidden = false;
  }
}

/** Values being replaced stay readable but give up their names, so nothing takes them for the new ones. */
function markOld() {
  for (const part of VALUES) {
    part.classList.add('old');
    for (const item of part.querySelectorAll('[data-testid]')) item.removeAttribute('data-testid');
  }
}

/** Replaces everything in one step, so old and new values never mix. */
function show(withToken, figures, page) {
  day.replaceChildren('Fleet on day ', named('span', 'summary-day', '', figures.day));
  summary.replaceChildren(...summaryFigures(figures));
  extent.textContent = describeExtent(page, figures);
  list.replaceChildren(page.exposures.length > 0 ? exposureTable(page.exposures, figures.day) : nothingOpen());
  for (const part of VALUES) part.classList.remove('old');
  openedWith = withToken;
  shown = figures;
  welcome.hidden = true;
  fleet.hidden = false;
}

function summaryFigures(figures) {
  const open = figures.open_exposures;
  return [
    figure('Exploited', 'exploited_open', figures, `of ${open} open; the flaw is already used in attacks`, open),
    figure('Overdue', 'overdue', figures, `of ${open} open; past their fix-by day, with no accepted risk`, open),
    figure('Open exposures', 'open_exposures', figures, 'one deployment running one affected package'),
    figure('Risk', 'risk', figures,
      'criticality × severity, added up over open exposures; 10 times for exploited, 5 times for overdue, 0 for accepted risk'),
  ];
}

/** One number of the summary. With `total`, a bar shows its share. */
function figure(title, field, figures, note, total) {
  const value = figures[field];
  const parts = [element('dt', '', title), named('dd', `summary-${field.replaceAll('_', '-')}`, 'number', value)];
  if (total !== undefined) {
    const filled = element('span');
    filled.style.width = `${total > 0 ? (100 * value) / total : 0}%`;
    const bar = element('dd', 'share', filled);
    bar.ariaHidden = 'true';
    parts.push(bar);
  }
  parts.push(element('dd', 'note', note));
  if (shown && shown[field] !== value) {
    parts.push(element('dd', 'change', `${shown[field]} at the last read, on day ${shown.day}`));
  }
  const tone = { exploited_open: 'exploited', overdue: 'overdue' }[field];
  return element('dl', value > 0 && tone ? `figure ${tone}` : 'figure', ...parts);
}

function describeExtent({ exposures, has_more: hasMore }, figures) {
  const count = exposures.length;
  if (count === 0) return '';
  const order = 'in order of deployment, then advisory';
  if (ecosystem.value) {
    return `${hasMore ? `First ${count}` : `All ${count}`} in ${ecosystem.value}, ${order}.${hasMore ? ' More are open.' : ''}`;
  }
  return hasMore
    ? `First ${count} of ${figures.open_exposures}, ${order}. Choose an ecosystem to narrow them.`
    : `All ${count}, ${order}.`;
}

function exposureTable(exposures, today) {
  const heads = ['State', 'Package', 'Version', 'Deployment', 'Advisory'].map((text) => element('th', '', text));
  heads.push(element('th', 'due', 'Fix by day'));
  for (const head of heads) head.scope = 'col';
  const rows = exposures.map((exposure) => exposureRow(exposure, today));
  return element('table', '', element('thead', '', element('tr', '', ...heads)), named('tbody', 'exposures', '', ...rows));
}

function exposureRow(exposure, today) {
  const name = `exposure-${exposure.deployment_id}/${exposure.advisory_id}`;
  const state = exposure.exploited ? 'exploited' : exposure.overdue ? 'overdue' : 'open';
  const accepted = exposure.accepted_until !== null;
  const due = cell('Fix by day',
    named('span', `${name}-due`, '', exposure.fix_by),
    ' ',
    accepted
      ? element('span', 'accepted note', `risk accepted until day ${exposure.accepted_until}`)
      : element('span', exposure.overdue ? 'late' : 'left', describeDue(exposure.fix_by - today)));
  due.className = 'due';
  return named('tr', name, '',
    cell('', named('span', `${name}-state`, `state ${accepted ? 'quiet' : state}`, state)),
    cell('', named('span', `${name}-package`, 'package', `${exposure.ecosystem} ${exposure.package}`), ...broughtInBy(exposure)),
    cell('Version', named('span', `${name}-version`, '', exposure.version)),
    cell('Deployment', exposure.deployment_id),
    cell('Advisory', exposure.advisory_id),
    due);
}

/** Says which packages bring the affected one in; nothing when the deployment runs it for itself. */
function broughtInBy({ package: name, via }) {
  if (via.length === 1 && via[0] === name) return [];
  const text = via.length > 0
    ? `brought in by ${via.join(', ')}`
    : 'brought in only by packages that require each other';
  return [element('span', 'via note', text)];
}

/** On a phone the table has no heading row, and each cell shows its own label. */
function cell(label, ...content) {
  const made = element('td', '', ...content);
  if (label) made.dataset.label = label;
  return made;
}

function describeDue(daysLeft) {
  if (daysLeft === 0) return 'today';
  const count = Math.abs(daysLeft);
  const days = `${count} ${count === 1 ? 'day' : 'days'}`;
  return daysLeft > 0 ? `in ${days}` : `${days} late`;
}

function nothingOpen() {
  // The container is there without rows, as after any other read.
  const rows = named('div', 'exposures', '');
  if (!ecosystem.value) {
    const reason = 'Nothing is open: no deployment runs a version that a published advisory covers.';
    return element('div', 'empty', element('p', '', reason), rows);
  }
  const everything = element('button', '', 'Show every ecosystem');
  everything.type = 'button';
  everything.addEventListener('click', () => {
    choose('');
    ecosystem.focus();
  });
  return element('div', 'empty', element('p', '', `No open exposures in ${ecosystem.value}.`), everything, rows);
}

// Elements. Content is always set as text, never as markup.

function element(tag, className = '', ...content) {
  const made = document.createElement(tag);
  if (className) made.className = className;
  made.append(...content);
  return made;
}

function named(tag, testId, className, ...content) {
  const made = element(tag, className, ...content);
  made.dataset.testid = testId;
  return made;
}
