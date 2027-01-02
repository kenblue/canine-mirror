// Run node check-perspective.mjs [--screenshots]. Uses only a loopback server
// and synthetic pinhole data. The focal length is a test assumption, not a
// measurement of a particular phone or a claim about its camera calibration.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {chromium} from 'playwright-core'

const baseline=execFileSync('git',['show','76fabf4:rig.mjs'],{encoding:'utf8'})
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
  const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:810,height:720}})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  await page.route('**/*',route=>{
    const url=route.request().url()
    if(!url.startsWith(origin))return route.abort()
    if(url===origin)return route.fulfill({contentType:'text/html',body:
      '<style>body{margin:0;display:flex;background:#493759;color:white;font:16px system-ui}'+
      'div{position:relative}canvas{display:block;transform:scaleX(-1)}span{position:absolute;top:12px;left:12px}</style>'})
    if(url===origin+'baseline.mjs')return route.fulfill({contentType:'text/javascript',body:baseline})
    return route.continue()
  })
  await page.goto(origin)
  await page.evaluate(async()=>{
    const {Vector3,Euler,Quaternion}=await import('./node_modules/three/build/three.module.js')
    const rigs=[]
    for(const [label,file] of [['V18.11','baseline'],['Current','rig']]){
      const container=document.createElement('div')
      const canvas=document.createElement('canvas'),title=document.createElement('span')
      title.textContent=label
      canvas.width=405
      canvas.height=720
      container.append(canvas,title)
      document.body.append(container)
      const {createRig}=await import('./'+file+'.mjs')
      rigs.push(await createRig(canvas))
    }
    const rad=Math.PI/180,ratio=405/720,focal=.65
    const mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2})
    const distance=(a,b)=>Math.hypot((a.x-b.x)*ratio,a.y-b.y)
    const inside=p=>p.x>0&&p.x<1&&p.y>0&&p.y<1
    let time=0
    // Approximate a seated subject photographed from near the floor.
    // Only screen positions and synthetic depths are needed for this test.
    window.seated=()=>{
      const pose=Array.from({length:33},()=>({visibility:0})),world=[],face=[]
      const point=(x,y,z=0)=>({x:1-x/589,y:(y-92)/1047,z,visibility:1})
      for(const [i,x,y,X,Y,Z] of [
        [11,181,493,.15,.35,-.24],[12,342,499,-.15,.36,-.24],
        [23,205,642,.11,0,0],[24,317,647,-.11,0,0],
        [25,109,572,.22,.06,.29],[26,420,594,-.22,-.04,.27],
        [27,145,870,.20,-.34,.34],[28,403,896,-.14,-.42,.31],
        [29,175,913,.21,-.39,.34],[30,377,933,-.14,-.46,.31],
        [31,103,989,.23,-.47,.43],[32,462,1008,-.18,-.52,.42]
      ]){
        pose[i]=point(x,y,-Z)
        world[i]={x:X,y:-Y,z:-Z}
      }
      for(const [i,x,y,z] of [[33,282,390,.01],[263,250,387,.01],[234,301,403,.05],
        [454,231,399,.05],[10,268,363,.01],[152,265,445,-.01],[1,267,406,-.03]])face[i]=point(x,y,z)
      return rigs.map(rig=>{
        rig.clear()
        const {bones}=rig,root=bones.Hips.parent
        const joints=['shin.R','shin.L','foot.R','foot.L','toe.R','toe.L']
        const lengths=joints.map(n=>bones[n].position.length())
        const pos=n=>bones[n].getWorldPosition(new Vector3())
        for(let i=0;i<8;i++){
          time+=40
          if(!rig.update({faceLandmarks:[face]},pose,{sides:[],landmarks:[]},ratio,1,time,world,false,false,null,{wide:true,zoom:1}))throw Error('Seated tracking lost')
          const {x,y,z}=root.scale
          if(x!==y||y!==z||x<=0)throw Error('Non-uniform scale')
          for(const [j,n] of joints.entries()){
            const length=pos(n).distanceTo(pos(bones[n].parent.name))/x
            if(Math.abs(length-lengths[j])>1e-6)throw Error('Bone changed length '+n)
          }
        }
        const gap=(n,k)=>distance(rig.projectPoint(pos(n),0),pose[k])*1047
        return {knees:Math.max(gap('shin.R',25),gap('shin.L',26)),
          ankles:Math.max(gap('foot.R',27),gap('foot.L',28)),
          forward:['L','R'].every(s=>pos('shin.'+s).z>pos(s==='L'?'Left leg':'Right leg').z&&
            pos('shin.'+s).y>pos('foot.'+s).y)}
      })
    }
    window.measure=({pitch,lock=false,offset=0,continuous=false,arms=false})=>{
      // With +Z toward the camera a low camera sees hips closer than shoulders.
      // Units are metres. Depth of the shoulder plane is focal / screen scale.
      const depth=focal/.67,rotation=new Euler(pitch*rad,0,0)
      const point=(x,y,z=0)=>new Vector3(x,y,z).applyEuler(rotation)
      const project=(v,ref=0)=>({
        x:.5+focal*(offset+v.x)/((depth-v.z)*ratio),
        y:.5-focal*(.08+v.y)/(depth-v.z),
        z:-(v.z-ref)*focal/((depth-ref)*ratio),visibility:1
      })
      const pose=Array.from({length:33},()=>({visibility:0})),world=[]
      const hip=point(0,-.474,.034)
      for(const [i,x,y,z] of [[11,.167,0,0],[12,-.167,0,0],[23,.11,-.474,.034],[24,-.11,-.474,.034]]){
        const v=point(x,y,z)
        pose[i]=project(v,hip.z)
        if(!inside(pose[i]))throw Error('Fixture outside frame')
        world[i]={x:v.x,y:hip.y-v.y,z:hip.z-v.z}
      }
      const eyes=point(0,.242,.083),face=[]
      for(const [i,x,y] of [[33,-.044,0],[263,.044,0],[234,-.08,0],[454,.08,0],[10,0,.09],[152,0,-.13]]){
        face[i]=project(point(x,y).add(eyes),eyes.z)
      }
      const result={faceLandmarks:[face],poseLandmarks:[pose],poseWorldLandmarks:[world]}
      time+=40
      return rigs.map((rig,i)=>{
        if(continuous&&i===0)return null
        if(!continuous)rig.clear()
        if(!rig.update(result,pose,{sides:[],landmarks:[]},ratio,1,time,world,lock,arms,null,{wide:true,zoom:1})){
          throw Error('Tracking lost')
        }
        const pos=name=>rig.bones[name].getWorldPosition(new Vector3())
        const angle=name=>new Euler().setFromQuaternion(rig.bones[name].getWorldQuaternion(new Quaternion()),'ZXY').x/rad
        const screen=v=>rig.projectPoint(v,0)
        const shoulders=pos('upper_arm.L').lerp(pos('upper_arm.R'),.5)
        const hips=pos('Hips'),eye=pos('LeftEye').lerp(pos('RightEye'),.5)
        // Project equal horizontal bars so a simple change of avatar size
        // cannot be mistaken for a change of perspective.
        const span=p=>distance(screen(p.clone().add(new Vector3(.04,0,0))),screen(p.clone().add(new Vector3(-.04,0,0))))
        const gap=(p,q)=>distance(screen(p),q)*720
        return {
          head:angle('Head'),chest:angle('Chest'),magnification:span(hips)/span(shoulders),
          ideal:depth/(depth-hip.z),eyePx:gap(eye,project(eyes)),
          shoulderPx:gap(shoulders,mid(pose[11],pose[12])),hipPx:gap(hips,project(hip)),
          inside:[eye,hips,shoulders,pos('upper_arm.L'),pos('upper_arm.R')].every(p=>inside(screen(p)))
        }
      })
    }
  })
  const cases={level:{pitch:0},up35:{pitch:-35},up50:{pitch:-50},offset:{pitch:-42,offset:.069},
    arms:{pitch:-40,arms:true},locked:{pitch:-45,lock:true},down:{pitch:30}}
  const records={}
  for(const [name,params] of Object.entries(cases)){
    const [before,now]=await page.evaluate(p=>window.measure(p),params)
    records[name]={...now,previousHead:before.head,previousMag:before.magnification,previousHipPx:before.hipPx}
    if(process.argv.includes('--screenshots'))await page.screenshot({path:'perspective-'+name+'.png'})
  }
  console.table(Object.fromEntries(Object.entries(records).map(([k,r])=>
    [k,Object.fromEntries(Object.entries(r).map(([n,v])=>[n,typeof v==='number'?Number(v.toFixed(3)):v]))])))
  for(const [name,r] of Object.entries(records)){
    const {pitch,lock}=cases[name]
    assert.ok(r.inside&&Object.values(r).every(x=>x===true||Number.isFinite(x)),name+' invalid or clipped')
    assert.ok(Math.abs(r.chest-(lock?0:pitch))<8,name+' chest pitch')
    if(lock||!pitch){
      assert.ok(Math.abs(r.magnification-1)<.06,name+' neutral framing')
    }else if(pitch<0){
      assert.ok(Math.abs(r.head-pitch)<14,name+' head pitch')
      assert.ok(r.magnification>1.1&&Math.abs(r.magnification-r.ideal)<Math.abs(r.previousMag-r.ideal),name+' perspective')
      assert.ok(r.shoulderPx<22&&r.hipPx<42&&r.eyePx<30,name+' anchors')
    }
  }
  assert.ok(Math.abs(records.up50.head+50)<Math.abs(records.up50.previousHead+50),'head still limited at 32°')
  const [previous,seated]=await page.evaluate(()=>window.seated())
  if(process.argv.includes('--screenshots'))await page.screenshot({path:'perspective-seated.png'})
  console.log('Seated max error in source px, uniform scale and fixed bones',previous,seated)
  assert.ok(seated.forward&&seated.knees<15&&seated.ankles<25&&seated.knees<previous.knees)
  const motion=await page.evaluate(()=>{
    let last=window.measure({pitch:0})[1],maxStep=0,maxRatioStep=0
    for(const sign of [-1,1]){
      for(let i=1;i<=32;i++){
        const pitch=sign*Math.min(i,32-i)*3
        const p=window.measure({pitch,continuous:true})[1]
        if(!p.inside)throw Error('Projection left frame')
        maxStep=Math.max(maxStep,Math.abs(p.chest-last.chest),Math.abs(p.head-last.head))
        maxRatioStep=Math.max(maxRatioStep,Math.abs(p.magnification-last.magnification))
        last=p
      }
    }
    return {maxStep,maxRatioStep}
  })
  console.log('Continuous low and high camera motion',motion)
  assert.ok(motion.maxStep<11&&motion.maxRatioStep<.14)
  assert.deepEqual(errors,[])
}finally{await browser.close();server.close()}
