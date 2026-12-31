import assert from 'node:assert/strict'
import test from 'node:test'
import {widenCamera} from './wide.mjs'
import {frontInputs,preferPortrait} from './portrait.mjs'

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

test('use delivered video dimensions, including when rotation follows constraints',async()=>{
  const video={videoWidth:1280,videoHeight:960}
  const track=camera({},options=>{
    if(options.width?.exact===1920&&options.height?.exact===1080){
      Object.assign(video,{videoWidth:1080,videoHeight:1920})
    }else throw new Error('Unavailable')
  },{...front,zoom:1})
  await preferPortrait(track,video,()=>true,async()=>{})
  assert.equal(track.calls.length,4)
  assert.deepEqual(video,{videoWidth:1080,videoHeight:1920})
})

test('no extra format requests for delivered portrait, cancellation or rear camera',async()=>{
  const track=camera({zoom:{min:1}},()=>({}),{...front,zoom:1})
  await preferPortrait(track,{videoWidth:960,videoHeight:1280},()=>true,async()=>{})
  let live=true
  await preferPortrait(track,{videoWidth:1280,videoHeight:960},()=>live,async()=>{live=false})
  assert.deepEqual(track.calls,[])
  const back=camera({},()=>({}),{...front,facingMode:'environment'})
  await preferPortrait(back,{},()=>true,async()=>{})
  assert.deepEqual(back.calls,[])
})
