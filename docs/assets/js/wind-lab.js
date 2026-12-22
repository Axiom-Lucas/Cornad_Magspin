// Browser approximation of magnus_rl_v2. The same time grid drives both
// the learned controller and a second rotor with zero applied motor torque.
(function (root) {
  'use strict';
  const arms = [[.19985,.00785],[-.09313,-.17699],[-.10672,.16915]];
  const radii = arms.map(([x,z])=>Math.hypot(x,z));
  // Effective axial inertias fitted to the logged angular accelerations
  // in the normalized machine (kg m²). Integrate in normalized seconds.
  const carrierI = .030184, rollerI = .0002613, dt = .01, scale = 5;
  const samples = 2001;

  function windSeries(direction, range, speed) {
    const x = new Float64Array(samples), z = new Float64Array(samples);
    for (let i=0; i<samples; i++) {
      const k = Math.floor(i/5), a = direction[k], b = direction[k+1] ?? a;
      const angle = (a + (b-a)*(i%5)/5) * range * Math.PI/180;
      x[i] = speed * Math.cos(angle);
      z[i] = speed * Math.sin(angle);
    }
    return {wind_x_mps:x,wind_z_mps:z};
  }

  // The team's shared 6-8-1 tanh policy, evaluated once per cylinder.
  function command(weights, radial, tangent, spin, main, speed) {
    let value = weights[64];
    for (let h=0; h<8; h++) {
      const j = h*6;
      value += weights[56+h]*Math.tanh(weights[48+h] +
        weights[j]*radial + weights[j+1]*tangent + weights[j+2]*spin/3 +
        weights[j+3]*(spin-main)/3 + weights[j+4]*main/3 + weights[j+5]*(speed/3-1));
    }
    return .002*Math.max(-2,Math.min(2,value));
  }

  function integrate(wind, weights) {
    const n = wind.wind_x_mps.length;
    const energy = new Float64Array(n), phase = new Float64Array(n);
    const torques = arms.map(()=>new Float64Array(n));
    const rates = arms.map(()=>new Float64Array(n));
    const spin = [0,0,0], motor = [0,0,0];
    let main = 0, q = 0, net = 0;

    function shaftTorque(angle, omega, vx, vz, midpoint) {
      const u = Math.hypot(vx,vz), c = Math.cos(angle), s = Math.sin(angle);
      // Central blades and generator load, then cylinder drag, Magnus
      // lift, and motor reaction about the vertical carrier axis.
      let total = .5*1.225*.264*.302*.132*.2*(u*u-u*omega*.132)-.001*omega;
      for (let j=0; j<3; j++) {
        const [rx,rz] = arms[j], x = rx*c+rz*s, z = rz*c-rx*s;
        const ux = vx-omega*z, uz = vz+omega*x;
        const w = spin[j] + midpoint*motor[j]/rollerI;
        total += .5*1.225*1.2*.09*.3*Math.hypot(ux,uz)*(z*ux-x*uz)
          - 1.225*.3*2*Math.PI*.045**2*w*(z*uz+x*ux) - motor[j];
      }
      return total;
    }

    for (let i=0; i<n; i++) {
      const vx = wind.wind_x_mps[i], vz = wind.wind_z_mps[i];
      const u = Math.hypot(vx,vz), c = Math.cos(q), s = Math.sin(q);
      phase[i] = q;
      energy[i] = net*scale**3;
      for (let j=0; j<3; j++) {
        // Control is sampled every 0.02 s and held between updates.
        if (weights && i%2===0) {
          const [rx,rz] = arms[j], x = rx*c+rz*s, z = rz*c-rx*s;
          const norm = radii[j]*Math.max(u,1e-6);
          motor[j] = command(weights,(x*vx+z*vz)/norm,(z*vx-x*vz)/norm,spin[j],main,Math.max(u,1e-6));
        }
        torques[j][i] = motor[j]*scale**3;
        rates[j][i] = (spin[j]-main)/scale;
      }
      if (i===n-1) break;
      const half = main+dt/2*shaftTorque(q,main,vx,vz,0)/carrierI;
      const applied = shaftTorque(q+dt/2*main,half,(vx+wind.wind_x_mps[i+1])/2,
        (vz+wind.wind_z_mps[i+1])/2,dt/2);
      let power = .8*.001*half*half;
      for (let j=0; j<3; j++) {
        const change = dt*motor[j]/rollerI;
        power -= Math.max(0,motor[j]*(spin[j]+change/2-half))/.85;
        spin[j] += change;
      }
      net += dt*power;
      main += dt*applied/carrierI;
      q += dt*half;
    }
    return {net_J:energy,main_angle_rad:phase,t1_Nm:torques[0],t2_Nm:torques[1],t3_Nm:torques[2],
      c1_relative_rad_s:rates[0],c2_relative_rad_s:rates[1],c3_relative_rad_s:rates[2]};
  }

  function simulate(calibration,range,speed) {
    const wind = windSeries(calibration.direction,range,speed);
    return {...wind,...integrate(wind,speed ? calibration.weights : null),baseline:'zeroTorque',
      reference:integrate(wind,null).net_J};
  }

  function connect() {
    const range = document.getElementById('direction-range');
    const speed = document.getElementById('lab-speed');
    const data = {step:dt*scale,random:[]};
    function update() {
      const degrees = +range.value, velocity = +speed.value;
      const heading = degrees ? '±'+degrees+'°' : '0°';
      const magnitude = velocity.toFixed(1)+' m/s';
      document.getElementById('range-reading').value = heading;
      document.getElementById('speed-reading').value = magnitude;
      range.setAttribute('aria-valuetext',heading);
      speed.setAttribute('aria-valuetext',magnitude);
      for (const input of [range,speed])
        input.style.setProperty('--fill',100*Number(input.value)/Number(input.max)+'%');
      data.random[0] = simulate(root.MagSpinCalibration,degrees,velocity);
    }
    update();
    return {data,subscribe(redraw) {
      for (const input of [range,speed]) input.addEventListener('input',()=>{
        update();
        redraw();
      });
    }};
  }
  if (typeof module==='object') module.exports = {simulate,integrate};
  else root.MagSpinLab = {connect};
})(globalThis);
