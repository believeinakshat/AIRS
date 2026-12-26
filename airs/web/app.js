'use strict';
const $ = (id) => document.getElementById(id);
const count = (n) => n.toLocaleString('en');
const percent = (x, digits = 1) => `${(x * 100).toFixed(digits)}%`;
// Never rounds up to 100%, because the model is never completely certain.
const certainty = (x) => (x > 0.99 && x < 1 ? 'over 99%' : x < 0.01 && x > 0 ? 'under 1%' : percent(x, 0));
const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

const CLUES = {
  sbytes: 'Bytes sent', dbytes: 'Bytes received', spkts: 'Packets sent', dpkts: 'Packets received',
  ackdat: 'Reply time', proto: 'Protocol', ct_dst_ltm: 'Recent connections, same target',
  ct_dst_sport_ltm: 'Recent connections, same port', ct_dst_src_ltm: 'Recent connections, same pair', ct_flw_http_mthd: 'Web requests',
  service: 'Service', state: 'Connection state', dur: 'Length', rate: 'Packets per second',
  sload: 'Sending speed', dload: 'Receiving speed', sloss: 'Sent packets lost', dloss: 'Received packets lost',
  sinpkt: 'Gap between sent', dinpkt: 'Gap between received', sjit: 'Sending jitter', djit: 'Receiving jitter',
  swin: 'Sender window', dwin: 'Receiver window', tcprtt: 'Setup time', synack: 'Answer time',
  smean: 'Average sent size', dmean: 'Average received size', trans_depth: 'Web request depth',
  response_body_len: 'Web page size', ct_srv_src: 'Recent connections, source and service', ct_srv_dst: 'Recent connections, target and service',
  ct_src_dport_ltm: 'Recent connections, source and port', ct_src_ltm: 'Recent connections, same source', is_ftp_login: 'File transfer login',
  ct_ftp_cmd: 'File transfer commands', is_sm_ips_ports: 'Same address both ends',
};
const HELP = {
  sbytes: 'How much data the sender sent.', dbytes: 'How much data came back.', spkts: 'How many pieces the sent data was split into.',
  dpkts: 'How many pieces came back.', ackdat: 'How long the sender took to confirm the connection.', proto: 'The set of rules the connection uses, such as TCP or UDP.',
  ct_dst_ltm: 'How often this target was contacted lately.', ct_dst_sport_ltm: 'How often this target was contacted from the same port lately.',
  ct_dst_src_ltm: 'How often these two computers connected lately.', ct_flw_http_mthd: 'How many web page requests it made.',
  service: 'What the connection was for, such as web or email.', state: 'Whether the connection opened, closed or was cut off.',
  sload: 'How fast data was sent.', dload: 'How fast data came back.', rate: 'How quickly packets were sent.', dur: 'How long the connection lasted.',
  smean: 'The usual size of each piece sent.', dmean: 'The usual size of each piece that came back.',
  ct_srv_src: 'How often this source used the same service lately.', ct_srv_dst: 'How often this target was used for the same service lately.',
};
const TYPES = {
  Analysis: 'Port scans, spam and attacks through web pages.', Backdoor: 'Gets around the normal login to gain hidden access.',
  DoS: 'Overloads a service so nobody else can use it.', Exploits: 'Uses a known weakness in software.',
  Fuzzers: 'Sends random data to make a program fail.', Generic: 'Attacks encryption without needing to know how it was built.',
  Reconnaissance: 'Scans a network to learn about it before attacking.', Shellcode: 'A small piece of code that takes control of a computer.',
  Worms: 'Copies itself from one computer to the next.',
};
const COLOURS = { safe: '#0c4f8c', attack: '#e6234f', blocked: '#74859c', missed: '#ffc05c', false: '#ffccdc', empty: '#081c36', select: '#ffffff' };
const canHover = matchMedia('(hover: hover)').matches;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const TINY = new Set(['ackdat', 'synack', 'tcprtt', 'dur']); // seconds, usually far below one

let versions = {}; // everything loaded, by version number
let version = '1';
let view = 'monitor'; // game, monitor or results
const VIEWS = ['game', 'monitor', 'results'];
let report;
let run;
let limit = 0.5;
let seen = 0; // connections replayed so far
let playing = false;
let fast = false;
let truth = false;
let chosen = -1;
let example = -1; // opened by itself, so the details never start empty
let guided = false; // the open connection is that example
const blocked = new Set();

