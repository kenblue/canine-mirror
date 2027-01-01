// Prefer rear inputs whose zoom range can span ultra-wide and standard.
// A standalone telephoto or ultra-wide can also report 1× on its own scale.
export function rearInputs(devices){
  const choices=[]
  for(const {kind,label,deviceId} of devices){
    if(kind!=='videoinput'||!label||!deviceId)continue
    const name=label.toLowerCase().replace(/[\s_·–—-]/g,'')
    if(!/后置|後置|後鏡頭|back|rear|environment/.test(name)||/前置|前鏡頭|front|selfie/.test(name))continue
    const rank=/三镜头|三鏡頭|三摄|三攝|triple/.test(name)?0:
      /双广角|雙廣角|dualwide/.test(name)?1:
      /^(后置|後置|back|rear)(相机|相機|摄像头|鏡頭|camera|wideanglecamera)$/.test(name)?2:-1
    if(rank>=0)choices.push({rank,deviceId})
  }
  return choices.sort((a,b)=>a.rank-b.rank).map(c=>c.deviceId)
}

// Use the same zoom access as the diagnostics page. A missing device ID
// or unsupported constraint must not prevent ordinary rear capture.
export async function openRear(media,ids,options,alive){
  let askZoom=!!media.getSupportedConstraints?.().zoom
  for(const id of [...new Set(ids),null]){
    const video=id?{...options,deviceId:{exact:id}}:options
    try{
      let stream
      if(askZoom){
        try{stream=await media.getUserMedia({audio:false,video:{...video,zoom:true}})}
        catch(error){
          if(!['TypeError','OverconstrainedError','NotSupportedError'].includes(error.name))throw error
          if(error.name!=='OverconstrainedError')askZoom=false
        }
      }
      if(!stream&&alive())stream=await media.getUserMedia({audio:false,video})
      if(!stream)return
      const settings=stream.getVideoTracks()[0].getSettings()
      if(!alive()||(id&&settings.deviceId&&settings.deviceId!==id)||
        (settings.facingMode&&settings.facingMode!=='environment')){
        stream.getTracks().forEach(t=>t.stop())
        if(!alive())return
        if(!id)throw new Error('无法确认后置相机')
        continue
      }
      return stream
    }catch(error){
      if(!alive())return
      if(!id||error.name==='NotAllowedError'||error.name==='SecurityError')throw error
    }
  }
}

export function rearZoomState(track){
  const settings=track.getSettings()
  const zoom=Number.isFinite(settings.zoom)?settings.zoom:null
  let range
  try{range=track.getCapabilities?.().zoom}catch{}
  const canSet=target=>!!track.applyConstraints&&settings.facingMode!=='user'&&
    (Number.isFinite(range?.min)&&Number.isFinite(range?.max)
      ?target>=range.min&&target<=range.max
      :zoom!==null&&target>=1)
  return {zoom,canSet}
}

export const atZoom=(actual,target)=>actual!=null&&Math.abs(actual-target)<.001

// Safari can accept a constraint without changing the track. Only a readback
// confirms the preset. Never emulate zoom by scaling a canvas or the avatar.
export async function setRearZoom(track,target,alive){
  if(!alive())return
  const {zoom,canSet}=rearZoomState(track)
  if(!canSet(target)||atZoom(zoom,target))return zoom
  // Applying only zoom can drop the previously negotiated video format.
  // Reuse the request dimensions (pre-rotation), never videoWidth/Height.
  const {width,height}=track.getConstraints?.()??{}
  const requests=[{advanced:[{zoom:target}]},{zoom:{exact:target}}]
  if(width&&height)requests.unshift({width,height,advanced:[{zoom:target}]})
  for(const request of requests){
    if(!alive()||track.readyState==='ended')return
    try{
      await track.applyConstraints(request)
      for(let i=0;i<6;i++){
        await new Promise(resolve=>setTimeout(resolve,60))
        if(!alive())return
        const actual=track.getSettings().zoom
        if(atZoom(actual,target))return actual
      }
    }catch(error){
      if(error.name==='NotAllowedError'||error.name==='SecurityError')break
    }
  }
  if(alive())return rearZoomState(track).zoom
}
