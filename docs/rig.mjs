import * as T from './node_modules/three/build/three.module.js'
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
const Q=()=>new T.Quaternion()
const delta=(a,b)=>b.clone().sub(a)
const middle=(a,b)=>a.clone().lerp(b,.5)
const clamp=T.MathUtils.clamp
const deadZone=(v,t)=>Math.sign(v)*Math.max(0,Math.abs(v)-t)
const finite=p=>Number.isFinite(p?.x)&&Number.isFinite(p?.y)
const metric=p=>finite(p)&&Number.isFinite(p.z)
const cameraPoint=p=>V(p.x,-p.y,-p.z)
const aim=(a,b)=>Q().setFromUnitVectors(a.clone().normalize(),b.clone().normalize())
const zAxis=V(0,0,1)

// A zoom setting is relative to its physical/virtual camera. The long-edge
// focal ratios are initial estimates, not device-specific calibration.
function videoFocal(profile,ratio,crop,screen,world){
  const {wide,rear,zoom}=profile
  const base=wide ? .65 : rear ? .82 : .89
  const prior=base*clamp(Number.isFinite(zoom)?zoom:1,.5,10)*crop*Math.max(1,ratio)
  // For image point u and metric landmark (X,Z), u*(D-Z)=f*X+t.
  // Subtract pairs to eliminate translation, then fit f and D. Avoid
  // guessing focal length from an almost flat pose or a bad depth map.
  const rows=[]
  for(const i of [11,12,23,24,25,26,27,28]){
    const u=screen(i),v=world(i)
    if(u&&v)rows.push({u,v})
  }
  if(rows.length<4)return prior
  let xx=0,xu=0,uu=0,xz=0,uz=0,span=0
  for(let i=0;i<rows.length;i++){
    const {u,v}=rows[i]
    for(let j=0;j<i;j++){
      const {u:p,v:q}=rows[j]
      span=Math.max(span,Math.abs(v.z-q.z))
      for(const k of ['x','y']){
        const x=v[k]-q[k],d=p[k]-u[k],z=p[k]*q.z-u[k]*v.z
        xx+=x*x;xu+=x*d;uu+=d*d;xz+=x*z;uz+=d*z
      }
    }
  }
  const det=xx*uu-xu*xu
  if(span<.12||det<=.008*xx*uu)return prior
  const f=(uu*xz-xu*uz)/det,D=(xx*uz-xu*xz)/det
  if(!(f>prior*.66&&f<prior*1.5)||rows.some(({v})=>D-v.z<.25))return prior
  const residuals=rows.map(({u,v})=>u.clone().setZ(0).multiplyScalar(D-v.z).addScaledVector(v,-f).setZ(0))
  const mean=residuals.reduce((m,v)=>m.add(v),V()).divideScalar(rows.length)
  const error=Math.sqrt(residuals.reduce((s,r,i)=>s+r.distanceToSquared(mean)/(D-rows[i].v.z)**2,0)/rows.length)
  return T.MathUtils.lerp(prior,f,.8*(1-T.MathUtils.smoothstep(error,.005,.027)))
}

// Work in the plane of the delivered video, with equal units on both axes.
// Validate the shoulder-to-hip direction against the anatomical shoulder
// order. A spurious hip above the head must not turn the avatar upside down.
function torsoFrame(left,right,hips,eyes,worldUp){
  const axis=delta(left,right).setZ(0)
  const center=middle(left,right).setZ(0)
  const neck=delta(center,eyes)
  const width=axis.length()
  const up=hips&&delta(hips,center).setZ(0)
  const aligned=v=>v&&v.lengthSq()>1e-8&&
    axis.x*v.y-axis.y*v.x>.32*width*Math.hypot(v.x,v.y)
  const seen=aligned(up)&&up.length()>width*.42&&up.dot(neck)>0
  let angle=0
  if(seen)angle=Math.atan2(-up.x,up.y)
  else if(aligned(worldUp)&&Math.hypot(worldUp.x,worldUp.y)>.12&&worldUp.dot(neck)>0){
    angle=Math.atan2(-worldUp.x,worldUp.y)
  }else if(aligned(neck)&&width>.025){
    // A close-up can exclude both hips. Use the shoulder line when the
    // head is on the expected side, even when the person lies horizontally.
    angle=Math.atan2(axis.y,axis.x)
  }
  const lean=Q().setFromAxisAngle(zAxis,angle)
  return {lean,center,hips:seen?hips.clone().setZ(0):null}
}

// Filter one rigid torso measurement in camera space. Filtering local bone
// rotations separately used to pass hip jitter through both shoulders.
function stabilizeTorso(state,measurement,now){
  const {lean,chest,pelvis,center,hips,size}=measurement
  if(!state||now-state.time>500){
    return {...measurement,time:now,seen:center?now:-Infinity,weight:center?1:0}
  }
  const dt=clamp(now-state.time,8,110)
  state.time=now
  if(!center){
    state.pending=null
    state.hipPending=null
    if(now-state.seen<240)return state
  }
  const rotation=Math.max(state.lean.angleTo(lean),state.chest.angleTo(chest))
  const zoom=Math.abs(Math.log(size/state.size))
  const shift=center&&state.center?center.distanceTo(state.center)/state.size:0
  // A large change needs a second sample in the same direction. Alternating
  // outliers must not confirm one another, even at a low camera frame rate.
  if(center&&state.weight>0&&(rotation>.26||zoom>.16||shift>.09)){
    const last=state.pending
    if(!last||Math.max(last.lean.angleTo(lean),last.chest.angleTo(chest))>Math.max(.2,rotation*.75)||
       Math.abs(Math.log(last.size/size))>Math.max(.12,zoom*.75)||
       last.center.distanceTo(center)/state.size>Math.max(.07,shift*.75)){
      state.pending=measurement
      return state
    }
  }
  state.pending=null
  if(center)state.seen=now
  const gain=(change,low,high)=>1-Math.exp(-dt/T.MathUtils.lerp(145,22,T.MathUtils.smoothstep(change,low,high)))
  const fade=1-Math.exp(-dt/180)
  state.weight=T.MathUtils.lerp(state.weight,center?1:0,fade)
  const follow=center?gain(rotation,.045,.16):fade
  state.lean.slerp(lean,follow)
  state.chest.slerp(chest,follow)
  state.perspective=T.MathUtils.lerp(state.perspective,measurement.perspective,follow)
  state.lens=T.MathUtils.lerp(state.lens,measurement.lens,1-Math.exp(-dt/300))
  const hipTurn=state.pelvis.angleTo(pelvis)
  if(center&&hipTurn>.32&&(!state.hipPending||state.hipPending.angleTo(pelvis)>hipTurn*.75)){
    state.hipPending=pelvis
  }else{
    state.hipPending=null
    state.pelvis.slerp(pelvis,center?gain(hipTurn,.06,.24):fade)
  }
  state.size=T.MathUtils.lerp(state.size,size,center?gain(zoom,.025,.12):fade)
  if(center){
    if(state.center)state.center.lerp(center,gain(shift,.006,.045))
    else state.center=center
  }
  if(hips&&state.hips)state.hips.lerp(hips,gain(shift,.006,.045))
  else state.hips=hips
  return state
}

function basis(up,right){
  const y=up.clone().normalize(),z=right.clone().cross(y).normalize()
  return Q().setFromRotationMatrix(new T.Matrix4().makeBasis(y.clone().cross(z),y,z))
}
function faceRotation(face,points,point,across,center,inverseFocal){
  const matrix=face.facialTransformationMatrixes?.[0]?.data
  if(matrix?.length===16)return Q().setFromRotationMatrix(new T.Matrix4().extractRotation(new T.Matrix4().fromArray(matrix)))
  // Holistic gives a face mesh without a pose matrix. Use two independent
  // horizontal baselines and the nearly vertical chin-to-forehead axis.
  // Remove the change of apparent slope away from the optical centre.
  const axis=v=>v.addScaledVector(center,-v.z*inverseFocal)
  const eyes=axis(delta(point(points[33]),point(points[263])))
  const right=axis(across.clone()).normalize().add(eyes.normalize())
  if(!finite(points[152])||!finite(points[10]))return Q()
  const up=axis(delta(point(points[152]),point(points[10])))
  if(up.lengthSq()<1e-8||right.clone().cross(up).lengthSq()<1e-8)return Q()
  const rotation=basis(up,right)
  // A dense face crop describes apparent rotation relative to its local
  // viewing direction. Account for this ray when the face is high in frame.
  const nose=points[1]
  if(inverseFocal&&metric(nose)){
    const tip=point(nose)
    const bridge=middle(point(points[33]),point(points[263]))
    const confidence=T.MathUtils.smoothstep((tip.z-bridge.z)/Math.max(.001,across.length()),.1,.24)
    const towardLens=V(-center.x*inverseFocal,-center.y*inverseFocal,1).normalize()
    const correction=aim(zAxis,towardLens)
    rotation.premultiply(Q().slerp(correction,confidence*Math.min(.74,.28/Math.max(.001,Q().angleTo(correction)))))
  }
  return rotation
}

// Read the paw surface after the model's default blend shapes. The toes
// are rigid children of the foot, so these points share its local frame.
function pawSurface(positions,geometry,bones,foot,origin){
  const {skinIndex,skinWeight}=geometry.attributes
  const belongs=bones.map(b=>{
    for(let p=b;p;p=p.parent)if(p===foot)return true
    return false
  })
  const samples=[]
  for(let i=0;i<skinIndex.count;i++){
    let weight=0
    for(let j=4*i;j<4*i+4;j++)if(belongs[skinIndex.array[j]])weight+=skinWeight.array[j]
    if(weight<.98)continue
    const v=V().fromArray(positions,3*i).sub(origin)
    samples.push(v.x,v.y,v.z)
  }
  return new Float32Array(samples)
}

