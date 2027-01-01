// No camera or photos required. Run node check-recline.mjs [--screenshots].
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
  const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:405,height:720}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route(origin,route=>route.fulfill({contentType:'text/html',body:
    '<style>body{margin:0;background:#493759}canvas{position:absolute;inset:0;transform:scaleX(-1)}</style>'+
    '<canvas width="405" height="720"></canvas><canvas width="405" height="720"></canvas>'}))
  await page.goto(origin)
  await page.evaluate(async()=>{
    const {createRig}=await import('./rig.mjs')
    const {createTrackingFilter}=await import('./tracking.mjs')
    const [canvas,overlay]=document.querySelectorAll('canvas')
    const rig=await createRig(canvas),filter=createTrackingFilter()
    const {width:w,height:h}=canvas,ratio=w/h
    const ctx=overlay.getContext('2d')
    const rad=Math.PI/180
    const offset=(p,x,y,a)=>({x:p.x+x*Math.cos(a)+y*Math.sin(a),y:p.y-x*Math.sin(a)+y*Math.cos(a)})
    const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
    const dist=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
    const up=(a,b)=>Math.atan2(b.x-a.x,b.y-a.y)/rad
    const across=(a,b)=>Math.atan2(a.y-b.y,b.x-a.x)/rad
    const error=(a,b)=>Math.abs((a-b+540)%360-180)
    const pos=name=>{
      const bone=rig.bones[name]
      // Body vertices use the rig's shoulder-plane projection, even in AR.
      const {x,y}=rig.projectPoint(bone.getWorldPosition(bone.position.clone()),0)
      return {x:x*w,y:y*h}
    }
    const point=p=>({x:p.x/w,y:p.y/h,z:0,visibility:1})
    let time=0
    window.sample=({angle,head=angle,reference=false,lock=false,noWorld=false,continuous=false,hideHips=false,lost=false,pitch=0,arms=false})=>{
      const pose=Array.from({length:33},()=>({visibility:0})),world=[]
      let eyes,scale,headRoll
      if(reference){
        // Visible 2D points digitized from a mirrored 1320px preview with a
        // 206px top inset. Neither feet nor depth were visible in that frame.
        const raw=(x,y)=>({x:(1320-x)*w/1320,y:(y-206)*w/1320})
        pose[11]=point(raw(778,1448));pose[12]=point(raw(1292,1907))
        pose[23]=point(raw(144,2094));pose[24]=point(raw(294,2465))
        const l=raw(1158,1287),r=raw(998,1236)
        eyes=mid(l,r);scale=dist(l,r)/.072;headRoll=across(l,r)*rad
      }else{
        scale=.53*h
        const p=(x,y)=>offset({x:w/2,y:h/2},x*scale,(y-.12)*scale,angle*rad)
        eyes=p(0,-.24);headRoll=head*rad
        for(const [i,x,y] of [[11,.167,0],[12,-.167,0],[23,.11,.47],[24,-.11,.47]]){
          const depth=Math.sin(pitch*rad)*y
          const vertical=y*Math.cos(pitch*rad)
          pose[i]={...point(p(x,vertical)),z:depth*scale/w}
          if(!noWorld)world[i]={...offset({x:0,y:0},x,vertical,angle*rad),z:depth}
        }
      }
      if(hideHips)pose[23].visibility=pose[24].visibility=.05
      if(lost)pose[12].visibility=.05
      const landmarks=[]
      for(const [i,x,y] of [[33,-.036,0],[263,.036,0],[234,-.08,0],[454,.08,0],[10,0,-.09],[152,0,.13]]){
        landmarks[i]=point(offset(eyes,x*scale,y*scale,headRoll))
      }
      const face={faceLandmarks:[landmarks],poseLandmarks:[pose],poseWorldLandmarks:[world]}
      if(!continuous)rig.clear()
      time+=40
      const measured=filter(face,ratio,time,arms,false)
      if(!rig.update(face,measured.pose,measured.hands,ratio,1,time,world,lock,arms))throw Error('Tracking lost')
      const pix=i=>({x:pose[i].x*w,y:pose[i].y*h})
      const shoulders=mid(pix(11),pix(12)),hips=mid(pix(23),pix(24))
      const l=pos('upper_arm.L'),r=pos('upper_arm.R')
      const actual=[mid(pos('LeftEye'),pos('RightEye')),mid(l,r),pos('Hips')]
      const target=[eyes,shoulders,hips]
      const draw=(pts,color)=>{
        ctx.strokeStyle=ctx.fillStyle=color;ctx.lineWidth=2
        ctx.beginPath()
        for(const p of pts)ctx.lineTo(p.x,p.y)
        ctx.stroke()
        for(const p of pts){ctx.beginPath();ctx.arc(p.x,p.y,4,0,2*Math.PI);ctx.fill()}
      }
      ctx.clearRect(0,0,w,h)
      draw(target,'#ddff70');draw([pix(11),pix(12)],'#ddff70')
      draw(actual,'#33ddff');draw([l,r],'#33ddff')
      const axis=up(shoulders,hips),rendered=up(actual[1],actual[2])
      const headAngle=across(pos('LeftEye'),pos('RightEye'))
      const gap=i=>dist(target[i],actual[i])/dist(shoulders,hips)
      return {axis,rendered,tiltError:error(axis,rendered),shoulderError:error(across(pix(12),pix(11)),across(l,r)),
        headError:error(headRoll/rad,headAngle),eyes:gap(0),shoulders:gap(1),hips:gap(2),scale:rig.bones.Hips.parent.scale.x}
    }
  })
  const cases={upright:{angle:0},reclining:{reference:true},left:{angle:-55},right:{angle:55},
    horizontal:{angle:90},opposite:{angle:-90},withoutDepth:{angle:-90,noWorld:true},
    headRaised:{angle:55,head:19},hiddenHips:{angle:85,hideHips:true,noWorld:true},
    pitched:{angle:-58,head:-27,pitch:-42},armsOn:{angle:73,arms:true},
    locked:{angle:55,head:19,lock:true}}
  const results={}
  for(const [name,params] of Object.entries(cases)){
    results[name]=await page.evaluate(p=>window.sample(p),params)
    if(process.argv.includes('--screenshots'))await page.screenshot({path:'recline-'+name+'.png'})
  }
  console.table(Object.fromEntries(Object.entries(results).map(([k,r])=>
    [k,Object.fromEntries(Object.entries(r).map(([n,v])=>[n,Number(v.toFixed(3))]))])))
  assert.deepEqual(errors,[])
  for(const [name,r] of Object.entries(results)){
    assert.ok(Object.values(r).every(Number.isFinite),name+' invalid projection')
    if(name==='locked'){
      assert.ok(Math.abs(r.rendered)<2,'front lock')
      continue
    }
    const reference=name==='reclining'
    assert.ok(r.tiltError<5,name+' trunk tilt')
    assert.ok(r.shoulderError<8,name+' shoulder tilt')
    assert.ok(r.headError<5,name+' head tilt')
    // Joint gaps are fractions of the measured shoulder-to-hip distance.
    assert.ok(r.shoulders<.1&&r.hips<.16&&r.eyes<.16,name+' joint positions')
    if(!reference&&!cases[name].pitch)assert.ok(Math.abs(r.scale/results.upright.scale-1)<.08,name+' scale changed')
  }
  const motion=await page.evaluate(()=>{
    const stats={maxStep:0,maxError:0,dropout:0}
    let last=window.sample({angle:0})
    for(const sign of [1,-1]){
      for(let i=1;i<=44;i++){
        const angle=sign*Math.min(i,44-i)*4.5
        const s=window.sample({angle,continuous:true,hideHips:i===13,noWorld:i===13})
        stats.maxStep=Math.max(stats.maxStep,Math.abs(s.rendered-last.rendered))
        stats.maxError=Math.max(stats.maxError,s.tiltError)
        if(i===20){
          const held=window.sample({angle,lost:true,continuous:true})
          stats.dropout=Math.max(stats.dropout,Math.abs(held.rendered-s.rendered))
        }
        last=s
      }
    }
    return stats
  })
  console.log('Continuous recline, return and lost shoulder (degrees)',motion)
  assert.ok(motion.maxStep<9&&motion.maxError<8&&motion.dropout<1)
}finally{await browser.close();server.close()}
