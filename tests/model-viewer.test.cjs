'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const dynamics=require('../docs/assets/js/dynamics.js');
const root=path.resolve(__dirname,'..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
const modelSource=read('docs/assets/js/model.js');
const glb=fs.readFileSync(path.join(root,'docs/assets/model/magspin-head.glb'));
const core=vm.createContext({console,TextDecoder,TextEncoder,URL,Blob,AbortController,AbortSignal,ArrayBuffer,Uint8Array,setTimeout,clearTimeout});
core.window=core;core.self=core;
vm.runInContext(read('docs/assets/js/three-support.js'),core,{filename:'three-support.js'});
vm.runInContext(read('docs/assets/js/airflow.js'),core,{filename:'airflow.js'});
for(const file of ['motion-trace.js','wind-volume.js']){
  vm.runInContext(read('docs/assets/js/'+file),core,{filename:file});
}
const studioSource=read('docs/assets/js/studio-view.js');
vm.runInContext(read('docs/assets/model/head-offline.js'),core,{filename:'head-offline.js'});
const offlineData=core.__MAGSPIN_HEAD,T=core.MagnusThree;
const obsolete=new Set(['spread','readout','assembled','exploded','wind-safety-lock','p-head-end']);
const deferred=()=>{let resolve;const promise=new Promise(done=>{resolve=done});return {promise,resolve}};
const nextTurn=()=>new Promise(resolve=>setImmediate(resolve));
async function until(predicate,label){
  for(let i=0;i<40;i++){if(predicate())return;await nextTurn()}
  assert.fail('Timed out waiting for '+label);
}
class Events{
  constructor(){this.listeners=new Map()}
  addEventListener(type,fn){if(!this.listeners.has(type))this.listeners.set(type,new Set());this.listeners.get(type).add(fn)}
  removeEventListener(type,fn){this.listeners.get(type)?.delete(fn)}
  fire(type,values={}){
    const event={type,target:this,preventDefault(){this.defaultPrevented=true},...values};
    for(const fn of this.listeners.get(type)||[])fn(event);
    this['on'+type]?.(event);return event;
  }
}
class Element extends Events{
  constructor(id){
    super();this.id=id;this.dataset={};this.attributes=new Map();this.disabled=false;this.hidden=false;this.value='';this.textContent='';
    this.clientWidth=960;this.clientHeight=620;
    this.style={setProperty(key,value){this[key]=value}};
    this.rect={x:0,y:0,top:0,left:0,right:960,bottom:620,width:960,height:620};
  }
  setAttribute(key,value){this.attributes.set(key,String(value))}
  getAttribute(key){return this.attributes.get(key)??null}
  closest(){return this.instrument||null}
  getRootNode(){return this.ownerDocument}
  getBoundingClientRect(){return this.rect}
  focus(){this.ownerDocument.activeElement=this}
  contains(el){return el===this}
  setPointerCapture(){}
  releasePointerCapture(){}
}
// Run the complete production IIFE, real GLTFLoader, OrbitControls, geometry, lights,
// airflow and dynamics. Only WebGL/PMREM, DOM, observers, time and transport are faked.
function viewer(options={}){
  const ids=['model-canvas','viewport','stage','wind-toggle','wind-speed','wind-setting','wind-operation-state','rotor-feedback','rotor-response','rotor-direction','rotor-torque','left','right','near','far','reset','posters','p-head','view-title','view-en','render-status'];
  ids.push('scan-beam','effects','effects-panel','effects-toggle','effect-trace','effect-volume','effect-light','effect-parallax','effect-tilt','replay-scan');
  const elements=Object.fromEntries(ids.map(id=>[id,new Element(id)]));
  for(const id of ['effects','effects-panel','scan-beam','effect-tilt'])elements[id].hidden=true;
  const instrument=new Element('instrument');elements.viewport.instrument=instrument;
  elements['wind-speed'].value='50';elements['view-title'].textContent='Assembled view';elements['view-en'].textContent='ROTOR HEAD';
  const document=new Events(),windowEvents=new Events(),motion=new Events(),lookups=[];
  document.hidden=Boolean(options.hidden);document.head={append(script){trace.scripts.push(script);sandbox.__MAGSPIN_HEAD=offlineData;queueMicrotask(()=>script.onload())}};
  document.createElement=tag=>new Element(tag);
  document.getElementById=id=>{lookups.push(id);assert.ok(!obsolete.has(id),'Removed DOM requested: '+id);return elements[id]||null};
  motion.matches=Boolean(options.reduced);
  for(const element of [...Object.values(elements),instrument])element.ownerDocument=document;
  const trace={renderers:[],renders:0,fetches:0,parses:0,stopCalls:[],advances:[],windUpdates:[],scripts:[],maxRAF:0};
  const fetchGate=deferred(),parseGate=deferred();
  if(!options.deferFetch)fetchGate.resolve();if(!options.deferParse)parseGate.resolve();
  const raf=new Map(),observers=[],resizers=[];let nextFrame=0,clock=0;
  class Renderer{
    constructor(){
      if(options.failRenderer)throw Error('No WebGL');
      this.shadowMap={};this.capabilities={maxTextureSize:4096};this.sizes=[];trace.renderers.push(this);
    }
    setClearColor(){}
    setPixelRatio(value){this.pixelRatio=value}
    setSize(w,h){this.sizes.push([w,h])}
    render(scene,camera){trace.scene=scene;trace.camera=camera;scene.updateMatrixWorld(true);camera.updateMatrixWorld(true);trace.renders++}
    dispose(){this.disposed=true}
  }
  class PMREM{fromScene(){return {texture:{}}}dispose(){}}
  class Orbit extends T.OrbitControls{constructor(...args){super(...args);trace.orbit=this}}
  class Loader{
    parse(bytes,base,ok,bad){
      trace.parses++;
      if(options.failParse){queueMicrotask(()=>bad(Error('Invalid GLB')));return}
      new T.GLTFLoader().parse(bytes,base,gltf=>{
        trace.gltf=gltf;gltf.scene.updateMatrixWorld(true);trace.cad=new Map();
        gltf.scene.traverse(node=>{if(node.isMesh&&Array.isArray(node.userData.explode))trace.cad.set(node.name,{node,box:new T.Box3().setFromObject(node)})});
        if(options.invalidCAD)trace.cad.get('carrier-07-central-shaft').node.name='unrecognized-shaft';
        parseGate.promise.then(()=>ok(gltf),bad);
      },bad);
    }
  }
  class Observer{
    constructor(callback,config={}){this.callback=callback;this.config=config;observers.push(this)}
    observe(target){this.target=target}
    disconnect(){this.disconnected=true}
    emit(values){
      const entries=(Array.isArray(values)?values:[values]).map(value=>typeof value==='boolean'?{isIntersecting:value,intersectionRatio:value?1:0,target:this.target}:{target:this.target,...value});
      this.callback(entries);
    }
  }
  class Resize{
    constructor(callback){this.callback=callback;resizers.push(this)}
    observe(target){this.target=target}
  }
  const sandbox={
    console,document,ArrayBuffer,Uint8Array,location:{search:options.search||'',protocol:options.protocol||'http:'},
    innerWidth:1200,innerHeight:900,devicePixelRatio:1,
    matchMedia:query=>query.includes('reduced-motion')?motion:{matches:query.includes('pointer: coarse')&&!!options.tilt},
    isSecureContext:true,DeviceOrientationEvent:options.tilt,setTimeout,clearTimeout,
    addEventListener:windowEvents.addEventListener.bind(windowEvents),removeEventListener:windowEvents.removeEventListener.bind(windowEvents),
    requestAnimationFrame:fn=>{const id=++nextFrame;raf.set(id,fn);trace.maxRAF=Math.max(trace.maxRAF,raf.size);return id},
    cancelAnimationFrame:id=>raf.delete(id),ResizeObserver:Resize,
    fetch:async()=>{trace.fetches++;await fetchGate.promise;if(options.failFetch)throw Error('Offline');return {ok:true,arrayBuffer:async()=>glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength)}},
    atob:value=>Buffer.from(value,'base64').toString('binary'),
    MagnusThree:{...T,WebGLRenderer:Renderer,PMREMGenerator:PMREM,OrbitControls:Orbit,GLTFLoader:Loader},
    MagSpinTrace:core.MagSpinTrace,MagSpinVolume:core.MagSpinVolume,
    MagSpinAirflow:{create(...args){
      const flow=core.MagSpinAirflow.create(...args),update=flow.update;trace.flow=flow;
      flow.update=(dt,speed,camera)=>{trace.windUpdates.push(speed);return update(dt,speed,camera)};return flow;
    }},
    MagSpinDynamics:{create(config){
      trace.dynamicsConfig=config;const result=dynamics.create(config),stop=result.stop,advance=result.advance;trace.dynamics=result;
      result.stop=reset=>{trace.stopCalls.push(Boolean(reset));return stop(reset)};
      result.advance=(dt,on,speed)=>{trace.advances.push({dt,on,speed});return advance(dt,on,speed)};return result;
    }}
  };
  if(!options.noIO)sandbox.IntersectionObserver=Observer;
  if(options.offlineData)sandbox.__MAGSPIN_HEAD=offlineData;
  sandbox.window=sandbox;sandbox.self=sandbox;document.defaultView=sandbox;
  if(options.offscreen)elements.viewport.rect={top:1000,bottom:1620,left:0,right:960,width:960,height:620};
  vm.createContext(sandbox);
  vm.runInContext(studioSource,sandbox,{filename:'studio-view.js'});
  vm.runInContext(modelSource,sandbox,{filename:'model.js'});
  const preloadObserver=()=>observers.find(observer=>observer.config.rootMargin);
  const visibleObserver=()=>observers.find(observer=>!observer.config.rootMargin);
  const harness={
    elements,document,motion,trace,raf,observers,resizers,sandbox,lookups,
    get mode(){return elements.viewport.dataset.renderer},
    get wind(){return elements['wind-toggle'].getAttribute('aria-pressed')==='true'},
    get state(){return trace.dynamics?.state},
    preload(){preloadObserver()?.emit(true)},
    visible(value){visibleObserver().emit(value)},
    releaseFetch:fetchGate.resolve,releaseParse:parseGate.resolve,
    parsed:()=>until(()=>trace.gltf,'GLTF parse'),
    ready:()=>until(()=>['webgl','static'].includes(elements.viewport.dataset.renderer),'viewer readiness'),
    click(id){return elements[id].fire('click')},
    speed(value){elements['wind-speed'].value=String(value);elements['wind-speed'].fire('input')},
    hidden(value){document.hidden=value;document.fire('visibilitychange')},
    reduced(value){motion.matches=value;motion.fire('change')},
    pagehide(){windowEvents.fire('pagehide')},
    tilt(beta,gamma){windowEvents.fire('deviceorientation',{beta,gamma})},
    contextLost(){return elements['model-canvas'].fire('webglcontextlost')},
    frame(milliseconds=1000/60){clock+=milliseconds;const callbacks=[...raf];for(const [id,fn] of callbacks){raf.delete(id);fn(clock)}},
    frames(count,milliseconds=1000/60){for(let i=0;i<count&&raf.size;i++)this.frame(milliseconds)},
    drain(limit=2000){let count=0;while(raf.size&&count++<limit)this.frame(100);assert.equal(raf.size,0,'RAF must become idle')},
    resize(width,height){elements.viewport.clientWidth=width;elements.viewport.clientHeight=height;resizers.forEach(observer=>observer.callback())},
    scroll(visible){elements.viewport.rect=visible?{top:0,bottom:620,left:0,right:960,width:960,height:620}:{top:1000,bottom:1620,left:0,right:960,width:960,height:620};windowEvents.fire('scroll')}
  };
  return harness;
}
const close=(a,b,epsilon=1e-10)=>assert.ok(Math.abs(a-b)<=epsilon,`${a} differs from ${b}`);
function stopped(h){
  assert.equal(h.wind,false);assert.equal(h.state.wind,0);assert.equal(h.state.omega,0);
  assert.ok(h.state.cylinders.every(c=>c.spin===0&&c.target===0));
  assert.equal(h.trace.flow.object.visible,false);assert.equal(h.trace.flow.object.geometry.drawRange.count,0);
}
async function running(options={}){
  const h=viewer(options);h.preload();h.visible(true);await h.ready();h.frames(120);assert.equal(h.wind,true);assert.ok(Math.abs(h.state.omega)>0);return h;
}

