'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.resolve(__dirname, '../docs/assets/js/simulation-timeline.js'), 'utf8');
const html = fs.readFileSync(path.resolve(__dirname, '../docs/index.html'), 'utf8');
const dataTag = html.match(/<script\b[^>]*\bid="simulation-data"[^>]*>([\s\S]*?)<\/script>/);
assert.ok(dataTag, 'The production HTML must embed the real simulation data.');
const rawData = dataTag[1], production = JSON.parse(rawData);
const canvasTags = [...html.matchAll(/<canvas\b[^>]*\bclass="simulation-chart"[^>]*>/g)].map(match => match[0]);
const attribute = (tag, name) => tag.match(new RegExp('\\b' + name + '="([^"]*)"'))?.[1];
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8, `${actual} differs from ${expected}`);
const palette = ['#226eac', '#cc561f', '#21835d'];
const fontSize = font => Number(font.match(/([\d.]+)px/)?.[1]);

class Events {
  constructor() { this.listeners = new Map(); }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type).add(fn);
  }
  removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
  fire(type, values = {}) {
    const event = { type, target: this, currentTarget: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, ...values };
    for (const fn of [...(this.listeners.get(type) || [])]) fn.call(this, event);
    return event;
  }
  get listenerCount() { return [...this.listeners.values()].reduce((sum, list) => sum + list.size, 0); }
}

class Element extends Events {
  constructor(tag, id = '') {
    super();
    this.tagName = tag.toUpperCase(); this.id = id;
    this.dataset = {}; this.attributes = new Map(); this.children = [];
    this.parentElement = null; this.hidden = false;
    this.value = ''; this.disabled = false; this.textContent = '';
    this.style = { setProperty(key, value) { this[key] = value; } };
  }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  focus() {
    if (this.disabled || this.ownerDocument.activeElement === this) return;
    this.ownerDocument.activeElement?.blur();
    this.ownerDocument.activeElement = this;
    this.fire('focus');
  }
  select() { this.selectionStart = 0; this.selectionEnd = this.value.length; }
  blur() {
    if (this.ownerDocument.activeElement !== this) return;
    this.ownerDocument.activeElement = null;
    this.fire('blur');
  }
  appendChild(child) { this.children.push(child); child.parentElement = this; return child; }
  querySelector() { return null; }
  closest(selector) { return this.parentElement?.selector === selector ? this.parentElement : this.parentElement?.closest(selector) || null; }
}