/* ---------- Monitor ---------- */
const canvas = $('cells');
const pen = canvas.getContext('2d');
const grid = { columns: 1, rows: 1, size: 12, width: 1, height: 1 };
const flagged = (i) => run[i].confidence >= limit;
const known = () => run.length > 0 && run[0].label !== undefined && run[0].label !== null;

function kind(i) {
  if (truth && !flagged(i) && run[i].label === 1) return 'missed';
  if (truth && flagged(i) && run[i].label === 0) return 'false';
  if (blocked.has(i)) return 'blocked';
  return flagged(i) ? 'attack' : 'safe';
}

function measure() {
  const box = canvas.getBoundingClientRect();
  if (!box.width) return;
  const ratio = Math.min(devicePixelRatio, 2);
  canvas.width = box.width * ratio;
  canvas.height = box.height * ratio;
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  // The largest cells that still fit the whole run.
  let size = 30;
  let columns;
  let rows;
  do {
    size -= 0.25;
    columns = Math.floor((box.width - size) / (size * Math.sqrt(3)));
    rows = Math.floor((box.height - size * 0.5) / (size * 1.5));
  } while (columns * rows < run.length && size > 4);
  Object.assign(grid, { columns, rows, size, width: box.width, height: box.height });
  draw();
}

function centre(i) {
  const row = Math.floor(i / grid.columns);
  const step = grid.size * Math.sqrt(3);
  return [(i % grid.columns + 0.5 + (row % 2) / 2) * step, row * grid.size * 1.5 + grid.size];
}

const CORNERS = Array.from({ length: 6 }, (_, k) => [Math.cos(Math.PI / 6 + (k * Math.PI) / 3), Math.sin(Math.PI / 6 + (k * Math.PI) / 3)]);
function hexagon(x, y, size, path) {
  CORNERS.forEach(([cx, cy], k) => path[k ? 'lineTo' : 'moveTo'](x + size * cx, y + size * cy));
  path.closePath();
}

function draw() {
  pen.clearRect(0, 0, grid.width, grid.height);
  const paths = {};
  for (let i = 0; i < run.length; i++) {
    const [x, y] = centre(i);
    const age = seen - i;
    const fresh = playing && age > 0 && age < 10 ? 1 + (10 - age) * 0.03 : 1; // newest cells arrive slightly larger
    // One path per colour is much quicker than one per cell.
    hexagon(x, y, grid.size * 0.88 * fresh, (paths[age > 0 ? kind(i) : 'empty'] ||= new Path2D()));
  }
  for (const [name, path] of Object.entries(paths)) {
    pen.fillStyle = COLOURS[name];
    pen.fill(path);
  }
  if (chosen >= 0) {
    pen.strokeStyle = COLOURS.select;
    pen.lineWidth = 2.5;
    const outline = new Path2D();
    hexagon(...centre(chosen), grid.size * 1.1, outline);
    pen.stroke(outline);
  }
}

function cellAt(event) {
  const box = canvas.getBoundingClientRect();
  const x = event.clientX - box.left;
  const y = event.clientY - box.top;
  let best = -1;
  let near = (grid.size * 1.2) ** 2;
  for (let i = 0; i < seen; i++) {
    const [cx, cy] = centre(i);
    const distance = (cx - x) ** 2 + (cy - y) ** 2;
    if (distance < near) { near = distance; best = i; }
  }
  return best;
}

function alertsSeen() {
  const found = [];
  for (let i = 0; i < seen; i++) if (flagged(i)) found.push(i);
  return found;
}