test('initializes without assembly DOM, ignores old spread and preserves all 42 assembled CAD parts',async()=>{
  const h=viewer({search:'?spread=100'});h.preload();h.visible(false);await h.ready();h.drain();
  assert.equal(h.mode,'webgl');assert.equal(h.trace.cad.size,42);assert.equal(h.wind,false);
  for(const {node,box} of h.trace.cad.values()){
    const current=new T.Box3().setFromObject(node);
    close(current.min.distanceTo(box.min),0);close(current.max.distanceTo(box.max),0);
    assert.equal(node.castShadow,true);assert.equal(node.receiveShadow,true);
    assert.ok(node.userData.kind);assert.equal(typeof node.userData.rotorAssembly,'number');
  }
  assert.equal(h.elements['view-title'].textContent,'Assembled view');assert.equal(h.elements['view-en'].textContent,'ROTOR HEAD');
  assert.ok(h.trace.scene.children.some(node=>node.isDirectionalLight&&node.castShadow));
  assert.equal(h.trace.renderers[0].shadowMap.enabled,true);
  assert.equal(h.trace.orbit.enableZoom,false);assert.equal(h.elements['model-canvas'].style.touchAction,'pan-y pinch-zoom');
  assert.ok(h.trace.flow.object.parent===h.trace.scene,'Airflow and CAD must share one scene');
});