function timeline(options = {}) {
  const trace = { lookups: [], rootLookups: [], parses: 0, serial: 0, painted: [] };
  const document = new Events(), window = new Events();
  const size = { width: options.width ?? 400, height: options.height ?? 240 };
  window.devicePixelRatio = options.dpr ?? 2;
  const root = new Element('section', 'simulations');
  const slider = new Element('input', 'simulation-time');
  const entry = new Element('input', 'simulation-time-entry');
  slider.ownerDocument = entry.ownerDocument = document;
  entry.disabled = true;
  const note = new Element('p', 'simulation-time-note');
  const output = new Element('output', 'simulation-time-output');
  const status = new Element('p', 'simulation-time-status');
  const script = new Element('script', 'simulation-data');
  const data = options.mutate ? structuredClone(production) : null;
  if (options.mutate) options.mutate(data);
  script.type = 'application/json';
  script.textContent = options.raw ?? (data ? JSON.stringify(data) : rawData);
  slider.value = String(options.value ?? 0);
  const ids = Object.fromEntries([slider, entry, note, output, status, script].map(element => [element.id, element]));
  root.querySelector = selector => { trace.rootLookups.push(selector); return options.missing === selector ? null : ids[selector.slice(1)] || null; };
  const canvases = [], frames = [], errors = [], fallbacks = [];

  for (const tag of canvasTags.slice(0, options.count ?? 8)) {
    const card = new Element('figure'); card.selector = '.simulation-card';
    const frame = new Element('div'); frame.selector = '.simulation-frame';
    const canvas = new Element('canvas');
    canvas.width = Number(attribute(tag, 'width')); canvas.height = Number(attribute(tag, 'height'));
    canvas.getBoundingClientRect = () => ({ ...size });
    canvas.dataset.scenario = attribute(tag, 'data-scenario'); canvas.dataset.series = attribute(tag, 'data-series');
    canvas.setAttribute('aria-label', attribute(tag, 'aria-label'));
    const fallback = new Element('img'), error = new Element('p'); error.hidden = true;
    card.querySelector = selector => selector === '.simulation-chart-error' ? error : null;
    root.appendChild(card); card.appendChild(frame); frame.appendChild(fallback); frame.appendChild(canvas); card.appendChild(error);
    const context = {
      paths: [], labels: [], dots: [], boxes: [], stack: [], currentPath: [], dash: [], frames: 0,
      matrix: [1, 0, 0, 1, 0, 0],
      setTransform(...matrix) { this.matrix = matrix; },
      measureText(text) { return { width: String(text).length * fontSize(this.font) * .53 }; },
      isContextLost: () => Boolean(canvas.contextLost),
      fillRect(x, y, width, height) {
        if (canvas.failDraw) throw new Error('Canvas failed.');
        if (x === 0 && y === 0 && Math.round(width * this.matrix[0]) === canvas.width &&
            Math.round(height * this.matrix[3]) === canvas.height) {
          this.paths = []; this.labels = []; this.dots = []; this.boxes = []; this.frames++;
          trace.painted.push({ canvas: canvases.indexOf(canvas), serial: trace.serial });
        }
      },
      strokeRect(...box) { this.boxes.push(box); },
      beginPath() { this.currentPath = []; },
      moveTo(x, y) { this.currentPath.push([x, y]); },
      lineTo(x, y) { this.currentPath.push([x, y]); },
      setLineDash(dash) { this.dash = [...dash]; },
      stroke() { this.paths.push({ color: this.strokeStyle, width: this.lineWidth, join: this.lineJoin, dash: this.dash, points: this.currentPath.slice() }); },
      arc(x, y, radius) { this.dots.push({ x, y, radius, color: this.fillStyle }); },
      fill() {},
      fillText(text, x, y) { this.labels.push({ text: String(text), x, y, font: this.font, align: this.textAlign }); },
      save() {
        this.stack.push({ font: this.font, textAlign: this.textAlign, fillStyle: this.fillStyle, strokeStyle: this.strokeStyle,
          lineWidth: this.lineWidth, lineCap: this.lineCap, lineJoin: this.lineJoin, globalAlpha: this.globalAlpha,
          dash: this.dash, matrix: this.matrix });
      },
      restore() { Object.assign(this, this.stack.pop()); },
      translate() {}, rotate() {}
    };
    canvas.context = context;
    canvas.getContext = (type, settings) => {
      assert.equal(type, '2d'); assert.equal(settings.alpha, false);
      return options.noCanvas && canvases[0] === canvas ? null : context;
    };
    canvases.push(canvas); frames.push(frame); errors.push(error); fallbacks.push(fallback);
  }
  if (options.duplicate) canvases[7].dataset = { ...canvases[0].dataset };
  if (options.invalidSeries) canvases[0].dataset.series = 'invented';
  root.querySelectorAll = selector => { assert.equal(selector, 'canvas.simulation-chart'); return canvases; };
  document.readyState = options.domLoading ? 'loading' : 'complete';
  document.getElementById = id => {
    trace.lookups.push(id); assert.equal(id, 'simulations', 'Do not access any 3D viewer DOM.');
    return options.noRoot ? null : root;
  };
  const forbidden = () => { throw new Error('No media, network, observers, timers, or animation waits are permitted.'); };
  document.createElement = forbidden;
  window.fetch = forbidden; window.IntersectionObserver = forbidden;
  window.setTimeout = forbidden; window.requestAnimationFrame = forbidden;
  const sandbox = { window, document, fetch: forbidden, IntersectionObserver: forbidden, console,
    JSON: { parse(text) { trace.parses++; return JSON.parse(text); } } };
  vm.runInContext(source, vm.createContext(sandbox), { filename: 'simulation-timeline.js' });
  return {
    trace, root, slider, entry, output, status, document, window, canvases, frames, errors, fallbacks,
    input(value) { trace.serial++; slider.value = String(value); slider.fire('input'); },
    resize(width, height, dpr) {
      trace.serial++;
      Object.assign(size, { width, height });
      window.devicePixelRatio = dpr;
      window.fire('resize');
    },
    edit(value) { entry.focus(); entry.value = value; entry.fire('input'); },
    press(key) { return entry.fire('keydown', { key }); },
    assertFallbacks() { frames.forEach((frame, index) => assert.ok(frame.children.includes(fallbacks[index]))); }
  };
}

