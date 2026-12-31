// Run with node check-diagnostics.mjs. No real camera, clipboard or remote requests.
import {chromium} from 'playwright-core'
import assert from 'node:assert/strict'
import {once} from 'node:events'

process.env.MIRROR_PORT='0'
const {server}=await import('./server.mjs')
if(!server.listening)await once(server,'listening')
server.unref()
const origin='https://127.0.0.1:'+server.address().port+'/'
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe'})
try{
  const page=await browser.newPage({viewport:{width:393,height:710},ignoreHTTPSErrors:true,isMobile:true,hasTouch:true})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    if(route.request().url().startsWith(origin)&&route.request().method()==='GET')return route.continue()
    errors.push('Unexpected request outside local diagnostics')
    return route.abort()
  })
  await page.addInitScript(()=>{
    const devices=['前置主镜头','后置主镜头','固定焦距镜头'].map((label,i)=>({
      label,kind:'videoinput',deviceId:'private-device-'+i,groupId:'private-group-'+i
    }))
    const test=window.diagTest={deny:true,attempts:0,overlap:false,audio:false,sizes:[],zooms:[],opened:[],streams:[]}
    test.active=()=>test.streams.filter(s=>s.active).length
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{test.report=text}}})
    navigator.mediaDevices.enumerateDevices=async()=>[...devices,{label:'麦克风',kind:'audioinput',deviceId:'private-mic'}]
    const value=c=>c?.exact??c?.ideal??c
    navigator.mediaDevices.getUserMedia=async({video,audio})=>{
      test.attempts++
      if(audio)test.audio=true
      if(test.deny)throw new DOMException('No permission','NotAllowedError')
      if(test.active())test.overlap=true
      const i=video.deviceId?devices.findIndex(d=>d.deviceId===value(video.deviceId)):0
      if(i<0)throw new DOMException('Missing lens','NotFoundError')
      test.opened.push(i)
      const source=document.createElement('canvas')
      const ctx=source.getContext('2d')
      const initial={width:960,height:1280}
      Object.assign(source,initial)
      const stream=source.captureStream(12)
      test.streams.push(stream)
      const track=stream.getVideoTracks()[0]
      const {deviceId,groupId,label}=devices[i]
      Object.defineProperty(track,'label',{value:label})
      const settings=test.settings={deviceId,groupId,frameRate:30,facingMode:i?'environment':'user',
        ...initial,...(i===2?{}:{zoom:1.25})}
      let constraints=structuredClone(video)
      track.getSettings=()=>({...settings})
      track.getConstraints=()=>structuredClone(constraints)
      track.getCapabilities=()=>({deviceId,groupId,width:{min:320,max:1920},height:{min:240,max:1920},
        ...(i===2?{}:{zoom:{min:.5,max:4,step:.05}})})
      track.applyConstraints=async options=>{
        const zoom=value(options.zoom??options.advanced?.find(c=>c.zoom!=null)?.zoom)
        if(typeof zoom==='number'){
          test.zooms.push(zoom)
          // Some cameras accept a request but never change the setting.
          if(i===0)settings.zoom=zoom
        }
        if(options.width?.exact&&options.height?.exact){
          const width=value(options.width),height=value(options.height)
          test.sizes.push([width,height])
          if(Math.max(width,height)>1920)throw new DOMException('Too large','OverconstrainedError')
          if(test.rotate){
            // Simulate the phone accepting a landscape request and delivering
            // portrait frames. One preset reports unrotated track settings.
            Object.assign(settings,width===1280&&height===720?{width,height}:{width:height,height:width})
            const resize=()=>{source.width=height;source.height=width}
            if(width===1920&&height===1080)setTimeout(resize,300)
            else resize()
            constraints=structuredClone(options)
            return
          }
          Object.assign(settings,{width,height})
        }else if(typeof zoom!=='number'||options.width)Object.assign(settings,initial)
        source.width=settings.width
        source.height=settings.height
        constraints=structuredClone(options)
      }
      function paint(){
        if(!stream.active)return
        ctx.fillRect(0,0,source.width,source.height)
        requestAnimationFrame(paint)
      }
      paint()
      return stream
    }
  })
  await page.goto(origin+'diagnostics.html')
  const test=()=>page.evaluate(()=>{const {streams,active,...data}=window.diagTest;return {...data,active:active()}})
  const click=id=>page.locator('#'+id).click()
  const read=id=>page.locator('#'+id).innerText()
  const lens=label=>page.locator('#devices button').filter({hasText:label})
  const waitValue=async(id,text)=>page.waitForFunction(([id,text])=>document.getElementById(id)?.textContent.includes(text),[id,text])
  const back=new URL(await page.getAttribute('#back','href'),page.url())
  assert.equal(back.origin,new URL(origin).origin)
  assert.ok(['/', '/index.html'].includes(back.pathname))
  assert.equal((await test()).attempts,0)
  await click('start')
  await page.waitForFunction(()=>window.diagTest.attempts>0)
  await page.waitForSelector('#start:enabled')
  assert.equal((await test()).active,0)
  await page.evaluate(()=>window.diagTest.deny=false)
  await click('start')
  await lens('固定焦距镜头').waitFor()
  assert.doesNotMatch(await read('devices'),/麦克风/)
  await waitValue('currentSize','960')
  assert.match(await read('currentSize'),/1280/)
  assert.match(await read('zoomRange'),/0\.5.*4/s)
  await waitValue('zoomValue','1.25')
  await click('minimum')
  await waitValue('zoomValue','0.5')
  assert.equal((await test()).settings.zoom,.5)
  await click('restoreZoom')
  await waitValue('zoomValue','1.25')
  await page.locator('#zoom').evaluate(slider=>{
    slider.value='2'
    slider.dispatchEvent(new Event('change'))
  })
  await waitValue('zoomValue','2')
  await click('restoreZoom')
  await waitValue('zoomValue','1.25')
  await click('probe')
  await page.waitForFunction(()=>window.diagTest.sizes.length>=2&&!document.querySelector('#probe').disabled)
  const probe=await test()
  assert.deepEqual([probe.settings.width,probe.settings.height,probe.settings.zoom],[960,1280,1.25])
  assert.match(await read('results'),/720|1080|1280|1920/)
  await click('copy')
  await page.waitForFunction(()=>window.diagTest.report)
  const {report}=await test()
  assert.match(report,/960|1280/)
  assert.match(report,/1920 × 1080 → 1920 × 1080/)
  assert.match(report,/已恢复原设置/)
  assert.doesNotMatch(report,/宽高互换/)
  assert.doesNotMatch(report,/private-/)
  await page.evaluate(()=>{window.diagTest.rotate=true;window.diagTest.sizes=[]})
  await click('probe')
  await page.waitForFunction(()=>window.diagTest.sizes.length>=2&&!document.querySelector('#probe').disabled)
  await click('copy')
  await page.waitForFunction(()=>window.diagTest.report.includes('宽高互换'))
  const rotated=await test()
  assert.match(rotated.report,/1920 × 1080 → 1080 × 1920（宽高互换）/)
  assert.match(rotated.report,/1280 × 720 → 视频 720 × 1280（宽高互换），相机设置 1280 × 720/)
  assert.match(rotated.report,/已恢复原设置/)
  assert.deepEqual(rotated.sizes.slice(-2),[[960,1280],[1280,960]])
  assert.deepEqual([rotated.settings.width,rotated.settings.height,rotated.settings.zoom],[960,1280,1.25])
  assert.equal(await read('streamSize'),'960 × 1280')
  await lens('后置主镜头').click()
  await page.waitForFunction(()=>window.diagTest.opened.at(-1)===1)
  const count=(await test()).zooms.length
  await click('minimum')
  await page.waitForFunction(n=>window.diagTest.zooms.length>n&&!document.querySelector('#minimum').disabled,count)
  assert.match(await read('zoomValue'),/1\.25/)
  assert.match(await read('zoomHint'),/未达到/)
  await lens('固定焦距镜头').click()
  await page.waitForFunction(()=>window.diagTest.opened.at(-1)===2&&!document.querySelector('#zoomRange').textContent.includes('0.5'))
  assert.ok(await page.isHidden('#minimum')||await page.isDisabled('#minimum'))
  assert.ok(await page.isHidden('#zoom'))
  await click('copy')
  await page.waitForFunction(()=>window.diagTest.report.includes('未报告'))
  assert.match((await test()).report,/试最小倍率[\s\S]*1\.25/)
  assert.doesNotMatch((await test()).report,/private-/)
  const state=await test()
  assert.deepEqual(state.opened,[0,1,2])
  assert.equal(state.active,1)
  assert.equal(state.audio||state.overlap,false)
  await click('stop')
  await page.waitForSelector('#start:enabled')
  assert.equal((await test()).active,0)
  await click('start')
  await page.waitForFunction(()=>window.diagTest.active()===1)
  await click('probe')
  await page.waitForFunction(()=>document.querySelector('#probe').disabled)
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  assert.equal((await test()).active,0)
  assert.deepEqual(errors,[])
  console.log('Diagnostics permissions, lenses, zoom, delayed rotation, video readback, restore, report and cleanup OK')
}finally{
  await browser.close()
  server.close()
}
