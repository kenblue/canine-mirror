// Local AR test with the eight reported camera inputs and no physical camera.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright-core'

process.env.MIRROR_PORT='0'
const {server}=await import('./server.mjs')
if(!server.listening)await once(server,'listening')
server.unref()
const origin='https://127.0.0.1:'+server.address().port+'/'
const browser=await chromium.launch({
  executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']
})
try{
  const page=await browser.newPage({viewport:{width:393,height:710},ignoreHTTPSErrors:true,isMobile:true,hasTouch:true})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(origin)&&route.request().method()==='GET')return route.continue()
    errors.push('Unexpected request outside local AR test')
    return route.abort()
  })
  await page.addInitScript(()=>{
    const devices=['前置超广角相机','后置三镜头','后置双广角镜头','后置超广角相机',
      '后置双镜头','后置相机','前置相机','后置长焦相机'].map((label,i)=>({
      label,kind:'videoinput',deviceId:'lens-'+i
    }))
    const streams=[]
    const t=window.rearTest={opened:[],requests:[],sizes:[],ignored:0,ignore:false,audio:false,overlap:false}
    t.active=()=>streams.filter(s=>s.active).length
    navigator.mediaDevices.enumerateDevices=async()=>streams.length?devices:[]
    navigator.mediaDevices.getSupportedConstraints=()=>({deviceId:true,facingMode:true,zoom:true})
    const value=c=>c?.exact??c?.ideal??c
    navigator.mediaDevices.getUserMedia=async({video,audio})=>{
      if(audio)t.audio=true
      if(t.active())t.overlap=true
      const id=value(video.deviceId)
      // A request for the default rear input would get the telephoto camera.
      const device=id?devices.find(d=>d.deviceId===id):devices[value(video.facingMode)==='environment'?7:0]
      if(!device)throw new DOMException('Missing camera','NotFoundError')
      const {label,deviceId}=device
      const rear=label.startsWith('后')
      const range={min:[devices[1],devices[2]].includes(device)?0.5:1,max:10,step:.01}
      let zoom=rear?2:1
      t.opened.push({label,exact:video.deviceId?.exact,initial:zoom})
      const source=document.createElement('canvas'),ctx=source.getContext('2d')
      // Reproduce the report: an initial landscape stream becomes portrait
      // only after setting an exact landscape size on the active track.
      source.width=rear?1280:960
      source.height=rear?960:1280
      const stream=source.captureStream(15)
      streams.push(stream)
      const track=stream.getVideoTracks()[0]
      Object.defineProperty(track,'label',{value:label})
      track.getSettings=()=>({deviceId,facingMode:rear?'environment':'user',
        width:source.width,height:source.height,frameRate:30,zoom})
      track.getCapabilities=()=>({deviceId,zoom:range,width:{min:1,max:4032},height:{min:1,max:3024}})
      let constraints=video
      track.getConstraints=()=>structuredClone(constraints)
      track.applyConstraints=async request=>{
        const target=value(request.zoom??request.advanced?.find(c=>c.zoom!=null)?.zoom)
        if(!rear&&request.width?.exact&&request.height?.exact){
          source.width=request.height.exact
          source.height=request.width.exact
        }
        if(rear&&request.width?.exact&&request.height?.exact){
          const w=request.width.exact,h=request.height.exact
          t.sizes.push([w,h])
          if(w!==source.height||h!==source.width){
            setTimeout(()=>{source.width=h;source.height=w},180)
          }
        }
        if(typeof target==='number'){
          t.requests.push({label,target})
          if(target<range.min||target>range.max)throw new DOMException('Zoom unavailable','OverconstrainedError')
          // A resolved promise alone is not confirmation of a zoom change.
          if(t.ignore)t.ignored++
          else setTimeout(()=>{if(stream.active)zoom=target},80)
          if(rear&&target===.5&&!t.lateRotation){
            t.lateRotation=true
            setTimeout(()=>{source.width=1920;source.height=1080},320)
          }
          if(rear&&target===2&&!t.drop&&!t.ignore){
            t.drop=t.sizes.length
            setTimeout(()=>{source.width=720;source.height=1280},320)
          }
        }
        constraints=request
      }
      function paint(){
        if(!stream.active)return
        ctx.fillStyle='#353a46'
        const {width:w,height:h}=source
        ctx.fillRect(0,0,w,h)
        // Four distinct edges also catch accidental selfie mirroring.
        ctx.fillStyle='#ff0000';ctx.fillRect(0,0,40,h)
        ctx.fillStyle='#0000ff';ctx.fillRect(w-40,0,40,h)
        ctx.fillStyle='#00ff00';ctx.fillRect(0,0,w,40)
        ctx.fillStyle='#ffff00';ctx.fillRect(0,h-40,w,40)
        if(rear&&t.sample){
          ctx.drawImage(t.sample,0,0,w,h)
          for(let x=20;x<100;x++){
            ctx.fillStyle=x%2?'white':'black'
            ctx.fillRect(x,20,1,64)
          }
        }
        setTimeout(paint,75)
      }
      paint()
      return stream
    }
  })
  const click=id=>page.locator('#'+id).click()
  const button=z=>page.locator('#rearZoom button[data-zoom="'+z+'"]')
  const checkZoom=async target=>{
    await page.waitForFunction(z=>{
      const track=document.querySelector('video').srcObject?.getVideoTracks()[0]
      const selected=document.querySelectorAll('#rearZoom button[aria-pressed=true]')
      return document.querySelector('main.rear #flip:enabled')&&window.rearTest.active()===1&&
        track?.label==='后置三镜头'&&track.getSettings().zoom===z&&
        selected.length===1&&Number(selected[0].dataset.zoom)===z
    },target)
    assert.ok(await button(target).isVisible())
  }
  const checkFront=async()=>{
    await page.waitForSelector('main:not(.rear) #flip:enabled')
    assert.ok(await page.isHidden('#rearZoom'))
    assert.ok(await page.isHidden('#rearFull'))
    assert.equal(await page.evaluate(()=>document.querySelector('video').srcObject.getVideoTracks()[0].label),'前置超广角相机')
  }
  const doubleTap=async(x,y)=>{
    await page.touchscreen.tap(x,y)
    await page.touchscreen.tap(x+3,y+1)
  }
  const checkControls=async visible=>{
    for(const id of ['photo','settings'])assert.equal(await page.isVisible('#'+id),visible)
    assert.ok(await page.isVisible('.brand'))
    assert.equal(await page.evaluate(()=>window.rearTest.active()),1)
  }
  await page.goto(origin)
  await doubleTap(192,350)
  assert.ok(await page.isVisible('#intro'))
  await page.click('#start',{timeout:120000})
  await page.click('#settings',{timeout:120000})
  await checkFront()
  await doubleTap(182,421)
  await checkControls(false)
  assert.ok(await page.isHidden('#flip'))
  await doubleTap(195,650)
  await checkControls(true)
  assert.equal(await page.getAttribute('#settings','aria-expanded'),'false')
  await page.locator('#settings svg').dblclick()
  await checkControls(true)
  assert.equal(await page.getAttribute('#settings','aria-expanded'),'false')
  await click('settings')
  await click('flip')
  await checkZoom(1)
  assert.deepEqual(await page.evaluate(()=>window.rearTest.opened.at(-1)),{label:'后置三镜头',exact:'lens-1',initial:2})
  assert.ok(await page.isHidden('#wide')&&await page.isHidden('#square'))
  assert.equal(await page.getAttribute('#rearFull','aria-pressed'),'true')
  assert.equal(await page.locator('main.rear.wide').count(),1)
  assert.deepEqual(await page.evaluate(()=>window.rearTest.sizes[0]),[3840,2160])
  assert.equal(await page.innerText('#rearSize'),'2160 × 3840 · 4K')
  await page.screenshot({path:'rear-gear.png'})
  await page.touchscreen.tap(60,450)
  await page.touchscreen.tap(320,450)
  await checkControls(true)
  await page.mouse.dblclick(180,420)
  await checkControls(false)
  assert.ok(await page.isHidden('#rearZoom'))
  await page.mouse.dblclick(180,420)
  await checkControls(true)
  await click('settings')
  await click('settings')
  assert.ok(await page.isHidden('#rearZoom')&&await page.isHidden('#rearFull'))
  await click('settings')
  for(const zoom of [.5,1,2]){
    await button(zoom).click()
    if(zoom===.5)await page.waitForFunction(()=>window.rearTest.sizes.length>=4&&
      document.querySelector('video').videoHeight===3840)
    if(zoom===2)await page.waitForFunction(()=>window.rearTest.sizes.length>window.rearTest.drop&&
      document.querySelector('video').videoHeight===3840)
    await checkZoom(zoom)
    assert.equal(await page.innerText('#rearSize'),'2160 × 3840 · 4K')
  }
  await page.waitForFunction(()=>{
    if(!document.querySelector('main.wide.rear #rearFull[aria-pressed=true]'))return false
    const bg=document.querySelector('#background'),ctx=bg.getContext('2d')
    const color=(x,y)=>[...ctx.getImageData(x,y,1,1).data].slice(0,3).map(n=>Number(n>180)).join('')
    const x=bg.width/2,y=bg.height/2
    return color(5,y)==='100'&&color(bg.width-5,y)==='001'&&color(x,5)==='010'&&color(x,bg.height-5)==='110'
  })
  const rect=await page.locator('#viewfinder').boundingBox()
  assert.ok(Math.abs(rect.width-rect.height*9/16)<1)
  assert.deepEqual(await page.locator('#avatar').evaluate(c=>[c.width,c.height]),[1080,1920])
  assert.deepEqual(await page.locator('#background').evaluate(c=>[c.width,c.height]),[2160,3840])
  await checkZoom(2)
  await click('rearFull')
  await page.waitForSelector('main.rear:not(.wide)')
  assert.equal(await page.innerText('#rearSize'),'2160 × 3840 · 4K')
  assert.equal(await page.locator('#background').evaluate(c=>c.height),3840)
  // Manual fill applies to this rear session only, even after reopening settings.
  await click('settings')
  await click('settings')
  assert.equal(await page.getAttribute('#rearFull','aria-pressed'),'false')
  await click('flip')
  await checkFront()
  await click('flip')
  await checkZoom(1)
  assert.equal(await page.getAttribute('#rearFull','aria-pressed'),'true')
  assert.equal(await page.locator('main.rear.wide').count(),1)
  assert.deepEqual(await page.locator('#background').evaluate(c=>[c.width,c.height]),[2160,3840])
  // Some devices report support yet silently ignore every zoom request.
  await page.evaluate(()=>window.rearTest.ignore=true)
  await button(2).click()
  await page.waitForFunction(()=>window.rearTest.ignored>0&&document.querySelector('#flip:enabled'))
  await checkZoom(1)
  assert.equal(await button(2).getAttribute('aria-pressed'),'false')
  if(process.argv.includes('--photo')){
    // Compare the saved tiled render to the live pose from the same frame.
    await page.evaluate(async data=>{
      const img=new Image()
      img.src='data:image/jpeg;base64,'+data
      await img.decode()
      window.rearTest.sample=img
      const encode=HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob=function(...args){
        const c=document.createElement('canvas'),ctx=c.getContext('2d')
        c.width=270;c.height=480
        ctx.drawImage(document.querySelector('#background'),0,0,270,480)
        ctx.drawImage(document.querySelector('#avatar'),0,0,270,480)
        const a=ctx.getImageData(0,0,270,480).data
        ctx.drawImage(this,0,0,270,480)
        const b=ctx.getImageData(0,0,270,480).data
        const diff=a.reduce((sum,n,i)=>sum+Math.abs(n-b[i]),0)/a.length
        const line=this.getContext('2d').getImageData(30,48,32,1).data
        const detail=line.every((v,i)=>i%4||Math.abs(v-(i%8?255:0))<30)
        window.photoStats={diff,detail}
        return encode.apply(this,args)
      }
    },readFileSync('.npm-cache/holistic-test.jpg').toString('base64'))
    await page.waitForSelector('#photo:enabled',{timeout:90000})
    const [download]=await Promise.all([page.waitForEvent('download',{timeout:90000}),click('photo')])
    const png=readFileSync(await download.path())
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[2160,3840])
    const stats=await page.evaluate(()=>window.photoStats)
    console.log('4K PNG, preview difference and single-pixel detail',stats)
    assert.ok(stats.diff<4&&stats.detail)
  }
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  const state=await page.evaluate(()=>{
    const t=window.rearTest
    return {active:t.active(),overlap:t.overlap,audio:t.audio,requests:t.requests}
  })
  assert.ok(state.requests.every(r=>r.label==='后置三镜头'))
  for(const z of [.5,1,2])assert.ok(state.requests.some(r=>r.target===z))
  assert.deepEqual([state.active,state.overlap,state.audio],[0,false,false])
  assert.deepEqual(errors,[])
  console.log('Rear 9:16, late rotation, zoom, full frame restored after manual fill, settings and cleanup OK')
}finally{
  await browser.close()
  server.close()
}