let listed = []; // alerts in the list
let listedAt = 0;
let listedAs = '';
/** Shows the latest alerts, but holds still while someone is about to pick one. */
function list(alerts) {
  const box = $('alerts');
  const held = playing && ((canHover && box.matches(':hover')) || box.querySelector(':focus-visible'));
  if (!playing || (!held && performance.now() - listedAt > 700)) {
    listed = alerts.slice(-6).reverse();
    listedAt = performance.now();
  }
  listed = listed.filter((i) => i < seen && flagged(i));
  const state = listed.map((i) => i + (blocked.has(i) ? 'b' : '')).join() || 'none';
  if (state === listedAs) return;
  listedAs = state;
  const focus = document.activeElement?.dataset?.alert;
  box.replaceChildren(...listed.map((i) => {
    const button = make('button', blocked.has(i) ? 'done' : '');
    button.dataset.alert = i;
    button.append(make('span', '', run[i].srcip), make('span', '', blocked.has(i) ? 'Blocked' : `${certainty(run[i].confidence)} sure`));
    button.onclick = () => choose(i);
    const item = make('li');
    item.append(button);
    return item;
  }));
  if (!listed.length) box.append(make('li', 'muted', 'No alerts yet.'));
  if (focus) box.querySelector(`[data-alert="${focus}"]`)?.focus();
}

function monitor() {
  if (chosen < 0 && example >= 0 && seen > example && flagged(example)) { chosen = example; guided = true; inspect(); }
  const alerts = alertsSeen();
  $('n-seen').textContent = count(seen);
  $('n-flagged').textContent = count(alerts.length);
  $('n-blocked').textContent = count(blocked.size);
  $('play').textContent = seen >= run.length ? 'Play again' : playing ? 'Pause' : 'Play';
  $('finish').disabled = seen >= run.length;

  const tally = { safe: 0, attack: 0, blocked: 0, missed: 0, false: 0 };
  for (let i = 0; i < seen; i++) tally[kind(i)]++;
  for (const [name, value] of Object.entries(tally)) $(`l-${name}`).textContent = count(value);
  $('w-safe').textContent = truth ? 'normal, let through' : 'look normal';
  $('w-attack').textContent = truth ? 'attacks caught' : 'flagged';
  $('l-blocked-item').hidden = !tally.blocked;

  list(alerts);

  const place = alerts.indexOf(chosen);
  $('older').disabled = alerts.length === 0 || place === 0;
  $('newer').disabled = alerts.length === 0 || place === alerts.length - 1;

  let note = '';
  if (truth) {
    let attacks = 0;
    let caught = 0;
    for (let i = 0; i < seen; i++) if (run[i].label === 1) { attacks++; if (flagged(i)) caught++; }
    const wrong = alerts.length - caught;
    note = `It caught ${count(caught)} of ${count(attacks)} real attacks, missed ${count(attacks - caught)}, and raised ${count(wrong)} false alarm${wrong === 1 ? '' : 's'}.`;
  }
  if ($('truth-note').textContent !== note) $('truth-note').textContent = note;
  draw();
}

function choose(i) {
  chosen = i;
  guided = false;
  inspect();
  monitor();
  // On narrow screens the details are below the cells.
  const panel = document.querySelector('.inspector');
  if (panel.getBoundingClientRect().top > innerHeight * 0.75) panel.scrollIntoView({ behavior: calm ? 'auto' : 'smooth' });
}

const amount = (name, value) => (TINY.has(name)
  ? value > 0 && value < 0.001 ? 'under 0.001 s' : `${Number(value.toFixed(3))} s`
  : value.toLocaleString('en', { maximumFractionDigits: 1 }));

/** How a connection compares with typical traffic, for the clues that matter most. */
function clueRows(row, most, explain = false) {
  const names = Object.keys(report.typical).sort((a, b) => report.importances[b] - report.importances[a]).slice(0, most);
  return names.map((name) => {
    const typical = report.typical[name];
    const unit = TINY.has(name) ? 10000 : 1;
    const scale = (value) => Math.log1p(value * unit);
    const top = scale(Math.max(...run.map((r) => r[name]), typical.normal, typical.attack)) || 1;
    const line = make('div');
    const spot = (value) => scale(value) / top;
    const mark = (className, value) => { const i = make('i', className); i.style.left = percent(spot(value)); return i; };
    line.append(mark('n', typical.normal), mark('a', typical.attack), mark('t', row[name]));
    const item = make('div', 'compare');
    item.append(make('span', '', CLUES[name]), make('span', '', amount(name, row[name])), line);
    if (explain) {
      // Closer to one typical value than the other, or not clearly either.
      const apart = Math.abs(spot(typical.attack) - spot(typical.normal));
      const lean = Math.abs(spot(row[name]) - spot(typical.normal)) - Math.abs(spot(row[name]) - spot(typical.attack));
      item.dataset.like = apart < 0.02 || Math.abs(lean) < apart * 0.25 ? 'unclear' : lean > 0 ? 'attack' : 'normal';
      item.append(make('b', item.dataset.like, { attack: 'Like an attack', normal: 'Like normal', unclear: 'Not clear' }[item.dataset.like]), make('small', '', `Normal ${amount(name, typical.normal)}, attack ${amount(name, typical.attack)}`));
    }
    return item;
  });
}

