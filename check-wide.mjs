import assert from 'node:assert/strict'
import test from 'node:test'
import {widenCamera} from './wide.mjs'
import {frontInputs,requestUltraFormat,requestFrontPortrait,requestRearPortrait} from './portrait.mjs'
import {openRear,rearInputs,rearZoomState,setRearZoom} from './rear.mjs'

const zoom={min:.5,max:3}
const resizeMode=['none','crop-and-scale']
const original={width:{ideal:960},height:{ideal:1280},frameRate:{ideal:30}}
const front={facingMode:'user',width:960,height:1280,resizeMode:'crop-and-scale',zoom:1.25}

// getSettings returns a snapshot. An accepted constraint can still be ignored.
function camera(caps,apply,initial=front){
  const calls=[]
  let settings=initial
  return {
    calls,readyState:'live',
    getCapabilities:()=>caps,
    getSettings:()=>({...settings}),
    getConstraints:()=>structuredClone(original),
    async applyConstraints(options){
      calls.push(options)
      settings={...settings,...apply(options)}
    }
  }
}

test('front zoom uses the minimum and restores the actual starting zoom',async()=>{
  const track=camera({zoom,resizeMode},options=>({zoom:options.advanced.find(c=>c.zoom!=null).zoom}))
  const change=await widenCamera(track)
  assert.equal(change.zoomed,true)
  assert.equal(track.getSettings().zoom,zoom.min)
  await change.reset()
  assert.deepEqual(track.getSettings(),front)
  assert.equal(track.calls.length,2)
  for(const {advanced,...options} of track.calls)assert.deepEqual(options,original)
})

test('allow browsers that cannot combine format and zoom',async()=>{
  const track=camera({zoom},options=>{
    if(options.width)throw new Error('Separate controls required')
    return {zoom:options.advanced[0].zoom}
  })
  const change=await widenCamera(track)
  assert.equal(track.getSettings().zoom,zoom.min)
  await change.reset()
  assert.deepEqual(track.getSettings(),front)
})

for(const behavior of ['denied','ignored','unavailable']){
  test('native uncropped format when zoom is '+behavior,async()=>{
    const track=camera({resizeMode,zoom:behavior==='unavailable'?undefined:zoom},options=>{
      if(options.advanced){
        if(behavior==='denied')throw new Error('Zoom denied')
        return {}
      }
      return options.resizeMode?.exact==='none'?{resizeMode:'none',width:1280}:front
    })
    const change=await widenCamera(track)
    assert.equal(change.zoomed,false)
    assert.equal(track.getSettings().resizeMode,'none')
    assert.equal(track.calls.at(-1).aspectRatio.ideal,1)
    await change.reset()
    assert.deepEqual(track.calls.at(-1),original)
    assert.deepEqual(track.getSettings(),front)
  })
}

test('rejecting camera controls leaves full-frame display available',async()=>{
  const track=camera({zoom,resizeMode},()=>{throw new Error('Constraint rejected')})
  assert.equal(await widenCamera(track),undefined)
  assert.ok(track.calls.some(o=>o.resizeMode?.exact==='none'))
  assert.deepEqual(track.getSettings(),front)
  assert.equal(await widenCamera({}),undefined)
})

test('resolution alone does not make an uncropped frame wider',async()=>{
  const native={...front,resizeMode:'none'}
  const track=camera({resizeMode},options=>options.resizeMode?{width:1200,height:1600}:native,native)
  assert.equal(await widenCamera(track),undefined)
  assert.deepEqual(track.calls.at(-1),original)
  assert.deepEqual(track.getSettings(),native)
})

test('undo a narrower native format instead of losing more of the frame',async()=>{
  const track=camera({resizeMode},options=>options.resizeMode?{resizeMode:'none',width:720}:front)
  assert.equal(await widenCamera(track),undefined)
  assert.equal(track.calls.length,2)
  assert.deepEqual(track.calls.at(-1),original)
  assert.deepEqual(track.getSettings(),front)
})

test('never modify a rear camera or an already wide native square front camera',async()=>{
  for(const initial of [{...front,facingMode:'environment'},
    {...front,zoom:zoom.min,resizeMode:'none',width:1280}]){
    const track=camera({zoom,resizeMode},()=>({}),initial)
    assert.equal(await widenCamera(track),undefined)
    assert.deepEqual(track.calls,[])
  }
})

test('identify front cameras by name, independent of order and rear ultra-wide labels',()=>{
  for(const pair of [['前置相机','前置超广角相机'],['Front Camera','Ultra Wide Front Camera'],
    ['前置相機','前置超廣角相機'],['Front Camera','Front Ultra-Wide Camera']]){
    const labels=['后置超广角相机',pair[0],'Back Ultra Wide Camera','',pair[1]]
    const list=labels.map((label,i)=>({label,kind:'videoinput',deviceId:'id'+i})).reverse()
    assert.deepEqual(frontInputs(list),{normal:'id1',ultra:'id4'})
    assert.deepEqual(frontInputs([{label:pair[1],kind:'audioinput',deviceId:'mic'}]),{})
  }
})

