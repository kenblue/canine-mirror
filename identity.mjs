import {FaceDetector,FilesetResolver} from './node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'

// All coordinates are relative to the unmirrored camera, before viewfinder cropping.
function candidate(detection,frame){
  const [a,b,nose,mouth]=detection.keypoints
  const {width:w,height:h}=frame
  const distance=p=>Math.hypot((p.x-mouth.x)*w,(p.y-mouth.y)*h)
  // Align both eyes and the mouth to the 150px face descriptor input.
  const size=(distance(a)+distance(b))/.9
  const x=(a.x+b.x+mouth.x)/3,y=(a.y+b.y+mouth.y)/3
  return {x,y,nose,w:size/w,h:size/h,angle:Math.atan2((b.y-a.y)*h,(b.x-a.x)*w),
    confidence:detection.categories[0].score,eyeSpan:Math.hypot((a.x-b.x)*w,(a.y-b.y)*h)}
}
function surface(size){
  const canvas=document.createElement('canvas')
  canvas.width=canvas.height=size
  return canvas.getContext('2d',{willReadFrequently:true})
}
function aligned(frame,face,ctx){
  ctx.resetTransform()
  ctx.clearRect(0,0,150,150)
  const scale=150/(face.w*frame.width)
  ctx.translate(75,64.5)
  ctx.scale(scale,scale)
  ctx.rotate(-face.angle)
  ctx.drawImage(frame,-face.x*frame.width,-face.y*frame.height)
  return ctx.canvas
}
function sameFrame(previous,faces,stamps){
  if(previous.faces.length!==faces.length)return false
  return faces.every((f,i)=>{
    const before=previous.faces[i]
    if(Math.abs(f.x-before.x)>f.w*.25||Math.abs(f.y-before.y)>f.h*.25||
      Math.abs(f.w-before.w)>f.w*.18)return false
    const pixels=stamps[i]
    let change=0
    for(let j=0;j<pixels.length;j++)change+=Math.abs(pixels[j]-previous.stamps[i][j])
    return change/pixels.length<10
  })
}
function distance(a,b){
  let sum=0
  for(let i=0;i<a.length;i++)sum+=(a[i]-b[i])**2
  return Math.sqrt(sum)
}
export function validSample(v){
  return v?.length===128&&v.every(Number.isFinite)&&v.some(x=>x!==0)
}
export async function loadOwnerMatcher(){
  const response=location.hostname.endsWith('.github.io')
    ?await fetch('./owner-v1.json?v=15')
    :await fetch('./owner-profile',{cache:'no-store',headers:{'X-Canine-Mirror':'owner'}})
  if(!response.ok)throw Error('Missing local profile')
  const {version,samples}=await response.json()
  if(version!==1||!Array.isArray(samples)||!samples.length||samples.length>5||!samples.every(validSample)){
    throw Error('Invalid local profile')
  }
  return (await loadIdentity()).createMatcher(samples)
}
function bestMatch(scores){
  const best=Math.min(...scores)
  if(!(best<.455)||scores.filter(s=>s<best+.075||s<.455).length!==1)return -1
  return scores.indexOf(best)
}
function zoneFor(target,faces){
  let left=0,right=1
  for(const other of faces){
    if(other===target)continue
    const gap=other.x-target.x
    // Avoid assigning a body when subjects cross or stand one behind the other.
    if(Math.abs(gap)<.55*(other.w+target.w))return null
    const middle=(target.x+other.x)/2+Math.sign(gap)*(target.w-other.w)*.25
    if(gap>0)right=Math.min(right,middle)
    else left=Math.max(left,middle)
  }
  return {...target,left,right}
}
export function belongsToOwner(result,zone){
  const face=result.faceLandmarks?.[0],pose=result.poseLandmarks?.[0]
  if(!face?.[263]||!face[33]||!pose?.[0])return false
  const {x,y,w,h,nose,left,right}=zone
  const eyes=(face[33].x+face[263].x)/2
  if(!(eyes>left&&eyes<right&&Math.abs(eyes-x)<w*.39&&
    Math.abs((face[33].y+face[263].y)/2-y)<h*.48&&
    Math.hypot((pose[0].x-nose.x)/w,(pose[0].y-nose.y)/h)<.54))return false
  if(pose[11]?.visibility>.4&&pose[12]?.visibility>.4){
    const center=(pose[11].x+pose[12].x)/2
    if(!(center>left&&center<right&&Math.abs(center-x)<w*1.05))return false
  }
  return true
}

let loading
async function load(){
  const {nets}=await import('./node_modules/@vladmandic/face-api/dist/face-api.esm.js')
  const net=nets.faceRecognitionNet
  await net.loadFromUri('./node_modules/@vladmandic/face-api/model')
  const files=await FilesetResolver.forVisionTasks('./node_modules/@mediapipe/tasks-vision/wasm')
  const detector=await FaceDetector.createFromOptions(files,{
    baseOptions:{modelAssetPath:'face_detector.tflite',delegate:'CPU'},
    runningMode:'IMAGE',minDetectionConfidence:.45
  })
  function detect(frame){
    return detector.detect(frame).detections.map(d=>candidate(d,frame))
  }
  async function enroll(frame){
    const faces=detect(frame)
    if(faces.length!==1||faces[0].confidence<.68||faces[0].eyeSpan<22)return null
    const vector=await net.computeFaceDescriptor(aligned(frame,faces[0],surface(150)))
    return validSample(vector)?Array.from(vector):null
  }
  function createMatcher(samples){
    const tiles=[],thumb=surface(12)
    let recent
    async function select(frame,now){
      const faces=detect(frame).sort((a,b)=>a.x-b.x)
      if(!faces.length||faces.length>4){
        recent=null
        return null
      }
      // Reuse a decision briefly only for an uninterrupted, near-identical crop.
      // A change of position, appearance or face count forces a fresh comparison.
      const crops=faces.map((f,i)=>aligned(frame,f,tiles[i]??=surface(150)))
      const stamps=crops.map(c=>{
        thumb.clearRect(0,0,12,12)
        thumb.drawImage(c,20,20,110,110,0,0,12,12)
        return thumb.getImageData(0,0,12,12).data
      })
      if(!recent||now-recent.time>=(recent.target<0?200:330)||!sameFrame(recent,faces,stamps)){
        const descriptors=await net.computeFaceDescriptor(crops)
        const scores=descriptors.map(v=>validSample(v)?Math.min(...samples.map(s=>distance(s,v))):Infinity)
        recent={time:now,faces,stamps,target:bestMatch(scores)}
      }
      const face=faces[recent.target]
      if(!face)return null
      const zone=face.eyeSpan>=13&&face.confidence>=.59?zoneFor(face,faces):null
      if(!zone)recent=null
      return zone
    }
    select.reset=()=>{recent=null}
    return select
  }
  return {enroll,createMatcher}
}
export function loadIdentity(){
  return loading??=load().catch(error=>{loading=null;throw error})
}
