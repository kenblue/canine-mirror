import {createRig,downloadModel} from './rig.mjs?v=18'
import {widenCamera} from './wide.mjs?v=2'
import {belongsToOwner,loadOwnerMatcher} from './identity.mjs?v=15.1'
import {createTrackingFilter} from './tracking.mjs?v=7'
import {createSceneFill} from './background.mjs?v=4'
import {FilesetResolver,HolisticLandmarker} from './node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'

const get=id=>document.getElementById(id)
const video=document.querySelector('video'),controls=document.querySelector('footer')
const stage=document.querySelector('main'),flip=get('flip'),notice=get('notice')
const arms=get('arms'),handSwitch=get('hands')
const lockFront=get('lockFront')
const status=get('status'),intro=get('intro'),start=get('start'),avatar=get('avatar')
const version=get('version')
version.textContent='V'+new URL(import.meta.url).searchParams.get('v')
const background=get('background'),ctx=background.getContext('2d')
const points=get('points'),overlay=get('landmarks'),pen=overlay.getContext('2d'),expressions=get('expressions')
const settings=get('settings'),square=get('square'),wide=get('wide')
const owner=get('owner')
const menuControls=[status,points,arms,handSwitch,flip,lockFront,get('mode'),owner]
const subject=document.createElement('canvas'),subjectCtx=subject.getContext('2d')
const snapshot=document.createElement('canvas'),snap=snapshot.getContext('2d')
let ownerOnly=false,match,ownerStatus,checking=false,revision=0,ownerRequest
const frame=document.createElement('canvas'),input=frame.getContext('2d')
frame.width=frame.height=0
const mask=document.createElement('canvas'),alpha=mask.getContext('2d')
let rig,stream,tracker,loading,live=false,studio=false,request,lastTime=-1,session=0
let maskData,filter,fillScene
let videoCallback=false
let facing='user',noticeTimer
let activeFrame='cover',restoreCamera
const pressed=button=>button.getAttribute('aria-pressed')==='true'
let trackArms=true,trackHands=true

