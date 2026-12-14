(function () {
  'use strict';

  let initialized = false;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initialize);
  else initialize();

  function initialize() {
    document.removeEventListener('DOMContentLoaded', initialize);
    if (initialized) return;
    initialized = true;
    const root = document.getElementById('simulations');
    if (!root) return;
    const slider = root.querySelector('#simulation-time');
    const editor = root.querySelector('#simulation-time-entry');
    const note = root.querySelector('#simulation-time-note');
    const output = root.querySelector('#simulation-time-output');
    const status = root.querySelector('#simulation-time-status');
    const entries = Array.from(root.querySelectorAll('canvas.simulation-chart')).map(canvas => {
      const frame = canvas.closest('.simulation-frame');
      const card = canvas.closest('.simulation-card') || (frame && frame.parentElement);
      return { canvas, frame, error: card && card.querySelector('.simulation-chart-error'), baseName: canvas.getAttribute('aria-label') };
    });
    const colors = ['#226eac', '#cc561f', '#21835d'];
    let data, ranges, desired = 0, failed = false;
    root.setAttribute('aria-busy', 'false');

    function fail() {
      failed = true;
      if (slider) {
        slider.disabled = true;
        slider.value = '0';
        slider.setAttribute('aria-valuetext', '0 seconds');
        slider.style.setProperty('--time-progress', '0%');
      }
      if (editor) editor.disabled = true;
      if (output) output.value = '0 s';
      if (status) status.textContent = 'The simulation timeline is unavailable. Showing the original starting charts.';
      root.setAttribute('aria-busy', 'false');
      for (const entry of entries) {
        delete entry.canvas.dataset.ready;
        delete entry.canvas.dataset.time;
        if (entry.frame) delete entry.frame.dataset.ready;
        if (entry.error) {
          entry.error.textContent = 'This chart could not be drawn from the simulation data. The original starting chart is shown instead.';
          entry.error.hidden = false;
        }
      }
    }

    function niceRange(bounds) {
      const low = Math.min(0, bounds.min), high = Math.max(0, bounds.max);
      const span = high - low || 1;
      const power = Math.pow(10, Math.floor(Math.log10(span / 6)));
      const step = [1, 2, 2.5, 5, 10].find(value => value * power >= span / 6) * power;
      const min = Math.floor((low - span * 0.02) / step) * step;
      const max = Math.ceil((high + span * 0.02) / step) * step;
      return { min, max, step, count: Math.round((max - min) / step) };
    }

    function validate() {
      if (!data || data.version !== 1 || data.timeUnit !== 's' || !Array.isArray(data.time) || data.time.length !== 2001) throw new Error('Invalid simulation time.');
      data.time.forEach((value, index) => {
        if (!Number.isFinite(value) || Math.abs(value - index * 0.05) > 1e-8 || (index > 0 && value <= data.time[index - 1])) throw new Error('Invalid simulation time.');
      });
      const bounds = { energy: { min: Infinity, max: -Infinity }, torque: { min: Infinity, max: -Infinity } };
      for (const name of ['fixed', 'random']) {
        const scenario = data.scenarios && data.scenarios[name];
        if (!scenario || !scenario.energy || !Array.isArray(scenario.torques) || scenario.torques.length !== 3) throw new Error('Missing simulation series.');
        for (const [kind, series] of [['energy', [scenario.energy.baseline, scenario.energy.magnus]], ['torque', scenario.torques]]) {
          for (const values of series) {
            if (!Array.isArray(values) || values.length !== data.time.length) throw new Error('Invalid simulation series length.');
            for (const value of values) {
              if (!Number.isFinite(value)) throw new Error('Invalid simulation value.');
              bounds[kind].min = Math.min(bounds[kind].min, value);
              bounds[kind].max = Math.max(bounds[kind].max, value);
            }
          }
        }
      }
      ranges = { energy: niceRange(bounds.energy), torque: niceRange(bounds.torque) };
    }

    // Keep coordinates in CSS pixels. Only change the backing stores on a
    // resize, never during scrubbing, and measure all eight before writing.
    function sizeCharts() {
      const density = Math.max(2, Math.min(3, window.devicePixelRatio || 1));
      const boxes = entries.map(entry => entry.canvas.getBoundingClientRect());
      let changed = false;
      entries.forEach((entry, i) => {
        const width = boxes[i].width || 286, height = boxes[i].height || 208;
        if (entry.width === width && entry.height === height && entry.density === density) return;
        changed = true;
        const { canvas, context } = entry;
        canvas.width = Math.round(width * density);
        canvas.height = Math.round(height * density);
        context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);
        const text = Math.max(10, Math.min(12, 8 + width / 100));
        const stacked = width < 279;
        entry.plot = {
          left: Math.ceil(3.55 * text), right: width - Math.ceil(1.7 * text),
          top: Math.round(5 * text) + (stacked ? 16 : 0), bottom: height - Math.round(3.8 * text),
          step: width < 236 ? 25 : width < 380 ? 20 : 10,
          pad: width < 300 ? 11 : 14, text, stacked
        };
        Object.assign(entry, { width, height, density });
      });
      return changed;
    }

    function drawHeader(entry) {
      const { context, width, plot } = entry;
      const { text, pad, stacked } = plot;
      const space = width - 2 * pad;
      context.textAlign = 'left';
      context.textBaseline = 'middle';
      context.fillStyle = '#1b3934';
      context.font = '600 ' + (text + 1) + 'px Inter, Arial, sans-serif';
      context.fillText(entry.energy ? 'Cumulative net electrical energy (J)' : 'Motor torque (N·m)',
        pad, text * 1.58, space);

      // Place the legend above the grid, clear of all peaks and the time guide.
      const compact = !stacked && width < 330;
      const swatch = compact ? 9 : 12, gap = compact ? 4 : 5;
      const legendSize = compact ? Math.min(text, 10 + (width - 279) / 40) : text;
      context.font = '500 ' + legendSize + 'px Inter, Arial, sans-serif';
      let left = pad;
      entry.lines.forEach((line, i) => {
        const mid = Math.round(text * 3.38 + (stacked ? i * 15 : 0));
        context.fillStyle = line.color;
        context.fillRect(left, mid - 1.5, swatch, 3);
        context.fillStyle = '#425c56';
        context.fillText(line.label, left + swatch + gap, mid, width - pad - left - swatch - gap);
        if (!stacked && i + 1 < entry.lines.length) {
          left += swatch + gap + context.measureText(line.label).width + (compact ? 8 : 12);
        }
      });
    }

    function draw(entry, index) {
      const { context, range, plot, width, height } = entry;
      const x = time => plot.left + time / 100 * (plot.right - plot.left);
      const y = value => plot.bottom - (value - range.min) / (range.max - range.min) * (plot.bottom - plot.top);
      context.fillStyle = '#fff';
      context.fillRect(0, 0, width, height);
      drawHeader(entry);
      context.font = '450 ' + plot.text + 'px Inter, Arial, sans-serif';
      context.textAlign = 'center';
      context.lineWidth = .8;
      context.strokeStyle = '#e5eeeb';
      context.fillStyle = '#506862';
      context.lineCap = 'butt';
      for (let time = 0; time <= 100; time += plot.step) {
        context.beginPath();
        context.moveTo(x(time), plot.top);
        context.lineTo(x(time), plot.bottom);
        context.stroke();
        context.fillText(String(time), x(time), plot.bottom + plot.text * 1.2);
      }
      context.font = '520 ' + plot.text + 'px Inter, Arial, sans-serif';
      context.fillStyle = '#344f48';
      context.fillText('Time (s)', (plot.left + plot.right) / 2, height - plot.text * 1.05);
      context.font = '450 ' + plot.text + 'px Inter, Arial, sans-serif';
      context.textAlign = 'right';
      for (let tick = 0; tick <= range.count; tick++) {
        const value = range.min + tick * range.step;
        const zero = Math.abs(value) < range.step * 1e-8;
        context.strokeStyle = zero ? '#acc4bd' : '#dfe9e6';
        context.lineWidth = zero ? 1.1 : .8;
        context.fillStyle = zero ? '#243f39' : '#506862';
        context.beginPath();
        context.moveTo(plot.left, y(value));
        context.lineTo(plot.right, y(value));
        context.stroke();
        const label = zero ? '0' : String(Number(value.toPrecision(10)));
        context.fillText(label, plot.left - 7, y(value));
      }

      const cursor = x(data.time[index]);
      context.save();
      context.strokeStyle = 'rgba(6, 122, 103, .65)';
      context.lineWidth = 1.1;
      context.setLineDash([3.5, 2.5]);
      context.beginPath();
      context.moveTo(cursor, plot.top);
      context.lineTo(cursor, plot.bottom);
      context.stroke();
      context.restore();

      // Round joins prevent spikes between dense samples without smoothing,
      // resampling or dropping any of the team's original values.
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.lineWidth = entry.energy ? 1.85 : 1.55;
      for (const line of entry.lines) {
        context.strokeStyle = line.color;
        context.beginPath();
        context.moveTo(x(data.time[0]), y(line.values[0]));
        for (let sample = 1; sample <= index; sample++) context.lineTo(x(data.time[sample]), y(line.values[sample]));
        context.stroke();
      }

      // Keep both colors at energy crossings without moving either sample.
      const ends = entry.lines.map(line => y(line.values[index]));
      const overlap = entry.energy ? Math.max(0, 1 - Math.abs(ends[0] - ends[1]) / 5) : 0;
      entry.lines.forEach((line, position) => {
        const radius = 3.25 + (position === 0 ? 1.5 : -1.35) * overlap;
        context.fillStyle = line.color;
        context.beginPath();
        context.arc(cursor, ends[position], radius, 0, Math.PI * 2);
        // Tint the outside of the same marker path; keep its white keyline.
        context.strokeStyle = line.color + '2b';
        context.lineWidth = 8;
        context.stroke();
        context.strokeStyle = '#fff';
        context.lineWidth = 2.5;
        context.stroke();
        context.fill();
      });
    }

    function drawBatch() {
      if (failed) return;
      try {
        for (const entry of entries) {
          if (entry.context.isContextLost && entry.context.isContextLost()) throw new Error('Canvas unavailable.');
        }
        // All displayed surfaces are painted in one synchronous batch, with no media or network waits.
        for (const entry of entries) draw(entry, desired);
        const time = Number(data.time[desired].toFixed(2));
        for (const entry of entries) {
          entry.canvas.dataset.ready = 'true';
          entry.canvas.dataset.time = String(time);
          entry.canvas.setAttribute('aria-label', entry.baseName + ' at ' + time + ' seconds');
          if (entry.frame) entry.frame.dataset.ready = 'true';
        }
      } catch (_) { fail(); }
    }

    function displayTime(value = Number(slider.value)) {
      if (failed) return;
      desired = Number.isFinite(value) ? Math.round(Math.max(0, Math.min(100, value)) * 20) : desired;
      const label = String(Number(data.time[desired].toFixed(2)));
      slider.value = label;
      if (editor) editor.value = label;
      output.value = label + ' s';
      output.textContent = label + ' s';
      slider.setAttribute('aria-valuetext', label + ' seconds');
      slider.style.setProperty('--time-progress', label + '%');
      drawBatch();
    }

    function enableEditor() {
      const defaultNote = note.textContent;
      const hint = '0–100 s. Rounds to the nearest 0.05 s.';
      const parseTime = () => {
        const text = editor.value.trim().replace(',', '.');
        if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null;
        const value = Number(text);
        return value <= 100 ? value : null;
      };
      editor.disabled = false;
      editor.addEventListener('focus', () => {
        editor.select();
        note.textContent = hint;
      });
      editor.addEventListener('input', () => {
        if (editor.getAttribute('aria-invalid')) {
          editor.removeAttribute('aria-invalid');
          note.textContent = hint;
        }
      });
      editor.addEventListener('keydown', event => {
        if (event.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
        event.preventDefault();
        if (event.key === 'Escape') editor.value = slider.value;
        else if (parseTime() === null) {
          editor.setAttribute('aria-invalid', 'true');
          note.textContent = 'Enter a number from 0 to 100 seconds.';
          editor.select();
          return;
        }
        editor.blur();
      });
      // Commit only once on Enter, Tab or click-away. Do not plot partial input.
      editor.addEventListener('blur', () => {
        editor.removeAttribute('aria-invalid');
        note.textContent = defaultNote;
        const value = parseTime();
        if (value === null || value === Number(slider.value)) editor.value = slider.value;
        else displayTime(value);
      });
    }

    try {
      if (!slider || !output || !status) throw new Error('Missing timeline controls.');
      const script = root.querySelector('#simulation-data');
      if (!script || script.type !== 'application/json') throw new Error('Missing simulation data.');
      data = JSON.parse(script.textContent);
      validate();
      const seen = new Set();
      if (entries.length !== 8) throw new Error('Eight charts are required.');
      for (const entry of entries) {
        const name = entry.canvas.dataset.scenario, series = entry.canvas.dataset.series;
        const key = name + '/' + series;
        if (!['fixed', 'random'].includes(name) || !/^(energy|motor-[123])$/.test(series) || seen.has(key)) throw new Error('Invalid chart selection.');
        seen.add(key);
        const scenario = data.scenarios[name];
        entry.energy = series === 'energy';
        const motor = entry.energy ? 0 : Number(series.slice(-1)) - 1;
        entry.lines = entry.energy ? [
          { values: scenario.energy.baseline, color: colors[0], label: 'Without Magnus effect' },
          { values: scenario.energy.magnus, color: colors[1], label: 'With Magnus effect (RL)' }
        ] : [{ values: scenario.torques[motor], color: colors[motor], label: 'Cylinder ' + (motor + 1) + ' (RL)' }];
        entry.range = ranges[entry.energy ? 'energy' : 'torque'];
        entry.baseName = entry.baseName || name + ' wind direction: ' + (entry.energy ? 'net energy comparison' : 'motor ' + (motor + 1) + ' torque');
        entry.context = entry.canvas.getContext('2d', { alpha: false });
        if (!entry.context) throw new Error('Canvas unavailable.');
        if (entry.error) { entry.error.hidden = true; entry.error.textContent = ''; }
      }
      slider.min = '0'; slider.max = '100'; slider.step = '0.05';
      slider.disabled = false;
      sizeCharts();
      displayTime();
      if (failed) return;
      if (editor && note) enableEditor();
      status.textContent = 'All eight charts are synchronized. Time is shown in seconds.';
      slider.addEventListener('input', () => displayTime());
      // Resize only repaints the selected sample, leaving typed drafts intact.
      const resize = () => {
        if (!failed && sizeCharts()) drawBatch();
      };
      window.addEventListener('resize', resize);
      if (window.ResizeObserver) {
        const observer = new window.ResizeObserver(resize);
        entries.forEach(entry => observer.observe(entry.canvas));
      }
      if (document.fonts) document.fonts.addEventListener('loadingdone', drawBatch);
      // BFCache restores the same listeners; repaint any restored range value without destroying them.
      window.addEventListener('pageshow', () => {
        if (failed) return;
        sizeCharts();
        displayTime();
      });
    } catch (_) { fail(); }
  }
})();