function assertReady(h, time) {
  assert.equal(h.slider.disabled, false);
  assert.equal(h.entry.disabled, false);
  assert.equal(h.entry.value, String(time));
  assert.notEqual(h.entry.getAttribute('aria-invalid'), 'true');
  assert.equal(h.slider.value, String(time)); assert.equal(h.output.value, time + ' s');
  assert.equal(h.output.textContent, time + ' s');
  assert.equal(h.slider.getAttribute('aria-valuetext'), time + ' seconds');
  assert.equal(h.slider.style['--time-progress'], time + '%');
  assert.equal(h.root.getAttribute('aria-busy'), 'false');
  h.canvases.forEach((canvas, index) => {
    assert.equal(canvas.dataset.time, String(time)); assert.equal(canvas.dataset.ready, 'true');
    assert.equal(h.frames[index].dataset.ready, 'true');
    assert.match(canvas.getAttribute('aria-label'), new RegExp(' at ' + time + ' seconds$'));
    assert.equal((canvas.getAttribute('aria-label').match(/ at /g) || []).length, 1);
    assert.equal(h.errors[index].hidden, true);
  });
  h.assertFallbacks();
}

function verifyResolution(canvas, density) {
  const { width, height } = canvas.getBoundingClientRect();
  assert.equal(canvas.width, Math.round(width * density));
  assert.equal(canvas.height, Math.round(height * density));
  const [sx, skewY, skewX, sy, dx, dy] = canvas.context.matrix;
  close(sx * width, canvas.width);
  close(sy * height, canvas.height);
  assert.deepEqual([skewY, skewX, dx, dy], [0, 0, 0, 0]);
}

const curves = canvas => canvas.context.paths.filter(line => palette.includes(line.color) && line.points.length);

