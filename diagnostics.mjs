// A standalone, local-only camera session. No avatar or tracking models.
const el=id=>document.getElementById(id)
const video=el('preview'), media=navigator.mediaDevices
const text=(id,value)=>{el(id).textContent=value}
const finite=Number.isFinite
const size=s=>s.width&&s.height?s.width+' × '+s.height:'未报告'
const multiple=z=>finite(z)?Number(z.toFixed(3))+'×':'未报告'
const range=(r,format=String)=>finite(r?.min)&&finite(r?.max)?
  (r.min===r.max?format(r.min):format(r.min)+' – '+format(r.max)):'未报告'
const face=mode=>({user:'前置',environment:'后置',left:'左侧',right:'右侧'})[mode]||'方向未知'
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
let current,epoch=0,busy=false,devices=[],basic=false
const records=new Map()
function message(value=''){
  text('message',value)
  el('message').hidden=!value
}
function controls(){
  el('start').disabled=busy
  for(const button of el('devices').children)button.disabled=busy||!button.onclick
  const supported=!!current?.track.applyConstraints
  const canZoom=supported&&finite(current?.caps.zoom?.min)&&finite(current?.initial.zoom)
  el('zoomControls').hidden=!canZoom
  el('adjust').hidden=!canZoom||!(current.caps.zoom.max>current.caps.zoom.min)
  el('zoom').disabled=busy
  el('minimum').disabled=busy||!canZoom
  el('restoreZoom').disabled=busy||!canZoom||current.settings.zoom===current.initial.zoom
  el('probe').disabled=busy||!supported
  el('copy').disabled=busy
}
function updateReport(){
  const lines=['兽镜 · 摄像头诊断', '浏览器列出的镜头（'+devices.length+'）']
  devices.forEach((d,i)=>lines.push((i+1)+'. '+d.name))
  lines.push(...records.values())
  const value=lines.join('\n')
  if(el('report').value!==value)el('report').value=value
  el('reportBox').hidden=!records.size
}
function zoomInfo(c){
  if(c.zoomResult)return c.zoomResult
  const z=c.caps.zoom,min=z?.min,initial=c.initial.zoom
  if(!finite(min))return '浏览器未提供这枚镜头的变焦范围。'
  if(!finite(initial))return '浏览器未报告初始倍率，无法验证是否能拉远。'
  if(!c.track.applyConstraints)return '浏览器只提供了变焦数据，无法试调。'
  if(min>=initial)return '开启时已是最小倍率，当前镜头无法继续拉远。'
  return '初始倍率 '+multiple(initial)+'。试一下最小倍率，观察画面边缘能否看到更多内容。'
}
function refresh(){
  const c=current
  if(!c)return
  const s=c.settings=c.track.getSettings()
  const pixels=size({width:video.videoWidth,height:video.videoHeight})
  const dir=face(s.facingMode),fps=finite(s.frameRate)?Number(s.frameRate.toFixed(1))+' fps':'未报告'
  const name=c.track.label||devices.find(d=>d.id===s.deviceId)?.name||'当前镜头'
  video.classList.toggle('front',s.facingMode==='user')
  text('currentLens',name+' · '+dir)
  text('currentSize',s.width&&s.height?size(s):pixels)
  text('streamSize',pixels)
  text('fps',fps)
  text('width',range(c.caps.width))
  text('height',range(c.caps.height))
  text('zoomValue',multiple(s.zoom))
  text('zoomRange',range(c.caps.zoom,multiple))
  text('zoomHint',zoomInfo(c))
  const z=c.caps.zoom
  if(finite(z?.min)&&finite(z.max)&&finite(s.zoom)){
    const slider=el('zoom')
    slider.min=z.min
    slider.max=z.max
    slider.step=z.step>0?z.step:'any'
    slider.value=s.zoom
    text('target',multiple(s.zoom))
  }
  const lines=['',name+' · '+dir,
    '开启时 '+size(c.initial)+'，'+multiple(c.initial.zoom),
    '相机设置 '+size(s)+'，视频画面 '+pixels+'，'+fps,
    '宽度 '+range(c.caps.width)+'，高度 '+range(c.caps.height),
    '变焦范围 '+range(c.caps.zoom,multiple)+'，当前 '+multiple(s.zoom),
    ...c.zoomLog]
  if(c.tests.length)lines.push('请求尺寸 → 实际返回',...c.tests,c.progress)
  records.set(s.deviceId||c.key,lines.join('\n'))
  updateReport()
  controls()
}
async function listDevices(){
  const c=current
  if(!c)return
  let list=[]
  try{list=(await media.enumerateDevices()).filter(d=>d.kind==='videoinput')}catch{}
  if(current!==c)return
  devices=list.map((d,i)=>({id:d.deviceId,name:d.label||'摄像头 '+(i+1)}))
  const group=el('devices')
  group.replaceChildren()
  const add=(name,active,choice)=>{
    const button=document.createElement('button')
    button.textContent=name
    button.setAttribute('aria-pressed',String(active))
    if(choice)button.onclick=()=>{if(!active&&!busy)open(choice)}
    group.append(button)
  }
  const s=c.track.getSettings()
  for(const d of devices){
    const active=s.deviceId&&d.id?d.id===s.deviceId:d.name===c.track.label
    add(d.name,active,d.id?d:null)
  }
  const limited=devices.filter(d=>d.id).length<2
  if(limited){
    for(const dir of ['user','environment']){
      add('尝试'+face(dir),s.facingMode===dir,{dir})
    }
  }
  text('count',devices.length?devices.length+' 个':'未报告')
  text('deviceHint',limited?'可选镜头信息有限，可按朝向尝试打开。':'点选镜头切换。这里显示的是浏览器提供的视频输入，数量可能与实体镜头不同。')
  refresh()
}
function release(){
  epoch++
  if(current){
    current.track.onended=null
    current.stream.getTracks().forEach(t=>t.stop())
    current=null
  }
  video.srcObject=null
}
function stop(reason=''){
  release()
  busy=false
  el('live').hidden=true
  el('welcome').hidden=false
  document.querySelector('main').classList.remove('running')
  text('state',records.size?'已停止':'未开启')
  el('start').querySelector('span').textContent=records.size?'重新诊断':'开始诊断'
  message(reason)
  controls()
}
function explain(error){
  switch(error.name){
    case 'NotAllowedError':return '相机访问未获允许。请在浏览器的网站设置里允许相机，再试一次。'
    case 'OverconstrainedError':
    case 'NotFoundError':return '没有找到所选镜头，请重新开始诊断。'
    case 'NotReadableError':
    case 'AbortError':return '镜头可能正在使用中，请关闭其他相机应用后重试。'
    default:return '镜头启动失败，请重新开始诊断。'
  }
}
async function open(choice={}){
  if(busy)return
  // Stop the previous camera before requesting the next one on iOS.
  release()
  const token=epoch
  busy=true
  controls()
  text('state','正在连接')
  message()
  text('copyState','')
  const options={width:{ideal:960},height:{ideal:1280},resizeMode:{ideal:'none'}}
  if(choice.id)options.deviceId={exact:choice.id}
  else options.facingMode=choice.dir?{exact:choice.dir}:'user'
  let askZoom=false
  try{
    if(!media?.getUserMedia)return stop('请在支持相机的浏览器中用 HTTPS 打开本页。')
    askZoom=!basic&&!!media.getSupportedConstraints?.().zoom
    let stream
    try{
      stream=await media.getUserMedia({audio:false,video:askZoom?{...options,zoom:true}:options})
    }catch(error){
      if(token!==epoch)return
      if(!askZoom||!['TypeError','OverconstrainedError','NotSupportedError'].includes(error.name))throw error
      stream=await media.getUserMedia({audio:false,video:options})
    }
    if(token!==epoch){stream.getTracks().forEach(t=>t.stop());return}
    const track=stream.getVideoTracks()[0]
    const s=track.getSettings()
    if((choice.id&&s.deviceId&&s.deviceId!==choice.id)||(choice.dir&&s.facingMode&&choice.dir!==s.facingMode)){
      stream.getTracks().forEach(t=>t.stop())
      return stop('浏览器返回了其他镜头，未能切换。请重新开始诊断。')
    }
    let caps={}
    try{caps=track.getCapabilities?.()||{}}catch{}
    current={stream,track,initial:s,settings:s,caps,options,key:choice.id||track.label||s.facingMode||token,
      zoomLog:[],tests:[],progress:''}
    track.onended=()=>{if(token===epoch)stop('相机连接已断开。')}
    el('results').replaceChildren()
    el('progress').hidden=el('sizes').hidden=true
    el('welcome').hidden=true
    el('live').hidden=false
    document.querySelector('main').classList.add('running')
    video.srcObject=stream
    await video.play()
    if(token!==epoch)return
    await listDevices()
    if(token!==epoch)return
    text('state','已连接')
    busy=false
    refresh()
  }catch(error){
    if(token!==epoch)return
    if(askZoom&&error.name==='NotAllowedError')basic=true
    stop(explain(error))
  }
}