// Scan the undilated person mask below the shoe. A narrow band, bounded by
// the ankle and nearby foot landmarks, excludes most nearby legs and props.
function shoeEdge(mask,ankle,ends,ratio,size){
  if(!mask)return null
  const {width:w,height:h,pixels}=mask
  const xs=[ankle.x,...ends.map(p=>p.x)]
  const target=Math.max(...ends.map(p=>p.y))
  const margin=Math.min(.072,.1*size)/ratio
  const left=Math.max(0,Math.floor((Math.min(...xs)-margin)*w))
  const right=Math.min(w-1,Math.ceil((Math.max(...xs)+margin)*w))
  const start=Math.max(0,Math.floor((Math.min(ankle.y,target)-.025*size)*h))
  const end=Math.min(h-1,Math.ceil((target+.14*size)*h))
  const minRun=Math.max(2,Math.floor(margin*w*.38))
  let last=-1,rows=0
  for(let y=start;y<=end;y++){
    let run=0
    for(let x=left;x<=right&&run<minRun;x++)run=pixels[y*w+x]>.48?run+1:0
    if(run>=minRun){
      last=y
      rows++
    }else if(last>=0&&y-last>2)break
  }
  if(rows<3||last>=end-1||last/h<target-.025*size)return null
  return (last+1)/h
}
// Keep V15 framing at the shoulders and fade into full perspective by
// the elbows. Use the FBX bind positions so the blend follows the skin.
function bindArmProjection(geometry,bones,rest){
  const {position,skinIndex,skinWeight}=geometry.attributes
  const blend=new Float32Array(position.count*2)
  const point=V()
  for(const [channel,side] of ['L','R'].entries()){
    const name='upper_arm.'+side
    const start=rest[name],axis=delta(start,rest['forearm.'+side])
    axis.divideScalar(axis.lengthSq())
    const arm=bones.map(bone=>{
      for(let b=bone;b;b=b.parent)if(b.name===name)return true
      return false
    })
    for(let i=0;i<position.count;i++){
      let weight=0
      for(let j=4*i;j<4*i+4;j++){
        if(arm[skinIndex.array[j]])weight+=skinWeight.array[j]
      }
      if(weight===0)continue
      const along=point.fromBufferAttribute(position,i).sub(start).dot(axis)
      blend[i*2+channel]=weight*T.MathUtils.smoothstep(along,.1,.85)
    }
  }
  geometry.setAttribute('armProjection',new T.BufferAttribute(blend,2))
}
function configureMaterial(material,armView,mask,matcap){
  material.customProgramCacheKey=()=>mask?'canine-gold':'canine-base'
  material.onBeforeCompile=shader=>{
    // The shoulder plane stays at unit magnification. Blend inverse
    // depth so each body joint stays on its own projection ray. At full
    // perspective the body and tracked paws use the same pinhole camera.
    shader.uniforms.armView={value:armView}
    shader.vertexShader='attribute vec2 armProjection;\nuniform vec3 armView;\n'+
      shader.vertexShader.replace('#include <project_vertex>',`
        #include <project_vertex>
        if (!isOrthographic) {
          float bodyFactor = 2.0 * gl_Position.w / projectionMatrix[1][1];
          float inverseScale = max(0.32, mix(1.0, bodyFactor, armView.z));
          gl_Position.xy *= mix(bodyFactor / inverseScale, 1.0, dot(armProjection, armView.xy));
        }
      `)
    if(!mask)return
    // Sample the original gold matcap in view space after skinning.
    shader.uniforms.tattooMask={value:mask}
    shader.uniforms.goldMatcap={value:matcap}
    shader.fragmentShader='uniform sampler2D tattooMask;\nuniform sampler2D goldMatcap;\n'+
      shader.fragmentShader.replace('#include <opaque_fragment>',`
        float coverage = texture2D(tattooMask, vMapUv).r;
        vec2 reflected = normal.xy * 0.48 + 0.5;
        vec3 gold = texture2D(goldMatcap, reflected).rgb;
        outgoingLight = mix(outgoingLight, gold * vec3(1.0, 0.96, 0.89), coverage);
        #include <opaque_fragment>
      `)
  }
}
function smoothChestNormals(geometry,bones){
  // The FBX splits the chest into patches, including coincident vertices
  // with slightly different UVs. Share lighting across those boundaries.
  const {position,normal,skinIndex,skinWeight}=geometry.attributes
  const chestBones=new Set(bones.flatMap((bone,index)=>/^(Pecs|Nips)_[LR]$/.test(bone.name)?[index]:[]))
  const duplicates=new Map()
  for(let i=0;i<position.count;i++){
    const slot=i*4
    let chest=false
    for(let j=0;j<4;j++){
      if(skinWeight.array[slot+j]>0&&chestBones.has(skinIndex.array[slot+j]))chest=true
    }
    if(!chest)continue
    const key=[position.getX(i),position.getY(i),position.getZ(i)].join(',')
    const group=duplicates.get(key)
    if(group)group.push(i)
    else duplicates.set(key,[i])
  }
  for(const group of duplicates.values()){
    if(group.length<2)continue
    const directions=group.map(i=>V().fromBufferAttribute(normal,i))
    const average=directions.reduce((sum,n)=>sum.add(n),V()).normalize()
    // Keep deliberately sharp edges and separate surfaces intact.
    if(directions.some(n=>n.dot(average)<.94))continue
    for(const i of group)normal.setXYZ(i,average.x,average.y,average.z)
  }
  normal.needsUpdate=true
}

// Matrix skinning averages points on opposite sides of a turning elbow
// through its centre. Sample a rotation arc instead. All samples share
// the elbow pivot, and none are placed along the rigid forearm.
function elbowSkin(bones,byName,rest,side){
  const upper=byName['upper_arm.'+side],lower=byName['forearm.'+side]
  const a=bones.indexOf(upper),b=bones.indexOf(lower)
  const steps=8,arc=[a]
  for(let i=1;i<steps;i++){
    const sample=new T.Bone()
    sample.position.copy(lower.position)
    upper.add(sample)
    arc.push(bones.length)
    bones.push(sample)
  }
  arc.push(b)
  const spine=bones.indexOf(byName.Spine)
  const along=delta(rest[upper.name],rest['hand.'+side]).normalize()
  return {
    bind({position,skinIndex,skinWeight}){
      const ids=skinIndex.array,weights=skinWeight.array
      const point=V()
      for(let i=0;i<position.count;i++){
        const k=4*i
        if((ids[k]!==a&&ids[k]!==b)||!weights[k+1]||weights[k+2])continue
        // The FBX has one stray spine influence on each elbow.
        if(ids[k]===a&&ids[k+1]===spine&&point.fromBufferAttribute(position,i).distanceTo(rest[lower.name])<.12){
          weights[k]=1
          weights[k+1]=0
          continue
        }
        const other=ids[k]===a?b:a
        if(ids[k+1]!==other)continue
        // Even out abrupt weight changes within the 11 cm elbow band,
        // including the tucked fur. Leave single-bone vertices untouched.
        const distance=point.fromBufferAttribute(position,i).sub(rest[lower.name]).dot(along)
        const w=ids[k]===b?weights[k]:weights[k+1]
        const t=T.MathUtils.lerp(w,T.MathUtils.smoothstep(distance,-.055,.055),.65)*steps
        const j=Math.min(Math.floor(t),steps-1)
        ids[k]=arc[j]
        ids[k+1]=arc[j+1]
        weights[k]=1-(t-j)
        weights[k+1]=t-j
      }
    },
    update(){
      for(let i=1;i<steps;i++){
        const sample=bones[arc[i]]
        sample.quaternion.identity().slerp(lower.quaternion,i/steps)
        sample.scale.setScalar(T.MathUtils.lerp(1,lower.scale.x,i/steps))
      }
    }
  }
}

export async function downloadModel(url,expectedBytes,progress){
  const response=await fetch(url)
  if(!response.ok||!response.body)throw Error('模型下载失败')
  // Local streaming servers may omit Content-Length. In that case use
  // the packaged file size, counting compressed bytes before decoding.
  const total=Number(response.headers.get('content-length'))||expectedBytes
  let received=0
  progress(0)
  return response.body.pipeThrough(new TransformStream({
    transform(chunk,controller){
      received+=chunk.byteLength
      progress(Math.min(99,Math.floor(received/total*100)))
      controller.enqueue(chunk)
    },
    flush(){progress(100)}
  }))
}