function inspect() {
  $('inspect-empty').hidden = chosen >= 0;
  $('inspect-body').hidden = chosen < 0;
  if (chosen < 0) return;
  const row = run[chosen];
  const hot = flagged(chosen);
  $('inspect-hint').hidden = !guided;
  $('inspect-title').textContent = hot ? 'Why did AIRS flag this?' : 'Why did AIRS let this through?';
  $('verdict').textContent = hot ? 'Flagged as an attack' : 'Looks normal';
  let source = `From ${row.srcip}.`;
  if (truth) source += `${hot === (row.label === 1) ? ' Correct' : ' Wrong'}: it was ${row.label === 1 ? `an attack${row.attack_cat ? ` (${row.attack_cat.trim()})` : ''}` : 'normal traffic'}.`;
  $('source').textContent = source;
  $('sure-fill').style.width = percent(row.confidence);
  $('sure-fill').className = hot ? 'hot' : '';
  $('sure-mark').style.left = percent(limit);
  const other = version === '1' ? '2' : '1';
  const second = sameRun(other) ? ` Version ${other} is ${certainty(versions[other].run[chosen].confidence)} sure.` : '';
  $('sure-text').textContent = `The model is ${certainty(row.confidence)} sure it is an attack. It alerts at ${Math.round(limit * 100)}%, the white line.${second}`;

  const clues = clueRows(row, 5, true);
  $('compare').replaceChildren(...clues);
  const like = clues.filter((item) => item.dataset.like === 'attack').length;
  $('clue-note').textContent = `${like} of these ${clues.length} look${like === 1 ? 's' : ''} like an attack. The model weighs all its clues together, so it can still decide the other way.`;
  const isBlocked = blocked.has(chosen);
  $('block').textContent = isBlocked ? 'Undo block' : 'Block this source';
  $('block').classList.toggle('undo', isBlocked);
  $('block-note').textContent = `${isBlocked ? 'Blocked in this simulation' : 'Simulated'}. Nothing on your network changes.${row.simulated_address ? ' This is an example address.' : ''}`;
}

let last = 0;
let owed = 0;
let updated = 0;
function tick(now) {
  if (!playing) return;
  // The first frame's time can be slightly earlier than `last`, so never go below zero.
  owed += (Math.min(Math.max(now - last, 0), 200) / 1000) * (fast ? 200 : 67);
  last = now;
  const add = Math.floor(owed);
  // 30 updates a second is plenty here, and leaves time for the globe.
  if (add && now - updated > 30) {
    updated = now;
    owed -= add;
    const from = seen;
    seen = Math.min(run.length, seen + add);
    for (let i = from; i < seen; i++) Globe.send(flagged(i));
    if (seen >= run.length) playing = false;
    monitor();
  }
  if (playing) requestAnimationFrame(tick);
}
function play(on) {
  playing = on;
  if (on) {
    last = performance.now();
    owed = 0;
    requestAnimationFrame(tick);
  }
  monitor();
}

/* ---------- Test results ---------- */
const atLevel = (from) => from.trade_off.find((row) => row.percent === Math.round(limit * 100));

const share = (part, all) => (all ? part / all : 0);
/** "87" for 86.6%, but never a misleading 0 or 100. */
const outOf100 = (x) => (x > 0 && x < 0.01 ? 'fewer than 1' : x > 0.99 && x < 1 ? 'more than 99' : String(Math.round(x * 100)));
function rates(from, at) {
  const { caught, missed, normal_ok: ok, false_alarms: wrong } = from.confusion;
  const attacks = caught + missed;
  const normal = ok + wrong;
  return { attacks, normal, caught: share(at.caught, attacks), wrong: share(at.false_alarms, normal), right: share(at.caught + normal - at.false_alarms, attacks + normal), trust: share(at.caught, at.caught + at.false_alarms) };
}

