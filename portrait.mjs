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
async function settle(video,alive){
  // Track settings can temporarily say "portrait" before frames arrive
  // with rotation metadata. Measure the element used for tracking/photos.
  let last='',same=0
  for(let i=0;i<14&&alive();i++){
    await wait(70)
    const w=video.videoWidth,h=video.videoHeight
    const size=w+'x'+h
    same=w&&h&&size===last&&video.readyState>=2?same+1:0
    last=size
    if(same>=4)return
  }
}

export async function preferPortrait(track,video,alive,settled=settle){
  if(!alive())return
  const portrait=()=>video.videoWidth>0&&video.videoHeight>video.videoWidth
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
  await settled(video,alive)
  if(!alive()||portrait()||!track.applyConstraints)return

  let changed=false
  // Try portrait presets first. Some devices apply rotation after size
  // negotiation, so also test the transposed presets using the same lens.
  const sizes=[[1080,1920],[960,1280],[720,1280],[1920,1080],[1280,960],[1280,720]]
  for(const [width,height] of sizes){
    if(!alive()||portrait())return
    try{
      await track.applyConstraints({width:{exact:width},height:{exact:height},resizeMode:{ideal:'none'}})
      changed=true
    }catch(error){
      if(error.name==='NotAllowedError'||error.name==='NotReadableError')break
      continue
    }
    await settled(video,alive)
  }
  if(changed&&alive()&&!portrait()){
    try{await track.applyConstraints(original)}catch{}
    await settled(video,alive)
  }
}