test('old model bookmark redirects to the fixed assembled homepage without spreading parameters',()=>{
  const html=read('docs/model.html'),script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  for(const search of ['?spread=100','?spread=.2','?spread=bad','']){
    let target;
    vm.runInNewContext(script,{URL,document:{getElementById:()=>({href:'https://example.invalid/index.html#model'})},location:{search,replace:value=>{target=value}}});
    assert.equal(target,'https://example.invalid/index.html#model');
  }
});

test('preload, initial false and zero-area intersection wait; first actual visibility starts +50 once',async()=>{
  const h=viewer();h.preload();h.visible(false);await h.ready();h.drain();assert.equal(h.wind,false);
  h.visible({isIntersecting:true,intersectionRatio:0});assert.equal(h.wind,false);
  h.visible(true);assert.equal(h.wind,true);assert.equal(h.elements['wind-speed'].value,'50');h.frames(90);
  assert.ok(h.state.omega>0);assert.ok(h.trace.windUpdates.every(speed=>speed===.5));
  h.click('wind-toggle');assert.equal(h.wind,false);h.visible(false);h.visible(true);h.drain();assert.equal(h.wind,false);
});

test('visibility before fetch completion starts only after the first successful load',async()=>{
  const h=viewer({deferFetch:true});h.preload();h.visible(true);await nextTurn();assert.equal(h.wind,false);
  assert.equal(h.trace.fetches,1);h.preload();assert.equal(h.trace.fetches,1);
  h.releaseFetch();await h.ready();assert.equal(h.wind,true);h.frame();assert.equal(h.trace.advances[0].on,true);
});

