// The same timestamp drives the four plots, carrier, three rollers and wind vector.
(function (root) {
  'use strict';
  function create(data) {
    const speed = 5, holdSeconds = 2;
    const angles = new WeakMap();
    const traces = data.random;
    let index = 0, elapsed = 0, cycle = 0;
    const duration = (traces[0].net_J.length - 1) * data.step;
    const interval = duration / speed + holdSeconds;
    function advance(seconds) {
      elapsed += seconds;
      if (elapsed >= interval) {
        cycle += Math.floor(elapsed / interval);
        index = cycle % traces.length;
        elapsed %= interval;
      }
    }
    function sample() {
      const trace = traces[index];
      // The logs give cylinder speed relative to the carrier, not a second absolute angle.
      if (!angles.has(trace)) {
        angles.set(trace, [1, 2, 3].map(n => {
          const rates = trace['c' + n + '_relative_rad_s'];
          const angle = new Float64Array(rates.length);
          for (let i = 1; i < rates.length; i++)
            angle[i] = angle[i - 1] + (rates[i - 1] + rates[i]) * data.step / 2;
          return angle;
        }));
      }
      const time = Math.min(duration, elapsed * speed);
      const position = Math.min(trace.net_J.length - 1, time / data.step);
      const i = Math.floor(position);
      const lerp = values => values[i] + ((values[i+1] ?? values[i]) - values[i]) * (position - i);
      const x = lerp(trace.wind_x_mps), z = lerp(trace.wind_z_mps);
      return {cycle, index, count:traces.length, trace, time, duration, speed, position, lerp,
        phase:lerp(trace.main_angle_rad), cylinders:angles.get(trace).map(lerp),
        x, z, wind:Math.hypot(x, z)};
    }
    return {advance, sample};
  }
  if (typeof module === 'object') module.exports = {create};
  else root.MagSpinClock = {create};
})(globalThis);