function resize(){
  revision++
  const w=video.videoWidth,h=video.videoHeight
  if(activeFrame==='portrait'&&w&&h){
    // Keep all output layers and the PNG exactly 9:16 even for a landscape feed.
    const unit=Math.max(1,Math.floor(Math.min(w/9,h/16,80)))
    rig?.resize(9*unit,16*unit)
  }else rig?.resize(activeFrame==='square'?Math.min(w,h,1280):0)
  const factor=Math.min(1,960/Math.max(avatar.width,avatar.height))
  overlay.width=background.width=Math.round(avatar.width*factor)
  overlay.height=background.height=Math.round(avatar.height*factor)
  fillScene=null
  if(live){
    resetSubject()
    match?.reset()
  }else rig?.preview()
}
function updateFraming(){
  const front=live&&facing==='user'
  const isWide=front&&pressed(wide)
  const mode=front&&pressed(square)?'square':isWide?'portrait':'cover'
  if(activeFrame===mode&&stage.classList.contains('wide')===isWide)return
  activeFrame=mode
  stage.classList.toggle('square',mode==='square')
  stage.classList.toggle('wide',isWide)
  resize()
}
video.addEventListener('resize',()=>{
  if(live&&activeFrame!=='cover'&&video.videoWidth&&video.videoHeight)resize()
})
function progress(label,percent){
  const text=label+' '+percent+'%'
  if(status.textContent!==text)status.textContent=text
}
window.addEventListener('resize',resize)
try{
  rig=await createRig(avatar,progress)
  resize()
  status.textContent='预览'
  start.disabled=false
}catch(error){
  console.error(error)
  status.textContent='加载失败'
  intro.querySelector('p').textContent='请检查浏览器的 WebGL 支持并刷新页面'
}
async function loadTracker(current){
  const files=await FilesetResolver.forVisionTasks('./node_modules/@mediapipe/tasks-vision/wasm')
  const model=await downloadModel('holistic_landmarker.task',13683609,percent=>{
    if(current===session)progress('加载跟踪模型',percent)
  })
  return HolisticLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetBuffer:model.getReader(),delegate:'CPU'},
    runningMode:'VIDEO',outputFaceBlendshapes:true,outputPoseSegmentationMasks:true,
    minPoseDetectionConfidence:.4,minPosePresenceConfidence:.4,minHandLandmarksConfidence:.62
  })
}
async function prepareTracker(current){
  loading??=loadTracker(current).catch(error=>{loading=null;throw error})
  const next=await loading
  if(current!==session)return false
  tracker=next
  return true
}
function updateOverlay(){
  const show=settings.getAttribute('aria-expanded')==='true'&&points.getAttribute('aria-pressed')==='true'
  overlay.hidden=expressions.hidden=!show
  pen.clearRect(0,0,overlay.width,overlay.height)
  expressions.textContent=''
}
function showSettings(open){
  settings.setAttribute('aria-expanded',String(open))
  for(const element of menuControls)element.hidden=!open
  square.hidden=wide.hidden=!open||facing!=='user'
  updateOverlay()
}
settings.onclick=()=>showSettings(settings.getAttribute('aria-expanded')!=='true')
function resetSubject(){
  filter=createTrackingFilter()
  fillScene=null
  rig.clear()
  get('photo').disabled=true
  updateOverlay()
}
function prepareOwner(){
  revision++
  match=ownerRequest=null
  if(!ownerOnly)return
  ownerStatus='准备人脸比对…'
  const current=ownerRequest=loadOwnerMatcher()
  current.then(select=>{
    if(current===ownerRequest)match=select
  }).catch(()=>{
    if(current===ownerRequest)ownerStatus='本人资料不可用'
  })
}
owner.onclick=()=>{
  if(!live)return
  ownerOnly=!ownerOnly
  owner.setAttribute('aria-pressed',String(ownerOnly))
  resetSubject()
  ctx.clearRect(0,0,background.width,background.height)
  prepareOwner()
}
function showNotice(message){
  clearTimeout(noticeTimer)
  notice.textContent=message
  notice.hidden=false
  noticeTimer=setTimeout(()=>{notice.hidden=true},3000)
}
function showWideFormat(){
  const format=pressed(square)?'1:1 正方形':'9:16 竖屏'
  showNotice(restoreCamera?.zoomed?'已拉远镜头 · '+format:format)
}
square.onclick=()=>{
  if(!live||facing!=='user'||square.disabled)return
  square.setAttribute('aria-pressed',String(!pressed(square)))
  updateFraming()
  if(pressed(wide))showWideFormat()
}
wide.onclick=async()=>{
  if(!live||facing!=='user'||wide.disabled)return
  const current=session
  const enable=!pressed(wide)
  revision++
  get('photo').disabled=true
  wide.disabled=square.disabled=flip.disabled=true
  clearTimeout(noticeTimer)
  notice.hidden=true
  let restore
  try{
    if(enable)restore=await widenCamera(stream.getVideoTracks()[0])
    else if(restoreCamera)await restoreCamera.reset()
  }catch{
    if(current===session)showNotice('镜头未能恢复，请切换镜头后再试')
  }finally{
    if(current===session)wide.disabled=square.disabled=flip.disabled=false
  }
  if(current!==session||!live)return
  restoreCamera=restore
  wide.setAttribute('aria-pressed',String(enable))
  updateFraming()
  if(enable)showWideFormat()
}
points.onclick=()=>{
  points.setAttribute('aria-pressed',String(points.getAttribute('aria-pressed')!=='true'))
  updateOverlay()
}
lockFront.onclick=()=>lockFront.setAttribute('aria-pressed',String(lockFront.getAttribute('aria-pressed')!=='true'))
arms.onclick=()=>{
  trackArms=!trackArms
  arms.setAttribute('aria-pressed',String(trackArms))
  handSwitch.disabled=!trackArms
  handSwitch.setAttribute('aria-pressed',String(trackArms&&trackHands))
}
handSwitch.onclick=()=>{
  trackHands=!trackHands
  handSwitch.setAttribute('aria-pressed',String(trackHands))
}
function releaseCamera(){
  revision++
  match=ownerRequest=null
  snapshot.width=subject.width=0
  live=false
  if(request!=null){
    if(videoCallback)video.cancelVideoFrameCallback(request)
    else cancelAnimationFrame(request)
    request=null
  }
  stream?.getTracks().forEach(t=>{t.onended=null;t.stop()})
  video.srcObject=null
  stream=null
  restoreCamera=null
  filter=fillScene=null
  clearTimeout(noticeTimer)
  notice.hidden=true
  get('photo').disabled=flip.disabled=true
  ctx.clearRect(0,0,background.width,background.height)
  pen.clearRect(0,0,overlay.width,overlay.height)
  expressions.textContent=''
  rig?.clear()
}
function stop(){
  session++
  releaseCamera()
  stage.classList.remove('rear')
  controls.hidden=true
  points.setAttribute('aria-pressed','false')
  showSettings(false)
  status.hidden=false
  intro.hidden=version.hidden=false
  start.disabled=false
  start.textContent='开启前置摄像头'
  status.textContent='预览'
  if(activeFrame==='cover')rig?.preview()
  else updateFraming()
}
function fail(error){
  console.error(error)
  stop()
  status.textContent='开启失败'
  intro.querySelector('p').textContent=!navigator.mediaDevices?'请使用受信任的 HTTPS 地址打开页面':error.name==='NotAllowedError'?'请在浏览器设置中允许相机访问，再试一次':'请检查相机和浏览器支持，刷新后重试'
}
async function openCamera(target,current,strict=false,oldId){
  const camera=await navigator.mediaDevices.getUserMedia({audio:false,video:{
    facingMode:strict?{exact:target}:target,width:{ideal:960},height:{ideal:1280},
    ...(target==='user'?{resizeMode:{ideal:'none'}}:{})
  }})
  const track=camera.getVideoTracks()[0]
  const {facingMode,deviceId}=track.getSettings()
  if(current!==session){
    camera.getTracks().forEach(t=>t.stop())
    return false
  }
  if(strict&&(facingMode?facingMode!==target:oldId&&deviceId===oldId)){
    camera.getTracks().forEach(t=>t.stop())
    throw new Error('浏览器没有切换到指定镜头')
  }
  stream=camera
  track.onended=()=>{if(current===session&&stream===camera)stop()}
  video.srcObject=camera
  await video.play()
  if(current!==session)return false
  facing=facingMode||target
  if(facing==='user'&&pressed(wide)){
    const restore=await widenCamera(track)
    if(current!==session)return false
    restoreCamera=restore
  }
  stage.classList.toggle('rear',facing==='environment')
  flip.querySelector('span').textContent=facing==='environment'?'切到前置':'切到后置'
  return true
}
function resumeCamera(){
  live=true
  updateFraming()
  prepareOwner()
  filter=createTrackingFilter()
  videoCallback=typeof video.requestVideoFrameCallback==='function'
  controls.hidden=false
  showSettings(settings.getAttribute('aria-expanded')==='true')
  wide.disabled=square.disabled=flip.disabled=false
  get('photo').disabled=true
  intro.hidden=version.hidden=true
  lastTime=-1
  tick()
}
start.onclick=async()=>{
  const current=++session
  start.disabled=true
  start.textContent='准备中…'
  try{
    if(!await openCamera('user',current))return
    status.textContent='准备跟踪模型'
    if(!await prepareTracker(current))return
    resumeCamera()
  }catch(error){if(current===session)fail(error)}
}
flip.onclick=async()=>{
  if(!live)return
  const current=++session,previous=facing
  const target=previous==='environment'?'user':'environment'
  const oldId=stream.getVideoTracks()[0].getSettings().deviceId
  // Some phones only grant a new lens after the previous track has stopped.
  releaseCamera()
  status.textContent='切换镜头中…'
  try{
    if(!await openCamera(target,current,true,oldId))return
  }catch(error){
    if(current!==session)return
    releaseCamera()
    try{
      if(!await openCamera(previous,current))return
    }catch(recoveryError){
      if(current===session)fail(recoveryError)
      return
    }
    showNotice((target==='environment'?'后置':'前置')+'摄像头不可用，已恢复原镜头')
  }
  if(current===session)resumeCamera()
}
window.addEventListener('pagehide',()=>{if(rig&&start.disabled)stop()})
document.addEventListener('visibilitychange',()=>{if(document.hidden&&rig&&start.disabled)stop()})
get('mode').onclick=()=>{
  studio=!studio
  fillScene=null
  ctx.clearRect(0,0,background.width,background.height)
  get('mode').textContent=studio?'切换到实景':'切换到影棚'
}
function updateMask(person){
  const pixels=person.getAsFloat32Array()
  if(!maskData||mask.width!==person.width||mask.height!==person.height){
    mask.width=person.width
    mask.height=person.height
    maskData=alpha.createImageData(mask.width,mask.height)
  }
  const data=maskData.data,w=mask.width,step=3*w
  // Extend the silhouette a few input pixels so clothing edges cannot
  // leave a dark outline or become part of the reconstructed background.
  for(let i=0;i<pixels.length;i++){
    const x=i%w
    const edge=Math.max(x>=3?pixels[i-3]:0,x+3<w?pixels[i+3]:0,
      i>=step?pixels[i-step]:0,i+step<pixels.length?pixels[i+step]:0)
    data[i*4+3]=255*Math.max((pixels[i]-.1)*2.2,(edge-.16)*1.6)
  }
  alpha.putImageData(maskData,0,0)
}

