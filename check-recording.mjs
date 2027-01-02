// node check-recording.mjs [--pages]. Simulated camera, microphone and share sheet.
import assert from 'node:assert/strict'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import {chromium} from 'playwright-core'

const fixture=readFileSync(new URL('./.npm-cache/holistic-test.jpg',import.meta.url),'base64')
const published=process.argv.includes('--pages')
const screenshots=process.argv.includes('--screenshots')
process.env.MIRROR_PORT='0'
const {server}=published?{}:await import('./server.mjs')
if(server&&!server.listening)await once(server,'listening')
server?.unref()
const origin=published?'https://kenblue.github.io/canine-mirror/':'https://127.0.0.1:'+server.address().port+'/'
const browser=await chromium.launch({
  executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream']
})
try{
  const page=await browser.newPage({viewport:{width:393,height:710},isMobile:true,hasTouch:true,
    ignoreHTTPSErrors:!published,serviceWorkers:'block',acceptDownloads:true})
  page.setDefaultTimeout(90000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const req=route.request()
    if(req.method()==='GET'&&req.url().startsWith(origin))return route.continue()
    errors.push('Unexpected request '+req.method()+' '+req.url().slice(0,100))
    return route.abort()
  })
  async function start(){
    await page.goto(origin+'?test=record-'+Date.now())
    await page.waitForSelector('#start:enabled')
    assert.ok(await page.isHidden('#record'))
    await page.evaluate(async data=>{
      const img=new Image()
      img.src='data:image/jpeg;base64,'+data
      await img.decode()
      const input=document.createElement('canvas')
      input.width=1080
      input.height=1920
      const ctx=input.getContext('2d')
      const scale=input.width/img.width
      ctx.setTransform(scale,0,0,scale,0,(input.height-scale*img.height)/2)
      const test=window.recordTest={opens:0,frames:0,lost:0,color:'red',outputs:[],micCalls:[],mics:[]}
      // Simulate cancelling the native share sheet. Nothing leaves the test.
      navigator.canShare=({files})=>files.length===1&&files[0] instanceof File
      navigator.share=async({files})=>{
        test.shared=files[0].size
        throw new DOMException('Cancelled','AbortError')
      }
      navigator.mediaDevices.enumerateDevices=async()=>[]
      navigator.mediaDevices.getUserMedia=async({video,audio})=>{
        if(audio){
          test.micCalls.push({video,audio})
          if(test.denyMic)throw new DOMException('Microphone denied','NotAllowedError')
          if(test.holdMic)await new Promise(resolve=>{test.grant=resolve})
          // Feed a quiet tone only to the recorder, never to the speakers.
          if(!test.audio){
            test.audio=new AudioContext()
            test.tone=test.audio.createOscillator()
            test.gain=test.audio.createGain()
            test.gain.gain.value=.25
            test.tone.connect(test.gain)
            test.tone.start()
          }
          await test.audio.resume()
          const dest=test.audio.createMediaStreamDestination()
          test.gain.disconnect()
          test.gain.connect(dest)
          test.mics.push(dest.stream.getAudioTracks()[0])
          return dest.stream
        }
        if(test.camera?.active||!video)throw Error('Unexpected camera request')
        const facingMode=video.facingMode?.exact??video.facingMode
        test.opens++
        const stream=test.camera=input.captureStream(15)
        const track=stream.getVideoTracks()[0],settings=track.getSettings.bind(track)
        track.getSettings=()=>({...settings(),facingMode,deviceId:facingMode})
        track.applyConstraints=undefined
        track.getCapabilities=()=>({})
        function draw(){
          if(!stream.active)return
          if(test.blank){
            ctx.fillStyle=test.lost?'#ff00ff':'#444'
            ctx.fillRect(0,0,img.width,img.height)
          }else{
            ctx.drawImage(img,0,0)
            ctx.fillStyle=test.color
            ctx.fillRect(0,400,70,200)
            ctx.fillStyle='#00ff00'
            ctx.fillRect(img.width-70,400,70,200)
          }
          requestAnimationFrame(draw)
        }
        draw()
        return stream
      }
      const capture=HTMLCanvasElement.prototype.captureStream
      HTMLCanvasElement.prototype.captureStream=function(...args){
        const stream=capture.apply(this,args)
        if(this!==input)test.outputs.push(stream)
        return stream
      }
      const {HolisticLandmarker}=await import('./node_modules/@mediapipe/tasks-vision/vision_bundle.mjs')
      const detect=HolisticLandmarker.prototype.detectForVideo
      HolisticLandmarker.prototype.detectForVideo=function(frame,now,callback){
        return detect.call(this,frame,now,result=>{
          callback(result)
          if(result.faceLandmarks[0]?.length&&result.poseSegmentationMasks?.[0]?.width)test.frames++
          else if(test.blank)test.lost++
        })
      }
    },fixture)
    await page.click('#start')
    await page.waitForFunction(()=>window.recordTest.frames>=3&&!document.querySelector('#photo').disabled)
    await microphones(0)
  }
  async function microphones(requests,live=false){
    const {calls,states}=await page.evaluate(()=>({
      calls:window.recordTest.micCalls,states:window.recordTest.mics.map(t=>t.readyState)
    }))
    assert.deepEqual(calls,Array(requests).fill({audio:true,video:false}),'Request only a microphone, once per take')
    assert.equal(states.filter(s=>s==='live').length,live?1:0,'Unexpected live microphone')
    if(live)assert.equal(states.at(-1),'live')
    if(requests===1)assert.equal(states.length,1,'Encoder error must release a granted microphone')
  }
  const active=async()=>assert.ok(await page.evaluate(()=>{
    const {camera,outputs,opens}=window.recordTest
    return opens===(document.querySelector('main.rear')?2:1)&&camera.active&&document.querySelector('#viewfinder video').srcObject===camera&&
      outputs.every(s=>!s.active)&&!document.querySelector('#photo').disabled
  }),'Camera should stay live and all recording tracks should be released')
  // Check both input layers separately. A 1080p file alone could just be
  // an enlarged copy of the lower-resolution preview.
  async function layers(mode,recording){
    const actual=await page.evaluate(()=>{
      const video=document.querySelector('#viewfinder video')
      const size=id=>{
        const canvas=document.getElementById(id)
        return [canvas.width,canvas.height]
      }
      return {input:[video.videoWidth,video.videoHeight],avatar:size('avatar'),background:size('background')}
    })
    const full=[1080,1920],square=[1080,1080]
    const preview=!recording&&mode==='portrait'
    assert.deepEqual(actual,{
      input:full,
      avatar:preview?[720,1280]:mode==='square'?square:full,
      background:preview?[540,960]:mode==='square'?(recording?square:[960,960]):full
    },mode+(recording?' recording':' preview'))
  }
  await start()
  console.log('Testing',await page.textContent('#version'))
  assert.equal(await page.textContent('#version'),'V18.16')
  await page.waitForSelector('#record:enabled')
  await layers('portrait',false)
  assert.ok(await page.isVisible('#photo'))
  assert.ok(await page.isHidden('#recordTime'))
  // Simulate encoder startup failure, including any fallback attempts.
  await page.evaluate(()=>{
    window.recordTest.start=MediaRecorder.prototype.start
    MediaRecorder.prototype.start=()=>{throw new DOMException('Encoder busy','NotSupportedError')}
  })
  await page.tap('#record')
  await page.waitForSelector('#notice:visible')
  await page.evaluate(()=>MediaRecorder.prototype.start=window.recordTest.start)
  assert.equal(await page.getAttribute('#record','aria-pressed'),'false')
  await page.waitForSelector('#record:enabled')
  await active()
  let requests=1
  await microphones(requests)
  // Late microphone permissions must never start a cancelled recording.
  await page.evaluate(()=>{window.recordTest.holdMic=true})
  await page.tap('#record')
  await page.waitForSelector('#record[aria-busy=true]')
  await page.tap('#record')
  await page.evaluate(()=>{
    window.recordTest.holdMic=false
    window.recordTest.grant()
  })
  await page.waitForFunction(()=>window.recordTest.mics.length===2)
  await microphones(++requests)
  assert.ok(await page.isHidden('#recordTime'))
  assert.ok(await page.isEnabled('#settings'))
  await active()
  for(const [mode,silent=false] of [['portrait'],['square'],['square',true],['rear'],['studio']]){
    const square=mode==='square',rear=mode==='rear'||mode==='studio'
    await page.evaluate(denied=>{window.recordTest.denyMic=denied},silent)
    if(square&&!silent){
      await page.tap('#settings')
      await page.tap('#square')
      await page.tap('#settings')
      await page.waitForSelector('main.square #record:enabled')
    }
    if(rear){
      await page.tap('#settings')
      await page.tap(mode==='rear'?'#flip':'#mode')
      await page.waitForSelector('main.rear #record:enabled')
      await page.tap('#settings')
    }
    await layers(mode,false)
    if(screenshots){
      await page.waitForSelector('#notice',{state:'hidden'})
      await page.screenshot({path:'record-'+mode+'.png'})
    }
    // Compare decoded pixels to the actual WebGL layer on opaque parts
    // of the character, excluding pixels indistinguishable from the wall.
    const aspect=await page.evaluate(()=>{
      const avatar=document.querySelector('#avatar'),bg=document.querySelector('#background')
      const sample=document.createElement('canvas')
      sample.width=sample.height=64
      const ctx=sample.getContext('2d',{willReadFrequently:true})
      const pixels=source=>{
        ctx.clearRect(0,0,64,64)
        ctx.drawImage(source,0,0,64,64)
        return ctx.getImageData(0,0,64,64).data
      }
      if(!document.querySelector('main.rear')){
        ctx.translate(64,0)
        ctx.scale(-1,1)
      }
      Object.assign(window.recordTest,{avatar:pixels(avatar),bg:pixels(bg),pixels})
      const bounds=avatar.getBoundingClientRect()
      window.recordTest.buttons=['photo','settings','record'].map(id=>{
        const rect=document.getElementById(id).getBoundingClientRect()
        return [(rect.x+rect.width/2-bounds.x)/bounds.width*64,(rect.y+rect.height/2-bounds.y)/bounds.height*64]
      })
      ctx.resetTransform()
      return avatar.width/avatar.height
    })
    assert.equal(aspect===1,square)
    await microphones(requests)
    await page.tap('#record')
    await page.waitForSelector('#record[aria-pressed=true]')
    await microphones(++requests,!silent)
    await page.mouse.dblclick(190,450)
    assert.ok(await page.isVisible('#record'))
    assert.ok(await page.isDisabled('#settings')||await page.isHidden('#settings'))
    await page.waitForSelector('#recordTime:visible')
    if(!silent)assert.ok(await page.isHidden('#notice'))
    assert.match(await page.textContent('#recordTime'),silent?/无声/:/有声/)
    await page.waitForFunction(()=>/[1-9]/.test(document.querySelector('#recordTime').textContent))
    await layers(mode,true)
    if(screenshots)await page.screenshot({path:'record-live-'+mode+'.png'})
    if(mode==='portrait'){
      await page.evaluate(()=>window.recordTest.blank=true)
      await page.waitForFunction(()=>window.recordTest.lost>=4)
      assert.equal(await page.getAttribute('#record','aria-pressed'),'true')
    }
    await page.evaluate(()=>{Object.assign(window.recordTest,{color:'blue',blank:false,frames:0})})
    await page.waitForFunction(()=>window.recordTest.frames>=5)
    if(mode==='studio')await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
    else await page.tap('#record')
    await page.waitForSelector('#clipDialog:visible')
    await microphones(requests)
    await page.waitForFunction(()=>document.querySelector('#clipPreview').readyState>=2)
    assert.match(await page.textContent('#clipInfo'),silent?/无声/:/有声/)
    if(!silent)assert.equal(await page.locator('#clipPreview').evaluate(video=>video.muted),false)
    if(screenshots)await page.screenshot({path:'record-preview-'+mode+'.png'})
    await page.tap('#clipShare')
    assert.ok(await page.isVisible('#clipDialog'))
    const [download]=await Promise.all([page.waitForEvent('download'),page.click('#clipDownload')])
    assert.match(download.suggestedFilename(),/\.(mp4|webm)$/i)
    const bytes=readFileSync(await download.path())
    assert.equal(await page.evaluate(()=>window.recordTest.shared),bytes.length)
    assert.ok(bytes.length>1024)
    const result=await page.evaluate(async({rear,mode})=>{
      const {avatar,bg,pixels,buttons,audio}=window.recordTest
      const url=document.querySelector('#clipDownload').href
      const file=await (await fetch(url)).blob()
      const video=document.createElement('video')
      video.playsInline=true
      video.src=url
      // Measure the actual decoded soundtrack, including the silent fallback.
      // Mute downstream of the analyser so the synthetic tone stays inaudible.
      await audio.resume()
      const source=audio.createMediaElementSource(video)
      const analyser=audio.createAnalyser(),mute=audio.createGain()
      mute.gain.value=0
      source.connect(analyser).connect(mute).connect(audio.destination)
      const samples=new Float32Array(analyser.fftSize)
      let peak=0
      const monitor=setInterval(()=>{
        analyser.getFloatTimeDomainData(samples)
        for(const value of samples)peak=Math.max(peak,Math.abs(value))
      },25)
      const markers=new Set()
      let frames=0,err=0,contrast=0,corner
      const buttonErrors=[]
      function inspect(){
        const p=pixels(video)
        const left=4*(32*64+(rear?60:3)),right=4*(32*64+(rear?3:60))
        if(!frames){
          corner=[...p.slice(0,3)]
          // Compare the shutter, settings and recorder regions against just
          // the two scene layers. A screen recording would include controls.
          if(mode!=='studio')for(const [x,y] of buttons){
            let sum=0,count=0
            for(let row=Math.floor(y)-1;row<=y+1;row++)for(let col=Math.floor(x)-1;col<=x+1;col++){
              if(row<0||row>=64||col<0||col>=64)continue
              const i=(row*64+col)*4
              const alpha=avatar[i+3]/255
              for(let k=i;k<i+3;k++){
                sum+=Math.abs(p[k]-avatar[k]*alpha-bg[k]*(1-alpha))
                count++
              }
            }
            if(count)buttonErrors.push(Math.round(sum/count))
          }
        }
        if(p[left]>190&&p[left+2]>190)markers.add('raw')
        if(p[left+1]>190&&p[left]<60){
          if(p[right]>190)markers.add('red')
          if(p[right+2]>190)markers.add('blue')
        }
        if(!frames++)for(let i=0;i<p.length;i+=4){
          if(avatar[i+3]<250)continue
          for(let k=i;k<i+3;k++){
            const gap=Math.abs(avatar[k]-bg[k])
            if(gap>60){err+=Math.abs(avatar[k]-p[k]);contrast+=gap}
          }
        }
        if(!video.ended)video.requestVideoFrameCallback(inspect)
      }
      video.requestVideoFrameCallback(inspect)
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('Clip did not finish playing')),30000)
        video.onended=()=>{clearTimeout(timer);resolve()}
        video.play().catch(reject)
      })
      clearInterval(monitor)
      source.disconnect()
      analyser.disconnect()
      mute.disconnect()
      return {type:file.type,bytes:file.size,width:video.videoWidth,height:video.videoHeight,frames,buttonErrors,corner,peak,
        seconds:video.currentTime,markers:[...markers],avatarError:err/contrast}
    },{rear,mode})
    console.log(mode,silent?'microphone denied':'microphone allowed',result)
    assert.equal(result.bytes,bytes.length)
    assert.ok(silent?result.peak<.001:result.peak>.04,'Unexpected decoded audio level '+result.peak)
    assert.ok(result.frames>=2&&result.seconds>.5)
    if(mode==='studio'){
      assert.deepEqual(result.markers,[])
      assert.ok(result.corner[2]>result.corner[0]&&result.corner[0]>10,'Studio backdrop missing')
    }else{
      assert.deepEqual(result.markers,['red','blue'],'Expect changing camera markers and no raw frame on tracking loss')
      if(!square)assert.ok(result.buttonErrors.length===3&&result.buttonErrors.every(err=>err<24),'Unexpected UI in video')
    }
    assert.ok(result.avatarError<.45,'Missing avatar or incorrect mirroring')
    assert.ok(Math.abs(result.width/result.height-aspect)<.005)
    assert.deepEqual([result.width,result.height],square?[1080,1080]:[1080,1920])
    await page.click('#clipClose')
    await page.waitForSelector('#clipDialog',{state:'hidden'})
    await page.waitForFunction(()=>!document.querySelector('#clipPreview').hasAttribute('src'))
    if(mode==='studio')break
    await page.waitForSelector('#record:enabled')
    assert.equal(await page.getAttribute('#record','aria-pressed'),'false')
    await layers(mode,false)
    await active()
    await page.evaluate(()=>{window.recordTest.color='red';window.recordTest.frames=0})
    await page.waitForFunction(()=>window.recordTest.frames>=3)
  }
  await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
  await page.waitForFunction(()=>!window.recordTest.camera.active)
  await microphones(requests)
  await page.evaluate(()=>window.recordTest.audio.close())
  await page.addInitScript(()=>{window.MediaRecorder=undefined})
  await start()
  assert.ok(await page.isHidden('#record'))
  const [photo]=await Promise.all([page.waitForEvent('download'),page.tap('#photo')])
  assert.match(photo.suggestedFilename(),/\.png$/)
  await active()
  await microphones(0)
  assert.deepEqual(errors,[])
  console.log('Recording, decoded audio, mic denial and release, playback, camera continuity and photo fallback passed')
}finally{await browser.close();server?.close()}
