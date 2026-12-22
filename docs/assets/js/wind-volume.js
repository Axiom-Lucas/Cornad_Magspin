/* Illustrative stream sheets and airborne glints. These are not CFD samples,
   and their small visual deflections never feed into the rotor dynamics. */
(() => {
  'use strict';
  const tau=2*Math.PI;
  const clamp=x=>Math.min(1,Math.max(0,x));
  const smooth=x=>{const t=clamp(x);return t*t*(3-2*t)};
  // Crosswind depth, elevation, half-width and tint, in rotor-relative units.
  const sheets=[
    [-.68, .23,.047,.8],
    [ .29, .30,.045,.1],
    [-.32,-.04,.034,.5],
    [ .78, .06,.05, .25],
    [ .14,-.21,.038,.9]
  ];
  // Translucent edges, a narrow teal thread and its ice-blue catchlight.
  const offsets=[-1,-.24,-.09,0,.09,.22,1];
  const opacity=[0,.13,.21,1,.53,.15,0];
  const lanes=offsets.length,steps=68,rows=steps+1,span=2.85;
  const motes=36,sides=8,discSize=1+2*sides;

  function create(T,scene,{center,axis,radius,height,shaftCenter,cylinders}){
    const across=new T.Vector3(-axis.z,0,axis.x);
    const origin=new T.Vector3(shaftCenter.x,center.y,shaftCenter.z);
    const drums=cylinders.map(({box})=>{
      const p=box.getCenter(new T.Vector3()).sub(origin);
      return {x:p.x/radius,z:p.z/radius,r:(box.max.x-box.min.x)*.5/radius,
              along:0,across:0};
    });
    const eye=new T.Vector3(),forward=new T.Vector3(),right=new T.Vector3(),up=new T.Vector3();
    const delta=new T.Vector3(),normal=new T.Vector3(),point=new T.Vector3();
    const path=Array.from({length:rows},()=>new T.Vector3());
    const angle=Array.from({length:sides},(_,i)=>[Math.cos(tau*i/sides),Math.sin(tau*i/sides)]);
    // One indexed draw: the sheets and the small two-ring camera-facing discs
    // share a material, depth-test against the CAD and do not write depth.
    const firstDisc=sheets.length*rows*lanes,count=firstDisc+motes*discSize;
    const geometry=new T.BufferGeometry(),indices=[];
    const position=new T.Float32BufferAttribute(new Float32Array(count*3),3).setUsage(35048);
    const color=new T.Float32BufferAttribute(new Float32Array(count*4),4).setUsage(35048);
    geometry.setAttribute('position',position);geometry.setAttribute('color',color);
    for(let i=0;i<sheets.length;i++)for(let j=0;j<steps;j++)for(let k=0;k<lanes-1;k++){
      const a=(i*rows+j)*lanes+k,b=a+lanes;
      indices.push(a,b,a+1,a+1,b,b+1);
    }
    for(let i=0;i<motes;i++)for(let j=0;j<sides;j++){
      const c=firstDisc+i*discSize,a=c+1+j,b=c+1+(j+1)%sides;
      indices.push(c,a,b,a,a+sides,b,b,a+sides,b+sides);
    }
    geometry.setIndex(indices);
    const material=new T.MeshBasicMaterial({
      vertexColors:true,transparent:true,side:T.DoubleSide,depthTest:true,depthWrite:false,toneMapped:false
    });
    material.forceSinglePass=true;
    const mesh=new T.Mesh(geometry,material);
    mesh.name='Illustrative wind volume';mesh.frustumCulled=false;mesh.visible=false;
    scene.add(mesh);

    let travel=0,disposed=false;
    function clear(){
      mesh.visible=false;travel=0;
    }
    function update(dt,wind,camera,phase=0){
      if(disposed)return;
      across.set(-axis.z,0,axis.x);
      if(!camera||!Number.isFinite(wind)||!wind){clear();return}
      // Signed travel follows the same world axis and speed as airflow.js.
      const elapsed=Number.isFinite(dt)?Math.max(0,Math.min(.1,dt)):0;
      travel=(travel+elapsed*.85*wind/(2*span))%1;
      const strength=.32+.68*Math.sqrt(Math.min(1,Math.abs(wind)));
      camera.getWorldPosition(eye);camera.getWorldDirection(forward);
      right.setFromMatrixColumn(camera.matrixWorld,0).normalize();
      up.setFromMatrixColumn(camera.matrixWorld,1).normalize();
      const depth=delta.subVectors(origin,eye).dot(forward);
      const range=radius*(1.15+span*Math.abs(axis.dot(forward)));
      // Project each actual shaft position onto the fixed wind basis. Never
      // rotate the incoming flow with the user's camera or the carrier.
      const c=Math.cos(phase),s=Math.sin(phase);
      for(const drum of drums){
        const x=c*drum.x+s*drum.z,z=c*drum.z-s*drum.x;
        drum.along=x*axis.x+z*axis.z;
        drum.across=x*across.x+z*across.z;
      }
      for(let i=0;i<sheets.length;i++){
        const sheet=sheets[i],seed=i*2.39;
        // Smooth compact bends around the moving drums. The horizontal
        // coordinate is untouched, including when the wind reverses.
        for(let j=0;j<rows;j++){
          const x=span*(2*j/steps-1),wave=tau*(j/steps-travel)+seed;
          const z=sheet[0]+.048*Math.sin(2*wave),y=sheet[1]+.022*Math.sin(wave*2+1.2);
          let bend=0,rise=0;
          for(const drum of drums){
            const dx=(x-drum.along)/(drum.r*2.7),dz=(z-drum.across)/(drum.r*1.9);
            const q=1+dx*dx+dz*dz,weight=drum.r/(q*q);
            bend+=2.8*dz*weight;
            rise+=weight*(sheet[1]>.1?.18:-.16);
          }
          path[j].set(origin.x+radius*(axis.x*x+across.x*(z+bend)),
                      origin.y+height*(y+rise),origin.z+radius*(axis.z*x+across.z*(z+bend)));
        }
        for(let j=0;j<rows;j++){
          const p=path[j],u=j/steps;
          const d=delta.subVectors(p,eye).dot(forward),near=smooth(.5+(depth-d)/(2*range));
          delta.subVectors(path[Math.min(j+1,steps)],path[Math.max(j-1,0)]).normalize();
          normal.crossVectors(delta,forward);
          const facing=normal.length();
          normal.multiplyScalar(1/Math.max(.1,facing));
          const wave=.5+.5*Math.cos(3*tau*(u-travel)+seed);
          const edge=smooth(Math.min(u,1-u)*8),pulse=wave*wave;
          const alpha=strength*edge*(.22+.58*near)*(.42+.58*pulse)*smooth(facing*2)*smooth(d/radius-1);
          const width=radius*sheet[2]*(.8+.3*pulse+.26*(1-near));
          const blue=sheet[3]+.15*(1-near);
          for(let k=0;k<lanes;k++){
            const v=(i*rows+j)*lanes+k,r=width*offsets[k];
            position.setXYZ(v,p.x+normal.x*r,p.y+normal.y*r,p.z+normal.z*r);
            if(k===4)color.setXYZW(v,.68,1,1,opacity[k]*alpha);
            else color.setXYZW(v,.008+.038*blue,.38+.11*blue,.32+.45*blue,opacity[k]*alpha);
          }
        }
        // A sparse low-discrepancy distribution, advected along the same
        // paths. Fade before wrapping, never connect the two ends.
        for(let m=i;m<motes;m+=sheets.length){
          const tick=m*.61803398875+travel,u=tick-Math.floor(tick);
          const j=Math.min(steps-1,Math.floor(u*steps)),seed=m*4.137;
          point.lerpVectors(path[j],path[j+1],u*steps-j);
          point.y+=height*(.078*Math.sin(seed)+.014*Math.cos(tau*u+seed));
          point.addScaledVector(across,radius*.17*Math.cos(seed));
          const d=delta.subVectors(point,eye).dot(forward),near=smooth(.5+(depth-d)/(2*range));
          const alpha=strength*smooth(Math.min(u,1-u)*10)*(.24+.74*near)*smooth(d/radius-1);
          const size=radius*(.013+.005*Math.cos(1.73*seed))*(1.25-.25*near);
          const base=firstDisc+m*discSize;
          position.setXYZ(base,point.x,point.y,point.z);
          color.setXYZW(base,.01,.28,.32,alpha);
          for(let k=0;k<sides*2;k++){
            const outer=k>=sides,v=base+1+k,a=angle[k%sides],r=outer?size:size*.31;
            delta.copy(point).addScaledVector(right,a[0]*r).addScaledVector(up,a[1]*r);
            position.setXYZ(v,delta.x,delta.y,delta.z);
            color.setXYZW(v,.055,.57,.59,outer?0:alpha*.44);
          }
        }
      }
      position.needsUpdate=true;color.needsUpdate=true;mesh.visible=true;
    }
    function dispose(){
      if(disposed)return;
      clear();disposed=true;scene.remove(mesh);geometry.dispose();material.dispose();
    }
    return {update,clear,dispose};
  }
  window.MagSpinVolume={create};
})();