for(const gate of ['Fetch','Parse'])test('scrolling past during '+gate.toLowerCase()+' defers default wind until the loaded rotor is visible',async()=>{
  const h=viewer({['defer'+gate]:true});h.preload();h.visible(true);
  if(gate==='Parse')await h.parsed();else await nextTurn();
  h.visible(false);h['release'+gate]();await h.ready();h.drain();stopped(h);
  assert.equal(h.trace.advances.length,0);
  h.visible(true);h.frame();assert.equal(h.wind,true);assert.equal(h.trace.parses,1);
  assert.deepEqual(h.trace.advances[0],{dt:0,on:true,speed:.5});
});

test('batched intersection changes during loading do not cancel the first visible start',async()=>{
  const h=viewer({deferFetch:true});h.preload();h.visible([true,false]);h.releaseFetch();await h.ready();
  h.drain();stopped(h);assert.equal(h.trace.advances.length,0);
  h.visible(true);h.frames(5);assert.equal(h.wind,true);assert.ok(h.state.omega>0);
});

for(const event of ['hidden','reduced','pagehide'])test(event+' during loading permanently cancels default wind',async()=>{
  const h=viewer({deferFetch:true});h.preload();h.visible(false);
  if(event==='pagehide')h.pagehide();else h[event](true);
  h.releaseFetch();await h.ready();if(event!=='pagehide')h[event](false);
  h.visible(true);h.drain();stopped(h);
});

for(const setting of ['hidden','reduced'])test('initial '+setting+' setting prevents delayed automatic restart',async()=>{
  const h=viewer({[setting]:true});h.preload();h.visible(true);await h.ready();h[setting](false);h.drain();stopped(h);
});

for(const action of ['toggle','speed','reset'])test('manual '+action+' before readiness cancels default wind',async()=>{
  const h=viewer({deferFetch:true});h.preload();
  if(action==='speed')h.speed(-35);else h.click(action==='toggle'?'wind-toggle':'reset');
  h.visible(true);h.releaseFetch();await h.ready();h.drain();stopped(h);
  assert.equal(h.elements['wind-speed'].value,action==='speed'?'-35':'50');
});