async function loadModel(data,scene,progress,armView){
  progress('解析模型',0)
  await new Promise(resolve=>setTimeout(resolve,0))
  const view=new DataView(data), decoder=new TextDecoder()
  if(decoder.decode(new Uint8Array(data,0,4))!=='CM07')throw Error('角色数据版本不匹配')
  let offset=4
  const int=()=>{offset+=4;return view.getInt32(offset-4,true)}
  const float=()=>{offset+=4;return view.getFloat32(offset-4,true)}
  const short=()=>{offset+=2;return view.getUint16(offset-2,true)}
  const string=()=>{const n=view.getUint8(offset++);offset+=n;return decoder.decode(new Uint8Array(data,offset-n,n))}
  const bones=[],rest={},byName={},soles={}
  const root=new T.Group()
  scene.add(root)
  const n=int()
  for(let i=0;i<n;i++){
    const b=new T.Bone()
    b.name=string()
    const parent=int()
    rest[b.name]=V(float(),float(),float())
    b.position.copy(rest[b.name])
    if(parent>=0)b.position.sub(rest[bones[parent].name])
    ;(bones[parent]||root).add(b)
    bones.push(b)
    byName[b.name]=b
  }
  const elbows=['L','R'].map(side=>elbowSkin(bones,byName,rest,side))
  root.updateMatrixWorld(true)
  const skeleton=new T.Skeleton(bones),textures={},shapes={},morphs={}
  const shapeLayers={}
  const pending=[]
  const loadTexture=(id,color=true)=>{
    const texture=new T.Texture()
    pending.push({id,texture})
    if(color)texture.colorSpace=T.SRGBColorSpace
    return texture
  }
  const count=int()
  for(let i=0;i<count;i++){
    const name=string(),size=int(),geo=new T.BufferGeometry()
    const positions=new Float32Array(size*3),uv=new Float32Array(size*2),indices=new Uint16Array(size*4),weights=new Float32Array(size*4)
    for(let j=0;j<size;j++){
      for(let k=0;k<3;k++)positions[j*3+k]=float()
      for(let k=0;k<2;k++)uv[j*2+k]=float()
      for(let k=0;k<4;k++)indices[j*4+k]=short()
      for(let k=0;k<4;k++)weights[j*4+k]=float()
    }
    const pos=new T.BufferAttribute(positions,3)
    geo.setAttribute('position',pos)
    geo.setAttribute('uv',new T.BufferAttribute(uv,2))
    geo.setAttribute('skinIndex',new T.BufferAttribute(indices,4))
    geo.setAttribute('skinWeight',new T.BufferAttribute(weights,4))
    bindArmProjection(geo,bones,rest)
    if(name==='Body')for(const elbow of elbows)elbow.bind(geo.attributes)
    const materials=[],triangles=[],groups=int()
    for(let j=0;j<groups;j++){
      const id=string(),len=int()
      if(!len)continue
      textures[id]??=loadTexture(id)
      geo.addGroup(triangles.length,len,materials.length)
      const material=new T.MeshLambertMaterial({map:textures[id],side:name==='Body'?T.FrontSide:T.DoubleSide})
      if(id==='BodyMaterial_Base_color')configureMaterial(material,armView,loadTexture('TattooMask',false),loadTexture('GoldMatcap'))
      else configureMaterial(material,armView)
      materials.push(material)
      for(let k=0;k<len;k++)triangles.push(short())
    }
    geo.setIndex(triangles)
    const mesh=new T.SkinnedMesh(geo,materials)
    mesh.name=name
    mesh.frustumCulled=false
    mesh.bind(skeleton,new T.Matrix4())
    mesh.bindMode=T.DetachedBindMode
    scene.add(mesh)
    const channels=int()
    const controls=morphs[name]=Object.create(null)
    const animated=[]
    const bindPose=positions.slice()
    const applyShape=(shape,weight)=>{
      for(let j=0;j<shape.ids.length;j++){
        const k=shape.ids[j]
        for(let a=0;a<3;a++)positions[k+a]+=shape.values[j*3+a]*weight
      }
    }
    for(let j=0;j<channels;j++){
      const key=string(),weight=float()
      // A vertex id fits in 16 bits, but its xyz offset may exceed 65535.
      const len=int(),ids=new Uint32Array(len),values=new Float32Array(len*3)
      for(let k=0;k<len;k++){
        ids[k]=short()*3
        for(let a=0;a<3;a++)values[k*3+a]=float()
      }
      const shape=controls[key]={ids,values,weight}
      if(weight)applyShape(shape,weight)
      // The FBX includes multiple expression sets. Drive one compatible
      // set per signal to avoid doubling the displacement from a blink.
      if(name==='Body'&&((j>=280&&j<=327)||/^Mouth(Dimple|Stretch)(Left|Right)$/.test(key))){
        const signal=key.replace(/(Left|Right)$/,s=>s==='Left'?'Right':'Left')
        const mapped=signal[0].toLowerCase()+signal.slice(1)
        shapes[mapped]=shape
        animated.push(mapped)
      }
    }
    const restingPose=positions.slice()
    if(name==='Body')for(const side of ['L','R']){
      const foot='foot.'+side
      soles[side]=pawSurface(restingPose,geo,bones,byName[foot],rest[foot])
    }
    const active=new Set(animated.map(key=>shapes[key]))
    const updateNormals=()=>{
      geo.computeVertexNormals()
      if(name==='Body')smoothChestNormals(geo,bones)
    }
    shapeLayers[name]={
      set(key,value){
        const shape=controls[key]
        if(!shape||!Number.isFinite(value))throw Error('无效的形变名称或权重')
        shape.weight=clamp(value,0,1)
        positions.set(bindPose)
        for(const item of Object.values(controls)){
          if(!active.has(item)&&item.weight)applyShape(item,item.weight)
        }
        restingPose.set(positions)
        for(const item of active)if(item.weight)applyShape(item,item.weight)
        pos.needsUpdate=true
        updateNormals()
      }
    }
    updateNormals()
    progress('解析模型',Math.round(offset/data.byteLength*100))
    // Allow the browser to paint the stage before parsing the next mesh.
    await new Promise(resolve=>setTimeout(resolve,0))
    if(animated.length){
      // Update positions before Three.js uploads the geometry for this frame.
      root.userData.setExpression=(expression,reset=false)=>{
        positions.set(restingPose)
        for(const key of animated){
          const s=shapes[key]
          const rate=reset?1:key.startsWith('eyeBlink') ? .85 : .62
          s.weight+=(clamp(expression[key]||0,0,1)-s.weight)*rate
          if(s.weight<.002)continue
          applyShape(s,s.weight)
        }
        pos.needsUpdate=true
      }
    }
  }
  if(offset!==data.byteLength)throw Error('角色数据长度异常')
  progress('加载贴图',0)
  await new Promise(resolve=>setTimeout(resolve,0))
  let loaded=0
  const loader=new T.ImageLoader()
  await Promise.all(pending.map(async({id,texture})=>{
    texture.image=await loader.loadAsync(id+'.jpg')
    texture.needsUpdate=true
    loaded++
    progress('加载贴图',Math.round(loaded/pending.length*100))
  }))
  return {root,rest,bones:byName,shapes,morphs,shapeLayers,elbows,soles}
}
export async function createRig(canvas,progress=()=>{}){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true})
  // The preview uses one viewport height as its unit. resize() sets
  // the horizontal span to the aspect ratio to keep pixels square.
  const scene=new T.Scene(),previewCamera=new T.OrthographicCamera(-.5,.5,.5,-.5,.01,10)
  previewCamera.position.z=4
  const camera=new T.PerspectiveCamera(55,1,.01,30)
  let focal=1
  const light=new T.DirectionalLight(0xfff4eb,2.05)
  light.position.set(-2,4,3)
  const rim=new T.DirectionalLight(0xa6b5ff,2.8)
  rim.position.set(1,2,-2)
  scene.add(light,rim,new T.HemisphereLight(0xfffaff,0xe0d7ff,1.65))
  const compressed=await downloadModel('canine.bin?v=7',24950146,n=>progress('模型加载中',n))
  const data=await new Response(compressed.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  // x/y are the tracked left/right arms. z is shared by the remaining mesh.
  const armView=new T.Vector3()
  const {root,rest,bones,shapes,morphs,shapeLayers,elbows,soles}=await loadModel(data,scene,progress,armView)
  function render(clip,view=camera){
    for(const elbow of elbows)elbow.update()
    if(clip){
      // Scissor in renderer units so the saved PNG has the same protected
      // region as the preview, including on a high-DPI mirrored front camera.
      const {x:w,y:h}=renderer.getSize(new T.Vector2())
      renderer.clear()
      renderer.setScissor(clip.left*w,0,(clip.right-clip.left)*w,h)
      renderer.setScissorTest(true)
    }
    renderer.render(scene,view)
    if(clip)renderer.setScissorTest(false)
  }
  // Render the current pose into the photo at camera resolution without
  // keeping a full 4K multisampled depth and color buffer on the phone.
  // Offset only the viewport, preserving the body's projection matrix.
  let lastClip
  function drawPhoto(ctx){
    const {width,height}=ctx.canvas
    const tw=canvas.width,th=canvas.height
    ctx.save()
    try{
      if(lastClip){
        ctx.beginPath()
        ctx.rect(lastClip.left*width,0,(lastClip.right-lastClip.left)*width,height)
        ctx.clip()
      }
      for(let y=0;y<height;y+=th)for(let x=0;x<width;x+=tw){
        renderer.setViewport(-x,th+y-height,width,height)
        renderer.render(scene,camera)
        ctx.drawImage(canvas,x,y)
      }
    }finally{
      ctx.restore()
      renderer.setViewport(0,0,tw,th)
      render(lastClip)
    }
  }
  let aspect=1,scale=1,first=true,leftIndex=12
  function resize(outputWidth=0,outputHeight=outputWidth){
    const width=canvas.clientWidth||innerWidth,height=canvas.clientHeight||innerHeight
    aspect=outputWidth?outputWidth/outputHeight:width/height
    if(outputWidth){
      renderer.setPixelRatio(1)
      renderer.setSize(outputWidth,outputHeight,false)
    }else{
      renderer.setPixelRatio(Math.min(devicePixelRatio,1.5,1280/Math.max(width,height)))
      renderer.setSize(width,height,false)
    }
    previewCamera.left=-aspect/2
    previewCamera.right=aspect/2
    previewCamera.updateProjectionMatrix()
    camera.aspect=aspect
    camera.updateProjectionMatrix()
  }
  function projectPoint(position,perspective=1){
    const p=position.clone().project(camera)
    const depth=Math.max(.32,1+armView.z*((camera.position.z-position.z)/focal-1))
    return {x:.5+T.MathUtils.lerp(position.x/(aspect*depth),p.x/2,perspective),
      y:.5-T.MathUtils.lerp(position.y/depth,p.y/2,perspective)}
  }
  function rotate(name,target,rate=.6){
    const b=bones[name]
    b.quaternion.slerp(b.parent.getWorldQuaternion(Q()).invert().multiply(target),first?1:rate)
  }
  const sides=['L','R']
  const fingers=['thumb','f_index','f_middle','f_ring','f_pinky']
  const palmFrames={}
  const armState={}
  let torso
  const restingArms={}
  const joint=(side,finger,j)=>finger+'.0'+j+'.'+side
  for(const side of sides){
    const base=f=>rest[joint(side,f,1)]
    palmFrames[side]=basis(delta(rest['hand.'+side],base('f_middle')),delta(base('f_pinky'),base('f_index')))
    // The FBX bind pose is A-shaped. Use its bone directions, not the
    // absolute quaternions from Unity's horizontal Humanoid reference.
    const sign=side==='L'?-1:1
    const upper=aim(bones['forearm.'+side].position,V(.115*sign,-.25,.01))
    const lower=aim(bones['hand.'+side].position,V(-.004*sign,-.22,.075).applyQuaternion(upper.clone().invert()))
    restingArms[side]={upper,lower}
  }
  function relaxArm(side,dt){
    const rate=first?1:1-Math.exp(-dt/70)
    const i=sides.indexOf(side)
    armView.setComponent(i,armView.getComponent(i)*(1-rate))
    const upper=bones['upper_arm.'+side],lower=bones['forearm.'+side],palm=bones['hand.'+side]
    upper.quaternion.slerp(restingArms[side].upper,rate)
    lower.quaternion.slerp(restingArms[side].lower,rate)
    palm.quaternion.slerp(Q(),rate)
    for(const f of fingers)for(let j=1;j<=3;j++)bones[joint(side,f,j)].quaternion.slerp(Q(),rate)
    delete armState[side]
  }

  // About 150 degrees of elbow flexion keeps the wrist outside the biceps.
  const minReach=(a,b)=>Math.sqrt(a*a+b*b+2*a*b*Math.cos(2.65))
  function bendArm(reach,guide,a,b){
    const length=clamp(reach.length(),minReach(a,b),a+b)
    const axis=reach.lengthSq()>1e-10?reach.clone().normalize():V(0,0,1)
    const along=(a*a-b*b+length*length)/(2*length)
    const bend=guide.clone().projectOnPlane(axis)
    if(bend.lengthSq()<1e-8)bend.copy(V(1,0,0).projectOnPlane(axis))
    if(bend.lengthSq()<1e-8)bend.copy(V(0,-1,0).projectOnPlane(axis))
    const upper=axis.clone().multiplyScalar(along).addScaledVector(bend.normalize(),Math.sqrt(Math.max(0,a*a-along*along)))
    return {upper,lower:axis.multiplyScalar(length).sub(upper)}
  }

  // In avatar units each point in the camera image defines a ray. Start
  // from the measured metric bone directions and fit the two fixed lengths
  // to those rays. A nearly end-on bone retains its signed depth.
  function fitArm(side,base,elbow,wrist,upper3,lower3,depth,state){
    const a=bones['forearm.'+side].position.length()
    const b=bones['hand.'+side].position.length()
    const lens=delta(base,camera.position).divideScalar(scale)
    const ray=p=>V(p.x,p.y,-focal).normalize()
    const elbowRay=elbow&&ray(elbow),wristRay=wrist&&ray(wrist)
    const atDepth=(ray,z)=>lens.clone().addScaledVector(ray,(z-lens.z)/ray.z)
    const closest=(p,ray)=>lens.clone().addScaledVector(ray,delta(lens,p).dot(ray))
    const sign=side==='L'?-1:1
    const chest=bones.Chest.getWorldQuaternion(Q())
    const restBend=V(sign*.45,-1,-.3).applyQuaternion(chest)
    let upper,lower
    if(elbow){
      upper=upper3||atDepth(elbowRay,elbow.z)
      if(upper.lengthSq()<1e-7)upper=state.upper?.clone()||restBend.clone()
      upper.setLength(a)
      if(wrist){
        lower=lower3||atDepth(wristRay,depth).sub(upper)
      }
      if(!lower||lower.lengthSq()<1e-7)lower=state.lower?.clone()||V(0,-1,.45).applyQuaternion(chest)
      lower.setLength(b)
    }else{
      // Two-bone IK when the elbow disappears. Retain the last bend plane
      // through straight extension, where a cross product is ill-conditioned.
      const ik=bendArm(atDepth(wristRay,depth),state.pole||restBend,a,b)
      upper=ik.upper
      lower=ik.lower
    }
    const measuredUpper=upper.clone(),measuredLower=lower.clone()
    // Alternate between closest points on the rays and length-constrained
    // directions. A soft 3D prior tolerates different human/avatar proportions.
    for(let i=0;i<12;i++){
      const e=elbowRay&&closest(upper,elbowRay)
      const w=wristRay&&closest(upper.clone().add(lower),wristRay)
      const goal=measuredUpper.clone().multiplyScalar(.13)
      if(e)goal.add(e)
      if(w)goal.addScaledVector(delta(lower,w),1.6)
      if(goal.lengthSq()>1e-9)upper.copy(goal).setLength(a)
      if(w){
        const forearm=delta(upper,w).addScaledVector(measuredLower,.08)
        if(forearm.lengthSq()>1e-9)lower.copy(forearm).setLength(b)
      }
    }
    // Place the wrist on the closest reachable point of its viewing ray.
    // Near full extension solve the ray/sphere intersection along the ray
    // so that limiting the reach does not displace the hand sideways.
    const reach=upper.clone().add(lower)
    if(wristRay){
      const center=closest(V(),wristRay)
      const halfChord=Math.sqrt(Math.max(0,(a+b)**2-center.lengthSq()))
      const along=delta(center,reach).dot(wristRay)
      reach.copy(center).addScaledVector(wristRay,clamp(along,-halfChord,halfChord))
    }
    const axis=reach.clone().normalize()
    const guide=upper.clone().projectOnPlane(axis)
    const ik=bendArm(reach,guide.lengthSq()>.00001?guide:state.pole||restBend,a,b)
    upper=ik.upper
    lower=ik.lower
    const pole=upper.clone().projectOnPlane(axis)
    if(pole.length()>.045)state.pole=pole.normalize()
    state.upper=upper
    state.lower=lower
    return {upper,lower}
  }

  function rotateArm(side,upperDir,lowerDir,state,dt){
    const upper='upper_arm.'+side,lower='forearm.'+side
    const u=bones[lower].position,v=bones['hand.'+side].position
    const frame=bones[upper].parent.getWorldQuaternion(Q())
    const swing=aim(u.clone().applyQuaternion(frame),upperDir).multiply(frame)
    if(state){
      // Align the bind-pose elbow hinge with the measured bend plane.
      // Ease out of the plane constraint near extension to avoid roll flips.
      const axis=upperDir.clone().normalize()
      const normal=axis.clone().cross(lowerDir.clone().normalize())
      const reference=u.clone().cross(v).normalize().applyQuaternion(swing)
      const turn=Math.atan2(axis.dot(reference.clone().cross(normal)),reference.dot(normal))
      const strength=T.MathUtils.smoothstep(normal.length(),.14,.55)
      const previous=state.roll??0
      const difference=Math.atan2(Math.sin(turn-previous),Math.cos(turn-previous))
      const target=clamp(previous+difference,-1.35,1.35)*strength
      const rate=1-Math.exp(-dt/70)
      state.roll=T.MathUtils.lerp(state.roll??target,target,rate)
      swing.premultiply(Q().setFromAxisAngle(axis,state.roll))
    }
    rotate(upper,swing,1)
    const bendRotation=aim(v.clone().applyQuaternion(swing),lowerDir).multiply(swing)
    rotate(lower,bendRotation,1)
    return bendRotation
  }

  function posePreviewArm(side,elbow,wrist){
    const base=bones['upper_arm.'+side].getWorldPosition(V())
    const a=bones['forearm.'+side].position.length()*scale
    const b=bones['hand.'+side].position.length()*scale
    const {upper,lower}=bendArm(delta(base,wrist),delta(base,elbow),a,b)
    return rotateArm(side,upper,lower)
  }
  function twistForearm(side,bend,palmRotation,state,dt){
    const forearm=bones['forearm.'+side]
    const axis=bones['hand.'+side].position.clone().normalize()
    const previous=state.twist??0
    let target=0
    if(palmRotation){
      // Decompose the hand's rotation relative to the bent forearm.
      // Only the component around the bone axis belongs to the forearm.
      const relative=bend.clone().invert().multiply(palmRotation)
      const axial=V(relative.x,relative.y,relative.z).dot(axis)
      const strength=Math.hypot(axial,relative.w)
      const angle=2*Math.atan2(axial,relative.w)
      const difference=Math.atan2(Math.sin(angle-previous),Math.cos(angle-previous))
      // Near a 180-degree bend the twist is ambiguous. Keep the last
      // reliable direction and unwrap across the quaternion sign change.
      target=previous+difference*T.MathUtils.smoothstep(strength,.08,.32)
      target=clamp(target,-Math.PI,Math.PI)
    }
    const rate=first?1:1-Math.exp(-Math.max(1,dt)/(palmRotation?22:95))
    state.twist=T.MathUtils.lerp(previous,target,rate)
    // One rigid rotation for the entire forearm. The wrist keeps the
    // remaining bend through its world-space palm target.
    forearm.quaternion.multiply(Q().setFromAxisAngle(axis,state.twist))
    // Let the humerus rotate around the shoulder-to-elbow axis too.
    // Cancel that rotation in the child's local frame so neither the
    // wrist target nor the rigid forearm's world rotation changes.
    const share=Q().setFromAxisAngle(forearm.position.clone().normalize(),state.twist*.42)
    forearm.parent.quaternion.multiply(share)
    forearm.quaternion.premultiply(share.invert())
  }

  function trackPalm(side,hand,state,rate){
    // The hand graph describes the fingers relative to its wrist. World
    // translation comes from the body graph, including when hands cross.
    const usable=h=>h?.length===21&&delta(h[17],h[5]).cross(delta(h[0],h[9])).lengthSq()>1e-10
    let h=hand?.world?.length===21&&hand.world.every(metric)?hand.world.map(cameraPoint):null
    if(!usable(h))h=hand?.screen
    if(!usable(h)){
      state.rotation=null
      return null
    }
    const observed=basis(delta(h[0],h[9]),delta(h[17],h[5]))
    const rotation=observed.clone().multiply(palmFrames[side].clone().invert())
    // The avatar has longer metacarpals than some tracked hands. Fit the
    // middle knuckle to its image ray using rotation around the solved
    // wrist, with a bounded correction to the measured 3D palm direction.
    if(hand.screen[9]){
      const palm=bones['hand.'+side]
      const knuckle=bones[joint(side,'f_middle',1)].position.clone().applyQuaternion(rotation)
      const lens=delta(palm.getWorldPosition(V()),camera.position).divideScalar(scale)
      const target=hand.screen[9]
      const ray=V(target.x,target.y,-focal).normalize()
      const fitted=knuckle.clone()
      for(let i=0;i<10;i++){
        const distance=delta(lens,fitted).dot(ray)
        fitted.copy(lens).addScaledVector(ray,distance).setLength(knuckle.length())
      }
      rotation.premultiply(Q().rotateTowards(aim(knuckle,fitted),.44))
    }
    state.rotation??=rotation.clone()
    state.rotation.slerp(rotation,rate)
    return {h,inverse:observed.invert()}
  }
  function animateHand(side,tracked,state){
    const palm=bones['hand.'+side],frame=palmFrames[side]
    if(!tracked){
      palm.quaternion.slerp(Q(),.3)
      for(const f of fingers)for(let j=1;j<=3;j++)bones[joint(side,f,j)].quaternion.slerp(Q(),.4)
      return
    }
    rotate(palm.name,state.rotation,1)
    // Stop a low-confidence palm normal folding the paw into the forearm.
    const axis=palm.position.clone().normalize()
    const direction=axis.clone().applyQuaternion(palm.quaternion)
    const excess=axis.angleTo(direction)-Math.PI/2
    if(excess>0)palm.quaternion.premultiply(Q().rotateTowards(aim(direction,axis),excess))
    const {h,inverse}=tracked
    const flexAxis=V(side==='L'?1:-1,0,0).applyQuaternion(frame)
    fingers.forEach((finger,i)=>{
      const segments=[1,2,3].map(j=>delta(h[i*4+j],h[i*4+j+1]).applyQuaternion(inverse))
      if(segments.some(v=>v.lengthSq()<1e-8))return
      const name=j=>joint(side,finger,j)
      const direction=segments[0].normalize()
      const base=delta(rest[name(1)],rest[name(2)]).normalize()
      const swing=aim(base,direction.clone().applyQuaternion(frame))
      const limit=i===0 ? .75 : 1.05
      bones[name(1)].quaternion.slerp(Q().rotateTowards(swing,limit),first?1:.65)
      for(let j=2;j<=3;j++){
        const a=segments[j-2],b=segments[j-1]
        let rotation
        if(i===0){
          const turn=aim(a.clone().applyQuaternion(frame),b.clone().applyQuaternion(frame))
          rotation=Q().rotateTowards(turn,.65)
        }else{
          // A finger bends around its knuckle, even if seen edge-on. Use
          // the 3D angle, with the bend direction set by the model hand.
          const bend=deadZone(a.angleTo(b),.06)
          rotation=Q().setFromAxisAngle(flexAxis,Math.min(bend,j===2?1.4:.95))
        }
        bones[name(j)].quaternion.slerp(rotation,first?1:.65)
      }
    })
  }

  function assignHands(hands,point,wrists){
    const candidates=[]
    for(const [i,points] of (hands?.landmarks??[]).entries()){
      if(!points?.length||!points.every(finite))continue
      candidates.push({
        wrist:point(points[0]),screen:points.map(point),world:hands.worldLandmarks?.[i],
        side:hands.handedness?.[i]?.[0]?.categoryName,modelSide:hands.sides?.[i]
      })
    }
    // Holistic assigns each hand to its pose arm. Keep that identity
    // through crossing wrists rather than associating by screen distance.
    if(hands?.sides)return Object.fromEntries(candidates.filter(c=>sides.includes(c.modelSide)).map(c=>[c.modelSide,c]))
    const cost=(candidate,side)=>{
      const distance=p=>Math.hypot(p.x-candidate.wrist.x,p.y-candidate.wrist.y)/scale
      const previous=armState[side]?.hand?.wrist
      const reference=wrists[side]
      const shoulder=bones['upper_arm.'+side].getWorldPosition(V())
      const expected=candidate.side==='Right'?'L':candidate.side==='Left'?'R':null
      const spatial=distance(shoulder)
      const poseCost=reference&&distance(reference)<.4?distance(reference):spatial
      return (previous?Math.min(distance(previous),.45)*.55:0)+poseCost+(expected&&expected!==side ? .06 : 0)
    }
    const result={}
    if(candidates.length===2){
      const [a,b]=candidates
      const normal=cost(a,'L')+cost(b,'R')<=cost(a,'R')+cost(b,'L')
      result.L=normal?a:b
      result.R=normal?b:a
    }else if(candidates.length===1){
      const [a]=candidates
      result[cost(a,'L')<cost(a,'R')?'L':'R']=a
    }
    return result
  }
  // Project a joint onto its image ray, constraining it to the sphere
  // around its parent. The 3D measurement disambiguates near/far solutions.
  // At grazing incidence soften the choice to avoid snapping across the ray.
  function legOnRay(base,target,length,prior){
    const f=focal/armView.z
    const lens=V(0,0,camera.position.z-focal+f)
    const ray=V(target.x,target.y,-f).normalize()
    const near=delta(base,lens).projectOnPlane(ray).divideScalar(scale)
    const chord=Math.sqrt(Math.max(0,length*length-near.lengthSq()))
    const guide=prior.clone().normalize()
    const side=clamp(guide.dot(ray)/.24,-1,1)
    const v=near.addScaledVector(ray,side*chord)
    if(v.lengthSq()<1e-9)return guide.multiplyScalar(length)
    return v.normalize().lerp(guide,.035).setLength(length)
  }
  function trackLeg(side,hipIndex,screen,world,body,tilt){
    const thigh=side==='L'?'Left leg':'Right leg'
    const shin='shin.'+side,foot='foot.'+side
    const hip=screen(hipIndex),knee=screen(hipIndex+2),ankle=screen(hipIndex+4)
    const heel=screen(hipIndex+6),toe=screen(hipIndex+8)
    const top=delta(rest[thigh],rest[shin]),bottom=delta(rest[shin],rest[foot])
    const a=top.length(),b=bottom.length()
    const hip3=world(hipIndex),knee3=world(hipIndex+2),ankle3=world(hipIndex+4)
    if(!hip||!knee){
      for(const name of [thigh,shin,foot])bones[name].quaternion.slerp(Q(),first?1:.22)
      return
    }
    const direction=delta(hip,knee).divideScalar(scale)
    if(hip3&&knee3)direction.z=(knee3.z-hip3.z)*a/Math.max(.1,hip3.distanceTo(knee3))
    let upper=direction.clone(),lower=bottom.clone().applyQuaternion(body)
    if(ankle){
      const reach=delta(hip,ankle).divideScalar(scale)
      const vertical=delta(knee,ankle).divideScalar(scale)
      if(hip3&&knee3&&ankle3){
        const firstSegment=delta(hip3,knee3),secondSegment=delta(knee3,ankle3)
        const projected=firstSegment.clone().normalize().multiplyScalar(a)
          .addScaledVector(secondSegment.clone().normalize(),b)
        reach.z=projected.z
        // Retain the measured bend when the ankle and hip overlap on screen.
        const distance=clamp(projected.length(),Math.abs(a-b)+.01,a+b)
        const planeLength=Math.hypot(reach.x,reach.y)
        if(planeLength>distance)reach.multiplyScalar(distance/planeLength)
        else if(planeLength>0){
          const z=Math.sqrt(Math.max(0,distance*distance-planeLength*planeLength))
          reach.z=Math.sign(projected.z||1)*Math.min(z,Math.abs(projected.z)+.045)
        }
        if(reach.length()<distance*.97)reach.lerp(projected,.6)
      }else{
        const bend=Math.sqrt(Math.max(0,a*a-direction.x**2-direction.y**2))
        direction.z=Math.max(direction.z,bend*.8)
        reach.z=direction.z-Math.sqrt(Math.max(0,b*b-vertical.x**2-vertical.y**2))
      }
      const length=clamp(reach.length(),Math.abs(a-b)+.01,a+b)
      const axis=reach.normalize()
      const bend=direction.clone().projectOnPlane(axis)
      if(bend.length()<.025)bend.copy(V(0,0,1).applyQuaternion(body).projectOnPlane(axis))
      const along=(a*a-b*b+length*length)/(2*length)
      upper=axis.clone().multiplyScalar(along).addScaledVector(bend.normalize(),Math.sqrt(Math.max(0,a*a-along*along)))
      lower=axis.clone().multiplyScalar(length).sub(upper)
    }
    if(armView.z>.001){
      const start=bones[thigh].getWorldPosition(V())
      const thighGuide=hip3&&knee3?delta(hip3,knee3):upper
      const shinGuide=knee3&&ankle3?delta(knee3,ankle3):lower
      const bent=legOnRay(start,knee,a,thighGuide)
      upper.lerp(bent,armView.z).setLength(a)
      if(ankle){
        const origin=start.addScaledVector(upper,scale)
        const calf=legOnRay(origin,ankle,b,shinGuide)
        lower.lerp(calf,armView.z).setLength(b)
      }
    }
    const swing=aim(top.applyQuaternion(body),upper).multiply(body)
    rotate(thigh,swing,.56)
    rotate(shin,aim(bottom.applyQuaternion(swing),lower).multiply(swing),.56)
    const heel3=world(hipIndex+6),toe3=world(hipIndex+8)
    if(heel&&toe){
      const forward=(heel3&&toe3?delta(heel3,toe3):delta(heel,toe)).applyQuaternion(tilt.clone().invert())
      if(forward.lengthSq()>.0001){
        const turn=Math.atan2(forward.x,forward.z)
        const pitch=clamp(Math.atan2(-forward.y,Math.hypot(forward.x,forward.z))-.22,-.7,.85)
        rotate(foot,tilt.clone().multiply(Q().setFromEuler(new T.Euler(pitch,turn,0,'YXZ'))),.48)
        return
      }
    }
    bones[foot].quaternion.slerp(Q(),first?1:.27)
  }
  // Compare the projected bottom of the skinned paw with the supporting
  // foot. All heights are in viewfinder units, with positive Y pointing up.
  const contacts=[]
  function pawBottom(side){
    const foot=bones['foot.'+side],points=soles[side]
    foot.updateWorldMatrix(true,false)
    const m=foot.matrixWorld.elements
    let bottom=Infinity,depth=1,left=Infinity,right=-Infinity
    for(let i=0;i<points.length;i+=3){
      const x=points[i],y=points[i+1],z=points[i+2]
      const py=m[1]*x+m[5]*y+m[9]*z+m[13]
      const pz=m[2]*x+m[6]*y+m[10]*z+m[14]
      const d=Math.max(.32,1+armView.z*((camera.position.z-pz)/focal-1))
      const px=(m[0]*x+m[4]*y+m[8]*z+m[12])/d
      left=Math.min(left,px)
      right=Math.max(right,px)
      if(py/d<bottom){bottom=py/d;depth=d}
    }
    return {bottom,depth,left,right}
  }
  function groundFeet(pose,screen,ratio,crop,mask,enabled,now,dt){
    const eye=middle(bones.LeftEye.getWorldPosition(V()),bones.RightEye.getWorldPosition(V()))
    const depth=Math.max(.32,1+armView.z*((camera.position.z-eye.z)/focal-1))
    const pivot=eye.clone().setZ(0).divideScalar(depth)
    const supports=[]
    if(enabled)for(const [side,i] of [['L',28],['R',27]]){
      const ankle=screen(i),knee=screen(i-2)
      if(!ankle||!knee||ankle.y>=knee.y-.075*scale||Math.abs(ankle.x)>aspect/2)continue
      const ends=[]
      for(const j of [i+2,i+4]){
        const p=screen(j)
        if(!p||p.y<-.499||Math.abs(p.x)>aspect/2||p.y>ankle.y+.06*scale||
          Math.hypot(p.x-ankle.x,p.y-ankle.y)>.43*scale)continue
        ends.push(pose[j])
      }
      if(!ends.length)continue
      const edge=shoeEdge(mask,pose[i],ends,ratio,scale/crop)
      const target=(.5-Math.max(edge??0,...ends.map(p=>p.y)))*crop
      if(target<-.5||pivot.y-target<.72*scale)continue
      const {bottom,depth,left,right}=pawBottom(side)
      // Solve for one uniform factor around the projected eye centre.
      // The denominator accounts for the change in depth under perspective.
      const span=pivot.y-bottom*depth+target*(depth-1)
      if(span>.35*scale&&Math.abs(bottom-target)<.34*scale){
        supports.push({target,factor:(pivot.y-target)/span,bottom,depth,left,right,edge})
      }
    }
    // Use the lower foot for a step. When both feet are down, share the
    // correction so swapping the apparent support side cannot cause a pop.
    supports.sort((a,b)=>a.target-b.target)
    const [low,high]=supports
    let goal=1
    if(low){
      const share=high ? .5*(1-T.MathUtils.smoothstep((high.target-low.target)/scale,.04,.16)) : 0
      goal=clamp(T.MathUtils.lerp(low.factor,high?.factor??low.factor,share),1,1.2)
      torso.lastFoot=now
    }else if(now-torso.lastFoot<130)goal=torso.ground
    const previous=torso.ground??goal
    const rate=1-Math.exp(-dt/(low?95:190))
    const k=torso.ground=T.MathUtils.lerp(previous,goal,rate)
    contacts.length=0
    for(const s of supports){
      if(s.edge==null)continue
      const stretch=k*s.depth/Math.max(.32,1+k*(s.depth-1))
      const y=pivot.y+(s.bottom-pivot.y)*stretch
      const raised=Math.max(s.target-low.target,Math.abs(s.target-y))
      const opacity=1-T.MathUtils.smoothstep(raised/scale,.024,.09)
      if(opacity>0)contacts.push({
        x:.5+(pivot.x+((s.left+s.right)/2-pivot.x)*stretch)/aspect,
        y:.5-y,width:(s.right-s.left)*stretch/aspect,opacity
      })
    }
    if(!(k>1.0001))return
    scale*=k
    root.scale.setScalar(scale)
    root.position.x=pivot.x+k*(root.position.x-pivot.x)
    root.position.y=pivot.y+k*(root.position.y-pivot.y)
    camera.position.z=focal+root.position.z+k*(camera.position.z-focal-root.position.z)
    camera.updateMatrixWorld()
  }
  function preview(){
    first=true
    for(const b of Object.values(bones)){
      b.quaternion.identity()
      b.scale.setScalar(1)
      b.position.copy(rest[b.name])
      if(b.parent!==root)b.position.sub(rest[b.parent.name])
    }
    scale=Math.min(.37,aspect/1.12)
    root.scale.setScalar(scale)
    root.position.set(-aspect*.035,.42-1.86*scale,0)
    rotate('Hips',Q().setFromAxisAngle(V(0,1,0),-.46))
    rotate('Chest',Q().setFromAxisAngle(V(0,1,0),-.28))
    bones['Tail.001'].quaternion.setFromAxisAngle(V(0,1,0),-.55)
    rotate('Head',Q().setFromEuler(new T.Euler(-.06,.15,-.08)))
    const shoulder=bones['upper_arm.L'].getWorldPosition(V())
    const elbow=shoulder.clone().add(V(-.09,-.17,.16).multiplyScalar(scale))
    const bend=posePreviewArm('L',elbow,elbow.clone().add(V(.04,.17,.16).multiplyScalar(scale)))
    const wave=Q().setFromAxisAngle(V(0,1,0),1.45).multiply(Q().setFromAxisAngle(V(0,0,1),-2.15))
    twistForearm('L',bend,wave,{},0)
    rotate('hand.L',wave)
    const other=bones['upper_arm.R'].getWorldPosition(V())
    const lowered=other.clone().add(V(.12,-.23,.04).multiplyScalar(scale))
    posePreviewArm('R',lowered,lowered.clone().add(V(-.055,-.22,.06).multiplyScalar(scale)))
    root.userData.setExpression({mouthSmileLeft:.55,mouthSmileRight:.55,jawOpen:.18},true)
    render(null,previewCamera)
  }
  function update(face,pose,hands,ratio,crop,now=performance.now(),poseWorld,lockFront=false,trackArms=true,clip=null,profile={},mask=null){
    const landmarks=face?.faceLandmarks?.[0]
    const hasFace=[33,263,234,454].every(i=>finite(landmarks?.[i]))
    const visible=i=>finite(pose?.[i])&&(pose[i].visibility??1)>.4
    // A hand across the face can interrupt the dense mesh while Holistic
    // still sees both eyes and shoulders. Keep using the current body pose.
    if(!hasFace&&(![11,12].every(visible)||![3,6].some(visible))){
      first=true
      renderer.clear()
      return false
    }
    if(first){
      torso=null
      leftIndex=12
      for(const side of sides)delete armState[side]
    }
    const point=p=>V((p.x-.5)*ratio*crop,(.5-p.y)*crop,Number.isFinite(p.z)?-p.z*ratio*crop:0)
    const eyes=hasFace?middle(point(landmarks[33]),point(landmarks[263])):
      visible(3)&&visible(6)?middle(point(pose[6]),point(pose[3])):point(pose[visible(3)?3:6])
    eyes.z=0
    const across=hasFace?delta(point(landmarks[234]),point(landmarks[454])):null
    // The model's L side is negative X before the final CSS mirror.
    // Preserve the mapping when shoulders disappear behind the hands.
    const world=i=>visible(i)&&metric(poseWorld?.[i])?cameraPoint(poseWorld[i]):null
    const screen=i=>visible(i)&&pose[i].x>=0&&pose[i].x<=1&&pose[i].y>=0&&pose[i].y<=1?point(pose[i]):null
    const shoulders=[11,12].every(visible)
    const order=shoulders?delta(point(pose[12]),point(pose[11])).setZ(0):null
    const width=hasFace?across.length():order.length()*.47
    if(hands?.sides)leftIndex=12
    else if(shoulders){
      const faceAxis=across?.clone().setZ(0).normalize()||V(1)
      if(Math.abs(order.dot(faceAxis))>width*.5)leftIndex=order.dot(faceAxis)>0?12:11
    }
    const l=shoulders?point(pose[leftIndex]):null,r=shoulders?point(pose[23-leftIndex]):null
    // A turn can hide the far shoulder and move the hips below the frame.
    // Check the geometry of the 3D estimates independently of 2D visibility.
    const estimate=i=>metric(poseWorld?.[i])?cameraPoint(poseWorld[i]):null
    const wl=estimate(leftIndex),wr=estimate(23-leftIndex)
    const hipL=estimate(23),hipR=estimate(24)
    const worldUp=wl&&wr&&hipL&&hipR?delta(middle(hipL,hipR),middle(wl,wr)):null
    const hip23=screen(23),hip24=screen(24)
    const hipPair=hip23&&hip24?middle(hip23,hip24):null
    const {lean,center,hips}=shoulders?torsoFrame(l,r,hipPair,eyes,worldUp):{lean:Q()}
    // Remove the shared roll before measuring width, relative spinal bend,
    // yaw and depth. Keep the original camera coordinates for limb IK.
    const level=lean.clone().invert()
    const local=v=>v.clone().applyQuaternion(level)
    const shoulderLine=shoulders?local(delta(l,r)):V()
    const span=shoulderLine.x
    const axis3D=wl&&wr?local(delta(wl,wr)):null
    const worldAxis=axis3D&&axis3D.length()>.16&&axis3D.length()<.68&&axis3D.x>0?axis3D:null
    const valid=shoulders&&span>0&&(!!worldAxis||span>width*.38&&Math.abs(shoulderLine.y)<span*1.35)
    let yaw=0,roll=0,pitch=0
    if(valid){
      const axis=worldAxis||shoulderLine
      yaw=Math.atan2(-axis.z,Math.hypot(axis.x,axis.y))
      roll=Math.atan2(shoulderLine.y,span)
      const trunk=worldAxis&&worldUp?local(worldUp):
        visible(23)&&visible(24)?local(delta(middle(point(pose[23]),point(pose[24])),middle(l,r))):null
      // Visible shoulder/hip centres supply the projected direction. Keep
      // the depth component even if the metric prediction drifts upright.
      if(hips&&trunk)trunk.set(0,Math.hypot(trunk.x,trunk.y),trunk.z)
      if(trunk&&trunk.y>.12&&trunk.length()<1.2&&Math.abs(trunk.clone().normalize().dot(axis.clone().normalize()))<.7){
        const confidence=hips?1:.68
        // Use a shared torso frame so pitch and yaw do not masquerade as
        // a sideways tilt when both movements happen together.
        const frameAngles=new T.Euler().setFromQuaternion(basis(trunk,axis),'ZXY')
        if(Math.abs(frameAngles.y)<1.65){
          pitch=deadZone(frameAngles.x,.055)*confidence
          yaw=T.MathUtils.lerp(yaw,frameAngles.y,confidence)
          // Remove the slope introduced by the combined yaw and pitch
          // before using the 2D shoulder line to refine lateral lean.
          const tilt=Math.atan2(Math.sin(frameAngles.x)*Math.sin(frameAngles.y),Math.cos(frameAngles.y))
          roll=T.MathUtils.lerp(roll-tilt,frameAngles.z,.22*confidence)
        }
      }
      pitch=clamp(pitch,-1.22,1.22)
      yaw=clamp(deadZone(yaw,.045),-1.3,1.3)
      roll=clamp(deadZone(roll,.025),-.42,.42)
    }
    // Seated thighs may extend toward the lens even with a vertical chest.
    // Require both legs so a single lifted knee cannot reframe the torso.
    const forward=i=>{
      const a=world(i),b=world(i+2)
      if(!a||!b||!screen(i+2))return 0
      const leg=delta(a,b)
      return leg.length()>.18&&leg.length()<.65?leg.normalize().z:0
    }
    const seated=hips?T.MathUtils.smoothstep(Math.min(forward(23),forward(24)),.48,.87):0
    const perspective=valid?Math.max(seated,T.MathUtils.smoothstep(Math.abs(pitch),.13,.52)):0
    const lens=videoFocal(profile,ratio,crop,screen,world)
    const faceScale=clamp(width/.16/(hasFace?1:Math.max(.4,Math.cos(yaw))),.2,4)
    let targetScale=faceScale
    if(valid){
      const shoulderScale=Math.max(span/Math.cos(yaw)/Math.cos(roll)/rest['upper_arm.L'].distanceTo(rest['upper_arm.R']),faceScale*.7)
      const neck=local(delta(center,eyes))
      const height=(neck.y*Math.cos(roll)-neck.x*Math.sin(roll))/Math.cos(pitch)
      const heightScale=height/(rest.LeftEye.y-rest['upper_arm.L'].y)
      // Fit both the width and the eye-to-shoulder span. A width-only
      // fit puts the elbow and extended wrist too high on a long torso.
      const size=heightScale>0?T.MathUtils.lerp(shoulderScale,clamp(heightScale,shoulderScale*.85,shoulderScale*1.2),.8):shoulderScale
      targetScale=clamp(size,faceScale*.82,faceScale*1.25)
    }
    const localEyes=local(eyes),localHips=hips&&local(hips)
    const upperSize=targetScale
    const ankles=[screen(27),screen(28)].filter(Boolean)
    const fullBody=hips&&ankles.length&&localEyes.y-localHips.y>.08*targetScale
    if(fullBody){
      const lowest=Math.min(...ankles.map(p=>local(p).y))
      const torsoSize=(localEyes.y-localHips.y)/(rest.LeftEye.y-rest.Hips.y)
      const standingSize=(localEyes.y-lowest)/(rest.LeftEye.y-rest['foot.L'].y)
      const reference=clamp(torsoSize,targetScale*.76,targetScale*1.24)
      targetScale=T.MathUtils.lerp(reference,clamp(standingSize,reference*.92,reference*1.15),.65)
    }else if(valid&&hips){
      // Feet need not be visible. Bound the correction so noisy hips in a
      // seated pose cannot cause the avatar to zoom in or out abruptly.
      const length=(rest['upper_arm.L'].y-rest.Hips.y)*Math.cos(pitch)
      const fit=center.distanceTo(hips)/length
      const recline=T.MathUtils.smoothstep(lean.angleTo(Q()),.2,.76)
      targetScale=T.MathUtils.lerp(targetScale,clamp(fit,targetScale*.82,targetScale*1.2),.65*recline)
    }
    // Eye-to-ankle height is not a stature measurement for a seated person.
    if(!lockFront)targetScale=T.MathUtils.lerp(targetScale,upperSize,perspective)
    const hipAxis=visible(23)&&visible(24)&&hipL&&hipR?local(delta(hipR,hipL)):null
    const hipYaw=hipAxis&&hipAxis.x>0&&hipAxis.length()>.08?Math.atan2(-hipAxis.z,hipAxis.x):yaw
    // Only the remaining waist bend is shared between the chest and hips.
    // Counter-bend slightly so the spine stays on the measured centreline.
    const waist=hips?-roll*.78:roll*.5
    const pelvisYaw=clamp(yaw+clamp(hipYaw-yaw,-.85,.85),-1.25,1.25)
    const frameTime=torso?clamp(now-torso.time,8,110):40
    torso=stabilizeTorso(torso,{
      lean:valid?lean:Q(),perspective,lens,
      chest:Q().setFromEuler(new T.Euler(pitch,yaw,roll,'ZXY')),
      pelvis:Q().setFromEuler(new T.Euler(pitch*.78,pelvisYaw,waist,'ZXY')),
      center:valid?center:null,hips:valid?hips:null,size:targetScale
    },now)
    scale=torso.size
    armView.z=lockFront?0:torso.perspective
    const lensLength=size=>T.MathUtils.lerp(Math.max(crop*Math.max(1,ratio),size),
      Math.max(torso.lens,.86*size),armView.z)
    focal=lensLength(scale)
    root.scale.setScalar(scale)
    const tilt=lockFront?Q():torso.lean
    const body=lockFront?Q():tilt.clone().multiply(torso.chest)
    const pelvis=lockFront?Q():tilt.clone().multiply(torso.pelvis)
    rotate('Hips',pelvis,1)
    rotate('Spine',pelvis.clone().slerp(body,.46),1)
    rotate('Chest',body,1)
    const rotation=hasFace?faceRotation(face,landmarks,point,across,eyes,armView.z/focal).premultiply(tilt.clone().invert()):Q()
    const angles=new T.Euler().setFromQuaternion(rotation,'YXZ')
    // The camera can be well below the chin. Limit the bend relative to
    // the chest instead of forcing a tilted person back toward the horizon.
    const chestPitch=lockFront?0:new T.Euler().setFromQuaternion(torso.chest,'ZXY').x
    angles.x=clamp(angles.x,Math.max(-1.32,chestPitch-.98),Math.min(1.22,chestPitch+.98))
    angles.y=clamp(angles.y,-1.1,1.1)
    angles.z=clamp(angles.z,-1.14,1.14)
    const head=hasFace?tilt.clone().multiply(Q().setFromEuler(angles)):body
    // When lying down people often lift their head toward the camera.
    // Aim the short neck segment at the observed eyes after subtracting
    // the fixed chest and head offsets, without stretching the skeleton.
    const recline=T.MathUtils.smoothstep(tilt.angleTo(Q()),.2,.76)
    let neckBend=0
    if(hasFace&&torso.center&&recline>0){
      const neck=delta(rest.Neck,rest.Head).applyQuaternion(body)
      const goal=delta(torso.center,eyes).divideScalar(scale)
        .sub(delta(middle(rest['upper_arm.L'],rest['upper_arm.R']),rest.Neck).applyQuaternion(body))
        .sub(delta(rest.Head,middle(rest.LeftEye,rest.RightEye)).applyQuaternion(head))
      const turn=Math.atan2(neck.x*goal.y-neck.y*goal.x,neck.x*goal.x+neck.y*goal.y)
      neckBend=clamp(turn,-.78,.78)*recline*torso.weight*T.MathUtils.smoothstep(Math.hypot(goal.x,goal.y),.02,.065)
    }
    rotate('Neck',Q().setFromAxisAngle(zAxis,neckBend).multiply(body),1-Math.exp(-frameTime/60))
    rotate('Head',head,clamp(.32+head.angleTo(bones.Head.getWorldQuaternion(Q()))*1.6,.32,.85))
    // Anchor the shoulder pair together. Turning the head should not
    // drag the entire torso across the frame.
    let anchor=middle(bones.LeftEye.getWorldPosition(V()),bones.RightEye.getWorldPosition(V()))
    let shoulderCenter=middle(bones['upper_arm.L'].getWorldPosition(V()),bones['upper_arm.R'].getWorldPosition(V()))
    let hipCenter=bones.Hips.getWorldPosition(V())
    if(armView.z>0&&torso.center){
      // Fit one uniform scale to the projected shoulder-to-eye and
      // shoulder-to-hip spans. For a relative joint r at screen point u,
      // u - shoulder = scale * (r.xy + u * r.z / effectiveFocal).
      let dot=.045*scale,norm=.045
      const addSpan=(bone,target)=>{
        const r=delta(shoulderCenter,bone).divideScalar(scale)
        r.addScaledVector(target,r.z*armView.z/focal).setZ(0)
        dot+=r.dot(delta(torso.center,target))
        norm+=r.lengthSq()
      }
      if(hasFace)addSpan(anchor,eyes)
      if(torso.hips)addSpan(hipCenter,torso.hips)
      const fit=clamp(dot/norm,scale*.75,scale*1.28)
      const correction=T.MathUtils.lerp(1,fit/scale,armView.z*torso.weight)
      torso.correction=T.MathUtils.lerp(torso.correction??correction,correction,1-Math.exp(-frameTime/92))
      scale*=torso.correction
      root.scale.setScalar(scale)
      focal=lensLength(scale)
      const rescale=v=>v.sub(root.position).multiplyScalar(torso.correction).add(root.position)
      rescale(anchor);rescale(shoulderCenter);rescale(hipCenter)
    }else torso.correction=1
    camera.position.z=focal+shoulderCenter.z
    camera.fov=T.MathUtils.radToDeg(2*Math.atan(.5/focal))
    camera.updateProjectionMatrix()
    camera.updateMatrixWorld()
    // Invert the same projection as the shader before translating the rig.
    const shift=(joint,target)=>target.clone().multiplyScalar(
      Math.max(.32,1+(shoulderCenter.z-joint.z)*armView.z/focal)).sub(joint)
    const offset=shift(anchor,eyes)
    if(torso.hips&&!lockFront)offset.lerp(shift(hipCenter,torso.hips),fullBody ? .28 : .18)
    if(torso.center){
      offset.lerp(delta(shoulderCenter,torso.center),torso.weight*(.78-.22*recline))
    }
    offset.z=0
    root.position.addScaledVector(offset,first?1:clamp(.32+torso.weight*.68+offset.length()/scale*9,.32,1))
    const bodyRotation=bones.Hips.getWorldQuaternion(Q())
    trackLeg('L',24,screen,world,bodyRotation,tilt)
    trackLeg('R',23,screen,world,bodyRotation,tilt)
    groundFeet(pose,screen,ratio,crop,mask,fullBody&&valid&&lean.angleTo(Q())<.9,now,frameTime)
    // The tail follows the pelvis with a gentle curve to the side.
    bones['Tail.001'].quaternion.slerp(Q().setFromAxisAngle(V(0,1,0),-.58),first?1:.25)
    const expression={}
    for(const {categoryName,score} of face?.faceBlendshapes?.[0]?.categories??[]){
      const key=categoryName.replace('browOuter','browOutter')
      if(shapes[key])expression[key]=key.startsWith('eyeBlink')?(score-.16)/.62:key==='jawOpen'?score*1.25:score
    }
    root.userData.setExpression(expression,first)
    // Pose landmarks and poseWorldLandmarks have different origins and units.
    // The image coordinates constrain the rays, only relative 3D differences
    // are used to measure limb directions and shoulder-relative wrist depth.
    const jointPoint=(i,shoulder)=>{
      if(!visible(i))return null
      const p=point(pose[i])
      p.z=visible(shoulder)?(p.z-point(pose[shoulder]).z)/scale:0
      return p
    }
    const relativeJoint=(i,shoulder)=>{
      if(!visible(i))return null
      if('relative3D' in pose[i])return pose[i].relative3D?cameraPoint(pose[i].relative3D):null
      const origin=world(shoulder),joint=world(i)
      return origin&&joint?delta(origin,joint):null
    }
    const segment=v=>v&&v.length()>.10&&v.length()<.5?v:null
    const wrists={L:jointPoint(leftIndex+4,leftIndex),R:jointPoint(27-leftIndex,23-leftIndex)}
    const assigned=trackArms?assignHands(hands,point,wrists):{}
    for(const side of sides){
      const index=side==='L'?leftIndex:23-leftIndex
      // Chest -> shoulder -> upper_arm follows the FBX hierarchy. Never
      // aim the short clavicles independently at the raw 2D detections.
      if(!trackArms){
        relaxArm(side,frameTime)
        continue
      }
      const base=bones['upper_arm.'+side].getWorldPosition(V())
      const state=armState[side]??={}
      if(assigned[side]){
        state.hand=assigned[side]
        state.time=now
      }else if(hands?.sides||now-state.time>180)state.hand=null
      const hand=state.hand
      const measuredElbow=jointPoint(index+2,index)
      if(!hand&&!measuredElbow&&!wrists[side]){
        relaxArm(side,frameTime)
        continue
      }
      armView.setComponent(sides.indexOf(side),1)
      const dt=clamp(now-(state.last??now),1,110)
      state.last=now
      const palmRate=state.upper?1-Math.exp(-dt/24):1
      const wrist=hand?.wrist||wrists[side]
      const elbow3=relativeJoint(index+2,index)
      const wrist3=relativeJoint(index+4,index)
      const upper3=segment(elbow3)
      const lower3=segment(wrist3&&elbow3&&delta(elbow3,wrist3))
      let depth
      if(wrist3&&wrist3.length()>.04&&wrist3.length()<.92){
        const proportion=worldAxis?clamp(.334/worldAxis.length(),.65,1.25):1
        depth=wrist3.z*proportion
      }else if(wrists[side]){
        depth=wrists[side].z
      }else{
        depth=state.upper?state.upper.z+state.lower.z:(measuredElbow?.z??0)+.1
      }
      const {upper,lower}=fitArm(side,base,measuredElbow,wrist,upper3,lower3,clamp(depth,-.5,.5),state)
      const bend=rotateArm(side,upper,lower,state,dt)
      const tracked=trackPalm(side,hand,state,palmRate)
      twistForearm(side,bend,tracked?state.rotation:null,state,dt)
      animateHand(side,tracked,state)
    }
    first=false
    lastClip=clip
    render(clip)
    return true
  }
  resize()
  function setBlendShape(mesh,key,weight){
    shapeLayers[mesh].set(key,weight)
    render()
  }
  function projectedArm(side){
    return ['upper_arm.','forearm.','hand.'].map(prefix=>{
      const position=bones[prefix+side].getWorldPosition(V())
      return projectPoint(position,prefix==='upper_arm.'?0:armView.getComponent(sides.indexOf(side)))
    })
  }
  return {preview,update,resize,drawPhoto,clear(){first=true;contacts.length=0;renderer.clear()},contacts,bones,shapes,morphs,setBlendShape,projectedArm,projectPoint}
}

