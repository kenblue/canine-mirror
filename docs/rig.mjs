import * as T from './node_modules/three/build/three.module.js'
const V=(x=0,y=0,z=0)=>new T.Vector3(x,y,z)
const Q=()=>new T.Quaternion()
const delta=(a,b)=>b.clone().sub(a)
const middle=(a,b)=>a.clone().lerp(b,.5)
const clamp=T.MathUtils.clamp
const aim=(a,b)=>Q().setFromUnitVectors(a.clone().normalize(),b.clone().normalize())
function basis(up,right){
  const y=up.clone().normalize(),z=right.clone().cross(y).normalize()
  return Q().setFromRotationMatrix(new T.Matrix4().makeBasis(y.clone().cross(z),y,z))
}
async function loadModel(data,scene){
  const view=new DataView(data), decoder=new TextDecoder()
  let offset=0
  const int=()=>{offset+=4;return view.getInt32(offset-4,true)}
  const float=()=>{offset+=4;return view.getFloat32(offset-4,true)}
  const short=()=>{offset+=2;return view.getUint16(offset-2,true)}
  const string=()=>{const n=view.getUint8(offset++);offset+=n;return decoder.decode(new Uint8Array(data,offset-n,n))}
  const bones=[],rest={},byName={}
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
  root.updateMatrixWorld(true)
  const skeleton=new T.Skeleton(bones),textures={},shapes={}
  const pending=[]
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
    const materials=[],triangles=[],groups=int()
    for(let j=0;j<groups;j++){
      const id=string(),len=int()
      if(!len)continue
      if(!textures[id]){
        const texture=new T.Texture()
        pending.push(new T.ImageLoader().loadAsync(id+'.jpg').then(image=>{
          texture.image=image
          texture.needsUpdate=true
        }))
        texture.colorSpace=T.SRGBColorSpace
        textures[id]=texture
      }
      geo.addGroup(triangles.length,len,materials.length)
      materials.push(new T.MeshLambertMaterial({map:textures[id],side:name==='Body'?T.FrontSide:T.DoubleSide}))
      for(let k=0;k<len;k++)triangles.push(short())
    }
    geo.setIndex(triangles)
    geo.computeVertexNormals()
    const mesh=new T.SkinnedMesh(geo,materials)
    mesh.name=name
    mesh.frustumCulled=false
    mesh.bind(skeleton,new T.Matrix4())
    mesh.bindMode=T.DetachedBindMode
    scene.add(mesh)
    const channels=int()
    for(let j=0;j<channels;j++){
      const key=string(),len=int(),ids=new Uint16Array(len),values=new Float32Array(len*3)
      for(let k=0;k<len;k++){
        ids[k]=short()*3
        for(let a=0;a<3;a++)values[k*3+a]=float()
      }
      shapes[key]={ids,values,weight:0}
    }
    if(channels){
      const original=positions.slice()
      mesh.onBeforeRender=()=>{
        if(!mesh.userData.expression)return
        positions.set(original)
        for(const [key,s] of Object.entries(shapes)){
          s.weight+=(clamp(mesh.userData.expression[key]||0,0,1)-s.weight)*.58
          if(s.weight<.002)continue
          for(let j=0;j<s.ids.length;j++){
            const k=s.ids[j]
            for(let a=0;a<3;a++)positions[k+a]+=s.values[j*3+a]*s.weight
          }
        }
        pos.needsUpdate=true
        mesh.userData.expression=null
      }
      root.userData.body=mesh
    }
  }
  if(offset!==data.byteLength)throw Error('角色数据长度异常')
  await Promise.all(pending)
  return {root,rest,bones:byName,shapes}
}
export async function createRig(canvas){
  const renderer=new T.WebGLRenderer({canvas,alpha:true,antialias:true,preserveDrawingBuffer:true})
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,.01,10)
  camera.position.z=4
  const light=new T.DirectionalLight(0xfff4eb,2.05)
  light.position.set(-2,4,3)
  const rim=new T.DirectionalLight(0xa6b5ff,2.8)
  rim.position.set(1,2,-2)
  scene.add(light,rim,new T.HemisphereLight(0xfffaff,0xe0d7ff,1.65))
  const {root,rest,bones,shapes}=await loadModel(await (await fetch('canine.bin')).arrayBuffer(),scene)
  let aspect=1,scale=1,first=true,leftIndex=12
  function resize(){
    const width=canvas.clientWidth||innerWidth,height=canvas.clientHeight||innerHeight
    aspect=width/height
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.5,1280/Math.max(width,height)))
    renderer.setSize(width,height,false)
    camera.left=-aspect/2;camera.right=aspect/2
    camera.top=.5;camera.bottom=-.5
    camera.updateProjectionMatrix()
  }
  function rotate(name,target,rate=.6){
    const b=bones[name]
    b.quaternion.slerp(b.parent.getWorldQuaternion(Q()).invert().multiply(target),first?1:rate)
  }
  const sides=['L','R']
  const fingers=['thumb','f_index','f_middle','f_ring','f_pinky']
  const palmFrames={}
  const armState={}
  const joint=(side,finger,j)=>finger+'.0'+j+'.'+side
  for(const side of sides){
    const base=f=>rest[joint(side,f,1)]
    palmFrames[side]=basis(delta(rest['hand.'+side],base('f_middle')),delta(base('f_pinky'),base('f_index')))
  }

  // Keep the original bone offsets. The elbow lies on the circle where
  // the upper arm and forearm can both reach the target wrist.
  function solveArm(side,elbow,wrist){
    const upper='upper_arm.'+side,lower='forearm.'+side,palm='hand.'+side
    const shoulder=bones[upper].getWorldPosition(V())
    const u=delta(rest[upper],rest[lower]),v=delta(rest[lower],rest[palm])
    const a=u.length()*scale,b=v.length()*scale
    // Preserve screen coordinates first. Depth inferred by the pose
    // detector is only a hint, especially when the hand fills the frame.
    const reach=delta(shoulder,wrist)
    const maxReach=.995*(a+b),minReach=.29*scale
    const xy=Math.hypot(reach.x,reach.y)
    if(xy>maxReach){
      reach.x*=maxReach/xy
      reach.y*=maxReach/xy
    }
    const near=Math.sqrt(Math.max(0,minReach**2-xy**2))
    const far=Math.sqrt(Math.max(0,maxReach**2-xy**2))
    reach.z=clamp(reach.z,near,far)
    const length=reach.length()
    const axis=reach.normalize()
    const along=(a*a-b*b+length*length)/(2*length)
    const bend=delta(shoulder,elbow).projectOnPlane(axis)
    const fallback=V(side==='L'?-1:1,-.75,-.35).projectOnPlane(axis)
    if(bend.length()<.04*scale)bend.copy(fallback)
    if(bend.lengthSq()<1e-8)bend.copy(V(0,0,1).projectOnPlane(axis))
    const upperDir=axis.clone().multiplyScalar(along).addScaledVector(bend.normalize(),Math.sqrt(Math.max(0,a*a-along*along)))
    const lowerDir=axis.clone().multiplyScalar(length).sub(upperDir)
    const swing=aim(u,upperDir)
    rotate(upper,swing,1)
    // Bend relative to the upper arm's rotation to avoid twisting the
    // mesh around the elbow when the direction changes.
    const bendRotation=aim(v.applyQuaternion(swing),lowerDir).multiply(swing)
    rotate(lower,bendRotation,1)
  }

  function trackPalm(side,hand,state,rate){
    const palm=bones['hand.'+side],frame=palmFrames[side]
    const h=hand?.world?.map(p=>V(p.x,-p.y,-p.z))
    const forward=h&&delta(h[0],h[9]),across=h&&delta(h[17],h[5])
    if(!h||forward.lengthSq()<1e-6||across.clone().cross(forward).lengthSq()<1e-9){
      state.rotation=null
      palm.scale.lerp(V(1,1,1),.35)
      return null
    }
    const observed=basis(forward,across)
    const rotation=observed.clone().multiply(frame.clone().invert())
    const screen=hand.screen
    const wrist=hand.wrist.clone()
    let size=1
    if(screen.length>=21){
      const up=delta(screen[0],screen[9])
      const across=delta(screen[17],screen[5])
      const span=Math.max(Math.hypot(up.x,up.y),Math.hypot(across.x,across.y))
      const modelUp=delta(rest[palm.name],rest[joint(side,'f_middle',1)])
      const projected=modelUp.clone().applyQuaternion(rotation)
      // Refine the palm's roll from its actual image rather than relying
      // entirely on the depth estimate from the hand model.
      if(Math.hypot(up.x,up.y)>.035*scale&&Math.hypot(projected.x,projected.y)>.03){
        const tilt=Math.atan2(projected.x*up.y-projected.y*up.x,projected.x*up.x+projected.y*up.y)
        rotation.premultiply(Q().setFromAxisAngle(V(0,0,1),tilt))
      }
      size=clamp(span/(scale*modelUp.length()),.85,1.4)
      const center=screen[0].clone().lerp(screen[9],.55)
      const offset=modelUp.applyQuaternion(rotation).multiplyScalar(.55*scale*size)
      wrist.x=center.x-offset.x
      wrist.y=center.y-offset.y
    }
    state.rotation??=rotation.clone()
    state.rotation.slerp(rotation,rate)
    palm.scale.setScalar(T.MathUtils.lerp(palm.scale.x,size,first?1:rate))
    return {wrist,h,inverse:observed.invert()}
  }

  function animateHand(side,tracked,state){
    const palm=bones['hand.'+side],frame=palmFrames[side]
    if(!tracked){
      palm.quaternion.slerp(Q(),.3)
      for(const f of fingers)for(let j=1;j<=3;j++)bones[joint(side,f,j)].quaternion.slerp(Q(),.4)
      return
    }
    rotate(palm.name,state.rotation,1)
    const {h,inverse}=tracked
    const flexAxis=V(side==='L'?1:-1,0,0).applyQuaternion(frame)
    fingers.forEach((finger,i)=>{
      const segments=[1,2,3].map(j=>delta(h[i*4+j],h[i*4+j+1]).applyQuaternion(inverse))
      if(segments.some(v=>v.lengthSq()<1e-8))return
      const name=j=>joint(side,finger,j)
      const direction=segments[0].normalize()
      const base=delta(rest[name(1)],rest[name(2)]).normalize()
      const swing=aim(base,direction.clone().applyQuaternion(frame))
      const limit=i===0 ? .65 : .78
      bones[name(1)].quaternion.slerp(Q().rotateTowards(swing,limit),first?1:.65)
      for(let j=2;j<=3;j++){
        const a=segments[j-2],b=segments[j-1]
        let rotation
        if(i===0){
          const turn=aim(a.clone().applyQuaternion(frame),b.clone().applyQuaternion(frame))
          rotation=Q().rotateTowards(turn,.65)
        }else{
          const bend=Math.atan2(a.y*b.z-a.z*b.y,a.y*b.y+a.z*b.z)*(side==='L'?1:-1)
          rotation=Q().setFromAxisAngle(flexAxis,clamp(bend,-.1,j===2?1.35:.82))
        }
        bones[name(j)].quaternion.slerp(rotation,first?1:.65)
      }
    })
  }

  function assignHands(hands,point,wrists){
    const candidates=hands.landmarks.map((points,i)=>({
      wrist:point(points[0]),screen:points.map(point),world:hands.worldLandmarks[i],
      side:hands.handedness?.[i]?.[0]?.categoryName
    }))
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
  function preview(){
    first=true
    for(const b of Object.values(bones)){
      b.quaternion.identity()
      b.scale.setScalar(1)
      b.position.copy(rest[b.name])
      if(b.parent!==root)b.position.sub(rest[b.parent.name])
    }
    scale=Math.min(1.08,aspect/.72)
    root.scale.setScalar(scale)
    root.position.set(-aspect*.035,.18-1.65*scale,0)
    rotate('Head',Q().setFromEuler(new T.Euler(-.06,.15,-.08)))
    const shoulder=bones['upper_arm.L'].getWorldPosition(V())
    const elbow=shoulder.clone().add(V(-.09,-.17,.16).multiplyScalar(scale))
    solveArm('L',elbow,elbow.clone().add(V(.04,.17,.16).multiplyScalar(scale)))
    rotate('hand.L',Q().setFromAxisAngle(V(0,1,0),1.45).multiply(Q().setFromAxisAngle(V(0,0,1),-2.15)))
    root.userData.body.userData.expression={mouthSmileLeft:.55,mouthSmileRight:.55,jawOpen:.18}
    renderer.render(scene,camera)
  }
  function update(face,pose,hands,ratio,crop,now=performance.now()){
    if(first)for(const side of sides)delete armState[side]
    const point=p=>V((p.x-.5)*ratio*crop,(.5-p.y)*crop,-p.z*ratio*crop)
    const landmarks=face.faceLandmarks[0]
    const eyes=middle(point(landmarks[33]),point(landmarks[263]))
    eyes.z=0
    const left=point(landmarks[234]),right=point(landmarks[454])
    const width=left.distanceTo(right)
    // The model's L side is negative X before the final CSS mirror.
    // Preserve the mapping when shoulders disappear behind the hands.
    const visible=i=>pose?.[i]?.visibility>.4&&Number.isFinite(pose[i].x)&&Number.isFinite(pose[i].y)
    const shoulders=visible(11)&&visible(12)
    const span=shoulders?Math.abs(pose[11].x-pose[12].x)*ratio*crop:0
    if(span>width*.5)leftIndex=pose[11].x<pose[12].x?11:12
    const l=shoulders?point(pose[leftIndex]):null,r=shoulders?point(pose[23-leftIndex]):null
    const faceScale=clamp(width/.16,.2,4)
    const valid=shoulders&&span>width*.55&&Math.abs(l.y-r.y)<span*.85
    const targetScale=valid?clamp(span/.34,faceScale*.83,faceScale*1.17):faceScale
    scale=first?targetScale:T.MathUtils.lerp(scale,targetScale,.35)
    root.scale.setScalar(scale)
    const roll=valid?clamp(Math.atan2(r.y-l.y,span),-.35,.35):0
    const yaw=valid?clamp(Math.atan2(l.z-r.z,span),-.55,.55):0
    rotate('Chest',Q().setFromEuler(new T.Euler(0,yaw,roll,'ZXY')),.32)
    const matrix=face.facialTransformationMatrixes[0]
    const rotation=matrix?Q().setFromRotationMatrix(new T.Matrix4().extractRotation(new T.Matrix4().fromArray(matrix.data))):basis(delta(point(landmarks[152]),point(landmarks[10])),delta(left,right))
    const angles=new T.Euler().setFromQuaternion(rotation,'YXZ')
    angles.x=clamp(angles.x,-.56,.55)
    angles.y=clamp(angles.y,-1.1,1.1)
    angles.z=clamp(angles.z,-.65,.65)
    rotate('Head',Q().setFromEuler(angles))
    // Move the whole avatar to the detected eye line, preserving the
    // relative positions of the neck and shoulder joints.
    const anchor=middle(bones.LeftEye.getWorldPosition(V()),bones.RightEye.getWorldPosition(V()))
    root.position.addScaledVector(delta(anchor,eyes),first?1:.72)
    const expression={}
    for(const {categoryName,score} of face.faceBlendshapes[0].categories){
      const key=categoryName.replace('browOuter','browOutter')
      if(shapes[key])expression[key]=score*(key.startsWith('eyeBlink')?1.35:key==='jawOpen'?1.25:1)
    }
    root.userData.body.userData.expression=expression
    const zOrigin=valid?(l.z+r.z)*.5:0
    const jointPoint=i=>{
      if(!visible(i))return null
      const p=point(pose[i])
      p.z=clamp(p.z-zOrigin,-.24*scale,.44*scale)
      return p
    }
    const wrists={L:jointPoint(leftIndex+4),R:jointPoint(27-leftIndex)}
    const assigned=assignHands(hands,point,wrists)
    for(const side of sides){
      const index=side==='L'?leftIndex:23-leftIndex
      const sign=side==='L'?-1:1
      const base=bones['upper_arm.'+side].getWorldPosition(V())
      const state=armState[side]??={}
      if(assigned[side]){
        state.hand=assigned[side]
        state.time=now
      }else if(now-state.time>180)state.hand=null
      const hand=state.hand
      const dt=now-(state.last??now)
      state.last=now
      const rate=first||!state.wrist?1:1-Math.exp(-Math.max(1,dt)/16)
      const tracked=trackPalm(side,hand,state,rate)
      const measuredElbow=jointPoint(index+2)
      const elbow=measuredElbow||base.clone().add(V(.16*sign,-.22,.08).multiplyScalar(scale))
      const wrist=tracked?.wrist||hand?.wrist.clone()||wrists[side]||elbow.clone().add(V(-.03*sign,-.22,.05).multiplyScalar(scale))
      if(hand){
        // A stale or occluded pose wrist must not pull the visible hand back.
        const poseWrist=wrists[side]
        const matched=poseWrist&&Math.hypot(poseWrist.x-wrist.x,poseWrist.y-wrist.y)<.15*scale
        const depth=matched?poseWrist.z:.18*scale
        wrist.z=base.z+clamp(depth,.11*scale,.29*scale)
        if(wrist.y>base.y-.12*scale)elbow.y=Math.min(elbow.y,base.y-.12*scale)
        elbow.z=base.z+clamp(elbow.z-base.z,-.08*scale,.1*scale)
      }
      const target=delta(base,wrist).divideScalar(scale)
      const guide=delta(base,elbow).divideScalar(scale)
      state.wrist??=target.clone()
      state.elbow??=guide.clone()
      state.wrist.lerp(target,hand?rate:.45)
      state.elbow.lerp(guide,.6)
      solveArm(side,base.clone().addScaledVector(state.elbow,scale),base.clone().addScaledVector(state.wrist,scale))
      animateHand(side,tracked,state)
    }
    first=false
    renderer.render(scene,camera)
  }
  resize()
  return {preview,update,resize,clear(){first=true;renderer.clear()},bones,shapes}
}