test('scrolling away freezes the running rotor and wind trails; returning never integrates the gap',async()=>{
  const h=await running(),flow=h.trace.flow.object,stops=h.trace.stopCalls.length;
  for(const setting of [50,-75,-75]){
    if(setting!==Number(h.elements['wind-speed'].value)){h.speed(setting);h.frames(60)}
    const phase=h.state.phase,before=JSON.stringify(h.state),positions=flow.geometry.attributes.position.array.slice();
    const advances=h.trace.advances.length,updates=h.trace.windUpdates.length;
    h.visible(false);assert.equal(h.raf.size,0);
    assert.equal(h.wind,true);assert.equal(h.elements['wind-toggle'].textContent,'Wind On');
    assert.equal(h.elements['wind-speed'].value,String(setting));
    h.frame(60000);
    assert.equal(h.trace.advances.length,advances);assert.equal(h.trace.windUpdates.length,updates);
    assert.equal(JSON.stringify(h.state),before);
    assert.ok(flow.visible&&flow.geometry.drawRange.count>0);
    assert.deepEqual(flow.geometry.attributes.position.array,positions);
    h.visible([true,false,true]);assert.equal(h.raf.size,1);h.frame();
    assert.equal(h.wind,true);assert.equal(h.trace.stopCalls.length,stops);
    assert.deepEqual(h.trace.advances[advances],{dt:0,on:true,speed:setting/100});
    assert.equal(JSON.stringify(h.state),before);
    h.frames(3);assert.notEqual(h.state.phase,phase);
  }
  assert.equal(h.trace.parses,1);assert.equal(h.trace.maxRAF,1);
});

test('Wind On with a zero speed survives scrolling even after all motion has settled',async()=>{
  const h=await running();h.speed(0);h.drain();assert.equal(h.state.omega,0);
  h.visible(false);h.visible(true);h.drain();
  assert.equal(h.wind,true);assert.equal(h.elements['wind-speed'].value,'0');
  assert.equal(h.state.wind,0);assert.equal(h.trace.flow.object.visible,false);
  h.speed(-35);h.frames(10);assert.ok(h.state.wind<0);
});

for(const event of ['hidden','reduced','pagehide','context-loss'])test(event+' immediately stops rates and wind, without automatic restart',async()=>{
  const h=await running(),phase=h.state.phase,local=h.state.cylinders.map(c=>c.phase),before=h.trace.stopCalls.length;
  if(event==='context-loss')assert.equal(h.contextLost().defaultPrevented,true);
  else if(event==='pagehide')h.pagehide();else h[event](true);
  stopped(h);assert.ok(h.trace.stopCalls.length>before);close(h.state.phase,phase);
  h.state.cylinders.forEach((c,i)=>close(c.phase,local[i]));
  if(event==='hidden'||event==='reduced')h[event](false);
  else if(event==='context-loss')h.elements['model-canvas'].fire('webglcontextrestored');
  h.visible(true);h.drain();stopped(h);
  assert.equal(h.mode,event==='context-loss'?'static':'webgl');assert.equal(h.trace.parses,1);
});

for(const failure of ['failRenderer','failParse','invalidCAD'])test(failure+' uses only the static assembled poster and never auto restarts',async()=>{
  const h=viewer({[failure]:true});h.preload();h.visible(true);await h.ready();
  assert.equal(h.mode,'static');assert.equal(h.wind,false);assert.equal(h.elements['wind-toggle'].disabled,true);
  assert.equal(h.elements.posters.getAttribute('aria-hidden'),'false');assert.equal(h.elements['model-canvas'].getAttribute('aria-hidden'),'true');
  h.visible(false);h.visible(true);h.click('wind-toggle');h.drain();assert.equal(h.wind,false);assert.equal(h.trace.renderers.length,failure==='failRenderer'?0:1);
});

test('context loss during async parse cannot publish a late live engine or default wind',async()=>{
  const h=viewer({deferParse:true});h.preload();h.visible(true);await h.parsed();h.contextLost();h.releaseParse();
  await nextTurn();await nextTurn();assert.equal(h.mode,'static');assert.equal(h.wind,false);assert.equal(h.trace.renderers[0].disposed,true);
  h.visible(false);h.visible(true);h.click('wind-toggle');h.drain();assert.equal(h.wind,false);assert.equal(h.trace.dynamics,undefined);
});