function eraseHands(result,[x,y,w,h]){
  // The pose mask can omit fingertips. Mask the current raw frame even
  // when the avatar's arms are switched off or waiting for confirmation.
  ctx.lineCap=ctx.lineJoin='round'
  for(const points of [result.leftHandLandmarks?.[0],result.rightHandLandmarks?.[0]]){
    if(points?.length!==21||!points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)))continue
    const distance=(a,b)=>Math.hypot((points[a].x-points[b].x)*w,(points[a].y-points[b].y)*h)
    const span=Math.max(distance(5,17),distance(0,9))
    const path=indices=>{
      ctx.beginPath()
      for(const i of indices)ctx.lineTo(x+points[i].x*w,y+points[i].y*h)
    }
    path([0,1,5,9,13,17,0])
    ctx.lineWidth=span*.46
    ctx.fill()
    ctx.stroke()
    ctx.lineWidth=span*.33
    for(let i=1;i<=17;i+=4){
      path([i,i+1,i+2,i+3])
      ctx.stroke()
    }
  }
}

function drawBackground(box,result,clip){
  const person=result.poseSegmentationMasks?.[0]
  if(studio)return
  ctx.clearRect(0,0,background.width,background.height)
  // Framed photos can use the original camera detail while tracking at 640 px.
  ctx.drawImage(backgroundSource(),...box)
  if(!person)return
  updateMask(person)
  ctx.save()
  if(clip){
    ctx.beginPath()
    ctx.rect(clip.left*background.width,0,(clip.right-clip.left)*background.width,background.height)
    ctx.clip()
  }
  ctx.globalCompositeOperation='destination-out'
  ctx.drawImage(mask,...box)
  eraseHands(result,box)
  ctx.restore()
  fillScene??=createSceneFill(background.width,background.height)
  fillScene(ctx)
}
const faceLines=[...HolisticLandmarker.FACE_LANDMARKS_CONTOURS,
  ...HolisticLandmarker.FACE_LANDMARKS_LEFT_IRIS,...HolisticLandmarker.FACE_LANDMARKS_RIGHT_IRIS]
