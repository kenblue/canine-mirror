import {createRig} from './rig.mjs'
import {FilesetResolver,FaceLandmarker,PoseLandmarker,HandLandmarker,ImageSegmenter} from './node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'

const get=id=>document.getElementById(id)
const video=document.querySelector('video'),controls=document.querySelector('footer')
const status=get('status'),intro=get('intro'),start=get('start'),avatar=get('avatar')
const background=get('background'),ctx=background.getContext('2d')
const frame=document.createElement('canvas'),input=frame.getContext('2d')
const mask=document.createElement('canvas'),alpha=mask.getContext('2d')
let rig,stream,trackers,live=false,studio=false,request,lastTime=-1,session=0

function resize(){
  rig?.resize()
  background.width=avatar.width
  background.height=avatar.height
  if(!live)rig?.preview()
}
window.addEventListener('resize',resize)
try{
  rig=await createRig(avatar)
  resize()
  status.textContent='预览'
  start.disabled=false
}catch(error){
  console.error(error)
  status.textContent='加载失败'
  intro.querySelector('p').textContent='请检查浏览器的 WebGL 支持并刷新页面'
}
async function loadTrackers(){
  const files=await FilesetResolver.forVisionTasks('./node_modules/@mediapipe/tasks-vision/wasm')
  const load=(type,path,options={})=>type.createFromOptions(files,{baseOptions:{modelAssetPath:path},runningMode:'VIDEO',...options})
  const tasks=[]
  try{
    tasks.push(await load(FaceLandmarker,'face_landmarker.task',{outputFaceBlendshapes:true,outputFacialTransformationMatrixes:true}))
    tasks.push(await load(PoseLandmarker,'pose_landmarker_lite.task'))
    tasks.push(await load(HandLandmarker,'hand_landmarker.task',{numHands:2}))
    tasks.push(await load(ImageSegmenter,'selfie_segmenter.tflite',{outputConfidenceMasks:true}))
    return tasks
  }catch(error){
    tasks.forEach(task=>task.close())
    throw error
  }
}
function stop(){
  session++
  live=false
  cancelAnimationFrame(request)
  stream?.getTracks().forEach(t=>t.stop())
  video.srcObject=null
  stream=null
  controls.hidden=true
  intro.hidden=false
  start.disabled=false
  start.textContent='开启前置摄像头'
  status.textContent='预览'
  ctx.clearRect(0,0,background.width,background.height)
  rig?.preview()
}
function fail(error){
  console.error(error)
  stop()
  status.textContent='开启失败'
  intro.querySelector('p').textContent=!navigator.mediaDevices?'请使用受信任的 HTTPS 地址打开页面':error.name==='NotAllowedError'?'请在浏览器设置中允许相机访问，再试一次':'请检查相机和浏览器支持，刷新后重试'
}
start.onclick=async()=>{
  const current=++session
  start.disabled=true
  start.textContent='准备中…'
  try{
    const camera=await navigator.mediaDevices.getUserMedia({audio:false,video:{facingMode:'user',width:{ideal:960},height:{ideal:1280}}})
    if(current!==session){
      camera.getTracks().forEach(t=>t.stop())
      return
    }
    stream=camera
    stream.getVideoTracks()[0].onended=stop
    video.srcObject=stream
    await video.play()
    status.textContent='加载跟踪模型'
    trackers??=await loadTrackers()
    if(current!==session)return
    const ratio=video.videoWidth/video.videoHeight
    frame.width=Math.round(640*Math.min(1,ratio))
    frame.height=Math.round(frame.width/ratio)
    controls.hidden=false
    intro.hidden=true
    lastTime=-1
    live=true
    tick()
  }catch(error){if(current===session)fail(error)}
}
get('stop').onclick=stop
window.addEventListener('pagehide',stop)
document.addEventListener('visibilitychange',()=>{if(document.hidden&&stream)stop()})
get('mode').onclick=()=>{
  studio=!studio
  get('mode').textContent=studio?'切换到实景':'切换到影棚'
}
function drawBackground(box,person){
  ctx.clearRect(0,0,background.width,background.height)
  if(studio)return
  ctx.drawImage(frame,...box)
  if(!person)return
  const pixels=person.getAsFloat32Array()
  if(mask.width!==person.width||mask.height!==person.height){
    mask.width=person.width
    mask.height=person.height
  }
  const data=alpha.createImageData(mask.width,mask.height)
  for(let i=0;i<pixels.length;i++)data.data[i*4+3]=255*Math.min(1,Math.max(0,(pixels[i]-.12)*2))
  alpha.putImageData(data,0,0)
  ctx.globalCompositeOperation='destination-out'
  ctx.drawImage(mask,...box)
  ctx.globalCompositeOperation='source-over'
}
function tick(){
  if(!live)return
  request=requestAnimationFrame(tick)
  if(video.currentTime===lastTime||video.readyState<2)return
  lastTime=video.currentTime
  try{
    const now=performance.now()
    input.drawImage(video,0,0,frame.width,frame.height)
    const ratio=frame.width/frame.height,crop=Math.max(1,innerWidth/innerHeight/ratio)
    const w=background.height*crop*ratio,h=background.height*crop
    const box=[(background.width-w)/2,(background.height-h)/2,w,h]
    const [face,pose,hand,segment]=trackers
    const result=face.detectForVideo(frame,now)
    if(!result.faceLandmarks.length){
      rig.clear()
      drawBackground(box)
      status.textContent='请对准面部'
      return
    }
    const body=pose.detectForVideo(frame,now).landmarks[0]
    const hands=hand.detectForVideo(frame,now)
    if(studio)drawBackground(box)
    else segment.segmentForVideo(frame,now,r=>drawBackground(box,r.confidenceMasks[0]))
    rig.update(result,body,hands,ratio,crop,now)
    status.textContent=hands.landmarks.length?'已跟踪 · '+hands.landmarks.length+' 只手':body?'已跟踪上半身':'请露出双肩'
  }catch(error){fail(error)}
}
get('photo').onclick=()=>{
  const image=document.createElement('canvas')
  image.width=avatar.width
  image.height=avatar.height
  const pen=image.getContext('2d')
  pen.fillStyle='#52477d'
  pen.fillRect(0,0,image.width,image.height)
  pen.translate(image.width,0)
  pen.scale(-1,1)
  pen.drawImage(background,0,0)
  pen.drawImage(avatar,0,0)
  image.toBlob(blob=>{
    const link=document.createElement('a')
    link.download='Canine-'+Date.now()+'.png'
    link.href=URL.createObjectURL(blob)
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  })
}

