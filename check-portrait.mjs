// One local AR session, real renderer and tracking, simulated iPhone camera inputs.
import assert from 'node:assert/strict'
import {once} from 'node:events'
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
    errors.push('Non-local request')
    return route.abort()
  })
  await page.addInitScript(()=>{
    const devices=['前置超广角相机','后置三镜头','后置双广角镜头','后置超广角相机',
      '后置双镜头','后置相机','前置相机','后置长焦相机'].map((label,i)=>({
      label,kind:'videoinput',deviceId:'lens-'+i
    }))
    const t=window.lensTest={mode:'rotated',opened:[],sizes:[],overlap:false,audio:false,failed:0}
    const streams=[]
    t.active=()=>streams.filter(s=>s.active).length
    // Labels only become available after the initial permission grant.
    navigator.mediaDevices.enumerateDevices=async()=>streams.length?devices:[]
    navigator.mediaDevices.getUserMedia=async({video,audio})=>{
      if(audio)t.audio=true
      if(t.active())t.overlap=true
      const id=video.deviceId?.exact
      const rear=(video.facingMode?.exact??video.facingMode)==='environment'
      const device=id?devices.find(d=>d.deviceId===id):devices[rear?1:6]
      if(!device||t.mode==='unavailable'&&device===devices[0]){
        t.failed++
        throw new DOMException('Lens not available','NotFoundError')
      }
      const {label,deviceId}=device
      const ultra=device===devices[0]
      const normal=device===devices[6]
      let zoom=normal&&id?2:1
      if(normal&&id)t.normalRequest=[video.width.ideal,video.height.ideal]
      t.opened.push({label,exact:id})
      const source=document.createElement('canvas'),ctx=source.getContext('2d')
      const late=ultra&&t.mode==='late',rotated=ultra&&t.mode==='rotated'
      const landscape=ultra&&!late&&!rotated
      source.width=late?1080:landscape?1280:960
      source.height=late?1920:landscape?960:1280
      if(late)setTimeout(()=>{
        source.width=1280
        source.height=960
        t.lateChanged=true
      },950)
      const stream=source.captureStream(15)
      streams.push(stream)
      const track=stream.getVideoTracks()[0]
      Object.defineProperty(track,'label',{value:label})
      // The landscape-only device advertises portrait even while delivering landscape.
      track.getSettings=()=>({deviceId,facingMode:label.startsWith('前')?'user':'environment',
        width:landscape?960:source.width,height:landscape?1280:source.height,frameRate:30,zoom})
      track.getCapabilities=()=>({deviceId,zoom:{min:1,max:10},width:{min:1,max:4032},height:{min:1,max:4032}})
      let constraints=video
      track.getConstraints=()=>structuredClone(constraints)
      track.applyConstraints=async options=>{
        const w=options.width?.exact,h=options.height?.exact
        if(normal){
          zoom=options.advanced?.[0]?.zoom??zoom
          if(w&&h&&t.mode!=='fixed'){source.width=h;source.height=w}
        }
        if(ultra&&w&&h){
          t.sizes.push([w,h])
          // Safari reported 1920 × 1080 → 1080 × 1920 and unchanged square formats.
          if(rotated&&t.sizes.length===1){
            setTimeout(()=>{source.width=h;source.height=w},420)
          }else if(rotated||late){
            source.width=h
            source.height=w
          }else if(w===960&&h===1280&&t.mode==='portrait'){
            source.width=w
            source.height=h
          }
        }
        constraints=options
      }
      function draw(){
        if(!stream.active)return
        ctx.fillStyle='#333'
        ctx.fillRect(0,0,source.width,source.height)
        ctx.lineWidth=48
        ctx.strokeStyle='#00ff00'
        ctx.strokeRect(0,0,source.width,source.height)
        requestAnimationFrame(draw)
      }
      draw()
      return stream
    }
  })
  const click=id=>page.locator('#'+id).click()
  const checkLens=async(wide,square=false)=>{
    await page.waitForFunction(([wide,square])=>{
      const button=document.querySelector('#wide')
      const track=document.querySelector('video').srcObject?.getVideoTracks()[0]
      return !button.disabled&&button.getAttribute('aria-pressed')===String(wide)&&
        document.querySelector('#square').getAttribute('aria-pressed')===String(square)&&
        track?.label===(wide?'前置超广角相机':'前置相机')&&window.lensTest.active()===1
    },[wide,square])
    assert.equal(await page.evaluate(()=>window.lensTest.opened.at(-1).exact),wide?'lens-0':'lens-6')
  }
  const checkFull=async(w,h,wide=true)=>{
    await checkLens(wide,w===h)
    await page.waitForFunction(([w,h])=>{
      const video=document.querySelector('video'),bg=document.querySelector('#background')
      if(!document.querySelector(w===h?'main.square':'main.wide')||video.videoWidth!==w||video.videoHeight!==h)return false
      const ctx=bg.getContext('2d'),x=bg.width/2,y=bg.height/2
      return [[5,y],[bg.width-5,y],[x,5],[x,bg.height-5]].every(([i,j])=>ctx.getImageData(i,j,1,1).data[1]>200)
    },[w,h])
    const info=page.locator('#lensInfo')
    assert.ok(await info.isVisible())
    assert.ok((await info.innerText()).includes((wide?'前置超广角':'前置相机')+' · 1×'))
    assert.match(await info.innerText(),new RegExp(w+'[^0-9]+'+h))
    const rect=await page.locator('#viewfinder').boundingBox()
    assert.ok(Math.abs(rect.width-rect.height*w/h)<1)
    const scale=Math.min(1,1280/Math.max(w,h))
    assert.deepEqual(await page.locator('#avatar').evaluate(c=>[c.width,c.height]),
      [Math.round(w*scale),Math.round(h*scale)])
  }
  await page.goto(origin)
  await page.click('#start',{timeout:120000})
  await page.click('#settings',{timeout:120000})
  await checkFull(1080,1920)
  assert.equal(await page.getAttribute('#arms','aria-pressed'),'false')
  assert.equal(await page.getAttribute('#hands','aria-pressed'),'false')
  assert.ok(await page.isDisabled('#hands'))
  await click('arms')
  assert.equal(await page.getAttribute('#hands','aria-pressed'),'true')
  assert.ok(await page.isEnabled('#hands'))
  await click('arms')
  await page.screenshot({path:'portrait-ultra.png'})
  assert.deepEqual(await page.evaluate(()=>window.lensTest.sizes),[[1920,1080]])
  await click('settings')
  assert.ok(await page.isHidden('#lensInfo'))
  await click('settings')
  await click('flip')
  await page.waitForSelector('main.rear #flip:enabled')
  assert.ok(await page.isHidden('#lensInfo'))
  await click('flip')
  await checkFull(1080,1920)
  await click('square')
  await checkFull(1280,1280)
  await click('square')
  await checkFull(1080,1920)
  assert.deepEqual(await page.evaluate(()=>window.lensTest.sizes.slice(-2)),[[1280,1280],[1920,1080]])
  await click('wide')
  await checkFull(1080,1920,false)
  assert.deepEqual(await page.evaluate(()=>window.lensTest.normalRequest),[1080,1920])
  await click('square')
  await checkLens(false,true)
  await click('square')
  await checkFull(1080,1920,false)
  await click('flip')
  await page.waitForSelector('main.rear #flip:enabled')
  await page.evaluate(()=>window.lensTest.mode='fixed')
  await click('flip')
  await checkFull(960,1280,false)
  assert.equal(await page.getAttribute('#arms','aria-pressed'),'false')
  await page.evaluate(()=>window.lensTest.mode='portrait')
  await click('wide')
  await checkFull(960,1280)
  await click('wide')
  await checkLens(false)
  await page.evaluate(()=>{window.lensTest.sizes=[];window.lensTest.mode='late'})
  await click('wide')
  await page.waitForFunction(()=>window.lensTest.lateChanged&&window.lensTest.sizes.length>0)
  await checkFull(1080,1920)
  await click('wide')
  await checkLens(false)
  await page.evaluate(()=>window.lensTest.mode='landscape')
  await click('wide')
  await checkFull(1280,960)
  assert.match(await page.innerText('#notice'),/横向/)
  await click('wide')
  await checkLens(false)
  await page.evaluate(()=>window.lensTest.mode='unavailable')
  await click('wide')
  await page.waitForFunction(()=>window.lensTest.failed>0)
  await checkLens(false)
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  const state=await page.evaluate(()=>{const t=window.lensTest;return [t.active(),t.overlap,t.audio]})
  assert.deepEqual(state,[0,false,false])
  assert.deepEqual(errors,[])
  console.log('Front selection, rotated 9:16, square capture, late rotation, full-frame fallbacks and recovery OK')
}finally{
  await browser.close()
  server.close()
}
