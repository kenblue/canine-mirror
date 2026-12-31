// Request a wider front-camera source independently of the output crop.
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
    // Both 9:16 and 1:1 benefit from an uncropped source. Never trade a
    // portrait source for a landscape one just because it's closer to square.
    const aspect=s=>Math.min(s.width,s.height)/Math.max(s.width,s.height)
    if(before.resizeMode==='none'&&aspect(before)===1)return
    const reset=()=>track.applyConstraints(original)
    await track.applyConstraints({
      ...original,resizeMode:{exact:'none'},aspectRatio:{ideal:1},
      width:{ideal:1280},height:{ideal:1280}
    })
    const after=track.getSettings()
    const wasLandscape=before.width>before.height
    const landscape=after.width>after.height
    const betterFormat=aspect(after)>=aspect(before)&&
      (before.resizeMode==='crop-and-scale'||aspect(after)>aspect(before))
    const preferPortrait=wasLandscape&&!landscape
    if(after.resizeMode==='none'&&(preferPortrait||(wasLandscape===landscape&&betterFormat))){
      return {zoomed:false,reset}
    }
    await reset()
  }catch{
    // Optional constraints must never prevent camera startup or switching.
  }
}
