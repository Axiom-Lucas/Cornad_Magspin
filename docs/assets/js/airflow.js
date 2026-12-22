/* Illustrative world-space airflow; procedural drift is not a flow simulation. */
(() => {
  'use strict';
  window.MagSpinAirflow={
    create(T,scene,options={}){
      const radius=Number.isFinite(options.radius)&&options.radius>0?options.radius:.26;
      const height=Number.isFinite(options.height)&&options.height>0?options.height:.47;
      const count=Math.max(1,Math.min(256,Math.round(Number.isFinite(options.count)?options.count:60)));
      const center=new T.Vector3(),axis=new T.Vector3(1,0,0);
      if(options.center)center.copy(options.center);
      if(options.axis)axis.set(options.axis.x,0,options.axis.z);
      if(axis.lengthSq()<1e-12)axis.set(1,0,0);
      axis.normalize();
      const across=new T.Vector3(-axis.z,0,axis.x);
      const segments=12,rows=segments+1,verticesPerTrail=rows*3,indicesPerTrail=segments*12;
      const span=radius*2.5,range=span*2;
      const geometry=new T.BufferGeometry();
      const positionAttribute=new T.Float32BufferAttribute(new Float32Array(count*verticesPerTrail*3),3);
      const colorAttribute=new T.Float32BufferAttribute(new Float32Array(count*verticesPerTrail*4),4);
      // WebGL DYNAMIC_DRAW, without requiring another exposed Three constant.
      positionAttribute.setUsage(35048);colorAttribute.setUsage(35048);
      geometry.setAttribute('position',positionAttribute);geometry.setAttribute('color',colorAttribute);
      geometry.setIndex(new Array(count*indicesPerTrail).fill(0));geometry.index.setUsage(35048);
      const positions=positionAttribute.array,colors=colorAttribute.array,indices=geometry.index.array;
      const material=new T.MeshBasicMaterial({
        color:0xffffff,vertexColors:true,transparent:true,opacity:1,
        depthTest:true,depthWrite:false,side:T.DoubleSide,toneMapped:false
      });
      const object=new T.Mesh(geometry,material);
      object.name='Illustrative airflow';object.frustumCulled=false;object.visible=false;
      object.castShadow=false;object.receiveShadow=false;
      scene.add(object);

      const initial=new Float32Array(count),along=new Float32Array(count);
      const lateral=new Float32Array(count),levels=new Float32Array(count),phases=new Float32Array(count);
      const lengths=new Float32Array(count),widths=new Float32Array(count),opacities=new Float32Array(count);
      const depths=new Float32Array(count),order=new Uint16Array(count);
      const cameraPosition=new T.Vector3(),cameraForward=new T.Vector3(),cameraRight=new T.Vector3();
      const point=new T.Vector3(),tangent=new T.Vector3(),view=new T.Vector3(),side=new T.Vector3();
      const lateralAmplitude=radius*.025,verticalAmplitude=height*.012;
      const lateralFrequency=1.1/radius,verticalFrequency=.8/radius;
      let seed=17321,disposed=false;
      function random(){
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        return seed/4294967296;
      }
      for(let i=0;i<count;i++){
        initial[i]=(((i*.61803398875+random()/count)%1)*2-1)*span;
        lateral[i]=(random()*2-1)*radius*1.2;
        levels[i]=(random()-.5)*height*.94;
        phases[i]=random()*Math.PI*2;
        lengths[i]=radius*(.28+.65*random());
        widths[i]=radius*(.006+.0045*random());
        opacities[i]=.65+.35*random();
      }

      function clear(){
        if(disposed)return;
        object.visible=false;geometry.setDrawRange(0,0);
        along.set(initial);depths.fill(0);positions.fill(0);colors.fill(0);indices.fill(0);
        for(let i=0;i<count;i++)order[i]=i;
        positionAttribute.needsUpdate=true;colorAttribute.needsUpdate=true;geometry.index.needsUpdate=true;
      }
      function update(dt,signedWindNormalized,camera){
        if(disposed)return;
        if(options.axis){axis.copy(options.axis).normalize();across.set(-axis.z,0,axis.x)}
        const wind=Number.isFinite(signedWindNormalized)?Math.max(-1,Math.min(1,signedWindNormalized)):0;
        if(!wind||!camera){
          object.visible=false;geometry.setDrawRange(0,0);return;
        }
        const step=Number.isFinite(dt)?Math.max(0,Math.min(.1,dt)):0;
        const travel=step*radius*.85*wind,strength=Math.sqrt(Math.abs(wind));
        camera.getWorldPosition(cameraPosition);camera.getWorldDirection(cameraForward);
        cameraRight.setFromMatrixColumn(camera.matrixWorld,0).normalize();
        const centerDepth=view.subVectors(center,cameraPosition).dot(cameraForward);
        const depthSpan=Math.max(radius*.1,span*Math.abs(axis.dot(cameraForward))+radius*1.24*Math.abs(across.dot(cameraForward))+height*.49*Math.abs(cameraForward.y));
        for(let i=0;i<count;i++){
          // Re-sample each short ribbon locally; wrapping never joins distant endpoints.
          const next=along[i]+travel;
          along[i]=((next+span)%range+range)%range-span;
          const fade=Math.max(0,Math.min(1,(span-Math.abs(along[i]))/(radius*.65)));
          const endpointFade=fade*fade*(3-2*fade);
          const density=Math.max(0,Math.min(1,(.55+.45*strength-i/count)*10));
          for(let j=0;j<rows;j++){
            const u=j/segments,forward=wind>0?u:1-u;
            // A short leading head and longer fading tail reverse with the signed wind.
            const taper=Math.sin(Math.PI*forward*forward);
            const x=Math.max(-span,Math.min(span,along[i]+(u-.5)*lengths[i]*(.5+.9*strength)));
            const angle=x*lateralFrequency+phases[i],tilt=x*verticalFrequency+phases[i]*1.37;
            const cross=lateral[i]+lateralAmplitude*Math.sin(angle);
            const y=levels[i]+verticalAmplitude*Math.cos(tilt);
            point.set(center.x+axis.x*x+across.x*cross,center.y+y,center.z+axis.z*x+across.z*cross);
            const depth=view.subVectors(point,cameraPosition).dot(cameraForward);
            if(j===segments/2)depths[i]=depth;
            const near=Math.max(0,Math.min(1,.5-(depth-centerDepth)/(depthSpan*2)));
            const slope=lateralAmplitude*lateralFrequency*Math.cos(angle);
            tangent.set(axis.x+across.x*slope,-verticalAmplitude*verticalFrequency*Math.sin(tilt),axis.z+across.z*slope);
            if(camera.isOrthographicCamera)view.copy(cameraForward).multiplyScalar(-1);
            else view.subVectors(cameraPosition,point);
            side.crossVectors(tangent,view);
            if(side.lengthSq()>1e-12)side.normalize();else side.copy(cameraRight);
            const halfWidth=widths[i]*taper*(.78+.22*strength)*(.75+.35*near);
            const edgeFade=Math.max(0,Math.min(1,(span-Math.abs(x))/(radius*.25)));
            // Depth affects the ink only, not the wind path or the strip width.
            const focus=near*near*(3-2*near);
            const alpha=(.20+.27*strength)*opacities[i]*(.45+.63*near)*density*endpointFade*edgeFade*taper*taper;
            for(let lane=0;lane<3;lane++){
              const vertex=i*verticesPerTrail+j*3+lane,p=vertex*3,c=vertex*4;
              const offset=(lane-1)*halfWidth;
              positions[p]=point.x+side.x*offset;
              positions[p+1]=point.y+side.y*offset;
              positions[p+2]=point.z+side.z*offset;
              colors[c]=.018+.19*(1-focus);colors[c+1]=.225+.21*(1-focus);colors[c+2]=.195+.24*(1-focus);
              colors[c+3]=lane===1?alpha:0;
            }
          }
        }
        // Stable insertion sort reuses the previous order and all typed storage.
        for(let i=1;i<count;i++){
          const trail=order[i],depth=depths[trail];let j=i-1;
          while(j>=0&&depths[order[j]]<depth){order[j+1]=order[j];j--;}
          order[j+1]=trail;
        }
        let cursor=0;
        for(let i=0;i<count;i++){
          const trail=order[i];
          if(.55+.45*strength<=trail/count)continue;
          const base=trail*verticesPerTrail;
          for(let j=0;j<segments;j++){
            for(let lane=0;lane<2;lane++){
              const a=base+j*3+lane,b=a+3;
              indices[cursor++]=a;indices[cursor++]=b;indices[cursor++]=a+1;
              indices[cursor++]=a+1;indices[cursor++]=b;indices[cursor++]=b+1;
            }
          }
        }
        positionAttribute.needsUpdate=true;colorAttribute.needsUpdate=true;geometry.index.needsUpdate=true;
        geometry.setDrawRange(0,cursor);object.visible=true;
      }
      function dispose(){
        if(disposed)return;
        clear();disposed=true;
        if(object.parent)object.parent.remove(object);
        geometry.dispose();material.dispose();
      }
      clear();
      return {update,clear,dispose,object};
    }
  };
})();