const bodyPoints=new Set([11,12,13,14,15,16,23,24,25,26,27,28,29,30,31,32])
const facePoints=new Set([1,10,33,61,152,263,291,468,473])
const bodyLines=HolisticLandmarker.POSE_CONNECTIONS.filter(({start,end})=>bodyPoints.has(start)&&bodyPoints.has(end))
function drawPoints([x,y,w,h],result,pose,hands,rendered){
  // Draw this exact input frame, not the video element which may have advanced.
  pen.clearRect(0,0,overlay.width,overlay.height)
  pen.globalAlpha=.8
  pen.drawImage(frame,x,y,w,h)
  pen.globalAlpha=1
  pen.lineCap=pen.lineJoin='round'
  const unit=overlay.height/Math.max(1,overlay.clientHeight)
  function trace(list,lines,color,width,radius,selected){
    if(!list?.length)return
    const visible=p=>p&&(list!==pose||((p.visibility??1)>.4&&p.y>=0&&p.y<=1&&p.x>=0&&p.x<=1))
    pen.beginPath()
    for(const {start,end} of lines){
      const a=list[start],b=list[end]
      if(!visible(a)||!visible(b))continue
      pen.moveTo(x+a.x*w,y+a.y*h)
      pen.lineTo(x+b.x*w,y+b.y*h)
    }
    pen.strokeStyle='#10101caa'
    pen.lineWidth=(width+2)*unit
    pen.stroke()
    pen.strokeStyle=color
    pen.lineWidth=width*unit
    pen.stroke()
    pen.beginPath()
    for(let i=0;i<list.length;i++){
      const p=list[i]
      if(!visible(p)||(selected&&!selected.has(i)))continue
      pen.moveTo(x+p.x*w+radius*unit,y+p.y*h)
      pen.arc(x+p.x*w,y+p.y*h,radius*unit,0,2*Math.PI)
    }
    pen.strokeStyle='#161328'
    pen.lineWidth=unit
    pen.stroke()
    pen.fillStyle=color
    pen.fill()
  }
  trace(pose,bodyLines,'#dcff80',3,4.5,bodyPoints)
  if(rendered&&trackArms){
    // White dashes are the actual rendered bones. Both canvases use the
    // same CSS mirror, so the comparison works on either camera.
    for(const [side,index] of [['L',12],['R',11]]){
      if(!pose?.[index+2]||pose[index+2].visibility<=.4)continue
      const path=rig.projectedArm(side)
      pen.beginPath()
      for(const point of path)pen.lineTo(point.x*overlay.width,point.y*overlay.height)
      pen.setLineDash([5*unit,5*unit])
      pen.lineWidth=2*unit
      pen.strokeStyle='#fff'
      pen.stroke()
      pen.setLineDash([])
    }
  }
  trace(result.faceLandmarks[0],faceLines,'#fff',1,1.6,facePoints)
  hands.landmarks.forEach((hand,i)=>trace(hand,HolisticLandmarker.HAND_CONNECTIONS,
    hands.sides[i]==='L'?'#5dfaff':'#ff98c4',1.8,2.6))
  const scores=Object.fromEntries((result.faceBlendshapes?.[0]?.categories??[]).map(c=>[c.categoryName,c.score]))
  const percent=(a,b=a)=>Math.round((scores[a]+scores[b])*50)+'%'
  expressions.textContent=Number.isFinite(scores.jawOpen)?
    '眨眼 '+percent('eyeBlinkLeft','eyeBlinkRight')+'    张嘴 '+percent('jawOpen')+'    微笑 '+percent('mouthSmileLeft','mouthSmileRight'):'请正对镜头，让脸和双肩入镜'
}
function renderFrame(result,ratio,crop,box,now,clip){
  const face=result.faceLandmarks[0]
  const {pose,hands}=filter(result,ratio,now,trackArms,trackHands)
  const rendered=rig.update(result,pose,hands,ratio,crop,now,result.poseWorldLandmarks?.[0],lockFront.getAttribute('aria-pressed')==='true',trackArms,clip)
  if(!overlay.hidden)drawPoints(box,result,pose,hands,rendered)
  get('photo').disabled=!rendered
  drawBackground(box,result,clip)
  const body=pose?.[11]?.visibility>=.4&&pose?.[12]?.visibility>=.4
  const fullBody=[23,24,25,26,27,28].every(i=>pose?.[i]?.visibility>.4&&pose[i].y<=1&&pose[i].y>=0)
  const label=(ownerOnly?'本人 · ':'')+(face?.length?(body?(fullBody?'全身':'脸和双肩'):'请露出双肩'):'请对准面部')+
    (trackArms&&trackHands?' · '+['未见手','单手','双手'][hands.landmarks.length]:'')
  if(status.textContent!==label)status.textContent=label
}
function backgroundSource(){
  if(activeFrame==='cover')return frame
  return ownerOnly?snapshot:video
}
function noOwner(box,label){
  if(!get('photo').disabled)resetSubject()
  if(!studio)ctx.drawImage(backgroundSource(),...box)
  if(status.textContent!==label)status.textContent=label
}
function isolate(zone){
  if(zone.left===0&&zone.right===1)return frame
  if(subject.width!==frame.width||subject.height!==frame.height){
    subject.width=frame.width
    subject.height=frame.height
  }
  const x=Math.round(zone.left*frame.width),w=Math.round(zone.right*frame.width)-x
  subjectCtx.fillStyle='#777'
  subjectCtx.fillRect(0,0,frame.width,frame.height)
  subjectCtx.drawImage(frame,x,0,w,frame.height,x,0,w,frame.height)
  return subject
}
async function tick(){
  if(!live)return
  request=videoCallback?video.requestVideoFrameCallback(tick):requestAnimationFrame(tick)
  if(checking||wide.disabled||video.currentTime===lastTime||video.readyState<2||!video.videoWidth||!video.videoHeight)return
  lastTime=video.currentTime
  try{
    const ratio=video.videoWidth/video.videoHeight
    const width=Math.round(640*Math.min(1,ratio)),height=Math.round(640/Math.max(1,ratio))
    if(frame.width!==width||frame.height!==height){
      // Holistic's segmentation history requires identical input dimensions.
      // A viewfinder toggle alone never changes the tracking input.
      const changed=frame.width>0
      frame.width=width
      frame.height=height
      if(activeFrame!=='cover')resize()
      filter=createTrackingFilter()
      fillScene=null
      rig.clear()
      if(changed&&tracker){
        prepareOwner()
        tracker.close()
        tracker=loading=null
        get('photo').disabled=true
        const current=session
        prepareTracker(current).catch(error=>{if(current===session)fail(error)})
      }
    }
    if(!tracker)return
    const now=performance.now()
    input.drawImage(video,0,0,frame.width,frame.height)
    // Use one centered crop for the camera, landmarks, rig and owner bounds.
    const crop=Math.max(1,background.width/background.height/ratio)
    const h=background.height*crop,w=h*ratio
    const box=[(background.width-w)/2,(background.height-h)/2,w,h]
    let zone,clip
    if(ownerOnly){
      // Both the background and the masked Holistic input must depict the
      // frame that was verified, even if the camera advances during inference.
      if(activeFrame!=='cover'){
        if(snapshot.width!==video.videoWidth||snapshot.height!==video.videoHeight){
          snapshot.width=video.videoWidth
          snapshot.height=video.videoHeight
        }
        snap.drawImage(video,0,0)
      }
      if(!match)return noOwner(box,ownerStatus)
      const current=revision
      checking=true
      try{
        zone=await match(frame,now)
      }catch{
        if(current===revision){
          match=null
          ownerStatus='比对失败，请重试'
        }
      }finally{checking=false}
      if(current!==revision||!live){
        match?.reset()
        return
      }
      if(!zone)return noOwner(box,match?'等待本人入镜':ownerStatus)
      const project=x=>(box[0]+x*w)/background.width
      const y=(box[1]+zone.y*h)/background.height
      if(project(zone.x)<0||project(zone.x)>1||y<0||y>1){
        match.reset()
        return noOwner(box,'请移到画面内')
      }
      if(zone.left>0||zone.right<1){
        clip={left:Math.max(0,project(zone.left)),right:Math.min(1,project(zone.right))}
      }
    }
    // Holistic masks are valid only inside the synchronous callback.
    tracker.detectForVideo(zone?isolate(zone):frame,now,result=>{
      if(zone&&(!belongsToOwner(result,zone)||!result.poseSegmentationMasks?.[0])){
        match.reset()
        return noOwner(box,'请露出脸和双肩')
      }
      renderFrame(result,ratio,crop,box,now,clip)
    })
  }catch(error){fail(error)}
}
get('photo').onclick=()=>{
  const image=document.createElement('canvas')
  image.width=avatar.width
  image.height=avatar.height
  const pen=image.getContext('2d')
  pen.fillStyle='#52477d'
  pen.fillRect(0,0,image.width,image.height)
  if(facing!=='environment'){
    pen.translate(image.width,0)
    pen.scale(-1,1)
  }
  pen.drawImage(background,0,0,image.width,image.height)
  pen.drawImage(avatar,0,0)
  image.toBlob(blob=>{
    const link=document.createElement('a')
    link.download='Canine-'+Date.now()+'.png'
    link.href=URL.createObjectURL(blob)
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  })
}