function verifyCoordinates(canvas, index) {
  const context = canvas.context;
  const { width, height } = canvas.getBoundingClientRect();
  // Recover each rendered scale from its labels, independently of the chart's layout function.
  const ticks = align => context.labels.filter(label => label.align === align)
    .map(label => ({ ...label, value: Number(label.text.replace('−', '-')) }))
    .filter(tick => Number.isFinite(tick.value)).sort((a, b) => a.value - b.value);
  const xTicks = ticks('center'), yTicks = ticks('right');
  assert.ok(xTicks.length >= 3 && yTicks.length >= 3, 'Both axes must remain labelled on narrow cards.');
  assert.equal(xTicks[0].value, 0); assert.equal(xTicks.at(-1).value, 100);
  const left = xTicks[0].x, right = xTicks.at(-1).x;
  const low = yTicks[0], high = yTicks.at(-1);
  assert.ok(0 < left && left < right && right < width);
  assert.ok(0 < high.y && high.y < low.y && low.y < height);
  assert.ok(low.value < 0 && high.value > 0);
  const xAt = time => left + time / 100 * (right - left);
  const yAt = value => low.y - (value - low.value) / (high.value - low.value) * (low.y - high.y);
  xTicks.forEach(tick => close(tick.x, xAt(tick.value)));
  yTicks.forEach(tick => close(tick.y, yAt(tick.value)));
  const values = production.scenarios[canvas.dataset.scenario];
  const lines = canvas.dataset.series === 'energy' ? [values.energy.baseline, values.energy.magnus] : [values.torques[Number(canvas.dataset.series.slice(-1)) - 1]];
  const paths = curves(canvas);
  assert.equal(paths.length, lines.length);
  const guides = context.paths.filter(path => path.dash.length && path.points.length === 2 && path.points[0][0] === path.points[1][0]);
  assert.equal(guides.length, 1, 'Each plot has one time indicator distinct from the grid.');
  close(guides[0].points[0][0], xAt(production.time[index]));
  close(guides[0].points[0][1], high.y);
  close(guides[0].points[1][1], low.y);
  assert.equal(context.dots.length, lines.length);
  lines.forEach((series, line) => {
    assert.deepEqual(paths[line].dash, [], 'The cursor style must not affect the curves.');
    assert.equal(paths[line].join, 'round');
    assert.ok(paths[line].width >= 1, 'Curves must remain at least one CSS pixel wide.');
    assert.equal(paths[line].points.length, index + 1);
    for (let sample = 0; sample <= index; sample++) {
      const [x, y] = paths[line].points[sample];
      close(x, xAt(production.time[sample]));
      close(y, yAt(series[sample]));
    }
    close(context.dots[line].x, paths[line].points[index][0]);
    close(context.dots[line].y, paths[line].points[index][1]);
    assert.equal(context.dots[line].color, paths[line].color);
    assert.ok(context.paths.some(stroke => stroke.color === paths[line].color + '2b' && stroke.width > 2.5),
      'The current sample has a translucent outer ring matching its series.');
    assert.ok(context.dots[line].radius >= 1.75, 'Highlight the current sample, including the initial torque, in CSS pixels.');
  });
}

function assertFailed(h) {
  assert.equal(h.entry.disabled, true);
  assert.equal(h.slider.disabled, true); assert.equal(h.root.getAttribute('aria-busy'), 'false');
  assert.match(h.status.textContent, /unavailable.*original starting charts/i);
  assert.ok(h.errors.every(error => !error.hidden && /simulation data/i.test(error.textContent)));
  assert.ok(h.frames.every(frame => frame.dataset.ready === undefined));
  assert.ok(h.canvases.every(canvas => canvas.dataset.ready === undefined && canvas.dataset.time === undefined));
  h.assertFallbacks();
}

test('production HTML has one enabled seconds range, eight real chart mappings and inline original samples', () => {
  const ranges = [...html.matchAll(/<input\b[^>]*\btype="range"[^>]*>/g)].filter(match => /id="simulation-time"/.test(match[0]));
  assert.equal(ranges.length, 1);
  for (const [name, value] of Object.entries({ min: '0', max: '100', step: '0.05', value: '0' })) assert.equal(attribute(ranges[0][0], name), value);
  assert.doesNotMatch(ranges[0][0], /\bdisabled\b/);
  const editors = html.match(/<input\b[^>]*\bid="simulation-time-entry"[^>]*>/g) || [];
  assert.equal(editors.length, 1);
  assert.equal(attribute(editors[0], 'type'), 'text');
  assert.equal(attribute(editors[0], 'inputmode'), 'decimal');
  assert.match(editors[0], /\bdisabled\b/);
  assert.equal(canvasTags.length, 8); assert.equal(production.version, 1); assert.equal(production.timeUnit, 's');
  assert.equal(production.time.length, 2001); assert.equal(production.time[0], 0); assert.equal(production.time.at(-1), 100);
  production.time.forEach((time, index) => close(time, index * 0.05));
  for (const scenario of Object.values(production.scenarios)) {
    assert.equal(scenario.energy.baseline[0], 0); assert.equal(scenario.energy.magnus[0], 0);
    scenario.torques.forEach((values, index) => close(values[0], [-0.28030670346321374, 0.17008576379042445, 0.09027239766539312][index]));
  }
});

