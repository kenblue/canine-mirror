// Exercise both local Holistic graphs with the same synthetic camera feed.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright-core'

const fixture=readFileSync(new URL('./.npm-cache/holistic-test.jpg',import.meta.url),'base64')
process.env.MIRROR_PORT='0'
const {server}=await import('./server.mjs')
if(!server.listening)await once(server,'listening')
server.unref()
const origin='https://127.0.0.1:'+server.address().port+'/'
const browser=await chromium.launch({
  executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream']
})
try{
  const page=await browser.newPage({viewport:{width:393,height:710},isMobile:true,hasTouch:true,
    ignoreHTTPSErrors:true,serviceWorkers:'block'})
  page.setDefaultTimeout(90000)
  const errors=[],models=[]
  const lite='/holistic_landmarker.task',full='/holistic_landmarker_full.task'
  let failLite=false,failFull=false
  page.on('pageerror',error=>errors.push(error.message))
  await page.route('**/*',route=>{
    const req=route.request()
    if(!req.url().startsWith(origin)||req.method()!=='GET'){
      errors.push('Unexpected request outside local quality test')
      return route.abort()
    }
    const path=new URL(req.url()).pathname
    if(path==='/main.mjs'){
      // Expose the real rendered bones only in this local test page.
      const source=readFileSync(new URL('./main.mjs',import.meta.url),'utf8')
      return route.fulfill({contentType:'text/javascript',body:
        source.replace('rig=await createRig(', 'rig=window.testRig=await createRig(')})
    }
    if(path===full||path===lite)models.push(path)
    if((path===lite&&failLite)||(path===full&&failFull))return route.fulfill({status:503,body:'Simulated failure'})
    return route.continue()
  })
  const installCamera=()=>page.evaluate(async data=>{
    const image=new Image()
    image.src='data:image/jpeg;base64,'+data
    await image.decode()
    const input=document.createElement('canvas')
    input.width=image.width
    input.height=image.height
    const ctx=input.getContext('2d')
    const test=window.qualityTest={opens:0,frames:0,tracker:0}
    navigator.mediaDevices.enumerateDevices=async()=>[]
    navigator.mediaDevices.getUserMedia=async({video,audio})=>{
      if(++test.opens!==1||!video||audio)throw Error('Unexpected camera or microphone request')
      const stream=test.stream=input.captureStream(15)
      const track=stream.getVideoTracks()[0],settings=track.getSettings.bind(track)
      track.getSettings=()=>({...settings(),deviceId:'user',facingMode:'user'})
      function draw(){
        if(!stream.active)return
        if(test.tilt){
          // Recline the upper body with the feet out of frame.
          ctx.fillStyle='#888'
          ctx.fillRect(0,0,image.width,image.height)
          ctx.save()
          ctx.translate(image.width/2,image.height/2)
          ctx.rotate(test.tilt*Math.PI/180)
          ctx.drawImage(image,-image.width/2,-image.height*.3)
          ctx.restore()
        }else ctx.drawImage(image,0,0)
        requestAnimationFrame(draw)
      }
      draw()
      return stream
    }
    const {HolisticLandmarker}=await import('./node_modules/@mediapipe/tasks-vision/vision_bundle.mjs')
    const detect=HolisticLandmarker.prototype.detectForVideo
    const ids=new WeakMap()
    let next=0
    HolisticLandmarker.prototype.detectForVideo=function(frame,time,callback){
      if(!ids.has(this))ids.set(this,++next)
      return detect.call(this,frame,time,result=>{
        const n=key=>result[key]?.[0]?.length||0
        const expressions=result.faceBlendshapes?.[0]?.categories??[]
        const valid=n('poseLandmarks')===33&&n('poseWorldLandmarks')===33&&
          n('faceLandmarks')===478&&expressions.length===52&&
          expressions.some(c=>c.categoryName==='jawOpen'&&Number.isFinite(c.score))&&
          ['leftHandLandmarks','rightHandLandmarks','leftHandWorldLandmarks','rightHandWorldLandmarks']
            .every(key=>n(key)===21)&&result.poseSegmentationMasks?.[0]?.width>0
        callback(result)
        if(test.tilt){
          const pose=result.poseLandmarks[0],rig=window.testRig
          const pos=name=>{
            const b=rig.bones[name]
            return rig.projectPoint(b.getWorldPosition(b.position.clone()),0)
          }
          const mid=(p,q)=>({x:(p.x+q.x)/2,y:(p.y+q.y)/2})
          const angle=(p,q)=>Math.atan2((p.x-q.x)*image.width,(q.y-p.y)*image.height)*180/Math.PI
          if(pose&&[11,12,23,24].every(i=>pose[i].visibility>.4)&&!document.querySelector('#photo').disabled){
            const seen=angle(mid(pose[11],pose[12]),mid(pose[23],pose[24]))
            const shown=angle(mid(pos('upper_arm.L'),pos('upper_arm.R')),pos('Hips'))
            test.angles.push({seen,shown})
          }
          test.ticks++
        }
        if(test.tracker!==ids.get(this))test.frames=0
        test.tracker=ids.get(this)
        test.frames=valid?test.frames+1:0
      })
    }
  },fixture)
  async function checkRecline(quality){
    await page.evaluate(()=>{Object.assign(window.qualityTest,{tilt:52,angles:[],ticks:0})})
    await page.waitForFunction(()=>window.qualityTest.ticks>=14)
    const angles=await page.evaluate(()=>{
      const t=window.qualityTest
      t.tilt=t.frames=0
      return t.angles.slice(-3)
    })
    console.log(quality,'incline',angles)
    assert.equal(angles.length,3)
    assert.ok(angles.every(({seen,shown})=>Math.abs(seen-52)<10&&Math.abs(seen-shown)<8))
    await page.waitForFunction(()=>window.qualityTest.frames>=2)
  }
  const button=quality=>page.locator('#poseQuality button[data-quality="'+quality+'"]')
  const menu=async visible=>{
    for(const key of ['full','lite'])assert.equal(await button(key).isVisible(),visible,key)
  }
  async function checkTracking(quality,previous=0){
    await page.waitForFunction(quality=>{
      const buttons=[...document.querySelectorAll('#poseQuality button[data-quality]')]
      return buttons.length===2&&buttons.every(b=>b.getAttribute('aria-pressed')===String(b.dataset.quality===quality)
        &&(b.dataset.quality===quality||!b.disabled))
    },quality)
    await menu(true)
    // Require fresh successful inferences after the UI settles, not cached poses.
    await page.evaluate(()=>{window.qualityTest.frames=0})
    await page.waitForFunction(previous=>{
      const t=window.qualityTest
      return t.tracker!==previous&&t.frames>=2
    },previous)
    const state=await page.evaluate(()=>{
      const {opens,stream,tracker}=window.qualityTest
      return {opens,tracker,active:stream.active&&document.querySelector('video').srcObject===stream}
    })
    assert.equal(state.opens,1)
    assert.ok(state.active)
    console.log(quality,state)
    return state.tracker
  }
  await page.goto(origin)
  await installCamera()
  await page.click('#start')
  await page.waitForSelector('#settings:visible')
  await menu(false)
  await page.click('#settings')
  await checkTracking('full')
  await checkRecline('full')
  assert.deepEqual(models,[full],'Only Full should load on startup')

  // Fail the first Lite request so a cached copy cannot hide a broken recovery.
  failLite=true
  await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname===lite&&r.status()===503),
    button('lite').click()
  ])
  const recovered=await checkTracking('full')
  failLite=false
  const before=models.length
  await button('lite').click()
  const activeLite=await checkTracking('lite',recovered)
  await checkRecline('lite')
  assert.ok(models.slice(before).includes(lite),'Lite must be fetched again after failure')
  await button('full').click()
  await checkTracking('full',activeLite)
  await page.click('#settings')
  await menu(false)
  failFull=true
  models.length=0
  await page.reload()
  await installCamera()
  await page.click('#start')
  await page.click('#settings')
  await checkTracking('lite')
  assert.deepEqual(models,[full,lite],'Failed Full startup should fall back to Lite')
  assert.deepEqual(errors,[])
  console.log('Full → failed Lite → Full → Lite → Full and cold start fallback passed')
}finally{
  await browser.close()
  server.close()
}
