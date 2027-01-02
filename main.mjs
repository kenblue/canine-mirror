import {createRig,downloadModel} from './rig.mjs?v=22'
import {widenCamera} from './wide.mjs?v=1'
import {frontInputs,frontKind,matchesFormat,requestUltraFormat,requestFrontPortrait,requestRearPortrait} from './portrait.mjs?v=5'
import {rearInputs,openRear,rearZoomState,atZoom,setRearZoom} from './rear.mjs?v=2'
import {belongsToOwner,loadOwnerMatcher} from './identity.mjs?v=15.1'
import {createTrackingFilter} from './tracking.mjs?v=7'
import {createSceneFill} from './background.mjs?v=4'
import {createRecording,recordingSize} from './recording.mjs?v=3'
import {FilesetResolver,HolisticLandmarker} from './node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'

const get=id=>document.getElementById(id)
const video=document.querySelector('#viewfinder video'),controls=document.querySelector('footer')
const stage=document.querySelector('main'),flip=get('flip'),notice=get('notice')
const arms=get('arms'),handSwitch=get('hands')
const lockFront=get('lockFront')
const status=get('status'),intro=get('intro'),start=get('start'),avatar=get('avatar')
const version=get('version')
version.textContent='V'+new URL(import.meta.url).searchParams.get('v')
const background=get('background'),ctx=background.getContext('2d')
const points=get('points'),overlay=get('landmarks'),pen=overlay.getContext('2d'),expressions=get('expressions')
const settings=get('settings'),square=get('square'),wide=get('wide')
const rearFull=get('rearFull'),rearZoom=get('rearZoom')
const presets=rearZoom.querySelectorAll('button[data-zoom]')
const owner=get('owner')
const poseQuality=get('poseQuality'),qualityLabel=get('qualityLabel')
const qualityButtons=poseQuality.querySelectorAll('button[data-quality]')
const poseModels={
  full:{name:'Full',file:'holistic_landmarker_full.task',bytes:17304171},
  lite:{name:'Lite',file:'holistic_landmarker.task',bytes:13683609}
}
let quality='full'
const menuControls=[status,points,arms,handSwitch,flip,lockFront,get('mode'),owner,get('diagnostics'),poseQuality]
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
let lenses,usingUltra=false,portraitTimer,retried=false,rearHeight=0
let cameraProfile={}
const wideSelected=()=>wide.getAttribute('aria-pressed')==='true'
const squareSelected=()=>square.getAttribute('aria-pressed')==='true'
let trackArms=arms.getAttribute('aria-pressed')==='true',trackHands=true
const photo=get('photo'),clipDialog=get('clipDialog')
const recording=createRecording({avatar,background,showNotice,showSettings})
let recordingFront=false
function frontVideoSize(w,h){
  const side=Math.min(w,h)
  return activeFrame==='square'?recordingSize(side,side):recordingSize(w,h)
}
function captureReady(ready,recordable=ready){
  photo.disabled=!ready
  recording.frame(recordable)
}
get('record').onclick=()=>{
  if(recording.busy)return recording.stop()
  if(!live||photo.disabled||flip.disabled)return
  notice.hidden=true
  const mirror=facing==='user'
  const size=mirror?frontVideoSize(video.videoWidth,video.videoHeight):recordingSize(background.width,background.height)
  recording.start({mirror,studio,size})
}