test('wind toggle guards a hidden page even when dispatched directly',async()=>{
  const h=await running();
  h.hidden(true);h.click('wind-toggle');stopped(h);assert.equal(h.elements['wind-toggle'].disabled,true);
  h.hidden(false);h.drain();stopped(h);h.visible(false);h.visible(true);h.drain();stopped(h);
});

test('the wind controls can change the next visible settings without running an offscreen simulation',async()=>{
  const h=await running(),steps=h.trace.advances.length,omega=h.state.omega;
  h.visible(false);
  assert.equal(h.elements['wind-toggle'].disabled,false);assert.equal(h.elements['wind-speed'].disabled,false);
  h.speed(-65);h.click('wind-toggle');h.resize(390,570);h.frame(30000);
  assert.equal(h.wind,false);assert.equal(h.raf.size,0);assert.equal(h.trace.advances.length,steps);
  close(h.state.omega,omega);
  h.visible(true);h.frame();assert.equal(h.wind,false);assert.equal(h.state.mode,'Coasting');
  h.drain();stopped(h);
  h.visible(false);h.click('wind-toggle');h.frame(30000);
  assert.equal(h.wind,true);assert.equal(h.raf.size,0);assert.equal(h.state.wind,0);
  h.visible(true);h.frames(10);
  assert.equal(h.elements['wind-speed'].value,'-65');assert.ok(h.state.wind<0);
  h.visible(false);h.click('reset');h.visible(true);h.drain();stopped(h);
});

test('normal manual Wind Off coasts; wind speed intervention never turns Wind Off back on',async()=>{
  const h=await running(),omega=h.state.omega,before=h.trace.stopCalls.length;
  h.click('wind-toggle');assert.equal(h.wind,false);assert.equal(h.state.omega,omega);assert.equal(h.trace.stopCalls.length,before);
  h.frame();assert.ok(h.state.omega>0);assert.equal(h.state.mode,'Coasting');assert.equal(h.trace.flow.object.visible,false);
  h.speed(-80);h.frame();assert.equal(h.wind,false);assert.equal(h.elements['wind-speed'].value,'-80');
  h.drain();stopped(h);h.visible(true);assert.equal(h.wind,false);assert.equal(h.trace.stopCalls.length,before);
});

test('Reset immediately stops, restores CAD pose and actually fits original camera and zoom',async()=>{
  const h=await running(),camera=h.trace.camera,initialPosition=camera.position.clone(),initialTarget=h.trace.orbit.target.clone();
  h.click('right');h.click('near');h.click('near');h.frame();assert.ok(camera.position.distanceTo(initialPosition)>.01);
  h.click('reset');stopped(h);assert.equal(h.state.phase,0);assert.ok(h.state.cylinders.every(c=>c.phase===0));
  close(camera.position.distanceTo(initialPosition),0);close(h.trace.orbit.target.distanceTo(initialTarget),0);
  h.frame();h.visible(false);h.visible(true);h.drain();stopped(h);
});

test('rotation, zoom and resize keep real swept CAD in view without changing world wind axis',async()=>{
  const h=await running(),axis={...h.trace.dynamicsConfig.axis};
  h.click('wind-toggle');h.drain();
  for(const dimensions of [[960,620],[390,570]]){
    h.resize(...dimensions);h.click('reset');h.frame();
    for(let turn=0;turn<8;turn++){
      h.click('right');h.frame();const camera=h.trace.camera,shaft=h.trace.cad.get('carrier-07-central-shaft').box.getCenter(new T.Vector3());
      for(const {box} of h.trace.cad.values())for(let angle=0;angle<24;angle++)for(const x of [box.min.x,box.max.x])for(const y of [box.min.y,box.max.y])for(const z of [box.min.z,box.max.z]){
        const point=new T.Vector3(x-shaft.x,y,z-shaft.z).applyAxisAngle(new T.Vector3(0,1,0),angle*Math.PI/12);point.x+=shaft.x;point.z+=shaft.z;point.project(camera);
        assert.ok(Math.abs(point.x)<1&&Math.abs(point.y)<1&&point.z>-1&&point.z<1,'Swept CAD clipped');
      }
    }
  }
  close(h.trace.dynamicsConfig.axis.x,axis.x);close(h.trace.dynamicsConfig.axis.z,axis.z);
  h.click('near');h.frame();h.click('far');h.frame();assert.equal(h.wind,false);
});