/** Both versions side by side at the chosen level. */
function versus() {
  const both = [versions[1]?.report, versions[2]?.report];
  $('versus').hidden = !both.every((item) => item?.trade_off);
  if ($('versus').hidden) return;
  // Scores only compare fairly when both versions took the same test.
  const fair = both[0].dataset.test_rows === both[1].dataset.test_rows;
  $('versus-table').hidden = !fair;
  $('versus-title').textContent = fair ? 'Which version is better?' : 'Why are the two versions not compared here?';
  if (!fair) {
    $('versus-note').textContent = `They took different tests. Version 1 was tested on ${count(both[0].dataset.test_rows)} connections and version 2 on ${count(both[1].dataset.test_rows)} others, with a different mix of traffic. The README has a fair comparison.`;
    return;
  }
  const figures = both.map((item) => {
    const at = atLevel(item);
    const { right, caught, wrong } = rates(item, at);
    return [right, caught, share(at.types.Fuzzers || 0, item.attack_types.Fuzzers.connections), wrong];
  });
  const wins = [0, 0];
  $('versus-rows').replaceChildren(...['Right answers', 'Attacks caught', 'Fuzzers caught', 'False alarms (lower is better)'].map((name, k) => {
    const pair = figures.map((list) => list[k]);
    const gap = Math.abs(pair[1] - pair[0]) * 100;
    const winner = gap < 0.05 ? -1 : (pair[1] > pair[0]) === (k < 3) ? 1 : 0;
    if (winner >= 0) wins[winner]++;
    const row = make('tr');
    const title = make('th', '', name);
    title.scope = 'row';
    const last = make('td', winner < 0 ? '' : 'better', winner < 0 ? 'Same' : `Version ${winner + 1}`);
    if (winner >= 0) last.append(make('small', '', `by ${gap.toFixed(1)} points`));
    row.append(title, ...pair.map((value, side) => make('td', side === winner ? 'better' : '', percent(value))), last);
    return row;
  }));
  const verdict = wins[0] === wins[1] ? 'It is a tie' : `Version ${wins[0] > wins[1] ? 1 : 2} is ahead on ${Math.max(...wins)} of 4 measures`;
  $('versus-note').textContent = `${verdict} at the ${Math.round(limit * 100)}% alert level. Both were tested on the same connections.`;
}

/** A hundred small cells, so a percentage can be seen as a count. */
function hundred(id, first, good, bad) {
  const box = $(id);
  if (!box.children.length) box.append(...Array.from({ length: 100 }, () => make('i')));
  [...box.children].forEach((cell, k) => { cell.className = k < first ? good : bad; });
}

const SVG = 'http://www.w3.org/2000/svg';
const chart = { width: 0, left: 44, right: 150, top: 14, height: 250, bottom: 48 };
const chartX = (level) => chart.left + ((level - 5) / 90) * (chart.width - chart.left - chart.right);
const chartY = (value) => chart.top + (1 - value) * (chart.height - chart.top - chart.bottom);
function trade() {
  const svg = $('trade-chart');
  chart.width = $('trade').clientWidth;
  if (!chart.width) return;
  const narrow = chart.width < 560;
  chart.right = narrow ? 14 : 170;
  svg.setAttribute('viewBox', `0 0 ${chart.width} ${chart.height}`);
  svg.replaceChildren();
  const add = (tag, className, places, text) => {
    const node = document.createElementNS(SVG, tag);
    node.setAttribute('class', className);
    for (const [key, value] of Object.entries(places)) node.setAttribute(key, value);
    if (text !== undefined) node.textContent = text;
    svg.append(node);
  };
  const end = chart.width - chart.right;
  for (const value of [0, 0.5, 1]) {
    add('line', 'grid', { x1: chart.left, x2: end, y1: chartY(value), y2: chartY(value) });
    add('text', 'axis', { x: chart.left - 8, y: chartY(value) + 5, 'text-anchor': 'end' }, percent(value, 0));
  }
  for (const level of [5, 25, 50, 75, 95]) add('text', 'axis', { x: chartX(level), y: chart.height - 26, 'text-anchor': 'middle' }, `${level}%`);
  add('text', 'axis', { x: (chart.left + end) / 2, y: chart.height - 5, 'text-anchor': 'middle' }, 'Alert level');
  const now = Math.round(limit * 100);
  add('line', 'now', { x1: chartX(now), x2: chartX(now), y1: chartY(1), y2: chartY(0) });
  const lines = report.trade_off.map((at) => ({ level: at.percent, ...rates(report, at) })).sort((a, b) => a.level - b.level);
  const here = lines.find((point) => point.level === now);
  for (const [key, name] of [['caught', 'Attacks caught'], ['wrong', 'False alarms']]) {
    add('polyline', `line ${key}`, { points: lines.map((point) => `${chartX(point.level)},${chartY(point[key])}`).join(' ') });
    add('circle', `dot ${key}`, { cx: chartX(now), cy: chartY(here[key]), r: 6 });
    if (narrow) add('text', 'name', { x: end, y: chartY(lines.at(-1)[key]) + (key === 'caught' ? 24 : -12), 'text-anchor': 'end' }, `${name} ${percent(here[key])}`);
    else {
      add('text', 'name', { x: end + 12, y: chartY(lines.at(-1)[key]) - 14 }, name);
      add('text', 'axis', { x: end + 12, y: chartY(lines.at(-1)[key]) + 4 }, `${percent(here[key])} at ${now}%`);
    }
  }
}
function pointed(event) {
  const x = event.clientX - $('trade-chart').getBoundingClientRect().left;
  const level = 5 + ((x - chart.left) / (chart.width - chart.left - chart.right)) * 90;
  return Math.min(95, Math.max(5, Math.round(level / 5) * 5));
}

