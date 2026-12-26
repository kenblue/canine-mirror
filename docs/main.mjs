import {createRig} from './rig.mjs?v=2'
import {FilesetResolver,FaceLandmarker,PoseLandmarker,HandLandmarker,ImageSegmenter} from './node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'

const get=id=>document.getElementById(id)
const video=document.querySelector('video'),controls=document.querySelector('footer')
const status=get('status'),intro=get('intro'),start=get('start'),avatar=get('avatar')
const background=get('background'),ctx=background.getContext('2d')
const frame=document.createElement('canvas'),input=frame.getContext('2d')
const mask=document.createElement('canvas'),alpha=mask.getContext('2d')
let rig,stream,trackers,live=false,studio=false,request,lastTime=-1,session=0
let lastFace,lastBody,faceTime,poseTime,maskTime,maskData
let videoCallback=false

function resize(){
  rig?.resize()
  const factor=Math.min(1,960/Math.max(avatar.width,avatar.height))
  background.width=Math.round(avatar.width*factor)
  background.height=Math.round(avatar.height*factor)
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
  if(videoCallback)video.cancelVideoFrameCallback(request)
  else cancelAnimationFrame(request)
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
    lastFace=lastBody=null
    faceTime=poseTime=maskTime=-Infinity
    videoCallback=typeof video.requestVideoFrameCallback==='function'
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
  maskTime=-Infinity
  get('mode').textContent=studio?'切换到实景':'切换到影棚'
}
function updateMask(person){
  const pixels=person.getAsFloat32Array()
  if(!maskData||mask.width!==person.width||mask.height!==person.height){
    mask.width=person.width
    mask.height=person.height
    maskData=alpha.createImageData(mask.width,mask.height)
  }
  const data=maskData.data
  for(let i=0;i<pixels.length;i++)data[i*4+3]=255*Math.min(1,Math.max(0,(pixels[i]-.12)*2))
  alpha.putImageData(maskData,0,0)
}

function eraseHands(hands,[x,y,w,h]){
  // The body mask is lower resolution than the hand landmarks. Cover
  // moving fingers between segmentation frames using the current image.
  ctx.lineCap=ctx.lineJoin='round'
  for(const points of hands.landmarks){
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

function drawBackground(box,hands){
  ctx.clearRect(0,0,background.width,background.height)
  if(studio)return
  ctx.drawImage(frame,...box)
  if(!hands)return
  ctx.globalCompositeOperation='destination-out'
  if(Number.isFinite(maskTime))ctx.drawImage(mask,...box)
  eraseHands(hands,box)
  ctx.globalCompositeOperation='source-over'
}
function tick(){
  if(!live)return
  request=videoCallback?video.requestVideoFrameCallback(tick):requestAnimationFrame(tick)
  if(video.currentTime===lastTime||video.readyState<2)return
  lastTime=video.currentTime
  try{
    const now=performance.now()
    const ratio=video.videoWidth/video.videoHeight
    const width=Math.round(640*Math.min(1,ratio)),height=Math.round(640/Math.max(1,ratio))
    if(frame.width!==width||frame.height!==height){
      frame.width=width
      frame.height=height
      faceTime=poseTime=maskTime=-Infinity
      lastFace=lastBody=null
    }
    input.drawImage(video,0,0,frame.width,frame.height)
    const crop=Math.max(1,background.width/background.height/ratio)
    const w=background.height*crop*ratio,h=background.height*crop
    const box=[(background.width-w)/2,(background.height-h)/2,w,h]
    const [face,pose,hand,segment]=trackers
    if(!lastFace||now-faceTime>=48){
      const result=face.detectForVideo(frame,now)
      if(result.faceLandmarks.length){
        lastFace=result
        faceTime=now
      }
    }
    if(!lastFace||now-faceTime>180){
      lastFace=lastBody=null
      poseTime=maskTime=-Infinity
      rig.clear()
      drawBackground(box)
      status.textContent='请对准面部'
      return
    }
    const hands=hand.detectForVideo(frame,now)
    // Run one of the two slower graphs per frame, favoring changes in
    // shoulder position. The hand detector receives every camera frame.
    if(now-poseTime>=100&&(studio||now-maskTime<110||poseTime<=maskTime)){
      lastBody=pose.detectForVideo(frame,now).landmarks[0]
      poseTime=now
    }else if(!studio&&now-maskTime>=100){
      segment.segmentForVideo(frame,now,r=>updateMask(r.confidenceMasks[0]))
      maskTime=now
    }
    rig.update(lastFace,lastBody,hands,ratio,crop,now)
    drawBackground(box,hands)
    status.textContent=hands.landmarks.length?'已跟踪 · '+hands.landmarks.length+' 只手':lastBody?'已跟踪上半身':'请露出双肩'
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