// An accepted constraint may be ignored. Only report a change after readback.
async function setZoom(c,target){
  const track=c.track
  if(track.getSettings().zoom===target)return
  for(const request of [{advanced:[{zoom:target}]},{zoom:{exact:target}}]){
    if(current!==c)return
    try{
      await track.applyConstraints(request)
      await pause(180)
      if(current!==c||track.getSettings().zoom===target)return
    }catch(error){
      if(error.name==='NotAllowedError')return
    }
  }
}
async function runTest(callback){
  if(!current||busy)return
  const c=current
  busy=true
  controls()
  message()
  text('copyState','')
  try{await callback(c)}
  catch{if(current===c)message('本次测试未完成，请重新选择镜头或重试。')}
  finally{
    if(current===c){
      busy=false
      refresh()
    }
  }
}
function testZoom(action,target){
  return runTest(async c=>{
    const before=c.track.getSettings().zoom
    text('zoomHint','正在读取实际倍率…')
    await setZoom(c,target)
    if(current!==c)return
    const actual=c.track.getSettings().zoom
    c.zoomLog.push(action+' · 请求 '+multiple(target)+'，实际 '+multiple(actual))
    if(!finite(actual))c.zoomResult='浏览器未返回实际倍率，无法确认。'
    else if(Math.abs(actual-target)>.0001)c.zoomResult='请求 '+multiple(target)+'，实际 '+multiple(actual)+'，未达到请求值。'
    else if(target===c.initial.zoom&&action==='还原倍率')c.zoomResult='已恢复到初始倍率 '+multiple(actual)+'。'
    else if(before===actual&&target===c.caps.zoom.min)c.zoomResult='已是最小倍率 '+multiple(actual)+'，当前镜头无法继续拉远。'
    else c.zoomResult='已从 '+multiple(before)+' 调到 '+multiple(actual)+'。'
  })
}
function row(request,actual){
  const tr=el('results').insertRow()
  tr.insertCell().textContent=request
  tr.insertCell().textContent=actual
}
const dimensions=s=>({width:{exact:s.width},height:{exact:s.height}})
// The video element can still be showing the last test frame when the
// track has accepted the original size. Wait for the preview to catch up.
async function waitForPreview(c,w,h){
  for(let n=0;n<20&&current===c;n++){
    if(video.videoWidth===w&&video.videoHeight===h)return true
    await pause(50)
  }
  return false
}
async function probe(c){
  const track=c.track,before=track.getSettings()
  const startWidth=video.videoWidth,startHeight=video.videoHeight
  const portrait=before.height>before.width
  const presets=[[640,480],[1280,720],[1280,960],[1920,1080],[1920,1440],[3840,2160],[720,720],[1080,1080],[1280,1280]]
  c.tests=[]
  el('results').replaceChildren()
  el('sizes').hidden=el('progress').hidden=false
  try{
    for(const [w,h] of presets){
      if(c!==current)return
      const request=portrait?{width:h,height:w}:{width:w,height:h}
      c.progress='正在测试 '+(c.tests.length+1)+' / '+presets.length
      text('progress',c.progress)
      let result
      try{
        await track.applyConstraints(dimensions(request))
        await pause(130)
        if(c!==current)return
        const actual=track.getSettings()
        result=size(actual)
        if(actual.width&&actual.height&&result!==size(request))result+='（不同）'
      }catch(error){
        result=error.name==='OverconstrainedError'?'请求被拒绝':'无法验证'
      }
      if(c!==current)return
      row(size(request),result)
      c.tests.push(size(request)+' → '+result)
    }
  }finally{
    if(c===current){
      text('progress','正在恢复相机设置…')
      try{
        if(before.width&&before.height)await track.applyConstraints(dimensions(before))
        else await track.applyConstraints(c.options)
      }catch{
        if(c===current)try{await track.applyConstraints(c.options)}catch{}
      }
      if(c===current&&finite(before.zoom))await setZoom(c,before.zoom)
      const previewRestored=await waitForPreview(c,startWidth,startHeight)
      if(c===current){
        const after=track.getSettings()
        const restored=previewRestored&&before.width&&before.height&&size(after)===size(before)&&
          (!finite(before.zoom)||after.zoom===before.zoom)
        c.progress=restored?'测试完成，已恢复原设置。':'未能确认恢复原设置，请查看当前参数。'
        text('progress',c.progress)
        if(!restored)c.zoomResult=''
      }
    }
  }
}
el('start').onclick=()=>open()
el('stop').onclick=()=>stop()
el('back').onclick=()=>stop()
el('minimum').onclick=()=>testZoom('试最小倍率',current.caps.zoom.min)
el('restoreZoom').onclick=()=>testZoom('还原倍率',current.initial.zoom)
el('zoom').oninput=event=>text('target',multiple(event.target.valueAsNumber))
el('zoom').onchange=event=>testZoom('试调',event.target.valueAsNumber)
el('probe').onclick=()=>runTest(probe)
el('copy').onclick=async()=>{
  const report=el('report')
  try{
    await navigator.clipboard.writeText(report.value)
    text('copyState','文字报告已复制')
  }catch{
    el('details').open=true
    report.focus()
    report.select()
    text('copyState','请长按选中的报告文字复制')
  }
}
video.addEventListener('resize',()=>{if(!busy)refresh()})
media?.addEventListener?.('devicechange',()=>{if(!busy)listDevices()})
window.addEventListener('pagehide',()=>stop())
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&(current||busy))stop('切到后台时已停止相机。')
})