test('one shared RAF services controls and dynamics; coasting and safety settle to idle',async()=>{
  const h=viewer();h.preload();h.visible(false);await h.ready();h.drain();assert.equal(h.raf.size,0);
  const draws=h.trace.renders;h.elements['model-canvas'].fire('keydown',{key:'ArrowRight'});h.click('near');h.click('far');h.resize(900,620);
  assert.equal(h.raf.size,1);h.frame();assert.ok(h.trace.renders>draws);assert.equal(h.raf.size,0);
  h.visible(true);h.frames(90);assert.equal(h.raf.size,1);h.click('left');h.speed(-50);assert.equal(h.raf.size,1);
  h.click('wind-toggle');h.drain();stopped(h);assert.equal(h.trace.maxRAF,1);
  h.click('wind-toggle');h.frames(30);h.hidden(true);assert.equal(h.raf.size,0);stopped(h);
  h.hidden(false);h.drain();assert.equal(h.trace.maxRAF,1);
});

test('file/offline embedded mesh and fetch fallback retain the same 42-part engine',async()=>{
  assert.deepEqual(Buffer.from(offlineData,'base64'),glb,'The shipped offline mesh must match the GLB');
  for(const options of [{protocol:'file:',offlineData:true},{protocol:'file:'},{failFetch:true}]){
    const h=viewer(options);h.preload();h.visible(true);await h.ready();assert.equal(h.mode,'webgl');assert.equal(h.trace.cad.size,42);assert.equal(h.wind,true);
    assert.equal(h.trace.fetches,options.failFetch?1:0);assert.equal(h.trace.scripts.length,options.offlineData?0:1);
  }
});

test('without IntersectionObserver scroll bounds pause and resume only the selected wind',async()=>{
  const h=viewer({noIO:true,offscreen:true});await h.ready();h.drain();assert.equal(h.wind,false);
  h.scroll(true);assert.equal(h.wind,true);h.speed(-40);h.frames(60);
  h.scroll(false);assert.equal(h.raf.size,0);assert.equal(h.wind,true);
  h.frame(90000);h.scroll(true);h.frame();assert.deepEqual(h.trace.advances.at(-1),{dt:0,on:true,speed:-.4});
  h.click('wind-toggle');h.scroll(false);h.scroll(true);h.drain();stopped(h);
});

test('one scan waits for enough of the actual viewport, can replay at rest, and does not change wind',async()=>{
  const h=viewer(),beam=h.elements['scan-beam'];
  h.preload();h.visible(false);await h.ready();h.drain();
  assert.ok(beam.hidden);
  h.visible({isIntersecting:true,intersectionRatio:.05});h.frames(4);
  assert.ok(h.wind);assert.ok(beam.hidden);
  assert.ok(h.observers.some(o=>o.config.threshold?.includes(.32)),'observe the crossing as well as checking the ratio');
  h.visible({isIntersecting:true,intersectionRatio:.31});h.frames(4);
  assert.ok(beam.hidden);
  h.visible({isIntersecting:true,intersectionRatio:.32});h.frames(26);
  assert.ok(!beam.hidden&&parseFloat(beam.style.top)>0);
  h.frames(60);assert.ok(beam.hidden);
  h.visible(false);h.visible(true);h.frames(12);assert.ok(beam.hidden);
  h.click('reset');h.frame();h.click('effects-toggle');h.click('replay-scan');h.frames(18);
  assert.equal(beam.hidden,false);assert.equal(h.elements['effects-panel'].hidden,true);
  stopped(h);h.drain();assert.ok(beam.hidden);stopped(h);
  h.click('replay-scan');h.frames(5);h.reduced(true);h.drain();
  assert.ok(beam.hidden&&h.elements.effects.hidden);
  h.reduced(false);h.drain();assert.ok(beam.hidden);
  assert.equal(h.trace.maxRAF,1);
});