const immediate={settled:async()=>{}}
test('normal front upgrades 720p to portrait HD and uses 1× instead of minimum zoom',async()=>{
  const video={videoWidth:720,videoHeight:1280}
  const track=camera({zoom},request=>{
    if(request.advanced)return {zoom:request.advanced[0].zoom}
    Object.assign(video,{videoWidth:request.height.exact,videoHeight:request.width.exact})
  })
  await requestFrontPortrait(track,video,()=>true,immediate.settled)
  assert.deepEqual(video,{videoWidth:1080,videoHeight:1920})
  assert.equal(track.getSettings().zoom,1)
})

test('normal front keeps working 720p when HD is rejected and leaves 1× alone',async()=>{
  const video={videoWidth:720,videoHeight:1280}
  const track=camera({zoom},()=>{throw new DOMException('Unsupported','OverconstrainedError')},{...front,zoom:1})
  await requestFrontPortrait(track,video,()=>true,immediate.settled)
  assert.deepEqual(track.calls.map(r=>[r.width.exact,r.height.exact]),[[1920,1080],[1080,1920]])
  assert.deepEqual(video,{videoWidth:720,videoHeight:1280})
})
test('rear capture trusts delivered frames, negotiates 720p and leaves 2× untouched',async()=>{
  const video={videoWidth:1280,videoHeight:960}
  const rear=camera({zoom},options=>{
    if(options.width.exact===1280&&options.height.exact===720){
      Object.assign(video,{videoWidth:720,videoHeight:1280})
    }
  },{width:1080,height:1920,facingMode:'environment',zoom:2})
  await requestRearPortrait(rear,video,()=>true,immediate.settled)
  assert.deepEqual(rear.calls.map(c=>[c.width.exact,c.height.exact]),[[3840,2160],[2160,3840],[1920,1080],[1080,1920],[1280,720]])
  assert.equal(rear.calls.some(c=>c.advanced||c.zoom),false)
  assert.equal(rear.getSettings().zoom,2)
  assert.equal(video.videoHeight,1280)
})

test('a 720p rear stream upgrades to UHD even when it already matches 9:16',async()=>{
  const video={videoWidth:720,videoHeight:1280}
  const rear=camera({},request=>Object.assign(video,{videoWidth:request.height.exact,videoHeight:request.width.exact}),{facingMode:'environment'})
  await requestRearPortrait(rear,video,()=>true,immediate.settled)
  assert.equal(rear.calls.length,1)
  assert.deepEqual(video,{videoWidth:2160,videoHeight:3840})
})

test('keep working full HD when 4K requests are rejected',async()=>{
  const video={videoWidth:1080,videoHeight:1920}
  const rear=camera({},()=>{throw new DOMException('Unsupported','OverconstrainedError')},{facingMode:'environment'})
  await requestRearPortrait(rear,video,()=>true,immediate.settled)
  assert.equal(rear.calls.length,2)
  assert.deepEqual(video,{videoWidth:1080,videoHeight:1920})
})

test('rear UHD is reused and a fixed landscape stream is restored if portrait fails',async()=>{
  const video={videoWidth:2160,videoHeight:3840}
  const rear=camera({},()=>({}),{facingMode:'environment'})
  await requestRearPortrait(rear,video,()=>true,immediate.settled)
  assert.equal(rear.calls.length,0)
  Object.assign(video,{videoWidth:1280,videoHeight:960})
  await requestRearPortrait(rear,video,()=>true,immediate.settled)
  assert.deepEqual(rear.calls.at(-1),original)
  assert.deepEqual(video,{videoWidth:1280,videoHeight:960})
})

test('upgrade 3:4 via the exact landscape request that returned 9:16 on iPhone',async()=>{
  const video={videoWidth:960,videoHeight:1280}
  const track=camera({},options=>{
    if(options.width?.exact===1920&&options.height?.exact===1080){
      Object.assign(video,{videoWidth:1080,videoHeight:1920})
    }else throw new Error('Unavailable')
  },{...front,zoom:1})
  await requestUltraFormat(track,video,()=>true,immediate)
  assert.deepEqual(track.calls,[{width:{exact:1920},height:{exact:1080}}])
  assert.deepEqual(video,{videoWidth:1080,videoHeight:1920})
})

test('try direct portrait if the browser does not rotate the requested dimensions',async()=>{
  const video={videoWidth:960,videoHeight:1280}
  const track=camera({},({width,height})=>{
    video.videoWidth=width.exact
    video.videoHeight=height.exact
  },{...front,zoom:1})
  await requestUltraFormat(track,video,()=>true,immediate)
  assert.deepEqual(track.calls.map(o=>o.width.exact),[1920,1080])
  assert.deepEqual(video,{videoWidth:1080,videoHeight:1920})
})

