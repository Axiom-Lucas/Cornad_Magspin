// A close-up of the supplied assembly with a slow camera move, separate from the data replay.
window.MagSpinHero = (meshBytes, environment) => {
  const canvas = document.getElementById('hero-rotor');
  const T = window.MagnusThree;
  if (!canvas || !T) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let visible = false, frameId = 0, renderer, scene, camera, last, time = 0;
  let loading = false, failed = false;
  const center = new T.Vector3();
  function fail() {
    failed = true;
    canvas.classList.remove('ready');
    cancelAnimationFrame(frameId);
    renderer?.dispose();
  }
  async function load() {
    loading = true;
    const bytes = await meshBytes();
    const gltf = await new Promise((ok,bad) => new T.GLTFLoader().parse(bytes,'',ok,bad));
    renderer = new T.WebGLRenderer({canvas,antialias:true,alpha:true});
    renderer.setClearColor(0,0);
    renderer.outputColorSpace=T.SRGBColorSpace;
    renderer.toneMapping=T.ACESFilmicToneMapping;
    renderer.toneMappingExposure=.81;
    canvas.addEventListener('webglcontextlost',fail);
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(29,1,.02,8);
    scene.environment = environment(T,renderer);
    scene.add(gltf.scene);
    const box = new T.Box3().setFromObject(gltf.scene);
    box.getCenter(center);
    center.y += .044;
    const surfaces = {
      ceramic: [0x436984,.91,.24],
      graphite:[0x202934,.82,.34],
      carbon:  [0x1d2836,.68,.4],
      titanium:[0x8293a3,.92,.21],
      steel:   [0x8a96a4,.9,.25]
    };
    gltf.scene.traverse(node => {
      if (!node.isMesh) return;
      const m=node.material;
      const [color,metalness,roughness]=surfaces[node.userData.materialKey] || [0x909da8,.84,.24];
      m.color.setHex(color);
      m.metalness=metalness;
      m.roughness=roughness;
      m.envMapIntensity=.55;
    });
    function beam(color,power,x,y,z) {
      const light=new T.DirectionalLight(color,power);
      light.target.position.copy(center);
      light.position.set(x,center.y+y,z);
      scene.add(light,light.target);
    }
    beam(0xe2efff,3.4,-1,1.2,.3);
    beam(0x9acaff,6,1,.6,-.8);
    beam(0x86b7ff,2.1,-1,-.4,-.8);
    scene.add(new T.HemisphereLight(0xb9cce0,0x283449,.34));
    loading=false;
    update();
  }
  function draw(now) {
    frameId=0;
    if (!visible || document.hidden || !camera || failed) return;
    const w=canvas.clientWidth, h=canvas.clientHeight;
    if (!w || !h) return;
    if (last && !reduced.matches) time += Math.min(.08,(now-last)/1000);
    last=now;
    const scale=Math.min(devicePixelRatio || 1,1.6,Math.sqrt(3100000/(w*h)));
    if (canvas.width!==Math.floor(w*scale) || canvas.height!==Math.floor(h*scale)) {
      renderer.setPixelRatio(scale);
      renderer.setSize(w,h,false);
    }
    const azimuth=.47+.31*Math.sin(time*.16);
    const distance=Math.max(.91,1.26*h/w);
    const elevation=.33+.04*Math.sin(time*.19);
    camera.position.set(Math.sin(azimuth)*distance,center.y+elevation*distance,Math.cos(azimuth)*distance);
    camera.lookAt(center);
    camera.rotateZ(-.19);
    // Leave the original navigation clear as the rotor grows on wider screens.
    const shiftY=Math.max(.02,Math.min(.13,.42/distance-.33));
    camera.setViewOffset(w,h,-.22*w,-shiftY*h,w,h);
    renderer.render(scene,camera);
    if (!canvas.classList.contains('ready')) canvas.classList.add('ready');
    if (!reduced.matches) frameId=requestAnimationFrame(draw);
  }
  function update() {
    cancelAnimationFrame(frameId);
    last=0;
    if (!visible || document.hidden || loading || failed) return;
    if (!renderer) load().catch(fail);
    else frameId=requestAnimationFrame(draw);
  }
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(entries=>{
      const entry=entries[entries.length-1];
      visible=entry.isIntersecting && entry.intersectionRatio>0;
      update();
    },{rootMargin:'-86px 0px 0px'}).observe(canvas);
  } else {visible=true;update();}
  document.addEventListener('visibilitychange',update);
  window.addEventListener('resize',update);
  reduced.addEventListener?.('change',update);
};