test('automatic scan and replay ease in and out, fading the beam over a 1.35 s pass',async()=>{
  const h=viewer(),beam=h.elements['scan-beam'];
  h.preload();h.visible(true);await h.ready();
  for(const replay of [false,true]){
    if(replay)h.click('replay-scan');
    h.frame(); // The first RAF after idle establishes the clock.
    const top=()=>parseFloat(beam.style.top),alpha=()=>Number(beam.style.opacity);
    const points=[],opacity=[];
    for(let i=0;i<=54;i++){
      if(i)h.frame(25);
      points.push(top());opacity.push(alpha());
    }
    // Compare equal 200 ms intervals without prescribing the easing curve.
    const travel=[4,23,42].map(i=>points[i+8]-points[i]);
    assert.ok(travel.every(d=>d>0)&&travel[1]>Math.max(travel[0],travel[2]));
    assert.ok(0<opacity[4]&&opacity[4]<opacity[27]);
    assert.ok(0<opacity[50]&&opacity[50]<opacity[27]);
    h.frame(25);assert.ok(beam.hidden);assert.ok(h.wind);
  }
});

test('light trails use the live pose, survive the viewport pause and fade independently of airflow',async()=>{
  const h=await running(),scene=h.trace.scene;
  const trail=scene.getObjectByName('Cylinder motion trace'),air=scene.getObjectByName('Illustrative wind volume');
  for(const mesh of [trail,air]){
    assert.ok(mesh.visible&&mesh.material.depthTest&&!mesh.material.depthWrite);
    assert.ok(mesh.geometry.attributes.position.array.every(Number.isFinite));
    assert.ok(mesh.geometry.attributes.color.array.every(x=>x>=0&&x<=1));
  }
  const buffers=[trail,air].map(m=>m.geometry.attributes.position.array.slice());
  h.visible(false);h.frame(60000);h.visible(true);h.frame();
  for(const [i,mesh] of [trail,air].entries())assert.deepEqual(mesh.geometry.attributes.position.array,buffers[i]);
  h.click('effect-volume');h.frame();assert.ok(!air.visible&&trail.visible&&h.trace.flow.object.visible);
  h.click('effect-trace');h.frame();assert.ok(!trail.visible&&h.wind);
  h.click('effect-trace');h.click('effect-volume');h.frames(10);
  assert.ok(air.visible&&trail.visible);
  h.click('wind-toggle');h.frame();
  assert.ok(!air.visible&&trail.visible&&h.state.omega>0);
  h.drain();assert.ok(!trail.visible);stopped(h);
  h.contextLost();assert.equal(trail.parent,null);assert.equal(air.parent,null);
  assert.ok(h.elements.effects.hidden);
});

test('parallax and the lighting switches cannot move the camera, set wind or change a stopped CAD pose',async()=>{
  const h=await running();
  h.click('reset');h.drain();
  const camera=h.trace.camera.matrixWorld.clone(),snapshot=JSON.stringify(h.state);
  const port=h.elements.viewport;
  port.fire('pointermove',{clientX:920,clientY:40,pointerType:'mouse'});
  h.frames(30);assert.ok(+port.style['--view-x']>.8&&+port.style['--view-y']<-.7);
  h.click('effect-parallax');h.click('effect-light');h.drain();
  assert.equal(+port.style['--view-x'],0);assert.equal(+port.style['--view-y'],0);
  h.click('effect-light');h.drain();
  assert.ok(h.trace.camera.matrixWorld.equals(camera));
  assert.equal(JSON.stringify(h.state),snapshot);stopped(h);
});

test('device tilt is opt-in, ignores jitter and cannot reactivate from a stale permission request',async()=>{
  const permission=deferred();
  let prompts=0;
  const h=await running({tilt:{requestPermission(){prompts++;return permission.promise}}});
  h.click('reset');h.drain();
  const toggle=h.elements['effect-tilt'];
  assert.equal(toggle.hidden,false);assert.equal(prompts,0);
  h.click('effect-tilt');h.visible(false);h.visible(true);permission.resolve('granted');await nextTurn();
  h.tilt(10,10);h.tilt(22,22);h.drain();
  assert.notEqual(toggle.getAttribute('aria-checked'),'true');
  h.click('effect-tilt');await nextTurn();h.tilt(10,10);h.tilt(22,22);h.drain();
  assert.equal(toggle.getAttribute('aria-checked'),'true');
  close(+h.elements.viewport.style['--view-x'],.75);
  h.tilt(22.01,22.01);assert.equal(h.raf.size,0);
  h.visible(false);h.tilt(0,0);assert.equal(h.raf.size,0);
  assert.equal(toggle.getAttribute('aria-checked'),'false');
  assert.equal(+h.elements.viewport.style['--view-x'],0);
  stopped(h);
});