function results() {
  versus();
  const at = atLevel(report);
  const { attacks, normal, caught, wrong, right, trust } = rates(report, at);
  $('out-title').textContent = `It catches about ${outOf100(caught)} of every 100 attacks, and wrongly flags ${wrong < 0.01 ? '' : 'about '}${outOf100(wrong)} of every 100 normal connections.`;
  $('dock-note').textContent = `Catches ${outOf100(caught)} of 100 attacks. Wrongly flags ${outOf100(wrong)} of 100 normal.`;
  const all = Math.round(caught * 100);
  const fine = 100 - Math.round(wrong * 100);
  hundred('h-attack', all, 'attack', 'missed');
  hundred('h-normal', fine, 'passed', 'false');
  $('h-caught').textContent = all;
  $('h-missed').textContent = 100 - all;
  $('h-passed').textContent = wrong > 0 && wrong < 0.01 ? 'over 99' : fine;
  $('h-false').textContent = wrong < 0.01 ? outOf100(wrong) : 100 - fine;
  $('attack-total').textContent = `Exact count: ${count(at.caught)} caught and ${count(attacks - at.caught)} missed, of ${count(attacks)}.`;
  $('normal-total').textContent = `Exact count: ${count(normal - at.false_alarms)} let through and ${count(at.false_alarms)} flagged by mistake, of ${count(normal)}.`;
  $('s-accuracy').textContent = percent(right);
  $('s-precision').textContent = percent(trust);
  $('s-recall').textContent = percent(caught);
  $('s-false').textContent = percent(wrong);

  const types = Object.entries(report.attack_types || {}).map(([type, { connections }]) => ({ type, connections, caught: at.types[type] || 0 }));
  types.sort((a, b) => share(a.caught, a.connections) - share(b.caught, b.connections));
  const [worst] = types;
  if (worst) {
    const lost = types.reduce((sum, item) => sum + item.connections - item.caught, 0);
    $('types-note').textContent = `${worst.type} is the weak spot: ${percent(share(worst.connections - worst.caught, lost), 0)} of all missed attacks are this type. Weakest first.`;
  }
  $('types-more').hidden = types.length <= 4;
  $('types-more').textContent = allTypes ? 'Show the weakest 4' : `Show all ${types.length}`;
  $('types').replaceChildren(...types.slice(0, allTypes ? undefined : 4).map((item) => {
    const part = share(item.caught, item.connections);
    return bar(item.type, `${percent(part, part > 0.99 && part < 1 ? 1 : 0)} caught`, part, `${TYPES[item.type] || ''} Caught ${count(item.caught)} of ${count(item.connections)}.`.trim());
  }));
  trade();
}

function bar(name, value, part, help) {
  const row = make('li');
  const track = make('div', 'track');
  const fill = make('i');
  fill.style.width = percent(part);
  track.append(fill);
  row.append(make('b', '', name), make('span', '', value), track);
  if (help) row.append(make('p', '', help));
  return row;
}