test('initialization draws all eight original t=0 charts synchronously without any gated loading', () => {
  const h = timeline(); assertReady(h, 0);
  assert.equal(h.trace.parses, 1); assert.equal(h.slider.min, '0'); assert.equal(h.slider.max, '100'); assert.equal(h.slider.step, '0.05');
  assert.equal(h.trace.painted.length, 8); assert.equal(new Set(h.trace.painted.map(record => record.serial)).size, 1);
  h.canvases.forEach(canvas => { verifyResolution(canvas, 2); verifyCoordinates(canvas, 0); });
  assert.doesNotMatch(source, /fetch\s*\(|createElement|IntersectionObserver|requestAnimationFrame|setTimeout|seek|\.play\s*\(/);
});

test('resizing cards or changing pixel density redraws all eight at the exact selected sample', () => {
  const h = timeline();
  h.input(67.35);
  for (const [width, height, dpr, density] of [[198, 212, 1, 2], [198, 212, 3, 3], [286, 208, 4, 3], [400, 240, 2.5, 2.5]]) {
    const before = h.trace.painted.length;
    h.resize(width, height, dpr);
    assertReady(h, 67.35);
    assert.deepEqual(h.trace.painted.slice(before).map(record => record.canvas), [0, 1, 2, 3, 4, 5, 6, 7]);
    for (const canvas of h.canvases) {
      verifyResolution(canvas, density);
      verifyCoordinates(canvas, 1347);
      const labels = canvas.context.labels;
      assert.ok(labels.every(label => fontSize(label.font) >= 10), 'Text stays readable in CSS pixels, independently of DPR.');
      const ticks = labels.filter(label => label.align === 'center' && /^\d+$/.test(label.text)).sort((a, b) => a.x - b.x);
      for (let i = 1; i < ticks.length; i++) assert.ok(ticks[i].x - ticks[i - 1].x >= 22, 'Time labels must not crowd one another.');
    }
  }
  h.input(0.05); assertReady(h, 0.05);
  h.canvases.forEach(canvas => verifyCoordinates(canvas, 1));
  assert.equal(h.trace.parses, 1); assert.equal(h.slider.listenerCount, 1);
});

test('a viewport resize while typing preserves both the uncommitted draft and the previously drawn sample', () => {
  const h = timeline({ value: 42.15 });
  h.edit('70.05');
  h.resize(286, 208, 3);
  assert.equal(h.entry.value, '70.05'); assert.equal(h.slider.value, '42.15');
  h.canvases.forEach(canvas => verifyCoordinates(canvas, 843));
  h.press('Enter'); assertReady(h, 70.05);
  h.canvases.forEach(canvas => verifyCoordinates(canvas, 1401));
});

for (const time of [25, 50, 70, 100]) {
  test(`input immediately displays all original samples up to ${time} s in a single synchronous batch`, () => {
    const h = timeline(); h.input(time); assertReady(h, time);
    h.canvases.forEach(canvas => verifyCoordinates(canvas, time * 20));
    assert.deepEqual(h.trace.painted.slice(-8).map(record => record.canvas), [0, 1, 2, 3, 4, 5, 6, 7]);
    assert.ok(h.trace.painted.slice(-8).every(record => record.serial === 1));
    assert.equal(h.trace.parses, 1, 'The inline dataset is parsed and validated only on initialization.');
  });
}

test('reverse drag removes all future samples, including returning to the real nonzero initial torques', () => {
  const h = timeline();
  for (const time of [100, 70, 50, 25, 0]) {
    h.input(time); assertReady(h, time); h.canvases.forEach(canvas => verifyCoordinates(canvas, time * 20));
  }
});

test('rapid inputs are latest-wins immediately even if no animation callbacks can run', () => {
  const h = timeline();
  for (const time of [10, 90, 20, 100, 70, 0, 50]) { h.input(time); assertReady(h, time); }
  h.canvases.forEach(canvas => verifyCoordinates(canvas, 1000));
  assert.equal(h.trace.parses, 1); assert.equal(h.slider.listenerCount, 1);
});

test('0.05-second sample snapping and bounds keep labels and every plotted series synchronized', () => {
  const h = timeline();
  for (const [input, expected] of [[25.026, 25.05], [70.011, 70], [99.999, 100], [-1, 0], [101, 100]]) {
    h.input(input); assertReady(h, expected); h.canvases.forEach(canvas => verifyCoordinates(canvas, Math.round(expected * 20)));
  }
});

test('typed seconds commit on Enter or blur, snapping to the same samples as the slider', () => {
  const h = timeline({ value: 25 });
  for (const [text, action, time] of [
    ['67.35', 'Enter', 67.35], ['8,72', 'blur', 8.7], ['25.026', 'Enter', 25.05],
    ['100', 'blur', 100], ['0', 'Enter', 0]
  ]) {
    const before = h.trace.painted.length;
    h.edit(text);
    assert.equal(h.trace.painted.length, before, 'Do not apply partial numbers.');
    if (action === 'blur') h.entry.blur();
    else h.press('Enter');
    assertReady(h, time);
    assert.equal(h.trace.painted.length, before + 8, 'Commit exactly one synchronized batch.');
    h.canvases.forEach(canvas => verifyCoordinates(canvas, Math.round(time * 20)));
  }
});

test('Escape discards the draft even if the field loses focus afterwards', () => {
  const h = timeline(); h.input(42.15);
  h.edit('70'); h.press('Escape');
  assertReady(h, 42.15);
  h.entry.blur(); assertReady(h, 42.15);
});

test('invalid typed seconds never move the plots; the user can blur or correct the entry', () => {
  const h = timeline({ value: 35.25 });
  for (const text of ['', ' ', '12abc', '-0.01', '100.01', '1.2.3', 'NaN']) {
    h.edit(text); h.press('Enter');
    assert.equal(h.entry.getAttribute('aria-invalid'), 'true');
    assert.equal(h.slider.value, '35.25');
    assert.equal(h.output.textContent, '35.25 s');
    assert.ok(h.canvases.every(canvas => canvas.dataset.time === '35.25'));
    h.entry.blur(); assertReady(h, 35.25);
  }
  h.edit('101'); h.press('Enter');
  h.edit('99.95'); h.press('Enter'); assertReady(h, 99.95);
  h.input(70); assertReady(h, 70);
});

test('a slider moved before initialization is respected rather than forcibly reset', () => {
  const h = timeline({ value: 70 }); assertReady(h, 70);
  h.canvases.forEach(canvas => verifyCoordinates(canvas, 1400));
  const loading = timeline({ domLoading: true });
  loading.slider.value = '50'; assert.equal(loading.trace.parses, 0);
  loading.document.fire('DOMContentLoaded'); assertReady(loading, 50);
  loading.document.fire('DOMContentLoaded'); assert.equal(loading.trace.parses, 1); assert.equal(loading.slider.listenerCount, 1);
});

test('all energy and all torque plots retain shared scales, labels and consistent series colors', () => {
  const h = timeline(); h.input(100);
  const yLabels = canvas => canvas.context.labels.filter(label => label.align === 'right').map(label => label.text);
  for (const kind of ['energy', 'torque']) {
    const group = h.canvases.filter(canvas => (canvas.dataset.series === 'energy') === (kind === 'energy'));
    for (const canvas of group) assert.deepEqual(yLabels(canvas), yLabels(group[0]));
  }
  h.canvases.forEach(canvas => {
    const labels = canvas.context.labels.map(label => label.text);
    assert.ok(labels.includes('Time (s)'));
    if (canvas.dataset.series === 'energy') {
      assert.ok(labels.includes('Without Magnus effect')); assert.ok(labels.includes('With Magnus effect (RL)'));
      assert.ok(labels.includes('Cumulative net electrical energy (J)'));
      assert.deepEqual(curves(canvas).map(line => line.color), palette.slice(0, 2));
    } else {
      assert.ok(labels.includes('Motor torque (N·m)')); assert.ok(labels.includes('Cylinder ' + canvas.dataset.series.slice(-1) + ' (RL)'));
      assert.equal(curves(canvas)[0].color, palette[Number(canvas.dataset.series.slice(-1)) - 1]);
    }
  });
});

test('pagehide and BFCache pageshow preserve interactive charts and restore the current range value', () => {
  const h = timeline(); h.input(70); h.window.fire('pagehide', { persisted: true });
  h.window.fire('pageshow', { persisted: true }); assertReady(h, 70);
  h.slider.value = '25'; h.window.fire('pageshow', { persisted: true }); assertReady(h, 25);
  h.input(100); assertReady(h, 100); h.input(0); assertReady(h, 0);
  assert.equal(h.trace.parses, 1); assert.equal(h.slider.listenerCount, 1);
});

for (const [name, options] of [
  ['invalid JSON', { raw: '{broken' }],
  ['nonfinite number', { raw: rawData.replace('-0.28030670346321374', '1e999') }],
  ['wrong version', { mutate: data => { data.version = 2; } }],
  ['wrong time unit', { mutate: data => { data.timeUnit = '%'; } }],
  ['nonmonotonic time', { mutate: data => { data.time[300] = data.time[299]; } }],
  ['shifted start', { mutate: data => { data.time[0] = 0.05; } }],
  ['missing endpoint', { mutate: data => { data.time[2000] = 99.95; } }],
  ['wrong sample spacing', { mutate: data => { data.time[300] += 0.01; } }],
  ['short timeline', { mutate: data => { data.time.pop(); } }],
  ['missing scenario', { mutate: data => { delete data.scenarios.random; } }],
  ['missing energy series', { mutate: data => { delete data.scenarios.fixed.energy.magnus; } }],
  ['short torque series', { mutate: data => { data.scenarios.random.torques[2].pop(); } }],
  ['null value', { mutate: data => { data.scenarios.fixed.torques[0][100] = null; } }],
  ['numeric string', { mutate: data => { data.scenarios.random.energy.baseline[50] = '0'; } }],
  ['missing JSON element', { missing: '#simulation-data' }],
  ['missing chart', { count: 7 }],
  ['duplicate chart', { duplicate: true }],
  ['invalid series', { invalidSeries: true }],
  ['unavailable canvas', { noCanvas: true }]
]) {
  test(`${name} gives one clear English fallback error instead of leaving pending work`, () => {
    const h = timeline(options); assertFailed(h);
    assert.equal(h.trace.painted.length, 0);
    h.input(50); assertFailed(h);
  });
}

test('canvas failure returns all eight frames to original real-image fallbacks and does not throw', () => {
  for (const mode of ['contextLost', 'failDraw']) {
    const h = timeline(); h.input(25); h.canvases[4][mode] = true;
    assert.doesNotThrow(() => h.input(70)); assertFailed(h);
    h.window.fire('pageshow'); assertFailed(h);
  }
});

test('absent section is a quiet no-op and missing timeline controls report failure safely', () => {
  const absent = timeline({ noRoot: true });
  assert.equal(absent.trace.parses, 0); assert.equal(absent.trace.painted.length, 0);
  assert.equal(absent.document.listenerCount, 0); assert.equal(absent.window.listenerCount, 0);
  for (const missing of ['#simulation-time', '#simulation-time-output', '#simulation-time-status']) {
    assert.doesNotThrow(() => timeline({ missing }));
  }
});

test('the shared slider never accesses the separate 3D controller or creates controls and media', () => {
  const h = timeline(); h.input(70); h.input(0);
  assert.deepEqual(h.trace.lookups, ['simulations']);
  const allowed = ['#simulation-time', '#simulation-time-entry', '#simulation-time-note', '#simulation-time-output', '#simulation-time-status', '#simulation-data'];
  assert.ok(h.trace.rootLookups.every(selector => allowed.includes(selector)));
  assert.doesNotMatch(source, /MagSpinDynamics|MagnusThree|wind-speed|time-series|model-viewer|<video/);
  assert.equal(h.root.children.length, 8); assert.equal(h.slider.listenerCount, 1);
});
