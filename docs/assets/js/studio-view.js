/* Presentation only. The rotor owns the clock, camera and wind setting. */
(() => {
  'use strict';
  function create(T,scene,options){
    const {port,motion,uniforms,visible,invalidate}=options;
    const trace=window.MagSpinTrace?.create(T,scene,options);
    const volume=window.MagSpinVolume?.create(T,scene,options);
    const get=id=>document.getElementById(id);
    const root=get('effects'),panel=get('effects-panel'),toggle=get('effects-toggle');
    const beam=get('scan-beam'),tilt=get('effect-tilt');
    const sweep=uniforms.studioSweep.value,cut=uniforms.studioCut.value;
    const enabled={trace:!!trace,volume:!!volume,light:true,parallax:true};
    const cleanups=[];
    const on=(el,type,fn)=>{
      if(!el)return;
      el.addEventListener(type,fn);
      cleanups.push(()=>el.removeEventListener(type,fn));
    };
    const clamp=n=>Math.max(-1,Math.min(1,n));
    let disposed=false,pending=!document.hidden&&!motion.matches,scanning=false,elapsed=0;
    let clock=0,glide=0,x=0,y=0,tx=0,ty=0;
    let tiltBase=null,tilting=false,asking=false,tiltTimeout=0,requestId=0;

    function open(show){
      if(!panel)return;
      panel.hidden=!show;
      toggle.setAttribute('aria-expanded',String(show));
    }
    function close(){
      open(false);
      toggle.focus({preventScroll:true});
    }
    on(toggle,'click',()=>open(panel.hidden));
    on(root,'keydown',event=>{if(event.key==='Escape'&&!panel.hidden)close()});
    on(root,'focusout',event=>{if(!root.contains(event.relatedTarget))open(false)});
    on(document,'pointerdown',event=>{if(panel&&!panel.hidden&&!root.contains(event.target))open(false)});
    function availability(){
      if(!root)return;
      root.hidden=motion.matches||disposed;
      if(root.hidden)open(false);
    }
    on(motion,'change',availability);
    availability();

    // Move the window dressing and reflections, never the camera or wind axis.
    function aim(a,b){
      if(!enabled.parallax||!visible()||motion.matches)return;
      a=clamp(a);b=clamp(b);
      // Ignore sensor jitter and pointer events that repeat the last position.
      if((a||b)&&Math.abs(a-tx)+Math.abs(b-ty)<.006)return;
      if(a===tx&&b===ty)return;
      tx=a;ty=b;invalidate();
    }
    on(port,'pointermove',event=>{
      if(tiltBase||!enabled.parallax||motion.matches||!visible())return;
      const box=port.getBoundingClientRect();
      if(box.width&&box.height)aim((event.clientX-box.left)*2/box.width-1,(event.clientY-box.top)*2/box.height-1);
    });
    on(port,'pointerleave',()=>{if(!tiltBase)aim(0,0)});
    on(port,'pointerup',event=>{if(!tiltBase&&event.pointerType==='touch')aim(0,0)});
    function position(a,b){
      if(x===a&&y===b)return;
      x=a;y=b;
      port.style.setProperty('--view-x',x.toFixed(4));
      port.style.setProperty('--view-y',y.toFixed(4));
    }
    // Device orientation is local and opt-in. Calibrate against the first
    // reading, so enabling it never jumps to an absolute screen angle.
    function orient({beta,gamma}){
      if(!Number.isFinite(beta)||!Number.isFinite(gamma))return;
      if(!tiltBase){
        tiltBase={beta,gamma};
        clearTimeout(tiltTimeout);
        tilt.setAttribute('aria-checked','true');
      }
      const angle=(window.screen?.orientation?.angle||0)*Math.PI/180;
      const dx=gamma-tiltBase.gamma,dy=beta-tiltBase.beta;
      aim((dx*Math.cos(angle)+dy*Math.sin(angle))/16,(dy*Math.cos(angle)-dx*Math.sin(angle))/16);
    }
    function disableTilt(){
      requestId++;
      if(!tilting)return;
      clearTimeout(tiltTimeout);
      window.removeEventListener('deviceorientation',orient);
      tilting=false;tiltBase=null;
      tilt.setAttribute('aria-checked','false');
      aim(0,0);
    }
    function unavailable(){
      disableTilt();
      tilt.disabled=true;tilt.textContent='Tilt unavailable';
    }
    const sensor=window.DeviceOrientationEvent;
    const canTilt=!!sensor&&window.isSecureContext&&matchMedia('(pointer: coarse)').matches;
    if(tilt)tilt.hidden=!canTilt;
    on(tilt,'click',async()=>{
      if(tilting){disableTilt();return}
      if(asking||!canTilt)return;
      asking=true;
      const id=++requestId;
      try{
        if(sensor.requestPermission&&await sensor.requestPermission()!=='granted')throw Error('Tilt unavailable');
        if(id!==requestId||disposed||!visible()||motion.matches||!enabled.parallax)return;
        tilting=true;
        tiltTimeout=setTimeout(unavailable,2500);
        window.addEventListener('deviceorientation',orient);
      }catch{
        if(id===requestId)unavailable();
      }finally{asking=false}
    });
    for(const name of Object.keys(enabled)){
      const button=get('effect-'+name);
      if(!button)continue;
      button.hidden=!enabled[name];
      on(button,'click',()=>{
        enabled[name]=!enabled[name];
        button.setAttribute('aria-checked',String(enabled[name]));
        if(name==='parallax'){
          tilt.hidden=!canTilt||!enabled.parallax;
          if(!enabled.parallax){disableTilt();tx=ty=0;position(0,0)}
        }
        if(name==='light')glide=enabled.light?4:0;
        invalidate();
      });
    }

    const scanDuration=1.35;
    const ease=t=>t*t*(3-2*t);
    function endScan(){
      scanning=false;cut[0]=2;cut[2]=0;beam.hidden=true;
    }
    function startScan(){
      pending=false;scanning=true;elapsed=0;
      beam.style.opacity='0';beam.hidden=false;
    }
    on(get('replay-scan'),'click',()=>{
      close();
      if(visible()&&!motion.matches){startScan();invalidate()}
    });
    function step(dt,camera,phase,wind,active,ready){
      if(pending&&ready)startScan();
      if(scanning){
        // Do not skip the transition on the very first shader compilation.
        elapsed+=Math.min(dt,.1);
        const t=Math.min(1,elapsed/scanDuration);
        // Use one clock for the surface and beam, including the first frame
        // over an already visible metal model. Scroll only triggers the scan.
        cut[0]=ease(t);
        cut[2]=ease(Math.min(1,Math.min(t,1-t)/.18));
        beam.style.top=(cut[0]*100)+'%';
        beam.style.opacity=String(.8*cut[2]);
        if(t===1)endScan();
      }
      if(enabled.volume&&wind)volume.update(dt,wind,camera,phase);
      else volume?.clear();
      let trailing=false;
      if(enabled.trace)trailing=trace.update(dt,phase,camera);
      else trace?.clear();

      const shifting=Math.abs(tx-x)+Math.abs(ty-y)>.001;
      const mix=shifting?1-Math.exp(-dt*10):1;
      position(x+(tx-x)*mix,y+(ty-y)*mix);
      // A brief final light pass on a stationary rotor, then return to idle.
      if(enabled.light){
        if(active)glide=4;
        if(glide>0){
          clock+=dt*Math.min(1,glide);
          glide=Math.max(0,glide-dt);
        }
        sweep[0]=.76*Math.sin(clock*.56)+.24*x;
        sweep[1]=.8*Math.sin(clock*.38)+.2*y;
      }else sweep[0]=sweep[1]=0;
      return shifting||scanning||trailing||glide>0;
    }
    function pause(){
      open(false);disableTilt();
      tx=ty=0;position(0,0);
      if(scanning)endScan();
    }
    function stop(){
      pause();pending=false;glide=clock=sweep[0]=sweep[1]=0;
      trace?.clear();volume?.clear();
    }
    function dispose(){
      disposed=true;stop();availability();
      for(const off of cleanups)off();
      trace?.dispose();volume?.dispose();
    }
    return {step,stop,pause,dispose};
  }
  window.MagSpinStudio={create};
})();
