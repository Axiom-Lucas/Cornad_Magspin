(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const root = $('simulations');
  if (!root) return;
  const lab = window.MagSpinLab?.connect();
  const data = lab ? lab.data : window.MagSpinData;
  const clock = data?.random?.length && window.MagSpinClock?.create(data);
  if (!clock) {
    $('run-error').hidden = false;
    $('run-error').textContent = 'Simulation data unavailable. Reload to try again.';
    return;
  }
  const replay = window.MagSpinReplay = {frame:clock.sample()};
  // Scale chart labels and readouts together. Paths stay in the original
  // coordinates so the recorded samples and the model's motion are untouched.
  const displayScale = 15;
  const colors = ['#067967','#2867aa','#c55828','#7851ac'];
  const plots = ['energy','t1','t2','t3'].map((name,i) => {
    const canvas = $('plot-'+name);
    return {canvas, ctx:canvas.getContext('2d'), value:$(name+'-value'), index:i};
  });
  const reference = '#ae612a';
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let running = !reduced.matches, visible = !('IntersectionObserver' in window);
  let last = null, request = 0;

  // Cache only the axes. The path grows with the replay and never extends
  // beyond the current sample, including on resize and seed changes.
  function prepare(plot, frame) {
    const {canvas, ctx, index} = plot;
    const {trace} = frame;
    const {width:w, height:h} = canvas.getBoundingClientRect();
    if (!w || !h) {plot.background = null; return;}
    const density = Math.max(1.5, Math.min(3, devicePixelRatio || 1));
    canvas.width = Math.round(w*density);
    canvas.height = Math.round(h*density);
    const sx = canvas.width/w, sy = canvas.height/h;
    ctx.setTransform(sx,0,0,sy,0,0);
    const background = document.createElement('canvas');
    background.width = canvas.width;
    background.height = canvas.height;
    const g = background.getContext('2d');
    g.setTransform(sx,0,0,sy,0,0);
    const small = w < 200;
    const left = small ? 29 : 33, right = w - (small ? 15 : 19);
    const top = 10, bottom = h-21;
    const peak = index ? 0 : Math.max(...trace.net_J,...trace.reference);
    const interval = lab && peak>3 ? (peak>5 ? 1.5 : 1) : .5;
    const high = index ? .30 : Math.max(1.5,Math.ceil(peak/interval)*interval);
    const low = index ? -.30 : -interval;
    const x = pos => left + pos/(trace.net_J.length-1)*(right-left);
    const y = value => bottom - (value-low)/(high-low)*(bottom-top);
    g.fillStyle = '#586e69';
    g.font = (small ? 9.5 : w>320 ? 12 : 11)+'px Inter, Arial, sans-serif';
    function line(x1,y1,x2,y2,stroke) {
      g.strokeStyle = stroke;
      g.beginPath(); g.moveTo(x1,y1); g.lineTo(x2,y2); g.stroke();
    }
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineWidth = .8;
    for (let t=0;t<=100;t+=small?50:25) {
      const at = left + t/100*(right-left);
      line(at,top,at,bottom,'#e1e9e7');
      g.fillText(t===100?'100 s':String(t),at,bottom+13);
    }
    g.textAlign = 'right';
    const steps = index ? 4 : Math.round((high-low)/interval);
    for (let j=0;j<=steps;j++) {
      const val = low + (high-low)*j/steps;
      if (!index && steps>6 && j%2===0 && j!==0 && j!==steps) continue;
      line(left,y(val),right,y(val),Math.abs(val)<1e-6?'#9fbab4':'#e1e9e7');
      g.fillText(String(+(val*displayScale).toFixed(2)),left-5,y(val));
    }
    const series = index ? [[trace['t'+index+'_Nm'],colors[index]]] :
      [[trace.reference,reference],[trace.net_J,colors[0]]];
    const lines = series.map(([values,color]) => {
      const path = new Path2D();
      path.moveTo(left,y(values[0]));
      return {values,path,color,last:0};
    });
    Object.assign(plot,{w,h,background,x,y,lines,top,bottom});
  }
  // Round the text only. Tiny negative samples should not display as -0.000.
  function reading(value) {
    const text = (value*displayScale).toFixed(3);
    return text === '-0.000' ? '0.000' : text;
  }
  function paint(plot, f) {
    const {ctx,background,w,h,lines,x,y,top,bottom} = plot;
    if (!background) return;
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(background,0,0,w,h);
    const cursor = x(f.position);
    ctx.strokeStyle = '#71958d'; ctx.lineWidth = 1; ctx.setLineDash([3,3]);
    ctx.beginPath();ctx.moveTo(cursor,top);ctx.lineTo(cursor,bottom);ctx.stroke();
    ctx.setLineDash([]);ctx.lineWidth = 1.9;ctx.lineJoin = 'round';
    for (const line of lines) {
      const {values,path,color} = line;
      while (line.last+1 <= f.position) {
        line.last++;
        path.lineTo(x(line.last),y(values[line.last]));
      }
      ctx.strokeStyle=color;
      ctx.stroke(path);
      if (line.last < f.position) {
        ctx.beginPath();
        ctx.moveTo(x(line.last),y(values[line.last]));
        ctx.lineTo(cursor,y(f.lerp(values)));
        ctx.stroke();
      }
    }
    for (const {values,color} of lines) {
      ctx.beginPath();ctx.arc(cursor,y(f.lerp(values)),3.6,0,Math.PI*2);
      ctx.fillStyle=color;ctx.fill();ctx.lineWidth=1.2;ctx.strokeStyle='#fff';ctx.stroke();
    }
    plot.value.textContent = reading(f.lerp(lines[lines.length-1].values)) + (plot.index ? '' : ' J');
  }
  function refresh(f) {
    $('baseline-label').textContent = f.trace.baseline==='liftOff'?'Lift disabled':'Zero motor torque';
    plots.forEach(p => prepare(p,f));
  }
  function draw(dt=0,refreshPlots=false) {
    const f = clock.sample();
    if (refreshPlots || f.cycle !== replay.frame.cycle) refresh(f);
    replay.frame = f;
    plots.forEach(p => paint(p,f));
    $('base-reading').textContent = reading(f.lerp(f.trace.reference))+' J';
    $('run-wind').textContent = f.wind.toFixed(2)+' m/s';
    replay.renderModel?.(dt);
  }
  function tick(now) {
    request = 0;
    if (!visible || !running || document.hidden) return;
    const dt = last===null ? 0 : Math.max(0,(now-last)/1000);
    last = now;
    clock.advance(dt);
    draw(dt);
    request = requestAnimationFrame(tick);
  }
  function schedule() {
    if (request) cancelAnimationFrame(request);
    last = null;request = 0;
    if (running && visible && !document.hidden) request = requestAnimationFrame(tick);
  }
  reduced.addEventListener?.('change',() => {running=!reduced.matches;schedule();});
  document.addEventListener('visibilitychange',schedule);
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries => {
      visible=entries[entries.length-1].isIntersecting;
      schedule();
    }).observe(root);
  }
  if (reduced.matches) clock.advance(clock.sample().duration / clock.sample().speed);
  // Slider changes replace the paired run at the current timestamp.
  lab?.subscribe(() => draw(0,true));
  draw(0,true);schedule();
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(() => draw(0,true));
    plots.forEach(p => observer.observe(p.canvas));
  } else window.addEventListener('resize',() => draw(0,true));
})();
