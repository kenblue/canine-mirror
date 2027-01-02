// Capture only the two completed AR layers. Never send a camera track,
// tracking overlay, or a screenshot of the page to the encoder.
const get=id=>document.getElementById(id)
const fps=30
const two=n=>String(n).padStart(2,'0')
const elapsed=ms=>two(Math.floor(ms/60000))+':'+two(Math.floor(ms/1000)%60)

// Use the framed camera resolution, never an upscaled low-resolution source.
// H.264 needs even dimensions. The square shares the 1080 px short edge.
export function recordingSize(w,h){
  const scale=Math.min(1,1920/Math.max(w,h),1080/Math.min(w,h))
  return [2*Math.floor(w*scale/2),2*Math.floor(h*scale/2)]
}

function startEncoder(stream){
  // Some browsers advertise formats that cannot start on this device.
  for(const mimeType of ['video/mp4;codecs=avc1.42E028','video/mp4','video/webm;codecs=vp8','video/webm','']){
    try{
      if(mimeType&&MediaRecorder.isTypeSupported&&!MediaRecorder.isTypeSupported(mimeType))continue
      const recorder=new MediaRecorder(stream,mimeType?{mimeType,videoBitsPerSecond:10000000}:{})
      recorder.start(1000)
      return recorder
    }catch{}
  }
  throw Error('No video encoder')
}

function previewClip(chunks,mimeType,duration,warning){
  const dialog=get('clipDialog'),video=get('clipPreview'),info=get('clipInfo')
  const download=get('clipDownload'),share=get('clipShare')
  const type=(chunks[0].type||mimeType).split(';')[0].trim()
  const ext=type==='video/mp4'?'mp4':'webm'
  const file=new File(chunks,'Canine-'+Date.now()+'.'+ext,{type})
  const url=URL.createObjectURL(file)
  download.href=video.src=url
  download.download=file.name
  const size=file.size<1048576?Math.ceil(file.size/1024)+' KB':(file.size/1048576).toFixed(1)+' MB'
  info.textContent=warning||elapsed(duration)+' · '+ext.toUpperCase()+' · 无声 · '+size
  video.onloadedmetadata=()=>{
    if(!warning)info.textContent=video.videoWidth+' × '+video.videoHeight+' · '+info.textContent
  }
  video.onerror=()=>{info.textContent='无法在这里预览，可以下载后查看'}
  const data={files:[file]}
  share.hidden=true
  try{share.hidden=!(navigator.share&&navigator.canShare?.(data))}catch{}
  share.onclick=async()=>{
    video.pause()
    try{await navigator.share(data)}
    catch(error){
      if(error.name!=='AbortError')info.textContent='分享未成功，请使用「下载视频」'
    }
  }
  get('clipClose').onclick=()=>dialog.close()
  dialog.onclose=()=>{
    video.pause()
    video.onloadedmetadata=video.onerror=share.onclick=get('clipClose').onclick=dialog.onclose=null
    video.removeAttribute('src')
    video.load()
    download.removeAttribute('href')
    URL.revokeObjectURL(url)
  }
  dialog.showModal()
}

export function createRecording({avatar,background,showNotice,showSettings}){
  const button=get('record'),timer=get('recordTime'),settings=get('settings')
  const supported=!!(window.MediaRecorder&&HTMLCanvasElement.prototype.captureStream)
  button.hidden=!supported
  let ready=false,active=null

  function stop(warning=''){
    if(!active||active.stopping)return
    active.stopping=true
    active.duration=performance.now()-active.started
    active.warning=warning
    clearInterval(active.clock)
    button.disabled=true
    timer.textContent='正在生成视频…'
    if(active.recorder.state!=='inactive')active.recorder.stop()
  }

  function start({mirror,studio,size}){
    if(!ready||active)return
    const canvas=document.createElement('canvas')
    const [width,height]=size
    canvas.width=width
    canvas.height=height
    let stream
    const release=()=>{
      stream?.getTracks().forEach(track=>track.stop())
      canvas.width=canvas.height=0
    }
    try{
      const ctx=canvas.getContext('2d',{alpha:false})
      if(mirror)ctx.setTransform(-1,0,0,1,width,0)
      if(studio){
        const gradient=ctx.createRadialGradient(.5,.39,0,.5,.39,1)
        for(const [at,color] of [[0,'#b8a9fd'],[.42,'#6859aa'],[.75,'#282546'],[1,'#151525']]){
          gradient.addColorStop(at,color)
        }
        ctx.fillStyle=gradient
      }
      const draw=()=>{
        if(studio){
          // Match the viewfinder's elliptical gradient in the output frame.
          ctx.save()
          ctx.translate(width*.5,height*.39)
          ctx.scale(width*.5*Math.SQRT2,height*.61*Math.SQRT2)
          ctx.translate(-.5,-.39)
          ctx.fillRect(-1,-1,3,3)
          ctx.restore()
        }else ctx.drawImage(background,0,0,width,height)
        ctx.drawImage(avatar,0,0,width,height)
      }
      stream=canvas.captureStream(fps)
      const recorder=startEncoder(stream)
      const started=performance.now(),chunks=[]
      const take=active={recorder,started,draw,aspect:width/height,last:started,next:started}
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data)}
      recorder.onerror=()=>stop('录像中断，请检查已录制的部分')
      recorder.onstop=()=>{
        clearInterval(take.clock)
        release()
        active=null
        settings.disabled=false
        timer.hidden=true
        // Wait for a fresh live frame after the preview dialog closes.
        ready=false
        button.disabled=true
        button.setAttribute('aria-pressed','false')
        button.setAttribute('aria-label','开始录像')
        button.title='开始录像（无声）'
        if(!chunks.length)return showNotice('未生成视频，请重新录制')
        previewClip(chunks,recorder.mimeType,take.duration??performance.now()-started,take.warning)
      }
      showSettings(false)
      settings.disabled=true
      button.setAttribute('aria-pressed','true')
      button.title='停止录像'
      button.setAttribute('aria-label','停止录像')
      timer.hidden=false
      const update=()=>{
        const now=performance.now()
        const text=elapsed(now-started)+(now-take.last>1200?' · 等待入镜':'')
        if(timer.textContent!==text)timer.textContent=text
      }
      update()
      take.clock=setInterval(update,250)
      // The next tracked frame uses the full recording resolution.
      // Never seed the video with an enlarged preview frame.
    }catch{
      if(active)return stop('录像中断，请检查已录制的部分')
      release()
      showNotice('无法开始录像，请稍后重试')
    }
  }
  function frame(valid){
    if(!supported)return
    if(ready!==valid){
      ready=valid
      if(!active)button.disabled=!ready
    }
    // Hold the last good composite when tracking or owner matching drops out.
    if(!active||active.stopping||!valid)return
    if(Math.abs(active.aspect-avatar.width/avatar.height)>.01)return stop('画幅已改变，录像已停止')
    // Skip excess composites on high-frame-rate cameras. Keep the cadence
    // when frame callbacks arrive slightly early or late, without catching up.
    const now=performance.now()
    if(now<active.next-2)return
    active.next=Math.max(active.next+1000/fps,now+500/fps)
    try{
      active.draw()
      active.last=now
    }catch{stop('录像中断，请检查已录制的部分')}
  }
  return {start,stop,frame,get busy(){return !!active}}
}