let allTypes = false;
let allClues = false;
function buildResults() {
  const all = Object.entries(report.importances).sort((a, b) => b[1] - a[1]);
  const clues = all.slice(0, allClues ? 10 : 5);
  $('looks-more').textContent = allClues ? 'Show the top 5' : 'Show the top 10';
  $('looks-note').textContent = version === '1' ? 'How much each clue counts towards its decisions, out of 100%.' : `The strongest of ${all.length} clues. The number is how much worse it gets without that clue.`;
  $('looks').replaceChildren(...clues.map(([name, part]) => bar(CLUES[name] || name, percent(part, version === '1' ? 0 : 1), part / all[0][1], HELP[name])));
  const rows = [...report.trade_off].sort((a, b) => a.percent - b.percent);
  $('trade-rows').replaceChildren(...rows.map((at) => {
    const { caught, wrong } = rates(report, at);
    const row = make('tr');
    const title = make('th', '', `${at.percent}%`);
    title.scope = 'row';
    row.append(title, make('td', '', percent(caught)), make('td', '', percent(wrong)));
    return row;
  }));
}

/* ---------- Controls ---------- */
/** True when the other version checked exactly the same connections, so they can be compared one by one. */
function sameRun(other) {
  const list = versions[other]?.run;
  return Boolean(list && list.length === run.length && list.every((row, i) => row.sbytes === run[i].sbytes && row.srcip === run[i].srcip));
}

function useVersion(name) {
  const keep = run?.length && sameRun(name);
  version = name;
  report = versions[name].report;
  run = versions[name].run || [];
  if (!keep) { seen = 0; chosen = -1; blocked.clear(); Game.reset(); }
  listedAs = '';
  document.querySelectorAll('[data-version]').forEach((button) => button.setAttribute('aria-pressed', button.dataset.version === name));
  $('version-note').textContent = `Looks at ${Object.keys(report.importances).length} clues (${name === '1' ? 'random forest' : 'gradient boosting'})`;
  // Each version is replayed on the file it did not learn from.
  $('no-run-file').textContent = name === '1' ? 'testing' : 'training';
  $('no-run-flag').textContent = name === '1' ? '' : ` --version ${name}`;
  $('live').hidden = !run.length;
  $('no-run').hidden = run.length > 0;
  $('truth').hidden = !known();
  $('band-note').textContent = `We tested it on ${count(report.dataset.test_rows)} connections from a separate test file`;
  const sure = (i) => run[i].confidence > 0.9 && clueRows(run[i], 5, true).filter((item) => item.dataset.like === 'attack').length > 2;
  example = run.findIndex((_, i) => i < 200 && sure(i));
  buildResults();
  setLevel(Math.round(limit * 100));
  if (run.length && !keep) { inspect(); if (calm) seen = run.length; }
  $('tab-game').hidden = !known();
  show(view === 'game' && !known() ? 'monitor' : view);
  if (run.length) monitor();
}

function setLevel(value) {
  limit = value / 100;
  $('level').value = value;
  $('level-value').textContent = `${value}%`;
  $('level-2').value = value;
  $('level-2-value').textContent = `${value}%`;
  $('level-reset').hidden = value === 50;
  results();
  if (run.length) { inspect(); monitor(); }
}

function show(name) {
  view = name;
  for (const id of VIEWS) {
    const on = id === name;
    $(id).hidden = !on;
    $(`tab-${id}`).setAttribute('aria-selected', on);
    $(`tab-${id}`).tabIndex = on ? 0 : -1;
  }
  const counts = name === 'monitor' && run.length > 0;
  $('counts').hidden = !counts;
  $('hud').hidden = name !== 'game';
  $('arena').hidden = name !== 'game';
  $('settings').hidden = name === 'game';
  document.querySelector('.scene').classList.toggle('compact', name !== 'game');
  document.querySelector('.scene').classList.toggle('stadium', name === 'game');
  $('band-note').hidden = counts || name === 'game';
  dock();
  Arena.game(name === 'game');
  if (name !== 'game') Game.pause();
  if (name === 'results') trade();
  if (name === 'monitor' && run.length) {
    measure();
    if (seen === 0 && !calm) play(true);
  } else if (playing) play(false);
}