test('use 720 × 1280 before accepting 3:4 even when full HD was silently ignored',async()=>{
  const video={videoWidth:960,videoHeight:1280}
  const track=camera({},options=>{
    if(options.width?.exact===1280&&options.height?.exact===720){
      Object.assign(video,{videoWidth:720,videoHeight:1280})
    }
    return {width:1080,height:1920}
  },{...front,zoom:1})
  await requestUltraFormat(track,video,()=>true,immediate)
  assert.equal(track.calls.length,3)
  assert.deepEqual(video,{videoWidth:720,videoHeight:1280})
})

test('retain the original portrait when 9:16 is unavailable',async()=>{
  const video={videoWidth:960,videoHeight:1280}
  const track=camera({},()=>({}),{...front,zoom:1})
  await requestUltraFormat(track,video,()=>true,immediate)
  assert.equal(track.calls.length,4)
  assert.deepEqual(video,{videoWidth:960,videoHeight:1280})
})

test('square mode requests a square capture and can restore the original format on failure',async()=>{
  const video={videoWidth:1080,videoHeight:1920}
  const track=camera({},()=>({}),{...front,zoom:1})
  await requestUltraFormat(track,video,()=>true,{...immediate,square:true})
  assert.deepEqual(track.calls.map(o=>o.width.exact),[1280,1080,720,undefined])
  assert.deepEqual(track.calls.at(-1),original)
})

test('no extra format requests for delivered 9:16 or square, cancellation or rear camera',async()=>{
  const track=camera({zoom:{min:1}},()=>({}),{...front,zoom:1})
  await requestUltraFormat(track,{videoWidth:1080,videoHeight:1920},()=>true,immediate)
  await requestUltraFormat(track,{videoWidth:1280,videoHeight:1280},()=>true,{...immediate,square:true})
  let live=true
  await requestUltraFormat(track,{videoWidth:1280,videoHeight:960},()=>live,{settled:async()=>{live=false}})
  assert.deepEqual(track.calls,[])
  const back=camera({},()=>({}),{...front,facingMode:'environment'})
  await requestUltraFormat(back,{},()=>true,immediate)
  assert.deepEqual(back.calls,[])
})

test('rank multi-lens rear cameras above ordinary rear, never select a separate telephoto',()=>{
  for(const [main,dual,triple] of [
    ['后置相机','后置双广角镜头','后置三镜头'],
    ['後置相機','後置雙廣角鏡頭','後置三鏡頭'],
    ['Back Camera','Back Dual Wide Camera','Back Triple Camera']
  ]){
    const cameras=['前置相机',main,'Back Telephoto Camera',dual,'后置超广角相机',triple,'Front Triple Camera']
      .map((label,id)=>({label,deviceId:String(id),kind:'videoinput'}))
    assert.deepEqual(rearInputs(cameras),['5','3','1'])
  }
})

test('recover from a stale rear camera ID and unsupported startup zoom option',async()=>{
  let stopped=false
  const fake=label=>({getVideoTracks:()=>[{getSettings:()=>({facingMode:'environment',deviceId:label})}],
    getTracks:()=>[{stop(){stopped=true}}]})
  const actual=fake('dual')
  const media={
    getSupportedConstraints:()=>({zoom:true}),
    async getUserMedia({video,audio}){
      assert.equal(audio,false)
      if(video.zoom)throw new TypeError()
      if(video.deviceId.exact==='triple')return fake('wrong')
      assert.equal(stopped,true)
      return actual
    }
  }
  assert.equal(await openRear(media,['triple','dual'],{},()=>true),actual)
})

test('no further attempts on permission denial',async()=>{
  let calls=0
  const media={async getUserMedia(){calls++;throw new DOMException('denied','NotAllowedError')}}
  await assert.rejects(openRear(media,['triple','dual'],{},()=>true),{name:'NotAllowedError'})
  assert.equal(calls,1)
})

test('skip out of range, front and cancelled changes and allow exact-only zoom',async()=>{
  const rear={...front,facingMode:'environment',zoom:2}
  const t=camera({zoom:{min:1,max:3}},request=>{
    if(request.advanced)throw new TypeError()
    return {zoom:request.zoom.exact}
  },rear)
  assert.equal(rearZoomState(t).canSet(.5),false)
  assert.equal(await setRearZoom(t,.5,()=>true),2)
  await setRearZoom(t,1,()=>false)
  assert.equal(t.calls.length,0)
  assert.equal(await setRearZoom(t,1,()=>true),1)
  assert.equal(t.calls.length,3)
  assert.deepEqual(t.calls[0],{width:original.width,height:original.height,advanced:[{zoom:1}]})
  const selfie=camera({zoom},()=>({}))
  await setRearZoom(selfie,1,()=>true)
  assert.equal(selfie.calls.length,0)
})
