// Request a wider view only on the active front track. The display can
// still fit the full source when the browser exposes no camera controls.
export async function widenCamera(track){
  if(!track?.applyConstraints||!track.getCapabilities)return
  try{
    const before=track.getSettings()
    if(before.facingMode==='environment')return
    const caps=track.getCapabilities()
    const min=caps.zoom?.min
    const original=track.getConstraints?.()??{}
    if(Number.isFinite(min)&&min>0&&min<(before.zoom??1)){
      // Keep the capture format. Some browsers require zoom requests to
      // be separate from video constraints and reject the combined call.
      const zoom=async value=>{
        const control={advanced:[{zoom:value}]}
        try{
          await track.applyConstraints({...original,...control})
        }catch(error){
          if(error.name==='NotAllowedError'||track.readyState==='ended')throw error
          await track.applyConstraints(control)
        }
      }
      try{
        await zoom(min)
        const current=track.getSettings().zoom
        if(current==null||current<(before.zoom??1)){
          return {zoomed:current!=null,reset:()=>zoom(before.zoom??1)}
        }
      }catch{
        // Camera control may be denied independently of video access.
      }
    }
    if(track.readyState==='ended'||!caps.resizeMode?.includes('none'))return
    // Prefer a native, less elongated format. Never force a square crop
    // on a browser that cannot distinguish it from a native format.
    const aspect=s=>Math.min(s.width,s.height)/Math.max(s.width,s.height)
    if(before.resizeMode==='none'&&aspect(before)===1)return
    const reset=()=>track.applyConstraints(original)
    await track.applyConstraints({
      ...original,resizeMode:{exact:'none'},aspectRatio:{ideal:1},
      width:{ideal:1280},height:{ideal:1280}
    })
    const after=track.getSettings()
    if(after.resizeMode==='none'&&aspect(after)>=aspect(before)&&
      (before.resizeMode==='crop-and-scale'||aspect(after)>aspect(before))){
      return {zoomed:false,reset}
    }
    await reset()
  }catch{
    // Optional constraints must never prevent camera startup or switching.
  }
}
