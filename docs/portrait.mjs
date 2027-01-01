// Device order varies across browsers, languages and permission changes.
// Match only explicitly front-facing inputs, never the rear ultra-wide.
export function frontKind(label){
  const name=(label||'').toLowerCase().replace(/[\s_·–—-]/g,'')
  if(!/前置|前鏡頭|front|facetime|selfie/.test(name))return
  if(/后置|後置|後鏡頭|rear|back|environment/.test(name))return
  if(/超广角|超廣角|ultrawide/.test(name))return 'ultra'
  if(/^(前置(式)?(相机|相機|镜头|鏡頭|摄像头|攝影機)|前鏡頭|front(facing)?camera|frontcamera(wide|wideangle))$/.test(name))return 'normal'
}
export function frontInputs(devices){
  const choices={}
  for(const d of devices){
    if(d.kind!=='videoinput'||!d.deviceId||!d.label)continue
    const kind=frontKind(d.label)
    if(kind)choices[kind]??=d.deviceId
  }
  return choices
}

const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function settle(video,alive,square){
  // Track settings can temporarily say "portrait" before frames arrive
  // with rotation metadata. Measure the element used for tracking/photos.
  let last='',same=0
  for(let i=0;i<14&&alive();i++){
    await wait(70)
    const w=video.videoWidth,h=video.videoHeight
    const size=w+'x'+h
    same=w&&h&&size===last&&video.readyState>=2?same+1:0
    last=size
    // An old 3:4 frame may still be stable briefly after an HD request.
    if(same>=4&&(square===undefined||matchesFormat(video,square)))return
    if(same>=9)return
  }
}

// The video element is the source for the AR scene. Track dimensions may
// refer to the camera's pre-rotation buffer, especially during a switch.
export function matchesFormat(video,square=false){
  const w=video.videoWidth,h=video.videoHeight
  return w>0&&h>0&&(square?w===h:w*16===h*9)
}

export async function requestUltraFormat(track,video,alive,{square=false,settled=settle}={}){
  if(!alive())return
  const initial=track.getSettings()
  if(initial.facingMode==='environment')return
  const original=track.getConstraints?.()??{}
  let min=1
  try{min=track.getCapabilities?.().zoom?.min??1}catch{}
  // Avoid touching zoom when the lens is already at its widest setting.
  if(initial.zoom>min&&min>0&&track.applyConstraints){
    try{await track.applyConstraints({...original,advanced:[{zoom:min}]})}catch{
      if(alive())try{await track.applyConstraints({advanced:[{zoom:min}]})}catch{}
    }
  }
  return requestFormat(track,video,alive,square,settled,original)
}

export async function requestRearPortrait(track,video,alive,settled=settle){
  // A rear format change must never reuse the front's minimum-zoom logic.
  if(!alive()||track.getSettings().facingMode==='user')return
  return requestFormat(track,video,alive,false,settled,track.getConstraints?.()??{})
}

async function requestFormat(track,video,alive,square,settled,original){
  const matches=()=>matchesFormat(video,square)
  await settled(video,alive)
  if(!alive()||matches()||!track.applyConstraints)return

  let changed=false
  // The iPhone front ultra-wide and rear cameras returned 1080 x 1920
  // for 1920 x 1080 in diagnostics. Repeat that request on the live track.
  // Try both conventions before settling for a shorter portrait format.
  const formats=square?[[1280,1280],[1080,1080],[720,720]]:
    [[1920,1080],[1080,1920],[1280,720],[720,1280]]
  const portrait=()=>video.videoWidth>0&&video.videoHeight>video.videoWidth
  let fallback=original
  const alternatives=square?[]:[[1280,960],[960,1280]]
  for(const [index,[width,height]] of [...formats,...alternatives].entries()){
    if(!alive()||matches())return
    if(index>=formats.length&&portrait())return
    const request={width:{exact:width},height:{exact:height}}
    try{
      await track.applyConstraints(request)
      changed=true
    }catch(error){
      if(error.name==='NotAllowedError'||error.name==='NotReadableError')break
      continue
    }
    await settled(video,alive,square)
    if(!square&&portrait())fallback=request
  }
  if(changed&&alive()&&!matches()&&(square||!portrait())){
    try{await track.applyConstraints(fallback)}catch{}
    await settled(video,alive)
  }
}
