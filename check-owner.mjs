// Test both the local server and the static Pages build without sending images over the network.
import {chromium} from 'playwright-core'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {once} from 'node:events'
const portrait=process.argv[2]
if(!portrait)throw Error('请指定本人正面单人照的路径')
const other=process.argv[3]||'.npm-cache/holistic-test.jpg'
const angles=process.argv.slice(4).filter(arg=>arg!=='--pages-build')
const images=[portrait,other,...angles].map(path=>readFileSync(path).toString('base64'))
process.env.MIRROR_PORT='0'
const {server}=await import('./server.mjs')
if(!server.listening)await once(server,'listening')
server.unref()
const pages=process.argv.includes('--pages-build')
const origin=pages?'https://kenblue.github.io/canine-mirror/':'https://127.0.0.1:'+server.address().port+'/'
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
try{
  const page=await browser.newPage({viewport:{width:640,height:426},ignoreHTTPSErrors:true})
  const errors=[],blocked=[],requests=[]
  let missing=false
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error'&&!m.text().includes('404'))console.log(m.text().slice(0,150))})
  await page.route('**/*',route=>{
    const url=route.request().url()
    if(!url.startsWith(origin)||route.request().method()!=='GET'){
      blocked.push(route.request().method())
      return route.abort()
    }
    requests.push(url.slice(origin.length))
    if(missing&&url.startsWith(origin+'owner-'))return route.fulfill({status:404,body:''})
    if(pages){
      const file=new URL(url).pathname.slice('/canine-mirror/'.length)||'index.html'
      return route.fulfill({path:'docs/'+file,contentType:file.endsWith('.mjs')?'text/javascript':undefined})
    }
    return route.continue()
  })
  await page.goto(origin)
  await page.waitForSelector('#start:enabled',{timeout:90000})
  await page.evaluate(async data=>{
    const [owner,other,...angles]=await Promise.all(data.map(async data=>{
      const img=new Image()
      img.src='data:image/jpeg;base64,'+data
      await img.decode()
      return img
    }))
    const src=document.createElement('canvas'),ctx=src.getContext('2d')
    src.width=640
    src.height=426
    window.scene='left'
    window.vertical=()=>{src.width=480;src.height=640}
    const draw=()=>{
      ctx.fillStyle='#898989'
      ctx.fillRect(0,0,src.width,src.height)
      if(src.width===480){
        if(typeof window.scene==='number')ctx.drawImage([owner,...angles][window.scene],0,0,480,640)
        else for(const [x,id] of [[0,'left'],[240,'right']]){
          if(window.scene===id)ctx.drawImage(owner,120,0,720,1280,x,80,240,426)
          else ctx.drawImage(other,226,0,198,352,x,80,240,426)
        }
      }else if(window.scene==='singleOther'){
        ctx.drawImage(other,196,0,264,352,160,0,320,426)
      }else for(const [x,id] of [[0,'left'],[320,'right']]){
        if(window.scene===id||window.scene==='both')ctx.drawImage(owner,x,0,320,426)
        else if(window.scene!=='empty')ctx.drawImage(other,196,0,264,352,x,0,320,426)
      }
      requestAnimationFrame(draw)
    }
    draw()
    navigator.mediaDevices.getUserMedia=async({video})=>{
      const facingMode=video.facingMode.exact||video.facingMode
      const stream=src.captureStream(20)
      stream.getVideoTracks()[0].getSettings=()=>({facingMode,deviceId:facingMode})
      return stream
    }
    const {FaceDetector,HolisticLandmarker}=await import('./node_modules/@mediapipe/tasks-vision/vision_bundle.mjs')
    const detect=FaceDetector.prototype.detect,track=HolisticLandmarker.prototype.detectForVideo
    window.n=0
    FaceDetector.prototype.detect=function(frame){
      const result=detect.call(this,frame)
      window.raw=frame
      window.faces=result.detections.length
      window.n++
      return result
    }
    HolisticLandmarker.prototype.detectForVideo=function(frame,time,callback){
      return track.call(this,frame,time,r=>{
        window.pose=r.poseLandmarks?.[0]?.[0]?.x
        window.mesh=r.faceLandmarks?.[0]?.[1]?.x
        callback(r)
      })
    }
    window.inspect=()=>{
      const canvas=document.createElement('canvas')
      canvas.width=200
      canvas.height=100
      const ctx=canvas.getContext('2d')
      ctx.drawImage(document.querySelector('#avatar'),0,0,200,100)
      const pixels=ctx.getImageData(0,0,200,100).data
      let left=0,right=0
      for(let i=0;i<20000;i++)if(pixels[i*4+3]>0){
        if(i%200<85)left++
        if(i%200>115)right++
      }
      // Compare the bystander's side of the actual background with the input.
      const bg=document.querySelector('#background')
      let changed=0
      if(bg.width===640&&bg.height===426){
        const x=window.scene==='right'?0:400
        const read=c=>c.getContext('2d').getImageData(x,0,240,426).data
        const a=read(bg),b=read(window.raw)
        for(let i=0;i<a.length;i++)if(Math.abs(a[i]-b[i])>2)changed++
      }
      return {left,right,changed,faces:window.faces,pose:window.pose,mesh:window.mesh,n:window.n,
        status:document.querySelector('#status').textContent,active:!document.querySelector('#photo').disabled}
    }
  },images)
  await page.click('#start')
  await page.waitForSelector('#settings:visible',{timeout:90000})
  await page.click('#settings')
  assert.equal(await page.getAttribute('#owner','aria-pressed'),'false')
  assert.ok(!requests.some(path=>path.includes('face-api')||path.startsWith('owner-')))
  await page.click('#owner')
  assert.equal(await page.getAttribute('#owner','aria-pressed'),'true')
  assert.equal(await page.locator('dialog[open]').count(),0)
  async function verify(scene,active,expectedStatus='等待本人入镜'){
    const before=await page.evaluate(s=>{window.scene=s;return window.n},scene)
    await page.waitForFunction(([before,active])=>{
      if(window.n<before+6)return false
      return !document.querySelector('#photo').disabled===active||window.n>before+16
    },[before,active],{timeout:30000})
    const result=await page.evaluate(()=>window.inspect())
    console.log(scene,result)
    assert.equal(result.active,active)
    if(active){
      assert.equal(result.faces,2)
      assert.equal(result.changed,0)
      assert.ok(result[scene]>500)
      assert.equal(result[scene==='left'?'right':'left'],0)
      assert.ok((result.mesh<.5)===(scene==='left')&&(result.pose<.5)===(scene==='left'))
    }else{
      if(scene==='singleOther')assert.equal(result.faces,1)
      assert.equal(result.left+result.right,0)
      assert.equal(result.status,expectedStatus)
    }
  }
  await verify('left',true)
  await verify('right',true)
  await page.click('#wide')
  // Both faces in this landscape fixture sit outside the 9:16 center crop.
  await verify('right',false,'请移到画面内')
  await page.click('#square')
  assert.equal(await page.getAttribute('#wide','aria-pressed'),'true')
  await verify('left',true)
  await verify('right',true)
  await page.click('#points')
  await verify('singleOther',false)
  await verify('other',false)
  assert.equal(await page.innerText('#expressions'),'')
  await verify('both',false)
  await verify('empty',false)
  await page.click('#points')
  await page.click('#wide')
  await verify('left',true)
  await page.click('#flip')
  await page.waitForFunction(()=>document.querySelector('main').classList.contains('rear'))
  await verify('right',true)
  await page.click('#mode')
  await verify('other',false)
  await page.click('#mode')
  await page.setViewportSize({width:390,height:844})
  await page.click('#flip')
  await page.waitForSelector('main.square #wide:visible')
  await page.click('#square')
  await page.click('#wide')
  await page.waitForSelector('main.wide:not(.square)')
  await page.evaluate(()=>{window.scene=0;window.vertical()})
  for(let i=0;i<images.length-1;i++){
    const before=await page.evaluate(i=>{window.scene=i;return window.n},i)
    await page.waitForFunction(before=>window.n>=before+8,before,{timeout:45000})
    const r=await page.evaluate(()=>window.inspect())
    console.log('Portrait',i,r.faces,r.status,r.active)
    assert.equal(r.active,true)
  }
  await verify('left',true)
  await verify('right',true)
  await verify('other',false)
  await page.click('#owner')
  await page.waitForSelector('#photo:enabled')
  missing=true
  await page.click('#owner')
  await page.waitForFunction(()=>document.querySelector('#status').textContent==='本人资料不可用')
  const failed=await page.evaluate(()=>window.inspect())
  assert.equal(failed.active,false)
  assert.equal(failed.left+failed.right,0)
  await page.click('#owner')
  await page.waitForSelector('#photo:enabled')
  await page.click('#settings')
  assert.equal(await page.isVisible('#owner'),false)
  assert.equal(await page.getAttribute('#owner','aria-pressed'),'false')
  assert.deepEqual(errors,[])
  assert.deepEqual(blocked,[])
  console.log('Local-only mode, isolation, swaps, no match, ambiguity, framing, rear camera, studio and disable OK')
}finally{
  await browser.close()
  server.close()
}