function resize(){
  revision++
  const w=video.videoWidth,h=video.videoHeight
  if(live&&stream){
    const track=stream.getVideoTracks()[0]
    const rear=facing==='environment'
    const wide=rear?/超广角相机|ultra[ -]?wide camera/i.test(track.label):usingUltra||frontKind(track.label)==='ultra'
    cameraProfile={wide,rear,zoom:track.getSettings().zoom}
  }
  if(live&&facing==='environment'&&w&&h){
    // Keep camera pixels separate from the tracker and the multisampled
    // WebGL preview. Crop to the viewport only in the opt-in fill mode.
    const full=activeFrame==='wide'
    if(full)stage.style.setProperty('--source-ratio',String(w/h))
    const aspect=full?w/h:innerWidth/innerHeight
    const height=Math.min(h,w/aspect,3840/Math.max(1,aspect))
    const bw=Math.round(height*aspect),bh=Math.round(height)
    const scale=Math.min(1,1920/Math.max(bw,bh))
    const rw=Math.round(bw*scale),rh=Math.round(bh*scale)
    rig?.resize(rw,rh)
    overlay.width=rw
    overlay.height=rh
    background.width=bw
    background.height=bh
    resetSubject()
    match?.reset()
    return
  }
  resizeFront(w,h)
  if(live){
    resetSubject()
    match?.reset()
  }else rig?.preview()
}
function resizeFront(w,h){
  recordingFront=live&&facing==='user'&&recording.capturing&&w>0&&h>0
  if(activeFrame==='wide'&&w&&h){
    // Fit the viewfinder itself. Bars stay outside the AR, mask and photo.
    stage.style.setProperty('--source-ratio',String(w/h))
  }
  if(recordingFront){
    // Render both real camera pixels and the 3D avatar at video resolution.
    // The tracker still receives the same 640 px input and keeps its pose.
    rig.resize(...frontVideoSize(w,h))
  }else if(activeFrame==='wide'&&w&&h){
    const scale=Math.min(1,1280/Math.max(w,h))
    rig?.resize(Math.round(w*scale),Math.round(h*scale))
  }else rig?.resize(activeFrame==='square'?Math.min(w,h,1280):0)
  const factor=Math.min(1,960/Math.max(avatar.width,avatar.height))
  overlay.width=Math.round(avatar.width*factor)
  overlay.height=Math.round(avatar.height*factor)
  background.width=recordingFront?avatar.width:overlay.width
  background.height=recordingFront?avatar.height:overlay.height
  fillScene=null
}
function updateFraming(){
  // Lens selection and viewfinder fit are independent. Both front lenses
  // show every source pixel unless the user explicitly selects a square.
  const mode=!live?'cover':facing==='user'?(squareSelected()?'square':'wide'):
    rearFull.getAttribute('aria-pressed')==='true'?'wide':'cover'
  if(activeFrame===mode)return
  activeFrame=mode
  stage.classList.toggle('square',mode==='square')
  stage.classList.toggle('wide',mode==='wide')
  resize()
}
const zoomText=value=>value==null?'倍率未报告':Number(value.toFixed(3))+'×'
function updateRearControls(){
  const visible=live&&facing==='environment'&&settings.getAttribute('aria-expanded')==='true'
  rearFull.hidden=rearZoom.hidden=!visible
  if(!visible)return
  const track=stream.getVideoTracks()[0]
  const {zoom,canSet}=rearZoomState(track)
  const name=track.label||'后置相机'
  get('rearName').textContent=name
  get('rearValue').textContent=zoomText(zoom)
  const w=video.videoWidth,h=video.videoHeight
  const label=Math.max(w,h)>=3840&&Math.min(w,h)>=2160?'4K':matchesFormat(video)?'9:16':w===h?'方形':h>w?'竖向':'横向'
  get('rearSize').textContent=w&&h?w+' × '+h+' · '+label:'读取画面中…'
  rearFull.disabled=flip.disabled
  for(const button of presets){
    const target=Number(button.dataset.zoom)
    button.disabled=flip.disabled||!canSet(target)
    button.setAttribute('aria-pressed',String(atZoom(zoom,target)))
  }
}
rearFull.onclick=()=>{
  if(!live||facing!=='environment'||flip.disabled)return
  rearFull.setAttribute('aria-pressed',String(rearFull.getAttribute('aria-pressed')!=='true'))
  updateFraming()
}
for(const button of presets)button.onclick=async()=>{
  if(!live||facing!=='environment'||flip.disabled||button.disabled)return
  const current=session,track=stream.getVideoTracks()[0],target=Number(button.dataset.zoom)
  if(atZoom(track.getSettings().zoom,target))return
  clearTimeout(portraitTimer)
  retried=false
  clearTimeout(noticeTimer)
  notice.hidden=true
  revision++
  captureReady(false)
  flip.disabled=wide.disabled=true
  updateRearControls()
  try{
    const actual=await setRearZoom(track,target,()=>current===session)
    if(current===session&&!atZoom(actual,target))showNotice('未切到 '+target+'×，'+(actual==null?'相机未报告倍率':'当前 '+zoomText(actual)))
  }finally{
    if(current===session){
      flip.disabled=wide.disabled=false
      updateRearControls()
      // Discard old pose, mask and identity before drawing the new view.
      resize()
      schedulePortraitCheck()
    }
  }
}
function updateLensInfo(){
  const info=get('lensInfo')
  info.hidden=!live||facing!=='user'||settings.getAttribute('aria-expanded')!=='true'
  if(info.hidden)return
  const z=stream.getVideoTracks()[0].getSettings().zoom
  info.textContent=(usingUltra?'前置超广角':'前置相机')+(Number.isFinite(z)?' · '+Number(z.toFixed(2))+'×':'')+
    '\n'+video.videoWidth+' × '+video.videoHeight
}
function showWideStatus(){
  if(!usingUltra){
    showNotice(restoreCamera?.zoomed?'已拉远镜头，显示完整画面':'已显示前置相机的完整画面')
    return
  }
  const w=video.videoWidth,h=video.videoHeight
  showNotice(squareSelected()?(w===h?'前置超广角 · 正方形':'相机未返回正方形，已居中取景'):
    matchesFormat(video)?'前置超广角 · 竖向 9:16':
    h>w?'未收到 9:16，已保留竖向 '+w+' × '+h:
    '相机返回'+(w===h?'方形':'横向')+'，已保留完整画面')
}
video.addEventListener('resize',()=>{
  if(!live||wide.disabled||!video.videoWidth||!video.videoHeight)return
  updateLensInfo()
  updateRearControls()
  resize()
  schedulePortraitCheck()
})
// Reconfigure the same lens for a square capture or a return to 9:16.
async function changeFrontFormat(squareMode,retry=false){
  clearTimeout(portraitTimer)
  const current=session
  revision++
  captureReady(false)
  wide.disabled=square.disabled=flip.disabled=true
  try{
    const track=stream.getVideoTracks()[0]
    const alive=()=>current===session&&(!retry||innerWidth<innerHeight)
    if(usingUltra)await requestUltraFormat(track,video,alive,{square:squareMode})
    else await requestFrontPortrait(track,video,alive)
  }catch{
    // Keep the frame the camera can still deliver.
  }finally{
    if(current===session){
      retried=retry||!matchesFormat(video,squareMode)
      wide.disabled=square.disabled=flip.disabled=false
      selectFrame(wideSelected(),squareMode)
      if(retry)resize()
      else updateFraming()
      updateLensInfo()
      if(usingUltra)showWideStatus()
    }
  }
}
// A late video rotation or a zoom change may undo the requested size.
// Try once per switch and preserve the selected zoom, including 0.5×.
async function repairRearFormat(){
  const current=session,track=stream.getVideoTracks()[0]
  const alive=()=>current===session&&innerWidth<innerHeight
  const {zoom}=rearZoomState(track)
  retried=true
  revision++
  captureReady(false)
  flip.disabled=wide.disabled=true
  updateRearControls()
  try{
    await requestRearPortrait(track,video,alive)
    if(current===session&&zoom!=null)await setRearZoom(track,zoom,()=>current===session)
  }finally{
    if(current===session){
      flip.disabled=wide.disabled=false
      resize()
      updateRearControls()
    }
  }
}
function schedulePortraitCheck(){
  clearTimeout(portraitTimer)
  const needsPortrait=()=>usingUltra||facing==='environment'||(!wideSelected()&&!squareSelected())
  const needsRetry=()=>live&&needsPortrait()&&!retried&&!wide.disabled&&
    innerWidth<innerHeight&&(!matchesFormat(video,usingUltra&&squareSelected())||
      (facing==='environment'&&video.videoHeight<rearHeight))
  if(!needsRetry())return
  portraitTimer=setTimeout(()=>{
    if(!needsRetry())return
    if(facing==='environment')repairRearFormat()
    else changeFrontFormat(squareSelected(),true)
  },500)
}
window.matchMedia('(orientation: portrait)').addEventListener('change',()=>{
  retried=false
  schedulePortraitCheck()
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
async function loadTracker(kind,onProgress){
  const files=await FilesetResolver.forVisionTasks('./node_modules/@mediapipe/tasks-vision/wasm')
  const {file,bytes}=poseModels[kind]
  const model=await downloadModel(file,bytes,onProgress)
  const instance=await HolisticLandmarker.createFromOptions(files,{
    baseOptions:{modelAssetBuffer:model.getReader(),delegate:'CPU'},
    runningMode:'VIDEO',outputFaceBlendshapes:true,outputPoseSegmentationMasks:true,
    minPoseDetectionConfidence:.4,minPosePresenceConfidence:.4,minHandLandmarksConfidence:.62
  })
  return {instance,kind}
}
function activateTracker({instance,kind}){
  const previous=tracker
  tracker=instance
  quality=kind
  for(const button of qualityButtons)button.setAttribute('aria-pressed',String(button.dataset.quality===kind))
  previous?.close()
}
async function prepareTracker(current){
  if(tracker)return current===session
  const report=percent=>{if(current===session)progress('加载跟踪模型',percent)}
  loading??=loadTracker(quality,report).catch(error=>{
    if(quality!=='full')throw error
    return loadTracker('lite',report)
  }).catch(error=>{loading=null;throw error})
  const next=await loading
  if(current!==session)return false
  loading=null
  if(next.kind!==quality)showNotice('Full 加载失败，已改用 Lite')
  activateTracker(next)
  return true
}
for(const button of qualityButtons)button.onclick=async()=>{
  const kind=button.dataset.quality
  if(!live||!tracker||flip.disabled||button.disabled||quality===kind)return
  const current=session,previous=tracker
  const active=()=>live&&current===session&&tracker===previous
  for(const option of qualityButtons)option.disabled=true
  const report=percent=>{
    if(active())qualityLabel.textContent=poseModels[kind].name+' '+percent+'%'
  }
  report(0)
  try{
    // Keep tracking on the same camera until the replacement graph is ready.
    const next=await loadTracker(kind,report)
    if(!active()){
      next.instance.close()
      return
    }
    revision++
    activateTracker(next)
    resetSubject()
  }catch{
    if(active())showNotice('切换失败，继续使用 '+poseModels[quality].name)
  }finally{
    qualityLabel.textContent='身体追踪'
    for(const option of qualityButtons)option.disabled=false
  }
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
  updateRearControls()
  updateLensInfo()
  updateOverlay()
}
settings.onclick=()=>showSettings(settings.getAttribute('aria-expanded')!=='true')
get('diagnostics').onclick=()=>stop()
// Use the completed click so restoring controls under the second tap
// can't dispatch that same tap to the shutter. Exclude nested button icons.
let tapStart,lastTap
function clearTaps(){tapStart=lastTap=null}
const onControl=event=>event.target.closest('button,a,#poseQuality')
const distanceFromTap=(a,b)=>Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)
stage.addEventListener('pointerdown',event=>{
  if(!live||!event.isPrimary||event.button!==0||onControl(event))return clearTaps()
  tapStart=event
},true)
stage.addEventListener('pointercancel',clearTaps)
stage.addEventListener('pointermove',event=>{
  if(tapStart&&distanceFromTap(event,tapStart)>18)clearTaps()
})
stage.addEventListener('click',event=>{
  if(!live||recording.busy||!tapStart||onControl(event)||event.timeStamp-tapStart.timeStamp>450||
     distanceFromTap(event,tapStart)>18)return clearTaps()
  const tap=tapStart
  tapStart=null
  if(!lastTap||tap.pointerType!==lastTap.pointerType||tap.timeStamp-lastTap.timeStamp>380||
     distanceFromTap(tap,lastTap)>36){
    lastTap=tap
    return
  }
  clearTaps()
  if(!controls.hidden)showSettings(false)
  controls.hidden=!controls.hidden
})
function resetSubject(){
  filter=createTrackingFilter()
  fillScene=null
  rig.clear()
  captureReady(false)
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
function selectFrame(isWide,isSquare){
  square.setAttribute('aria-pressed',String(isSquare))
  wide.setAttribute('aria-pressed',String(isWide))
}
async function toggleFrame(mode){
  if(!live||facing!=='user'||wide.disabled)return
  // A dedicated lens and the square viewfinder can operate independently.
  if(lenses?.ultra){
    if(mode==='wide')return switchCamera('user',!wideSelected())
    if(usingUltra||squareSelected())return changeFrontFormat(!squareSelected())
    selectFrame(wideSelected(),!squareSelected())
    updateFraming()
    return
  }
  const current=session
  const nextWide=mode==='wide'&&!wideSelected()
  const nextSquare=mode==='square'&&!squareSelected()
  revision++
  captureReady(false)
  wide.disabled=square.disabled=flip.disabled=true
  clearTimeout(noticeTimer)
  notice.hidden=true
  let restore
  try{
    const track=stream.getVideoTracks()[0]
    if(nextWide)restore=await widenCamera(track)
    else{
      if(restoreCamera)await restoreCamera.reset()
      if(!nextSquare)await requestFrontPortrait(track,video,()=>current===session)
    }
  }catch{
    if(current===session)showNotice('镜头未能恢复，请切换镜头后再试')
  }finally{
    if(current===session)wide.disabled=square.disabled=flip.disabled=false
  }
  if(current!==session||!live)return
  restoreCamera=restore
  selectFrame(nextWide,nextSquare)
  retried=!matchesFormat(video)
  const previous=activeFrame
  updateFraming()
  if(previous===activeFrame)resize()
  updateLensInfo()
  if(nextWide)showWideStatus()
}
square.onclick=()=>toggleFrame('square')
wide.onclick=()=>toggleFrame('wide')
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
  recording.stop()
  clearTaps()
  revision++
  clearTimeout(portraitTimer)
  usingUltra=retried=false
  rearHeight=0
  get('lensInfo').hidden=true
  rearFull.hidden=rearZoom.hidden=true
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
  captureReady(false)
  wide.disabled=square.disabled=flip.disabled=true
  ctx.clearRect(0,0,background.width,background.height)
  pen.clearRect(0,0,overlay.width,overlay.height)
  expressions.textContent=''
  rig?.clear()
}
function stop(){
  session++
  releaseCamera()
  lenses=null
  stage.classList.remove('rear')
  controls.hidden=true
  points.setAttribute('aria-pressed','false')
  showSettings(false)
  status.hidden=false
  intro.hidden=version.hidden=false
  start.disabled=false
  start.textContent='开启前置摄像头'
  status.textContent='预览'
  if(activeFrame==='cover')resize()
  else updateFraming()
}
function fail(error){
  console.error(error)
  stop()
  status.textContent='开启失败'
  intro.querySelector('p').textContent=!navigator.mediaDevices?'请使用受信任的 HTTPS 地址打开页面':error.name==='NotAllowedError'?'请在浏览器设置中允许相机访问，再试一次':'请检查相机和浏览器支持，刷新后重试'
}
async function findLenses(){
  try{
    const devices=await navigator.mediaDevices.enumerateDevices()
    return {...frontInputs(devices),rear:rearInputs(devices)}
  }
  catch{return {}}
}
async function openCamera(target,current,{strict=false,oldId,wantWide=wideSelected(),fallback=false}={}){
  const front=target==='user'
  if(front&&!lenses){
    const found=await findLenses()
    if(current!==session)return false
    if(found.ultra)lenses=found
  }
  const id=front&&!fallback&&lenses?.ultra?(wantWide?lenses.ultra:lenses.normal):null
  const ultra=!!id&&wantWide
  const rearPortrait=!front&&innerHeight>innerWidth
  const options={
    facingMode:strict?{exact:target}:target,
    width:{ideal:front?(wantWide?960:1080):rearPortrait?2160:3840},
    height:{ideal:front?(wantWide?1280:1920):rearPortrait?3840:2160},
    ...(front?{resizeMode:{ideal:'none'}}:{}),
    ...(id?{deviceId:{exact:id}}:{})
  }
  let camera
  try{
    if(front)camera=await navigator.mediaDevices.getUserMedia({audio:false,video:options})
    else{
      const ids=lenses?.rear?.length?lenses.rear:(await findLenses()).rear
      if(current!==session)return false
      camera=await openRear(navigator.mediaDevices,ids,options,()=>current===session)
      if(!camera)return false
    }
  }catch(error){
    if(current!==session)return false
    // If the regular device ID has expired, keep the default front usable.
    if(id&&!ultra&&error.name!=='NotAllowedError')return openCamera(target,current,{strict,oldId,wantWide,fallback:true})
    throw error
  }
  const track=camera.getVideoTracks()[0]
  const {facingMode,deviceId}=track.getSettings()
  if(current!==session){
    camera.getTracks().forEach(t=>t.stop())
    return false
  }
  if(((strict||id)&&facingMode&&facingMode!==target)||(id&&deviceId&&deviceId!==id)||
    (strict&&!id&&!facingMode&&oldId&&deviceId===oldId)){
    camera.getTracks().forEach(t=>t.stop())
    throw new Error('浏览器没有切换到指定镜头')
  }
  stream=camera
  // Safari may withhold names until the first permission grant.
  if(front&&!lenses){
    const found=await findLenses()
    if(current!==session)return false
    lenses=found
    const requested=found.ultra&&(wantWide?found.ultra:found.normal)
    if(requested&&deviceId!==requested){
      releaseCamera()
      return openCamera(target,current,{strict,oldId,wantWide})
    }
  }
  track.onended=()=>{if(current===session&&stream===camera)stop()}
  video.srcObject=camera
  await video.play()
  if(current!==session)return false
  facing=facingMode||target
  usingUltra=facing==='user'&&wantWide&&!!lenses?.ultra&&
    (deviceId?deviceId===lenses.ultra:frontKind(track.label)==='ultra')
  if(ultra&&!usingUltra)throw new Error('无法确认前置超广角镜头')
  if(facing==='environment'){
    if(innerHeight>innerWidth){
      await requestRearPortrait(track,video,()=>current===session&&innerHeight>innerWidth)
      if(current!==session)return false
      retried=!matchesFormat(video)
      if(!retried)rearHeight=video.videoHeight
    }
    const actual=await setRearZoom(track,1,()=>current===session)
    if(current!==session)return false
    if(actual!=null&&!atZoom(actual,1))showNotice('后置相机未切到 1×，当前 '+zoomText(actual))
  }else if(usingUltra){
    await requestUltraFormat(track,video,()=>current===session,{square:squareSelected()})
    if(current!==session)return false
    retried=!matchesFormat(video,squareSelected())
  }else if(facing==='user'&&wantWide){
    const restore=await widenCamera(track)
    if(current!==session)return false
    restoreCamera=restore
  }else if(facing==='user'){
    await requestFrontPortrait(track,video,()=>current===session)
    if(current!==session)return false
    retried=!matchesFormat(video)
  }
  stage.classList.toggle('rear',facing==='environment')
  flip.querySelector('span').textContent=facing==='environment'?'切到前置':'切到后置'
  return true
}
function resumeCamera(){
  live=true
  const previous=activeFrame
  updateFraming()
  if(previous===activeFrame)resize()
  prepareOwner()
  filter=createTrackingFilter()
  videoCallback=typeof video.requestVideoFrameCallback==='function'
  controls.hidden=false
  wide.disabled=square.disabled=flip.disabled=false
  showSettings(settings.getAttribute('aria-expanded')==='true')
  captureReady(false)
  intro.hidden=version.hidden=true
  lastTime=-1
  if(usingUltra&&notice.hidden)showWideStatus()
  schedulePortraitCheck()
  tick()
}
start.onclick=async()=>{
  const current=++session
  start.disabled=true
  start.textContent='准备中…'
  try{
    try{
      if(!await openCamera('user',current))return
    }catch(error){
      if(current!==session)return
      if(!wideSelected()||!lenses?.ultra||error.name==='NotAllowedError')throw error
      releaseCamera()
      selectFrame(false,squareSelected())
      if(!await openCamera('user',current))return
      showNotice('超广角不可用，已恢复普通前置')
    }
    status.textContent='准备跟踪模型'
    if(!await prepareTracker(current))return
    resumeCamera()
  }catch(error){if(current===session)fail(error)}
}
async function switchCamera(target,wantWide=wideSelected()){
  if(!live||flip.disabled)return
  const current=++session,previous=facing
  const oldId=stream.getVideoTracks()[0].getSettings().deviceId
  // Some phones only grant a new lens after the previous track has stopped.
  releaseCamera()
  status.textContent=target==='user'&&wantWide?(squareSelected()?'尝试正方形广角…':'尝试竖向广角…'):'切换镜头中…'
  try{
    if(!await openCamera(target,current,{strict:true,oldId,wantWide}))return
    if(target==='user')selectFrame(wantWide,squareSelected())
    else rearFull.setAttribute('aria-pressed','true')
  }catch(error){
    if(current!==session)return
    releaseCamera()
    try{
      if(!await openCamera(previous,current))return
    }catch(recoveryError){
      if(current===session)fail(recoveryError)
      return
    }
    const name=target==='environment'?'后置':wantWide?'前置超广角':'普通前置'
    showNotice(name+'不可用，已恢复原镜头')
  }
  try{
    if(!tracker&&!await prepareTracker(current))return
    if(current===session)resumeCamera()
  }catch(error){if(current===session)fail(error)}
}
flip.onclick=()=>switchCamera(facing==='environment'?'user':'environment')
window.addEventListener('pagehide',()=>{if(rig&&start.disabled)stop()})
document.addEventListener('visibilitychange',()=>{if(document.hidden&&rig&&start.disabled)stop()})
get('mode').onclick=()=>{
  captureReady(false)
  studio=!studio
  fillScene=null
  ctx.clearRect(0,0,background.width,background.height)
  get('mode').textContent=studio?'切换到实景':'切换到影棚'
}
function updateMask(person){
  const pixels=person.pixels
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

function drawBackground(box,result,clip,person,contacts){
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
  // Replace the contact shadow removed by the person mask. It belongs in
  // the real background so the studio, keypoints and transparent rig stay clean.
  if(!contacts?.length)return
  ctx.save()
  const {width,height}=background
  if(clip){
    ctx.beginPath()
    ctx.rect(clip.left*width,0,(clip.right-clip.left)*width,height)
    ctx.clip()
  }
  for(const paw of contacts){
    const span=paw.width*width
    ctx.save()
    ctx.translate(paw.x*width,paw.y*height-span*.024)
    ctx.scale(span*.78,span*.12)
    const shade=ctx.createRadialGradient(0,0,0,0,0,1)
    shade.addColorStop(0,'rgba(22,14,22,.36)')
    shade.addColorStop(.6,'rgba(22,14,22,.14)')
    shade.addColorStop(1,'rgba(22,14,22,0)')
    ctx.globalAlpha=paw.opacity
    ctx.fillStyle=shade
    ctx.fillRect(-1,-1,2,2)
    ctx.restore()
  }
  ctx.restore()
}
const faceLines=[...HolisticLandmarker.FACE_LANDMARKS_CONTOURS,
  ...HolisticLandmarker.FACE_LANDMARKS_LEFT_IRIS,...HolisticLandmarker.FACE_LANDMARKS_RIGHT_IRIS]
const bodyPoints=new Set([11,12,13,14,15,16,23,24,25,26,27,28,29,30,31,32])
const facePoints=new Set([1,10,33,61,152,263,291,468,473])
const bodyLines=HolisticLandmarker.POSE_CONNECTIONS.filter(({start,end})=>bodyPoints.has(start)&&bodyPoints.has(end))
function drawPoints([x,y,w,h],result,pose,hands,rendered){
  const sx=overlay.width/background.width,sy=overlay.height/background.height
  x*=sx;y*=sy;w*=sx;h*=sy
  // Use the same camera source as the scene, including any verified snapshot.
  pen.clearRect(0,0,overlay.width,overlay.height)
  pen.globalAlpha=.8
  pen.drawImage(backgroundSource(),x,y,w,h)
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
  const source=result.poseSegmentationMasks?.[0]
  const person=source&&{width:source.width,height:source.height,pixels:source.getAsFloat32Array()}
  const rendered=rig.update(result,pose,hands,ratio,crop,now,result.poseWorldLandmarks?.[0],lockFront.getAttribute('aria-pressed')==='true',trackArms,clip,cameraProfile,person)
  if(!overlay.hidden)drawPoints(box,result,pose,hands,rendered)
  drawBackground(box,result,clip,person,rendered&&rig.contacts)
  captureReady(rendered,rendered&&(studio||!!person))
  const body=pose?.[11]?.visibility>=.4&&pose?.[12]?.visibility>=.4
  const fullBody=[23,24,25,26,27,28].every(i=>pose?.[i]?.visibility>.4&&pose[i].y<=1&&pose[i].y>=0)
  const label=(ownerOnly?'本人 · ':'')+(face?.length?(body?(fullBody?'全身':'脸和双肩'):'请露出双肩'):'请对准面部')+
    (trackArms&&trackHands?' · '+['未见手','单手','双手'][hands.landmarks.length]:'')
  if(status.textContent!==label)status.textContent=label
}
function backgroundSource(){
  return ownerOnly?snapshot:video
}
function noOwner(box,label){
  if(!photo.disabled)resetSubject()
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
  if(clipDialog.open||checking||wide.disabled||video.currentTime===lastTime||video.readyState<2||!video.videoWidth||!video.videoHeight)return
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
        captureReady(false)
        const current=session
        prepareTracker(current).catch(error=>{if(current===session)fail(error)})
      }
    }
    if(!tracker)return
    // Change the front buffers only at a frame boundary. This avoids a
    // transparent flash and keeps in-flight owner checks and masks aligned.
    if(facing==='user'&&recordingFront!==recording.capturing)resizeFront(video.videoWidth,video.videoHeight)
    const now=performance.now()
    input.drawImage(video,0,0,frame.width,frame.height)
    const full=activeFrame==='wide'
    const crop=full?1:Math.max(1,background.width/background.height/ratio)
    const h=background.height*crop,w=full?background.width:h*ratio
    const box=[(background.width-w)/2,(background.height-h)/2,w,h]
    let zone,clip
    if(ownerOnly){
      // Both the background and the masked Holistic input must depict the
      // frame that was verified, even if the camera advances during inference.
      if(snapshot.width!==video.videoWidth||snapshot.height!==video.videoHeight){
        snapshot.width=video.videoWidth
        snapshot.height=video.videoHeight
      }
      snap.drawImage(video,0,0)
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
photo.onclick=()=>{
  const image=document.createElement('canvas')
  const rear=facing==='environment'
  image.width=rear?background.width:avatar.width
  image.height=rear?background.height:avatar.height
  const pen=image.getContext('2d')
  pen.fillStyle='#52477d'
  pen.fillRect(0,0,image.width,image.height)
  if(facing!=='environment'){
    pen.translate(image.width,0)
    pen.scale(-1,1)
  }
  pen.drawImage(background,0,0,image.width,image.height)
  if(rear&&(image.width>avatar.width||image.height>avatar.height))rig.drawPhoto(pen)
  else pen.drawImage(avatar,0,0)
  image.toBlob(blob=>{
    image.width=image.height=0
    if(!blob)return showNotice('照片未能保存，请重试')
    const link=document.createElement('a')
    link.download='Canine-'+Date.now()+'.png'
    link.href=URL.createObjectURL(blob)
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  })
}

