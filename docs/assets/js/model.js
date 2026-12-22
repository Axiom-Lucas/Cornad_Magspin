/* MagSpin: CAD head with recorded simulation playback or standalone wind controls. */
(() => {
  'use strict';
  const $=id=>document.getElementById(id),clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
  const canvas=$('model-canvas'),port=$('viewport'),stage=$('stage');
  if(!canvas||!port||!stage)return;
  const instrument=port.closest('.in-instrument')||port,motion=matchMedia('(prefers-reduced-motion: reduce)');
  const state={zoom:1,wind:false,speed:50};
  const replay=window.MagSpinReplay;
  const windToggle=$('wind-toggle'),windSpeed=$('wind-speed');
  const windDirection=$('wind-direction'),windAmount=$('wind-amount');
  const operationStatus=$('wind-operation-state');
  const feedback=$('rotor-feedback'),response=$('rotor-response'),direction=$('rotor-direction'),torque=$('rotor-torque');
  const cameraButtons=['left','right','near','far'].filter(id=>$(id));
  let engine=null,mode='poster',offlinePromise;
  const scanThreshold=.32;
  let frame=0,lastTime=null,dirty=true,inView=false,scanInView=false,notice='';
  // Preloading is not visibility. The first offscreen observation must keep this pending.
  let autoWindPending=!replay&&!document.hidden&&!motion.matches;

  // The controls can still be on screen when the canvas above them is not.
  // Wind is a user setting; inView only gates simulation and initial start.
  function windAvailable(){return mode==='webgl'&&Boolean(engine)&&!document.hidden&&!motion.matches}
  function maybeStartWind(){
    if(document.hidden||motion.matches)autoWindPending=false;
    if(!autoWindPending||!inView||!windAvailable())return;
    autoWindPending=false;state.speed=50;state.wind=true;notice='';
  }
  function updateWindUI(){
    const available=windAvailable();
    if(windToggle){
      windToggle.disabled=!available;
      windToggle.setAttribute('aria-pressed',String(state.wind));
      windToggle.textContent=state.wind?'Wind On':'Wind Off';
    }
    if(windSpeed){
      windSpeed.disabled=!available;windSpeed.value=String(state.speed);
      windSpeed.setAttribute('aria-valuetext',state.speed===0?'Still air':Math.abs(state.speed)+'% relative wind '+(state.speed>0?'right':'left'));
      windSpeed.style.setProperty('--wind-a',Math.min(50,(state.speed+100)/2)+'%');
      windSpeed.style.setProperty('--wind-b',Math.max(50,(state.speed+100)/2)+'%');
    }
    if(windDirection)windDirection.textContent=state.speed===0?'Still':state.speed>0?'Right':'Left';
    if(windAmount)windAmount.textContent=(state.speed===0?'':state.speed>0?'+':'−')+Math.abs(state.speed)+'%';
    if(feedback)feedback.hidden=mode!=='webgl';
    updateMotionUI(engine?.motionState());
    if(operationStatus){
      let text='Wind is off. Turn it on to run the model.';
      if(mode==='static')text='3D wind requires WebGL. The real CAD preview remains available.';
      else if(mode!=='webgl')text='Wind will be available when the 3D model loads.';
      else if(motion.matches)text='Continuous motion is disabled by your reduced-motion setting.';
      else if(state.wind&&!inView)text='Wind is on. Animation pauses while the rotor is out of view.';
      else if(state.wind)text=state.speed===0?'Wind is on · still air.':'Wind is on · flowing '+(state.speed>0?'right':'left')+'.';
      else if(notice)text=notice;
      // The switch and signed readout already show routine changes visually.
      operationStatus.dataset.notice=String(mode!=='webgl'||motion.matches||Boolean(notice));
      if(operationStatus.textContent!==text)operationStatus.textContent=text;
    }
  }
  function updateMotionUI(snapshot){
    const put=(element,text)=>{
      if(element&&element.dataset.state!==text){
        element.textContent=text;
        element.dataset.state=text;
      }
    };
    put(response,snapshot?.mode||'Stopped');
    put(direction,snapshot?.direction||'Stopped');
    put(torque,!snapshot||Math.abs(snapshot.torque)<.002?'Balanced':snapshot.torque>0?'Counterclockwise':'Clockwise');
  }
  function schedule(){if(!frame&&!document.hidden)frame=requestAnimationFrame(tick)}
  function invalidate(){dirty=true;schedule()}
  function pauseFrames(){
    if(frame)cancelAnimationFrame(frame);
    frame=0;lastTime=null; // Never integrate time spent scrolling through the other sections.
  }
  function hardStop(message,restPose=false){
    autoWindPending=false;state.wind=false;notice=message||'';engine?.stop(restPose);updateWindUI();invalidate();
  }
  // The replay clock paints the model and charts in the same frame. Camera
  // changes can still request a repaint while the recording is paused.
  if(replay)replay.renderModel=dt=>{
    if(!inView||!engine||document.hidden)return;
    pauseFrames();
    engine.step(dt);engine.draw();dirty=false;
  };
  function tick(now){
    frame=0;
    if(document.hidden){lastTime=null;return}
    const dt=lastTime===null?0:clamp((now-lastTime)/1000,0,.25);lastTime=now;
    const moving=engine&&inView&&engine.step(dt);
    if(engine&&(dirty||moving)){engine.draw();dirty=false}
    if(moving)schedule();else lastTime=null;
  }
  if($('reset'))$('reset').onclick=()=>{if(!replay)hardStop('',true);state.zoom=1;engine?.homeAngle();invalidate()};
  windToggle?.addEventListener('click',()=>{
    autoWindPending=false;
    if(!windAvailable())return;
    state.wind=!state.wind;notice='';updateWindUI();if(inView)invalidate();
  });
  windSpeed?.addEventListener('input',()=>{
    autoWindPending=false;state.speed=clamp(Number(windSpeed.value)||0,-100,100);notice='';updateWindUI();if(inView)invalidate();
  });
  document.addEventListener('visibilitychange',()=>{
    if(document.hidden){
      hardStop('Wind stopped while away. Turn it on to continue.');pauseFrames();
    }else{updateWindUI();invalidate()}
  });
  window.addEventListener('pagehide',()=>hardStop('Wind stopped while away. Turn it on to continue.'));
  motion.addEventListener?.('change',()=>{
    if(motion.matches)hardStop('');
    updateWindUI();invalidate();
  });
  function visibility(visible,ratio){
    // Wait for a useful view, not the first few pixels of the lazy-loaded canvas.
    const ready=visible&&ratio>=scanThreshold;
    if(ready&&!scanInView&&engine)invalidate();
    scanInView=ready;
    if(inView===visible)return;
    inView=visible;
    if(!inView){engine?.pauseView();pauseFrames()}
    else if(engine){maybeStartWind();invalidate()}
    updateWindUI();
  }
  function checkVisibility(){
    const rect=port.getBoundingClientRect();
    const height=Math.min(rect.bottom,window.innerHeight)-Math.max(rect.top,0);
    visibility(rect.width>0&&rect.height>0&&height>0&&rect.right>0&&rect.left<window.innerWidth,height/rect.height);
  }
  if('IntersectionObserver' in window){
    new IntersectionObserver(entries=>{
      for(const entry of entries)visibility(entry.isIntersecting&&entry.intersectionRatio>0,entry.intersectionRatio);
    },{threshold:[0,.01,scanThreshold]}).observe(port);
  }else{
    checkVisibility();window.addEventListener('scroll',checkVisibility,{passive:true});window.addEventListener('resize',checkVisibility);
  }
  function setMode(next,message){
    mode=next;port.dataset.renderer=next;instrument.dataset.renderer=next;
    if($('render-status'))$('render-status').textContent=message;
    const live=next==='webgl';cameraButtons.forEach(key=>$(key).disabled=!live);
    canvas.tabIndex=live?0:-1;canvas.setAttribute('aria-hidden',String(!live));
    $('posters').setAttribute('aria-hidden',String(live));
    if(live)maybeStartWind();else state.wind=false;
    updateWindUI();
  }
  function from64(s){const b=atob(s),v=new Uint8Array(b.length);for(let i=0;i<b.length;i++)v[i]=b.charCodeAt(i);return v.buffer}
  function offline(){
    if(window.__MAGSPIN_HEAD)return Promise.resolve(from64(window.__MAGSPIN_HEAD));
    if(!offlinePromise)offlinePromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='./assets/model/head-offline.js';
      script.onload=()=>{try{resolve(from64(window.__MAGSPIN_HEAD))}catch(e){reject(e)}};
      script.onerror=()=>reject(Error('Local mesh not found'));document.head.append(script);
    });
    return offlinePromise;
  }
  let source;
  function meshBytes(){
    return source ||= loadMesh();
  }
  async function loadMesh(){
    if(location.protocol==='file:'||window.__MAGSPIN_HEAD)return offline();
    try{const r=await fetch('./assets/model/magspin-head.glb');if(!r.ok)throw Error(String(r.status));return await r.arrayBuffer()}catch{return offline()}
  }

  // Tall softboxes give the cylindrical parts continuous highlights. Bake them
  // once into the reflection map; no extra objects or passes in the live scene.
  function studioReflections(T,renderer){
    const studio=new T.Scene(),pmrem=new T.PMREMGenerator(renderer);
    const panel=new T.BufferGeometry();
    panel.setAttribute('position',new T.Float32BufferAttribute([
      -.5,-.5,0, .5,-.5,0, .5,.5,0, -.5,.5,0
    ],3));
    // Feather the lower end of the strip lights so the reflections taper
    // along the cylinder instead of reading as extra rotation markers.
    panel.setAttribute('color',new T.Float32BufferAttribute([
      .14,.14,.14, .14,.14,.14, 1.6,1.6,1.6, 1.6,1.6,1.6
    ],3));
    panel.setIndex([0,1,2,0,2,3]);
    function softbox(angle,y,width,height,power,tint){
      const material=new T.MeshBasicMaterial({color:tint,vertexColors:true,side:T.DoubleSide,toneMapped:false});
      material.color.multiplyScalar(power);
      const lamp=new T.Mesh(panel,material);
      const azimuth=angle*Math.PI/180;
      lamp.position.set(10*Math.cos(azimuth),y,10*Math.sin(azimuth));
      lamp.lookAt(0,y,0);
      lamp.scale.set(width,height,1);
      studio.add(lamp);
    }
    softbox(78,0,7,18,3.2,0xffe6ca);
    softbox(124,-1,1.4,23,6.8,0xe4f6ff);
    softbox(-37,0,6,20,1.9,0xc1e3ff);
    softbox(-121,-2,2.5,19,7.4,0xd4fcff);
    softbox(161,5,11,10,1.8,0xe5efff);
    softbox(207,5,2,11,3.2,0xffe8cf);
    const env=pmrem.fromScene(studio,.035);
    studio.children.forEach(lamp=>lamp.material.dispose());
    panel.dispose();pmrem.dispose();
    return env.texture;
  }

  // A continuous, part-local brushed finish. Fade the grain when a pixel
  // spans several grooves, including at glancing angles and at low zoom.
  const grainGLSL=`
    float grain(float axis) {
      float x = axis * 830.0;
      vec2 p = fract((floor(x) + vec2(0., 1.)) * .1031);
      p *= p + 33.33;
      vec2 stripe = fract(2.0 * p * p) - .5;
      float shade = mix(stripe.x, stripe.y, smoothstep(0., 1., fract(x)));
      return shade * (1.0 - smoothstep(.65, 1.8, fwidth(x)));
    }
    // Close-up tool feed. Fade before the pitch reaches two pixels per cut,
    // even on the rapidly foreshortening sides of the rollers.
    float toolFeed(float axis) {
      float cycles = axis * 1140.;
      float detail = smoothstep(.98, 2.1, studioZoom) * (1. - smoothstep(.24, .5, fwidth(cycles)));
      return .32 * detail * cos(6.2831853 * cycles);
    }
  `;
  // A soft vertical reflection reveals the changing curvature of the graphite
  // sheets. Use the actual view-space normals, not a stripe painted on the CAD.
  function graphiteFinish(shader){
    shader.fragmentShader=shader.fragmentShader.replace('#include <opaque_fragment>',`
      vec3 eye = normalize(vViewPosition);
      vec3 reflection = reflect(-eye, normal);
      float azimuth = .32 + .29 * studioSweep.x;
      float ribbon = 1. - smoothstep(.02, .45, abs(reflection.x + azimuth * reflection.z + .07 * studioSweep.y * reflection.y));
      float grazing = 1. - clamp(dot(normal, eye), 0., 1.);
      outgoingLight += vec3(.041, .056, .069) * ribbon * ribbon
                     + vec3(.085, .115, .13) * grazing * grazing * grazing;
      #include <opaque_fragment>
    `);
  }
  // Shade the existing plate, drive and bearing edges in part coordinates.
  // Only side-wall normals bend towards the light; the CAD outline is unchanged.
  function machinedMetal(shader,ends,axes){
    shader.uniforms.metalEnds={value:ends};
    if(axes)shader.uniforms.plateAxes={value:axes};
    shader.vertexShader=shader.vertexShader.replace('#include <common>',`#include <common>
        varying vec4 metalPoint;
        ${axes?'varying float panelSpan;':''}`)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        metalPoint = vec4(position, abs(normal.y));
        ${axes?'panelSpan = dot(mat3(modelMatrix) * position, vec3(.52, 0., .85));':''}`);
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>',`#include <common>
        varying vec4 metalPoint;
        uniform vec2 metalEnds;
        ${axes?'uniform vec3 plateAxes[4]; varying float panelSpan;':''}
        ${grainGLSL}`)
      .replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
        vec2 gaps = vec2(metalPoint.y - metalEnds.x, metalEnds.y - metalPoint.y);
        float edge = min(gaps.x, gaps.y);
        float sideWall = 1. - smoothstep(.15, .72, metalPoint.w);
        float feed = ${axes?'dot(metalPoint.xyz, vec3(.83, .42, .56))':'metalPoint.y'};
        float satin = grain(feed) + toolFeed(feed);
        ${axes?`
        // The four real shaft centres locate both circular tooling and contact
        // shade. Blend the two finishes, not their unrelated texture coordinates.
        float gap = 1.;
        for (int i = 0; i < 4; i++) gap = min(gap, distance(metalPoint.xz, plateAxes[i].xz));
        float seat = (1. - sideWall) * (1. - smoothstep(.012, .032, gap));
        satin = mix(satin, grain(gap) + toolFeed(gap), seat);
        `:''}
        float bevel = sideWall * (1. - smoothstep(0., .001 + min(.001, fwidth(edge)), edge));
        roughnessFactor = max(.115, roughnessFactor + satin * .071 - .12 * bevel);
        diffuseColor.rgb *= 1.0 + satin * .135;
      `)
      .replace('#include <normal_fragment_begin>',`#include <normal_fragment_begin>
        ${axes?`
        // Tight concave walls are drilled holes. Estimate signed curvature from
        // the interpolated CAD normals so even the tiny recesses stay distinct.
        vec3 dx = dFdx(vViewPosition), dy = dFdy(vViewPosition);
        float bore = sideWall * smoothstep(80., 300., max(
          dot(dx, dFdx(normal)) / max(dot(dx, dx), 1e-10),
          dot(dy, dFdy(normal)) / max(dot(dy, dy), 1e-10)));
        `:''}
        // All of the assembly's local vertical axes remain parallel to world Y.
        normal = normalize(normal + viewMatrix[1].xyz * sign(gaps.x - gaps.y) * bevel * .85);
      `)
      .replace('#include <opaque_fragment>',`
        float grazing = 1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.);
        ${axes?`
        // The softbox sweeps across the spinning carrier, not across the screen.
        float sweep = smoothstep(-.22, .18, panelSpan - .046 * studioSweep.x);
        float band = 1. - smoothstep(.01, .13, abs(panelSpan - .04 - .095 * studioSweep.x));
        vec3 panel = mix(vec3(.38, .48, .59), vec3(1.05, 1.02, .97), sweep);
        panel += vec3(.57, .54, .48) * band * (1. + .18 * studioSweep.y);
        outgoingLight *= mix(panel, vec3(1.), sideWall);
        outgoingLight += vec3(.34, .40, .43) * bevel * (.38 + grazing * grazing);
        outgoingLight *= mix(.15, 1., smoothstep(.0045, .016, gap)) * (1. - .86 * bore);
        `:`
        // The upper shoulder of the motor and bearing housings meets the carrier.
        outgoingLight += vec3(.3, .36, .4) * bevel * (.3 + grazing * grazing) * (1. + .25 * studioSweep.y);
        outgoingLight *= 1. - sideWall * (.48 * (1. - smoothstep(0., .009, gaps.y)) + .29 * (1. - smoothstep(0., .002, gaps.y)));
        `}
        #include <opaque_fragment>
      `);
  }

  // Use the original CAD surfaces for the scan. Draw anti-aliased section
  // lines in part space (meridians on the rollers) instead of duplicating
  // the assembly or outlining all 107k tessellation triangles.
  function bindStudio(parts,uniforms){
    const materials=new Set(parts.map(part=>part.node.material));
    for(const material of materials){
      const finish=material.onBeforeCompile,key=material.customProgramCacheKey();
      material.customProgramCacheKey=()=>key+'-optics-7';
      material.onBeforeCompile=(shader,renderer)=>{
        finish.call(material,shader,renderer);
        Object.assign(shader.uniforms,uniforms);
        shader.vertexShader='varying vec3 scanPoint;\n'+shader.vertexShader
          .replace('#include <begin_vertex>','#include <begin_vertex>\nscanPoint = position;');
        shader.fragmentShader=`
          uniform vec2 studioSweep;
          uniform float studioZoom;
          uniform vec3 studioCut; // beam position, inverse buffer height, fade
          varying vec3 scanPoint;
        `+shader.fragmentShader.replace('#include <opaque_fragment>',`
          if(studioCut.x < 1.1){
            float distanceToBeam = 1. - gl_FragCoord.y * studioCut.y - studioCut.x;
            vec3 coords = scanPoint * 48.;
            ${shader.uniforms.cylinderCenter?`
              coords = vec3(atan(cylinderSurface.x,cylinderSurface.z)*4.45634, scanPoint.y*48., 0.);
            `:''}
            vec3 footprint = max(fwidth(coords), vec3(.00001));
            vec3 pixel = abs(fract(coords + .5) - .5) / footprint;
            vec3 hatch = (1. - smoothstep(vec3(.12), vec3(1.), pixel))
                       * smoothstep(vec3(.001), vec3(.012), footprint)
                       * (1. - smoothstep(vec3(.32), vec3(.8), footprint));
            float meshInk = max(max(hatch.x, hatch.y), hatch.z);
            float edgeInk = 1. - smoothstep(.02,.32,abs(dot(normal,normalize(vViewPosition))));
            float faceLight = clamp(.45 + dot(normal,vec3(-.34,.4,.1)),0.,1.);
            vec3 blueprint = mix(vec3(.006,.042,.066),vec3(.04,.25,.265),faceLight);
            blueprint += vec3(.11,.57,.52)*meshInk + vec3(.17,.86,.8)*edgeInk;
            outgoingLight = mix(outgoingLight,blueprint,studioCut.z*smoothstep(-.012,.018,distanceToBeam));
            outgoingLight += vec3(.12,1.12,.92)*studioCut.z*exp(-abs(distanceToBeam)*70.);
          }
          #include <opaque_fragment>
        `);
      };
    }
  }
  // Both views use the same supplied GLB. Keep their cameras and lighting independent.
  window.MagSpinHero?.(meshBytes,studioReflections);
  async function start(){
    const T=window.MagnusThree;if(!T||!window.MagSpinAirflow||(!replay&&!window.MagSpinDynamics))throw Error('3D engine unavailable');
    const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,powerPreference:'high-performance'});
    renderer.setClearColor(0,0);renderer.outputColorSpace=T.SRGBColorSpace;
    renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=.98;
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=1; // Three.js PCF filtering; radius softens the single key-light shadow map.
    renderer.shadowMap.autoUpdate=false;
    const scene=new T.Scene(),camera=new T.PerspectiveCamera(32,1,.02,80);
    scene.environment=studioReflections(T,renderer);
    scene.add(new T.HemisphereLight(0xfffdf9,0x526864,.58));
    function light(color,power){const l=new T.DirectionalLight(color,power);scene.add(l,l.target);return l}
    const key=light(0xfff5e9,3.15),fill=light(0xe4eff5,.58),rim=light(0xeaf8f2,2.6);
    key.castShadow=true;key.shadow.intensity=.78;key.shadow.radius=3.2;
    const orbit=new T.OrbitControls(camera,canvas);
    orbit.enableZoom=false;orbit.enablePan=false;orbit.enableDamping=false;
    orbit.rotateSpeed=.72;orbit.minPolarAngle=.08;orbit.maxPolarAngle=Math.PI*.92;
    canvas.style.touchAction='pan-y pinch-zoom';
    let dead=false;
    canvas.addEventListener('webglcontextlost',event=>{
      event.preventDefault();dead=true;hardStop('');engine?.disposeView();engine=null;
      pauseFrames();setMode('static','Static preview · 3D unavailable');
    });
    const bytes=await meshBytes(),gltf=await new Promise((ok,bad)=>new T.GLTFLoader().parse(bytes,'',ok,bad));
    if(dead){renderer.dispose();return}
    scene.add(gltf.scene);gltf.scene.updateMatrixWorld(true);
    const parts=[];
    // Runtime finishes only; preserve the supplied mesh and witness marks.
    const finishes={
      ceramic:[.76,.34],graphite:[.56,.36],titanium:[.82,.32],
      nickel:[.79,.30],silver:[.74,.34],copper:[.78,.3],steel:[.8,.28],
      carbon:[.6,.33],cap:[.64,.32]
    };
    gltf.scene.traverse(node=>{
      if(!node.isMesh||!Array.isArray(node.userData.explode))return;
      const box=new T.Box3().setFromObject(node);if(box.isEmpty())return;
      const surface=node.userData.materialKey,finish=finishes[surface];
      if(finish)[node.material.metalness,node.material.roughness]=finish;
      if(surface==='graphite'){
        node.material.color.setHex(0x303f4b);
        node.material.onBeforeCompile=graphiteFinish;
        node.material.customProgramCacheKey=()=>'magspin-graphite-v6';
      }
      if(surface==='ceramic')node.material.color.setHex(0x25aba3);
      if(surface==='titanium')node.material.color.setHex(0x8a9ea9);
      if(surface==='nickel')node.material.color.setHex(0x83939d);
      if(surface==='carbon')node.material.color.setHex(0x46535c);
      node.castShadow=true;node.receiveShadow=true;
      parts.push({node,box,kind:node.userData.kind,carried:false});
    });
    const byName=new Map(parts.map(part=>[part.node.name,part]));
    const shaft=byName.get('carrier-07-central-shaft');
    const cylinders=parts.filter(part=>/-magnus-cylinder$/.test(part.node.name));
    if(parts.length!==42||!shaft||cylinders.length!==3)throw Error('Unrecognized assembly for operating motion');
    const shaftCenter=shaft.box.getCenter(new T.Vector3());
    const main=new T.Group();main.name='illustrative-main-rotor';main.position.set(shaftCenter.x,0,shaftCenter.z);
    gltf.scene.add(main);main.updateMatrixWorld(true);
    const spins=cylinders.map(part=>{
      const center=part.box.getCenter(new T.Vector3()),pivot=new T.Group();
      pivot.name='illustrative-cylinder-'+part.node.userData.rotorAssembly;
      pivot.position.set(center.x-main.position.x,0,center.z-main.position.z);main.add(pivot);pivot.updateMatrixWorld(true);
      // Surface witness marks make an otherwise symmetric cylinder's own rotation visible.
      // They follow its CAD coordinates; no mesh is added.
      const material=part.node.material.clone();
      // An implicit scene environment would override the roller-only intensity.
      material.envMap=scene.environment;
      material.envMapIntensity=.86;
      material.onBeforeCompile=shader=>{
        shader.uniforms.cylinderCenter={value:new T.Vector3(center.x,0,center.z)};
        shader.uniforms.cylinderEnds={value:[part.box.min.y,part.box.max.y]};
        // Broaden the studio reflections across the circumferential brush lines.
        shader.uniforms.anisotropyVector={value:[.22,0]};
        shader.fragmentShader='#define USE_ANISOTROPY\n'+shader.fragmentShader;
        shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nuniform vec3 cylinderCenter;\nvarying vec3 cylinderSurface;\nvarying float cylinderSide;');
        shader.vertexShader=shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\ncylinderSurface = position - cylinderCenter;\ncylinderSide = 1.0 - smoothstep(0.2, 0.65, abs(normal.y));');
        shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nuniform vec2 cylinderEnds;\nvarying vec3 cylinderSurface;\nvarying float cylinderSide;\n'+grainGLSL);
        shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
          vec2 surfaceDirection = normalize(cylinderSurface.xz + vec2(0.000001));
          float lightMark = smoothstep(0.974, 0.993, surfaceDirection.x);
          float darkMark = smoothstep(0.988, 0.998, dot(surfaceDirection, vec2(-0.5885, 0.8085)));
          float fineMark = smoothstep(0.993, 0.999, dot(surfaceDirection, vec2(-0.5885, -0.8085)));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.32, darkMark * cylinderSide * 0.75);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.61, .85, .79), (lightMark * .8 + fineMark * .45) * cylinderSide);
          // Contact shade where the end plates meet the cylinder wall.
          float endGap = max(0., min(cylinderSurface.y - cylinderEnds.x, cylinderEnds.y - cylinderSurface.y));
          diffuseColor.rgb *= 1.0 - .16 * cylinderSide * (1.0 - smoothstep(0., .046, endGap));
        `);
        shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
          // Nested cuts in part space, each filtered by its own pixel footprint.
          float cut = cylinderSurface.y + dot(cylinderSurface.xz, vec2(.007, -.004));
          float brush = (.57 * grain(cut * .61) + .76 * grain(cut * 1.38) + toolFeed(cut)) * cylinderSide;
          roughnessFactor += brush * .08;
          diffuseColor.rgb *= 1.0 + brush * .105;
        `).replace('#include <normal_fragment_begin>',`
          // The CAD has no UVs. Supply an axial tangent frame instead of Three's
          // UV-derived frame; keep its anisotropic lighting and environment BRDF.
          #undef USE_ANISOTROPY
          #include <normal_fragment_begin>
          #define USE_ANISOTROPY
          vec3 shaftAxis = viewMatrix[1].xyz;
          normal = normalize(normal + shaftAxis * (.045 * brush));
          vec3 axial = abs(dot(normal, shaftAxis)) < .96 ? shaftAxis : viewMatrix[0].xyz;
          vec3 around = normalize(cross(normal, axial));
          mat3 tbn = mat3(cross(around, normal), around, normal);
        `).replace('#include <lights_fragment_maps>',`
          // Drift the lookup into the baked studio only. Direct lighting,
          // shadowing and the engraved rotation marks remain in place.
          vec3 rollerNormal = geometryNormal;
          geometryNormal = normalize(rollerNormal + cylinderSide * (
            .145 * studioSweep.x * cross(shaftAxis, rollerNormal) + .034 * studioSweep.y * shaftAxis));
          #include <lights_fragment_maps>
          geometryNormal = rollerNormal;
        `).replace('#include <opaque_fragment>',`
          // Both the satin reflection and the base color darken under the lip.
          outgoingLight *= 1. - cylinderSide * (.55 * exp(-endGap * 320.) + .18 * exp(-endGap * 75.));
          #include <opaque_fragment>
        `);
      };
      material.customProgramCacheKey=()=>'magspin-cylinder-satin-v6';
      part.node.material=material;
      return {pivot,center,assembly:part.node.userData.rotorAssembly};
    });
    const plateAxes=[shaftCenter,...spins.map(spin=>spin.center)];
    for(const {node,box} of parts){
      const plate=node.userData.materialKey==='titanium';
      if(!plate&&!['nickel','steel','silver','carbon','cap'].includes(node.userData.materialKey))continue;
      // Separate per-part bounds, but share one compiled program per finish.
      const material=node.material.clone(),ends=[box.min.y,box.max.y];
      if(node.name.endsWith('-bearing')){
        material.color.setHex(0xc6cfd1);
        material.metalness=.9;material.roughness=.23;
      }
      material.onBeforeCompile=shader=>machinedMetal(shader,ends,plate?plateAxes:null);
      material.customProgramCacheKey=()=>plate?'magspin-plate-v6':'magspin-drive-v6';
      node.material=material;
    }
    const uniforms={studioSweep:{value:[0,0]},studioZoom:{value:1},studioCut:{value:[2,1,0]}};
    bindStudio(parts,uniforms);
    const mainDrive=new Set(['drive-16-belt-pulley','drive-37-transmission-part','drive-38-belt-pulley','drive-39-belt-pulley']);
    for(const part of parts){
      const node=part.node,assembly=node.userData.rotorAssembly;
      let spin=null;
      if(part.kind==='rotor'||(/-coupling$/.test(node.name)&&assembly>0)){
        spin=spins.find(item=>item.assembly===assembly);
        if(!spin){
          const center=part.box.getCenter(new T.Vector3());
          spin=spins.reduce((best,item)=>Math.hypot(center.x-item.center.x,center.z-item.center.z)<Math.hypot(center.x-best.center.x,center.z-best.center.z)?item:best,spins[0]);
        }
      }
      if(spin){spin.pivot.attach(node);part.carried=true}
      else if(part.kind==='carrier'||assembly>0||mainDrive.has(node.name)){main.attach(node);part.carried=true}
    }
    // The flat CAD export supplies geometry and axes, not a calibrated transmission model.
    // Main-bearing/mount and the offset central drive stay fixed. Carried motors orbit,
    // but their casings do not spin around the cylinder shafts.
    const all=new T.Box3();parts.forEach(part=>all.union(part.box));
    const headCenter=all.getCenter(new T.Vector3()),headSize=all.getSize(new T.Vector3());
    let radius=0;
    for(const part of parts)for(const x of [part.box.min.x,part.box.max.x])for(const z of [part.box.min.z,part.box.max.z])radius=Math.max(radius,Math.hypot(x-shaftCenter.x,z-shaftCenter.z));
    const original=(replay?new T.Vector3(.214,.469,.857):new T.Vector3(.857,.469,.214)).normalize(),up=new T.Vector3(0,1,0);
    const windAxis=new T.Vector3().crossVectors(up,original).normalize();
    const lightScale=headSize.length();
    key.position.copy(headCenter).addScaledVector(original,lightScale*2.1).addScaledVector(windAxis,-lightScale*2.4).addScaledVector(up,lightScale*3.4);
    fill.position.copy(headCenter).addScaledVector(original,lightScale*.8).addScaledVector(windAxis,lightScale*3).addScaledVector(up,lightScale*1.2);
    rim.position.copy(headCenter).addScaledVector(original,-lightScale*2.4).addScaledVector(windAxis,lightScale*.9).addScaledVector(up,lightScale*2.4);
    [key,fill,rim].forEach(l=>l.target.position.copy(headCenter));
    const shadowSize=Math.min(renderer.capabilities.maxTextureSize,matchMedia('(max-width: 760px)').matches?1024:2048);
    key.shadow.mapSize.set(shadowSize,shadowSize);key.shadow.bias=-.00012;key.shadow.normalBias=lightScale*.00055;
    const shadowCamera=key.shadow.camera,shadowBounds=new T.Box3(),shadowPoint=new T.Vector3();
    function fitShadow(bounds){
      shadowBounds.copy(bounds);
      shadowBounds.min.x=shaftCenter.x-radius;shadowBounds.max.x=shaftCenter.x+radius;shadowBounds.min.z=shaftCenter.z-radius;shadowBounds.max.z=shaftCenter.z+radius;
      shadowCamera.position.copy(key.position);shadowCamera.lookAt(headCenter);shadowCamera.updateMatrixWorld(true);
      let left=Infinity,right=-Infinity,bottom=Infinity,top=-Infinity,near=Infinity,far=-Infinity;
      for(const x of [shadowBounds.min.x,shadowBounds.max.x])for(const y of [shadowBounds.min.y,shadowBounds.max.y])for(const z of [shadowBounds.min.z,shadowBounds.max.z]){
        shadowPoint.set(x,y,z).applyMatrix4(shadowCamera.matrixWorldInverse);
        left=Math.min(left,shadowPoint.x);right=Math.max(right,shadowPoint.x);bottom=Math.min(bottom,shadowPoint.y);top=Math.max(top,shadowPoint.y);
        near=Math.min(near,-shadowPoint.z);far=Math.max(far,-shadowPoint.z);
      }
      const pad=lightScale*.045;
      shadowCamera.left=left-pad;shadowCamera.right=right+pad;shadowCamera.bottom=bottom-pad;shadowCamera.top=top+pad;
      shadowCamera.near=Math.max(.01,near-pad);shadowCamera.far=far+pad;shadowCamera.updateProjectionMatrix();
      renderer.shadowMap.needsUpdate=true;
    }
    const wind=window.MagSpinAirflow.create(T,scene,{center:headCenter,axis:windAxis,radius,height:headSize.y,count:60});
    const studio=window.MagSpinStudio?.create(T,scene,{
      center:headCenter,axis:windAxis,radius,height:headSize.y,shaftCenter,cylinders,
      port,motion,uniforms,invalidate,visible:()=>inView&&!document.hidden&&!dead
    });
    const dynamics=replay?null:window.MagSpinDynamics.create({axis:windAxis,cylinders:spins.map(item=>({x:item.center.x-shaftCenter.x,z:item.center.z-shaftCenter.z}))});
    fitShadow(all);
    const dir=original.clone(),right=new T.Vector3(),vertical=new T.Vector3(),v=new T.Vector3(),center=new T.Vector3(shaftCenter.x,headCenter.y,shaftCenter.z),delta=new T.Vector3();
    let width=0,height=0,resetDirection=true,simulationActive=false,viewActive=false;
    function pose(){
      const changed=main.rotation.y!==dynamics.state.phase||spins.some((item,index)=>item.pivot.rotation.y!==dynamics.state.cylinders[index].phase);
      main.rotation.y=dynamics.state.phase;
      spins.forEach((item,index)=>item.pivot.rotation.y=dynamics.state.cylinders[index].phase);
      if(changed)renderer.shadowMap.needsUpdate=true;
    }
    function fit(){
      if(dead)return;
      const w=port.clientWidth,h=port.clientHeight;if(!w||!h)return;
      if(w!==width||h!==height){
        width=w;height=h;
        // Slightly supersample 1x screens, with a pixel budget for the uplift.
        const detail=Math.min(1.35,Math.sqrt(1000000/(w*h)));
        renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio||1,detail),1.8));
        renderer.setSize(w,h,false);camera.aspect=w/h;camera.updateProjectionMatrix();
      }
      if(resetDirection){dir.copy(original);resetDirection=false}else dir.copy(camera.position).sub(orbit.target).normalize();
      right.crossVectors(up,dir).normalize();vertical.crossVectors(dir,right).normalize();
      const slope=Math.tan(camera.fov*Math.PI/360),horizontal=slope*camera.aspect;
      let distance=.15;
      for(const part of parts){
        const b=part.box,steps=part.carried?24:1;
        for(let step=0;step<steps;step++){
          const angle=step/steps*Math.PI*2,c=Math.cos(angle),s=Math.sin(angle);
          for(const x of [b.min.x,b.max.x])for(const y of [b.min.y,b.max.y])for(const z of [b.min.z,b.max.z]){
            const px=x-shaftCenter.x,pz=z-shaftCenter.z;
            v.set(shaftCenter.x+px*c+pz*s,y,shaftCenter.z-px*s+pz*c).sub(center);
            distance=Math.max(distance,v.dot(dir)+Math.abs(v.dot(right))/(horizontal*.9),v.dot(dir)+Math.abs(v.dot(vertical))/(slope*.9));
          }
        }
      }
      orbit.target.copy(center);camera.position.copy(center).addScaledVector(dir,distance/state.zoom);orbit.update();
    }
    function stop(reset){
      if(replay){wind.clear();studio?.stop();return}
      dynamics.stop(reset);simulationActive=viewActive=false;wind.clear();studio?.stop();pose();updateMotionUI(dynamics.state);
    }
    let cycle=-1;
    function playRecording(dt){
      const f=replay.frame;
      if(cycle!==f.cycle){
        if(cycle!==-1){wind.clear();studio?.stop()}
        cycle=f.cycle;dt=0;
      }
      if(main.rotation.y!==f.phase)renderer.shadowMap.needsUpdate=true;
      main.rotation.y=f.phase;
      for(const spin of spins)spin.pivot.rotation.y=f.cylinders[spin.assembly-1];
      // Recorded wind is in the World XZ plane. Only ribbon intensity uses
      // a relative scale. Neither the pose nor the readout uses that scale.
      const strength=Math.min(1,f.wind/5);
      if(f.wind){
        windAxis.set(f.x,0,f.z).normalize();
        wind.update(dt,strength,camera);
      }else wind.clear();
      if(!motion.matches)studio?.step(dt,camera,f.phase,strength,dt>0,scanInView);
      return false;
    }
    function step(dt){
      if(dead)return false;
      if(replay)return playRecording(dt);
      if(document.hidden||motion.matches){stop(false);return false}
      const wasMoving=simulationActive||viewActive;
      simulationActive=dynamics.advance(dt,state.wind,state.speed/100);
      pose();
      const visibleWind=state.wind?state.speed/100:0;
      if(visibleWind)wind.update(dt,visibleWind,camera);else wind.clear();
      viewActive=studio?.step(dt,camera,dynamics.state.phase,visibleWind,simulationActive,scanInView);
      updateMotionUI(dynamics.state);
      if(simulationActive||wasMoving||viewActive)dirty=true;
      return simulationActive||viewActive;
    }
    orbit.addEventListener('change',invalidate);
    const api={step,stop,motionState(){return dynamics?.state},
      pauseView(){studio?.pause()},disposeView(){studio?.dispose()},
      draw(){
        uniforms.studioZoom.value=state.zoom;
        uniforms.studioCut.value[1]=1/(canvas.height||1);
        if(!dead)renderer.render(scene,camera);
      },homeAngle(){resetDirection=true;fit();invalidate()},
      turn(sign){delta.copy(camera.position).sub(orbit.target).applyAxisAngle(up,sign*Math.PI/9);camera.position.copy(orbit.target).add(delta);orbit.update();fit();invalidate()},
      zoom(factor){state.zoom=clamp(state.zoom*factor,.65,2.35);fit();invalidate()}};
    engine=api;cameraButtons.forEach(key=>$(key).disabled=false);
    const actions={left:()=>api.turn(-1),right:()=>api.turn(1),near:()=>api.zoom(1.18),far:()=>api.zoom(1/1.18)};
    cameraButtons.forEach(key=>$(key).onclick=actions[key]);
    canvas.onkeydown=event=>{
      if(event.key==='ArrowLeft')api.turn(-1);else if(event.key==='ArrowRight')api.turn(1);
      else if(['+','='].includes(event.key))api.zoom(1.18);else if(event.key==='-')api.zoom(1/1.18);else return;
      event.preventDefault();
    };
    if(window.ResizeObserver)new ResizeObserver(()=>{fit();invalidate()}).observe(port);else window.addEventListener('resize',()=>{fit();invalidate()});
    fit();setMode('webgl','Live 3D · '+parts.length+' parts');invalidate();
  }
  updateWindUI();
  let launched=false,observer;
  function launch(){
    if(launched)return;launched=true;observer?.disconnect();if($('render-status'))$('render-status').textContent='Loading model…';
    start().catch(()=>{hardStop('',true);engine=null;setMode('static','Static preview · CAD render')});
  }
  if('IntersectionObserver' in window){
    observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))launch()},{rootMargin:'480px 0px'});
    observer.observe(port);stage.addEventListener('focusin',launch,{once:true});
  }else launch();
})();