/** A small copy of the slider, for when the real one has scrolled away. */
function dock() {
  $('dock').hidden = view !== 'results' || $('level').getBoundingClientRect().bottom > 0;
}

function connect() {
  $('level-2').oninput = (event) => setLevel(Number(event.target.value));
  addEventListener('scroll', dock, { passive: true });
  $('types-more').onclick = () => { allTypes = !allTypes; results(); };
  $('looks-more').onclick = () => { allClues = !allClues; buildResults(); };
  $('level').oninput = (event) => setLevel(Number(event.target.value));
  $('level-reset').onclick = () => { setLevel(50); $('level').focus(); };
  for (const id of VIEWS) {
    $(`tab-${id}`).onclick = () => show(id);
    $(`tab-${id}`).onkeydown = (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const open = VIEWS.filter((item) => !$(`tab-${item}`).hidden);
      const other = open[(open.indexOf(id) + (event.key === 'ArrowRight' ? 1 : open.length - 1)) % open.length];
      show(other);
      $(`tab-${other}`).focus();
    };
  }
  let turning = !calm;
  const label = () => { $('motion').textContent = turning ? 'Pause globe' : 'Turn globe'; };
  label();
  $('motion').onclick = () => { turning = !turning; label(); Globe.move(turning); };
  document.querySelectorAll('[data-version]').forEach((button) => { button.onclick = () => useVersion(button.dataset.version); });
  $('play').onclick = () => {
    if (seen >= run.length) { seen = 0; chosen = -1; blocked.clear(); inspect(); play(true); } else play(!playing);
  };
  $('speed').onclick = () => { fast = !fast; $('speed').setAttribute('aria-pressed', fast); };
  $('finish').onclick = () => { seen = run.length; play(false); $('play').focus(); };
  $('truth').onclick = () => {
    truth = !truth;
    $('truth').setAttribute('aria-pressed', truth);
    $('truth').textContent = truth ? 'Hide the answers' : 'Was it right?';
    document.querySelectorAll('.truth').forEach((item) => { item.hidden = !truth; });
    inspect();
    monitor();
  };
  canvas.onclick = (event) => { const i = cellAt(event); if (i >= 0) choose(i); };
  const move = (step) => () => {
    const alerts = alertsSeen();
    const before = alerts.filter((i) => i < chosen);
    const after = alerts.filter((i) => i > chosen);
    const next = chosen < 0 ? alerts.at(-1) : step < 0 ? before.at(-1) : after[0];
    if (next !== undefined) choose(next);
  };
  $('older').onclick = move(-1);
  $('newer').onclick = move(1);
  $('block').onclick = () => {
    if (!blocked.delete(chosen)) blocked.add(chosen);
    inspect();
    monitor();
  };
  new ResizeObserver(measure).observe(canvas);
  new ResizeObserver(trade).observe($('trade'));
  const area = $('trade-chart');
  const tip = $('trade-tip');
  area.onclick = (event) => setLevel(pointed(event));
  area.onpointermove = (event) => {
    const level = pointed(event);
    const { caught, wrong } = rates(report, report.trade_off.find((at) => at.percent === level));
    tip.hidden = false;
    tip.textContent = `At ${level}%: ${percent(caught)} of attacks caught, ${percent(wrong)} false alarms`;
    tip.style.left = `${Math.min(Math.max(chartX(level), 105), chart.width - 105)}px`;
  };
  area.onpointerleave = () => { tip.hidden = true; };
}

async function start() {
  try {
    const answer = await fetch('data.json');
    if (!answer.ok) throw new Error();
    versions = await answer.json();
  } catch {
    $('message').textContent = 'The results could not be loaded. Check your connection, or that the dashboard is still running, then reload this page.';
    return;
  }
  const ready = Object.keys(versions).filter((name) => versions[name].report?.trade_off);
  if (!ready.length) {
    $('message').textContent = 'No test results yet. Run "python -m airs.train", then reload this page.';
    return;
  }
  $('message').hidden = true;
  document.querySelector('main').hidden = false;
  $('versions').hidden = ready.length < 2;
  Globe.start(!calm);
  connect();
  Game.start();
  view = 'game';
  useVersion(ready[0]); // version 1 is the default everywhere
}
start();
