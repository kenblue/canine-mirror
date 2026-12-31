import {chromium} from 'playwright-core'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {createTrackingFilter} from './tracking.mjs'

function testHandFilter(){
 const pt=(x,y)=>({x,y,z:0,visibility:1})
 const frame=(x,wrist=x)=>{
   const pose=Array.from({length:33},()=>pt(.5,.8))
   pose[11]=pt(.7,.35)
   pose[12]=pt(.3,.35)
   pose[16]=pt(wrist,.56)
   const hand=[pt(x,.56)]
   for(let i=0;i<5;i++)for(let j=0;j<4;j++)hand.push(pt(x+(i-2)*.02,.47-j*.02))
   return {poseLandmarks:[pose],rightHandLandmarks:x===null?[]:[hand]}
 }
 const filter=createTrackingFilter()
 const count=r=>r.hands.sides.length
 const wrist=r=>r.hands.landmarks[0][0].x
 const flash=filter(frame(.5),1,0)
 assert.equal(count(flash),0)
 assert.equal(flash.pose[16].visibility,0)
 assert.equal(count(filter(frame(null,.15),1,40)),0)
 for(let i=2;i<=7;i++)assert.equal(count(filter(frame(.5,.15),1,i*40)),0)
 assert.equal(count(filter(frame(.15),1,320)),0)
 assert.equal(wrist(filter(frame(.15),1,360)),.15)
 const jump=filter(frame(.5),1,400)
 assert.equal(wrist(jump),.15)
 assert.equal(jump.pose[16].x,.15)
 const small=wrist(filter(frame(.153),1,440))
 assert.ok(small>.15&&small<.152)
 assert.ok(wrist(filter(frame(.26),1,480))>.24)
 assert.equal(count(filter(frame(null,.26),1,540)),1)
 assert.equal(count(filter(frame(null,.26),1,680)),0)
 assert.equal(count(filter(frame(.5),1,720)),0)
 assert.equal(count(filter(frame(.5),1,760)),0)
 assert.equal(wrist(filter(frame(.5),1,800)),.5)
 const raw=frame(.5)
 const off=filter(raw,1,840,false)
 assert.equal(count(off),0)
 assert.ok(off.pose.slice(13,23).every(p=>p===null))
 for(const i of [11,12,23,24])assert.deepEqual(off.pose[i],raw.poseLandmarks[0][i])
 assert.ok(raw.poseLandmarks[0][16])
 assert.equal(count(filter(raw,1,880,true)),0)
 const armFilter=createTrackingFilter()
 armFilter(frame(.15),1,0)
 assert.equal(count(armFilter(frame(.15),1,40)),1)
 const onlyArms=armFilter(frame(.25),1,80,true,false)
 assert.equal(count(onlyArms),0)
 assert.ok(onlyArms.pose[16].x>.23&&onlyArms.pose[14].visibility===1)
 assert.ok(onlyArms.pose.slice(17,23).every(p=>p===null))
 assert.equal(count(armFilter(frame(.25),1,120)),0)
 assert.equal(count(armFilter(frame(.25),1,160)),1)
 const reach=frame(.5,.08)
 reach.poseLandmarks[0][16].z=-.65
 for(const p of reach.rightHandLandmarks[0])p.y=.56+3*(p.y-.56)
 const nearFilter=createTrackingFilter()
 for(let i=0;i<3;i++)assert.equal(count(nearFilter(reach,1,i*50)),i===2?1:0)
 const depthFilter=createTrackingFilter()
 const sampleDepth=(z,ms)=>{
   const result=frame(null,.18)
   const world=Array.from({length:33},()=>pt(0,0))
   world[16].z=z
   result.poseWorldLandmarks=[world]
   return depthFilter(result,1,ms).pose[16].relative3D.z
 }
 assert.equal(sampleDepth(-.4,0),-.4)
 assert.equal(sampleDepth(.2,40),-.4)
 assert.equal(sampleDepth(-.4,80),-.4)
 assert.equal(sampleDepth(.1,120),-.4)
 assert.ok(sampleDepth(.12,160)>.07)
 const slow=createTrackingFilter()
 assert.equal(count(slow(frame(.15),1,0)),0)
 assert.equal(count(slow(frame(.15),1,550)),1)
 assert.equal(count(slow(frame(.15),1,1100)),1)
 assert.equal(count(slow(frame(null),1,1300)),0)
 const stalled=createTrackingFilter()
 assert.equal(count(stalled(frame(.5),1,0)),0)
 assert.equal(count(stalled(frame(.5),1,1450)),0)
 assert.equal(count(stalled(frame(.5),1,3800)),1)
 assert.equal(wrist(stalled(frame(.51),1,5200)),.51)
 assert.equal(count(stalled(frame(.1),1,6500)),0)
 assert.equal(count(stalled(frame(null),1,7700)),0)
 assert.equal(count(stalled(frame(.1),1,8700)),0)
 assert.equal(count(stalled(frame(.1),1,9700)),1)
 assert.equal(count(stalled(frame(null),1,9900)),0)
 console.log('Chest flash, wrist mismatch, jitter, wave, dropout and genuine chest gesture OK')
}
testHandFilter()
process.env.MIRROR_PORT='8444'
const fixture=process.argv.find(arg=>arg.startsWith('--fixture='))?.slice(10)
const published=process.argv.includes('--pages')
const {server}=published?{}:await import('./server.mjs')
server?.unref()
const launch=()=>chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
let browser=await launch()
try{
 const errors=[]
 async function openMirror(){
   const page=await browser.newPage({viewport:{width:390,height:844},ignoreHTTPSErrors:!published})
   page.on('pageerror',err=>{errors.push(err.message);console.error(err)})
   page.on('console',x=>console.log(x.text().slice(0,300)))
   // Software WebGL can queue several seconds of drawing during a motion sweep.
   page.setDefaultTimeout(120000)
   await page.addInitScript(()=>{
     window.statusLog=[]
     new MutationObserver(()=>{
       const text=document.querySelector('#status')?.textContent
       if(text&&text!==window.statusLog.at(-1))window.statusLog.push(text)
     }).observe(document,{childList:true,subtree:true})
   })
   await page.goto(published?'https://kenblue.github.io/canine-mirror/?v=18.2':'https://127.0.0.1:8444/')
   await page.waitForSelector('#start:enabled')
   assert.equal(await page.innerText('#version'),'V18.2')
   assert.ok(await page.isVisible('#version'))
   return page
 }
 let page=await openMirror()
 const progress=await page.evaluate(()=>window.statusLog)
 for(const stage of ['模型加载中','解析模型','加载贴图']){
   const values=progress.filter(s=>s.startsWith(stage)).map(s=>parseInt(s.slice(stage.length)))
   console.log(stage,values.length,values[0],values.at(-1))
   assert.equal(values[0],0,stage)
   assert.equal(values.at(-1),100,stage)
   assert.ok(values.every((n,i)=>i===0||n>=values[i-1]),stage)
 }
 assert.equal(await page.innerText('#status'),'预览')
 assert.ok(await page.isHidden('#settings'))
 assert.equal(await page.locator('#stop').count(),0)
 console.log('Model, mesh and texture progress complete')
 await page.evaluate(async()=>{
   const {createSceneFill}=await import('./background.mjs?v=4')
   const canvas=document.createElement('canvas')
   canvas.width=128
   canvas.height=192
   const ctx=canvas.getContext('2d',{willReadFrequently:true})
   const fill=createSceneFill(canvas.width,canvas.height)
   const paint=(color,visible)=>{
     ctx.fillStyle=color
     ctx.fillRect(0,0,128,192)
     if(visible){
       ctx.fillStyle='#ffbb00'
       ctx.fillRect(52,82,24,28)
     }else ctx.clearRect(36,60,56,72)
     fill(ctx)
     return [...ctx.getImageData(64,96,1,1).data]
   }
   const check=(actual,expected)=>{
     if(actual.some((v,i)=>Math.abs(v-expected[i])>2))throw Error('Wrong fill '+actual+' expected '+expected)
   }
   check(paint('#1c739a',false),[28,115,154,255])
   for(let i=0;i<4;i++)paint('#1c739a',true)
   check(paint('#1c739a',false),[255,187,0,255])
   check(paint('#e1cba2',false),[225,203,162,255])
   console.log('Scene interpolation, visible detail recovery and scene change OK')
 })
 await page.screenshot({path:new URL('preview.png',import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/,'')})
 await page.evaluate(async()=>{
   const {createRig}=await import('./rig.mjs')
   const canvas=document.createElement('canvas')
   document.querySelector('#avatar').replaceWith(canvas)
   const rig=await createRig(canvas)
   const body=rig.bones.Hips.parent.parent.getObjectByName('Body')
   const {position,normal}=body.geometry.attributes
   // These two FBX patches share a vertex on the upper edge of the
   // visible chest seam. Rebuilding a body shape must also smooth it.
   const checkChest=()=>{
     const first=rig.bones.Head.position.clone().fromBufferAttribute(position,13216)
     const second=first.clone().fromBufferAttribute(position,13233)
     if(first.distanceTo(second)>1e-6)throw Error('Chest fixture changed')
     first.fromBufferAttribute(normal,13216)
     second.fromBufferAttribute(normal,13233)
     if(first.distanceTo(second)>1e-6)throw Error('Chest lighting seam')
   }
   checkChest()
   rig.setBlendShape('Body','Buff',.8)
   checkChest()
   rig.setBlendShape('Body','Buff',1)
   checkChest()
   console.log('Chest normals match at rest and after shape changes')
   for(const [name,count] of Object.entries({Body:512,Props:12,MohawkHair:5,Tail2:7,Underwear:30})){
     if(Object.keys(rig.morphs[name]).length!==count)throw Error('Missing blend shapes '+name)
   }
   if(rig.morphs.ExtraHair||!rig.bones['Tail.008'])throw Error('Wrong avatar components')
   if(rig.morphs.Body.Buff.weight!==1||rig.morphs.Underwear['Clipping Fix'].weight!==1)throw Error('Scene defaults')
   rig.setBlendShape('Tail2','Wide',.5)
   if(rig.morphs.Tail2.Wide.weight!==.5)throw Error('Tail shape')
   rig.setBlendShape('Tail2','Wide',0)
   if(!rig.shapes.mouthStretchLeft||!rig.shapes.mouthDimpleRight)throw Error('Missing expression mappings')
   if(Math.max(...rig.shapes.jawOpen.ids)<=65535)throw Error('Wrapped shape offsets')
   const pt=(x,y,z=0)=>({x,y,z,visibility:1})
   const points=Array.from({length:478},()=>pt(.5,.3))
   points[33]=pt(.44,.3);points[263]=pt(.56,.3)
   points[234]=pt(.4,.3);points[454]=pt(.6,.3)
   const face={faceLandmarks:[points],facialTransformationMatrixes:[{data:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}],faceBlendshapes:[{categories:[{categoryName:'jawOpen',score:.8},{categoryName:'eyeBlinkRight',score:.9}]}]}
   const pose=Array.from({length:33},()=>pt(.5,.9))
   const hands={landmarks:[],worldLandmarks:[],handedness:[]}
   for(const i of [0,1]){
     const sign=i?1:-1
     pose[11+i]=pt(.5+.21*sign,.5)
     pose[13+i]=pt(.5+.32*sign,.64,-.14)
     pose[15+i]=pt(.5+.3*sign,.445,-.24)
     pose[23+i]=pt(.5+.17*sign,.85)
     const hand=[pt(0,0)]
     for(let f=0;f<5;f++)for(let j=0;j<4;j++)hand.push(pt((f-2)*.018*sign,-.07-j*.025,f===1?j*.022:0))
     hands.worldLandmarks.push(hand)
     hands.landmarks.push([pose[15+i]])
   }
   const lengths=Object.values(rig.bones).map(b=>b.position.length())
   const check=(count,base=0)=>{
     for(let i=0;i<count;i++){
       rig.update(face,pose,hands,innerWidth/innerHeight,1,base+40*i)
       for(const [j,b] of Object.values(rig.bones).entries()){
         if(Math.abs(b.position.length()-lengths[j])>1e-6||!Number.isFinite(b.quaternion.length()))throw Error('Bad joint '+b.name)
       }
       if(rig.bones.Chest.quaternion.w**2<.85)throw Error('Chest flipped')
     }
   }
   check(6)
   if(rig.shapes.jawOpen.weight<.9||rig.shapes.eyeBlinkRight.weight<.9)throw Error('expression')
   for(const side of ['L','R'])if(rig.bones['f_index.01.'+side].quaternion.angleTo(rig.bones['f_middle.01.'+side].quaternion)<.25)throw Error('finger')
   // Reverse anatomical left/right indices, move the hips out of frame,
   // and briefly lose a hand with wrists at incompatible depths.
   for(const j of [11,13,15,23])[pose[j],pose[j+1]]=[pose[j+1],pose[j]]
   pose[23].y=pose[24].y=.2
   pose[15].z=-.65
   pose[16].z=.5
   check(6,240)
   const missing=hands.landmarks.pop()
   check(3,480)
   hands.landmarks.push(missing)
   check(4,600)
   for(const side of ['L','R'])if(rig.bones['f_index.01.'+side].quaternion.angleTo(rig.bones['f_middle.01.'+side].quaternion)<.25)throw Error('missing hand')
   console.log('Expression, both hands, reversed shoulders, bad hip positions and tracking dropout OK')
 })
 await page.screenshot({path:new URL('pose.png',import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/,'')})
 await page.evaluate(async()=>{
   const {createRig}=await import('./rig.mjs')
   const canvas=document.createElement('canvas')
   canvas.id='avatar'
   document.querySelector('canvas:not(#background)').replaceWith(canvas)
   const rig=await createRig(canvas)
   const ratio=.75,aspect=innerWidth/innerHeight
   // A portrait viewport crops the wider front-camera image. Supply
   // points in the unmirrored camera coordinates, as the tracker does.
   const p=(x,y,z=0)=>({x:.5+(.5-x)*aspect/ratio,y,z,visibility:1})
   const points=Array.from({length:478},()=>p(.32,.47))
   points[33]=p(.44,.47);points[263]=p(.2,.47)
   points[234]=p(.55,.47);points[454]=p(.09,.47)
   const face={faceLandmarks:[points],facialTransformationMatrixes:[{data:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}],faceBlendshapes:[{categories:[]}]}
   const pose=Array.from({length:33},()=>p(.5,.9))
   pose[11]=p(.04,.71);pose[12]=p(.62,.71)
   pose[13]=p(.03,.95);pose[14]=p(.94,.91,-.1)
   pose[15]=p(.05,1);pose[16]=p(.82,.71,-.75)
   const hands={landmarks:[],worldLandmarks:[],handedness:[[{categoryName:'Right'}]]}
   const world=[{x:0,y:0,z:0}]
   for(let f=0;f<5;f++)for(let j=0;j<4;j++)world.push({
     x:(2-f)*.023,y:f===0?-.025-j*.015:-.09-j*.024,z:0
   })
   hands.worldLandmarks=[world]
   const vector=()=>rig.bones.Head.position.clone().set(0,0,0)
   function update(x,y,ms){
     const screen=world.map(q=>p(x-q.x*1.25/aspect,y+q.y*1.25))
     hands.landmarks=[screen]
     rig.update(face,pose,hands,ratio,1,ms)
     const wrist=rig.bones['hand.L'].getWorldPosition(vector())
     const actual=rig.projectPoint(wrist)
     const expectedX=(screen[0].x-.5)*ratio
     return Math.hypot((actual.x-.5)*aspect-expectedX,actual.y-screen[0].y)*innerHeight
   }
   const errors=[update(.82,.71,0),update(.72,.63,70),update(.91,.61,140),update(.83,.7,210)]
   console.log('Portrait wrist errors in CSS px:',errors.map(e=>e.toFixed(2)))
   if(Math.max(...errors)>10)throw Error('Palm lag or projection error')
   document.querySelector('section').hidden=true
 })
 await page.screenshot({path:new URL('wave.png',import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/,'')})
 await page.setViewportSize({width:1080,height:844})
 await page.evaluate(async()=>{
   const {createRig}=await import('./rig.mjs')
   const canvas=document.createElement('canvas')
   canvas.id='avatar'
   document.querySelector('canvas:not(#background)').replaceWith(canvas)
   const rig=await createRig(canvas)
   const p=(x,y,z=0)=>({x,y,z,visibility:1})
   const points=Array.from({length:478},()=>p(.5,.34))
   points[33]=p(.42,.34);points[263]=p(.58,.34)
   points[234]=p(.36,.34);points[454]=p(.64,.34)
   const face={faceLandmarks:[points],facialTransformationMatrixes:[{data:[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]}],faceBlendshapes:[{categories:[]}]}
   const pose=Array.from({length:33},()=>p(.5,.1))
   const hands={landmarks:[],worldLandmarks:[],handedness:[]}
   for(const i of [0,1]){
     const sign=i?-1:1
     pose[11+i]=p(.5+.28*sign,.69)
     pose[13+i]=p(.5+.36*sign,.97,-.21)
     pose[15+i]=p(.5+.18*sign,.68,-.52)
     const hand=[p(0,0)]
     for(let f=0;f<5;f++)for(let j=0;j<4;j++)hand.push(p((f-2)*.022*sign,-.07-j*.025,0))
     hands.worldLandmarks.push(hand)
     hands.landmarks.push([pose[15+i]])
   }
   for(let i=0;i<6;i++)rig.update(face,pose,hands,1080/844,1)
   document.querySelector('section').hidden=true
 })
 await page.screenshot({path:new URL('close.png',import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/,'')})
 await page.setViewportSize({width:540,height:720})
 await page.evaluate(async()=>{
   const {createRig}=await import('./rig.mjs?v=18')
   const {Euler,Vector3,Quaternion}=await import('./node_modules/three/build/three.module.js')
   const canvas=document.createElement('canvas')
   canvas.id='avatar'
   document.querySelector('#avatar').replaceWith(canvas)
   const {bones,update,clear,projectPoint,projectedArm}=await createRig(canvas)
   const pos=name=>bones[name].getWorldPosition(new Vector3())
   const angles=()=>new Euler().setFromQuaternion(bones.Chest.getWorldQuaternion(new Quaternion()),'ZXY')
   const ratio=.75
   const p=(x,y,z=0)=>({x:.5+x/ratio,y,z:z/ratio,visibility:1})
   const mesh=Array.from({length:478},()=>p(0,.28))
   mesh[33]=p(-.045,.28);mesh[263]=p(.045,.28)
   mesh[234]=p(-.08,.28);mesh[454]=p(.08,.28)
   mesh[10]=p(0,.20);mesh[152]=p(0,.42)
   const face={faceLandmarks:[mesh]}
   const pose=Array.from({length:33},()=>p(0,.86))
   const world=Array.from({length:33},()=>({x:0,y:0,z:0}))
   const empty={landmarks:[],worldLandmarks:[],sides:[]}
   function turn(x,y,z,offscreen=false,locked=false){
     clear()
     const q=new Euler(x,y,z,'ZXY')
     for(const i of [11,12,23,24]){
       const v=new Vector3(i%2 ? .167 : -.167,i<20?0:-.4,0).applyEuler(q)
       pose[i]=p(v.x,.522-v.y,-v.z)
       world[i]={x:v.x,y:-v.y,z:-v.z}
       if(i>20&&offscreen){pose[i].y=1.25;pose[i].visibility=.1}
     }
     update(face,pose,empty,ratio,1,0,world,locked)
     return angles()
   }
   for(const sign of [-1,1]){
     const a=turn(.43*sign,1.02*sign,.2*sign)
     if(a.x*sign<.3||a.y*sign<.89||a.z*sign<.09)throw Error('Torso angle '+a.toArray())
     if(turn(.45*sign,.4,0,true).x*sign<.21)throw Error('Lost pitch without hips')
     const b=turn(.45*sign,.86,.2,false,true)
     if(Math.hypot(b.x,b.y,b.z)>.001)throw Error('Front lock')
   }
   // No arm measurements in this view. Check that the relaxed arms turn
   // with the torso instead of aiming at a fabricated center-of-frame wrist.
   for(const i of [13,14,15,16])pose[i].visibility=0
   // The upper-body fixture has no leg landmarks.
   for(let i=25;i<=32;i++)pose[i].visibility=0
   turn(-.35,.88,0)
   window.testShoulders=async()=>{
     const {createTrackingFilter}=await import('./tracking.mjs?v=7')
     const sides=['L','R']
     const joints=sides.flatMap(s=>['shoulder.','upper_arm.','forearm.'].map(n=>bones[n+s]))
     // RounderWinterpaw.fbx.meta Humanoid reference. Local rotations differ
     // from the bind pose, but the hierarchy and segment lengths must match.
     for(const side of sides){
       let parent=bones.Chest
       for(const [name,length] of [['shoulder',.210073],['upper_arm',.080445],['forearm',.27129],['hand',.229587]]){
         const b=bones[name+'.'+side]
         if(b.parent!==parent||Math.abs(b.position.length()-length)>1e-5)throw Error('Humanoid chain '+b.name)
         parent=b
       }
     }
     const values=[]
     for(const dt of [40,100])for(const arms of [false,true]){
       clear()
       const filter=createTrackingFilter()
       let prev,neutral,frame=0,maxStep=0,maxLocal=0,maxHipLeak=0,maxScale=0,maxHip=0
       function sample(yaw,noise=0,hipYaw=yaw,lost=false,enabled=arms){
         const time=frame++*dt
         const raw=pose.map(q=>({...q})),metric=world.map(q=>({...q}))
         for(const [j,index] of [12,11].entries()){
           const sign=j?1:-1
           const x=.167*sign*Math.cos(yaw),z=.167*sign*Math.sin(yaw)
           raw[index]=p(x+noise*sign*.003,.522+noise*sign*.008,z)
           metric[index]={x,y:noise*sign*.008,z:z+noise*sign*.012}
           if(lost&&j===0)raw[index].visibility=.08
           raw[index+12]=p(.11*sign,.922)
           metric[index+12]={x:.11*sign*Math.cos(hipYaw),y:.4,z:.11*sign*Math.sin(hipYaw)}
           raw[index+2]=p(x+sign*.08,.78,-.04)
           raw[index+4]=p(x+sign*.06,.97,-.16)
         }
         const {pose:measured,hands}=filter({...face,poseLandmarks:[raw],poseWorldLandmarks:[metric]},ratio,time,enabled,false)
         update(face,measured,hands,ratio,1,time,metric,false,enabled)
         const current=sides.map(s=>pos('upper_arm.'+s).setZ(0))
         if(prev)for(let i=0;i<2;i++)maxStep=Math.max(maxStep,current[i].distanceTo(prev[i])*innerHeight)
         prev=current
         neutral??=joints.map(b=>b.quaternion.clone())
         for(const [i,b] of joints.entries())if(!arms||i%3===0)maxLocal=Math.max(maxLocal,b.quaternion.angleTo(neutral[i]))
         return angles().y
       }
       sample(0)
       const startScale=bones.Hips.parent.scale.x
       for(let i=0;i<12;i++){
         const sign=i%2?1:-1
         const y=sample(0,i<4?0:sign,sign*1.05,i===7)
         if(i<4)maxHipLeak=Math.max(maxHipLeak,Math.abs(y))
         maxHip=Math.max(maxHip,bones.Hips.quaternion.angleTo(new Quaternion()))
         maxScale=Math.max(maxScale,Math.abs(bones.Hips.parent.scale.x/startScale-1))
       }
       sample(-.95) // one bad frame followed by a normal measurement
       sample(0)
       const jitter=maxStep
       let turn
       for(let i=1;i<=8;i++)turn=sample(i*.11)
       const held=sample(.88,0,.88,true)
       const stats={dt,arms,jitter,maxHipLeak,maxLocal,maxScale,maxHip,turn,held}
       console.log('Shoulder sequence',JSON.stringify(stats))
       values.push(stats)
       if(!arms){
         // Change modes without clearing the rig. A previously tracked arm
         // must return to the same chest-relative pose after tracking stops.
         for(let i=0;i<3;i++)sample(.88,0,.88,false,true)
         if(joints[1].quaternion.angleTo(neutral[1])<.2)throw Error('Tracking did not resume')
         for(let i=0;i<Math.ceil(600/dt);i++)sample(.88)
         if(joints.some((b,i)=>b.quaternion.angleTo(neutral[i])>.002||Math.abs(b.scale.x-1)>.001))throw Error('Arm state leaked across toggle')
       }
     }
     for(const r of values){
       if(r.jitter>4||r.maxHipLeak>.01||r.maxLocal>.001||r.maxScale>.025||r.maxHip>.1)throw Error('Shoulder instability '+JSON.stringify(r))
       if(r.turn<.73||Math.abs(r.held-r.turn)>.04)throw Error('Slow turn or lost shoulder '+JSON.stringify(r))
     }
   }
   window.testArmPath=()=>{
     const sides=['L','R']
     const errors=[]
     turn(0,0,0)
     const scale=bones.Hips.parent.scale.x
     for(let frame=0;frame<18;frame++){
       const angle=frame*.27
       for(const side of sides){
         const s=side==='L'?-1:1,index=side==='L'?12:11
         const base=pos('upper_arm.'+side)
         const upper=new Vector3(s*(.6+.3*Math.cos(angle)),-.5,.7*Math.sin(angle)).setLength(.27129)
         const lower=new Vector3(-s*.5,.4+.4*Math.sin(angle),.65).setLength(.229587)
         for(const [i,v] of [[index+2,upper],[index+4,upper.clone().add(lower)]]){
           world[i]={x:.167*s+v.x,y:-v.y,z:-v.z}
           // Use a pinhole projection independent of the renderer.
           const d=1-v.z*scale
           pose[i]=p((base.x+v.x*scale)/d,.5-(base.y+v.y*scale)/d,-v.z*scale)
         }
       }
       update(face,pose,empty,ratio,1,frame*40,world)
       for(const side of sides){
         const index=side==='L'?12:11
         errors.push(projectedArm(side).map((pt,i)=>{
           const target=pose[index+2*i]
           return Math.hypot((pt.x-target.x)*innerWidth,(pt.y-target.y)*innerHeight)
         }))
       }
     }
     const max=errors[0].map((_,i)=>Math.max(...errors.map(e=>e[i])))
     const mean=errors[0].map((_,i)=>errors.reduce((sum,e)=>sum+e[i],0)/errors.length)
     console.log('Arm projection shoulder, elbow, wrist in CSS px, max:',max.map(Math.round),'mean:',mean.map(Math.round))
     if(max[0]>4||max[1]>2||max[2]>2)throw Error('Arm path mismatch: '+max)
   }
   window.testWrist=(bent=false)=>{
     const sides=['L','R']
     const wrists={}
     const body=bones.Hips.parent.parent.getObjectByName('Body')
     const {skinIndex,skinWeight}=body.geometry.attributes
     const rigidVertices={}
     let maxDistortion=0,minRadius=1,maxRadius=1,maxElbowRoll=0,maxStep=0
     for(const side of sides){
       const index=side==='L'?12:11
       const x=side==='L'?-.167:.167
       const sign=Math.sign(x)
       const e=bent?[sign*.245,.755,-.11]:[x,.524,-.27]
       const w=bent?[sign*.287,.57,-.24]:[x,.522,-.54]
       pose[index+2]=p(...e)
       pose[index+4]=p(...w)
       world[index+2]={x:e[0],y:e[1]-.522,z:e[2]}
       world[index+4]={x:w[0],y:w[1]-.522,z:w[2]}
     }
     turn(0,0,0)
     for(const side of sides){
       const palm=bones['hand.'+side]
       const axis=palm.position.clone().normalize()
       const base=palm.parent.getWorldQuaternion(new Quaternion())
       const boneIndex=body.skeleton.bones.indexOf(palm.parent)
       const vertices=[]
       for(let i=0;i<skinIndex.count;i++){
         if(skinIndex.getX(i)===boneIndex&&skinWeight.getX(i)>.99999)vertices.push(i)
       }
       if(vertices.length<30)throw Error('Missing rigid forearm vertices '+side)
       rigidVertices[side]=vertices
       const points=[new Vector3()]
       for(const name of ['thumb','f_index','f_middle','f_ring','f_pinky']){
         let offset=new Vector3()
         for(let j=1;j<=3;j++){
           offset=offset.clone().add(bones[name+'.0'+j+'.'+side].position)
           points.push(offset)
         }
         points.push(offset.clone().multiplyScalar(1.14))
       }
       // Sample the actual elbow surface by rest position. Testing only
       // vertices fully attached to the forearm misses joint collapse.
       const pivot=new Vector3().setFromMatrixPosition(body.skeleton.boneInverses[boneIndex].clone().invert())
       const along=palm.parent.position.clone().add(palm.position).normalize()
       const elbow=[]
       for(let i=0;i<skinIndex.count;i++){
         const offset=new Vector3().fromBufferAttribute(body.geometry.attributes.position,i).sub(pivot)
         const radius=offset.length()
         if(radius>.04&&radius<.11&&Math.abs(offset.dot(along))<.025)elbow.push({i,radius})
       }
       if(elbow.length<80)throw Error('Missing elbow surface '+side)
       wrists[side]={axis,base,points,position:pos(palm.name),elbow}
     }
     const hands={sides,landmarks:[],worldLandmarks:[]}
     const results=[]
     let frame=0
     const step=angle=>{
       const expected={}
       for(const [i,side] of sides.entries()){
         const {axis,base,points,position}=wrists[side]
         const roll=new Quaternion().setFromAxisAngle(axis,angle*(i?1:-1))
         expected[side]=base.clone().multiply(roll)
         const moved=points.map(v=>v.clone().applyQuaternion(expected[side]))
         hands.landmarks[i]=moved.map(v=>{
           const {x,y}=projectPoint(position.clone().add(v))
           return {x,y,z:-v.z/ratio}
         })
         hands.worldLandmarks[i]=moved.map(v=>({x:v.x,y:-v.y,z:-v.z}))
       }
       update(face,pose,hands,ratio,1,frame++*45,world)
       for(const side of sides){
         const palm=bones['hand.'+side]
         const {axis,position}=wrists[side]
         const local=palm.quaternion
         const twist=2*Math.atan2(Math.abs(new Vector3(local.x,local.y,local.z).dot(axis)),Math.abs(local.w))
         const error=expected[side].angleTo(palm.getWorldQuaternion(new Quaternion()))
         const shift=pos(palm.name).distanceTo(position)
         // Compare the deformed skin in the moving bone's local space.
         // A rotating rigid piece has the same local surface at every angle.
         const forearm=palm.parent
         // Measure only the rotation around the forearm. The elbow also
         // swings in the upper arm's local frame when the humerus turns.
         const q=forearm.quaternion
         const axial=new Vector3(q.x,q.y,q.z).dot(axis)
         maxElbowRoll=Math.max(maxElbowRoll,2*Math.atan2(Math.abs(axial),Math.abs(q.w)))
         const inverse=forearm.matrixWorld.clone().invert()
         for(const sample of wrists[side].elbow){
           const local=body.getVertexPosition(sample.i,new Vector3()).applyMatrix4(inverse)
           const r=local.length()/sample.radius
           minRadius=Math.min(minRadius,r)
           maxRadius=Math.max(maxRadius,r)
           if(sample.last)maxStep=Math.max(maxStep,sample.last.angleTo(local))
           sample.last=local
         }
         const samples=rigidVertices[side].map(i=>body.getVertexPosition(i,new Vector3()).applyMatrix4(inverse))
         const reference=wrists[side].reference??=samples
         for(const [i,point] of samples.entries())maxDistortion=Math.max(maxDistortion,point.distanceTo(reference[i]))
         if(maxDistortion>1e-5)throw Error('Forearm surface warped '+maxDistortion)
         if(Math.abs(forearm.getWorldScale(new Vector3()).x-bones.Hips.getWorldScale(new Vector3()).x)>1e-6)throw Error('Forearm stretched')
         if(twist>.32||error>.22||shift>.025)throw Error('Wrist '+side+' '+[angle,twist,error,shift])
         results.push(twist)
       }
     }
     clear()
     for(let i=0;i<=16;i++)step(i*.17)
     for(let i=16;i>=-16;i--)step(i*.17)
     console.log('Both palms rotated through ±156 degrees. Maximum wrist twist in degrees:',Math.max(...results)*180/Math.PI)
     console.log('Maximum forearm surface displacement in local coordinates:',maxDistortion)
     console.log(bent?'Bent elbow':'Straight elbow','surface radius compared to rest:',minRadius,maxRadius)
     console.log('Max elbow axial roll, max surface step (degrees):',maxElbowRoll*180/Math.PI,maxStep*180/Math.PI)
     if(maxElbowRoll>1.95||maxStep>.32)throw Error('Elbow twist or sudden flip')
     for(const side of sides)for(const sample of wrists[side].elbow)sample.last=null
     for(let i=0;i<12;i++)update(face,pose,empty,ratio,1,frame++*45,world)
     for(const side of sides){
       const rotation=bones['forearm.'+side].getWorldQuaternion(new Quaternion())
       if(rotation.angleTo(wrists[side].base)>.04)throw Error('Twist persisted after hand loss')
     }
     step(0)
     for(let i=1;i<=10;i++)step(i*.15)
     for(let i=1;i<=10;i++)step(1.5-i*.15)
     for(const side of sides){
       const rotation=bones['forearm.'+side].getWorldQuaternion(new Quaternion())
       if(rotation.angleTo(wrists[side].base)>.09)throw Error('Twist did not return to neutral')
     }
     if(bent)for(let i=1;i<=16;i++)step(i*.17)
     return [minRadius,maxRadius]
   }
   window.legModel=()=>{
     for(const i of [33,263,234,454,10,152])mesh[i]=p((mesh[i].x-.5)*ratio*.48,.145)
     mesh[10].y=.1
     mesh[152].y=.21
     const set=(i,x,y,z)=>{
       world[i]={x,y:-y,z:-z}
       pose[i]=p(x,.49-y*.48,-z*.48)
     }
     for(const side of ['L','R']){
       const index=side==='L'?24:23
       const sign=side==='L'?-1:1
       for(const j of [23,24]){
         const x=j===24?-.1:.1
         set(j,x,0,0)
         set(j+2,x,-.42,0)
         set(j+4,x,-.84,0)
         set(j+6,x,-.87,-.04)
         set(j+8,x,-.91,.15)
       }
       for(const i of [11,12])set(i,i===11 ? .167 : -.167,.47,0)
       const x=sign*.1
       set(index+2,x,-.1,.4)
       set(index+4,x,-.51,.41)
       set(index+6,x,-.55,.36)
       set(index+8,x+sign*.16,-.6,.49)
       clear()
       update(face,pose,empty,ratio,1,0,world)
       const hip=pos(side==='L'?'Left leg':'Right leg')
       const leg=pos('shin.'+side)
       const foot=pos('foot.'+side)
       const angle=pos('toe.'+side).sub(foot)
       const other=pos('foot.'+(side==='L'?'R':'L'))
       if(leg.z-hip.z<.09||foot.z-hip.z<.09||foot.y<other.y+.07)throw Error('Lifted knee '+side+' '+[leg.z-hip.z,foot.z-hip.z,foot.y-other.y])
       if(angle.x*sign<.01)throw Error('Foot direction '+side)
     }
     console.log('Left and right knee lifts and foot rotation OK')
   }
   window.testDepth=()=>{
     turn(0,0,0)
     const scale=bones.Hips.parent.scale.x
     const depths=[]
     const hands={sides:['L','R'],landmarks:[],worldLandmarks:[]}
     let worst=0
     // A fixed size palm image throughout, while the 3D arm moves from
     // behind the shoulder plane to almost full extension and back.
     for(let frame=0;frame<=24;frame++){
       const t=1-Math.abs(frame-12)/12
       const elbowAngle=-.32+1.83*t,forearmAngle=-.12+1.68*t
       const elbow=new Vector3(0,-Math.cos(elbowAngle),Math.sin(elbowAngle)).multiplyScalar(.27129)
       const wrist=elbow.clone().addScaledVector(new Vector3(0,-Math.cos(forearmAngle),Math.sin(forearmAngle)),.229587)
       for(const [j,side] of hands.sides.entries()){
         const index=12-j,base=pos('upper_arm.'+side)
         for(const [k,v] of [[index+2,elbow],[index+4,wrist]]){
           world[k]={x:world[index].x+v.x,y:-v.y,z:-v.z}
           const d=1-v.z*scale
           pose[k]=p(base.x/d,.5-(base.y+v.y*scale)/d,-v.z*scale)
         }
         const origin=pose[index+4]
         const hand=[{...origin}]
         for(let f=0;f<5;f++)for(let n=0;n<4;n++){
           hand.push({...origin,x:origin.x+(f-2)*(j?-1:1)*.024/ratio,y:origin.y-.08-.018*n})
         }
         hands.landmarks[j]=hand
       }
       update(face,pose,hands,ratio,1,frame*40,world)
       for(const side of hands.sides){
         const a=pos('upper_arm.'+side),b=pos('forearm.'+side),c=pos('hand.'+side)
         const dz=(c.z-a.z)/scale
         worst=Math.max(worst,Math.abs((b.z-a.z)/scale-elbow.z),Math.abs(dz-wrist.z))
         if(Math.abs(a.distanceTo(b)/scale-.27129)>.00001||Math.abs(b.distanceTo(c)/scale-.229587)>.00001)throw Error('Bone length changed')
         if(side==='L'){
           const span=projectPoint(c.clone().add(new Vector3(.04,0,0))).x-projectPoint(c).x
           depths.push({dz,span})
         }
       }
     }
     for(let i=1;i<depths.length;i++){
       const sign=i<=12?1:-1
       if((depths[i].dz-depths[i-1].dz)*sign<=0)throw Error('Non-monotonic reach')
     }
     if(worst>.005||depths[12].span/depths[0].span<1.7)throw Error('3D depth or perspective error '+worst)
     console.log('Reach and retract, max depth error in model units',worst,'perspective ratio',depths[12].span/depths[0].span)
   }
   window.reachModel=()=>{
     turn(0,0,0)
     for(const side of ['L','R']){
       const sign=side==='L'?-1:1,index=side==='L'?12:11
       const x=.167*sign
       pose[index+2]=p(x,.525,-.27)
       pose[index+4]=p(x,.522,-.54)
       world[index+2]={x,y:0,z:-.27}
       world[index+4]={x,y:0,z:-.54}
       const hand=[p(x,.522)]
       for(let f=0;f<5;f++)for(let j=0;j<4;j++)hand.push(p(x+(f-2)*sign*.052,.317-j*.052))
       const hands={sides:[side],landmarks:[hand],worldLandmarks:[]}
       clear()
       for(const mode of ['pose only','close hand','occluded joints']){
         if(mode==='occluded joints')pose[index+2].visibility=pose[index+4].visibility=0
         update(face,pose,mode==='pose only'?empty:hands,ratio,1,80,world)
         const shoulder=pos('upper_arm.'+side),elbow=pos('forearm.'+side),wrist=pos('hand.'+side)
         const length=elbow.distanceTo(shoulder)+wrist.distanceTo(elbow)
         const fraction=(wrist.z-shoulder.z)/length
         if(!(fraction>.96&&elbow.z>shoulder.z&&elbow.z<wrist.z))throw Error(mode+' forward depth '+fraction)
         for(const name of ['upper_arm.','forearm.','hand.']){
           if(bones[name+side].scale.distanceTo(new Vector3(1,1,1))>1e-6)throw Error('Changed limb scale')
         }
       }
     }
     console.log('Torso yaw, pitch, roll, front lock and forward reach with and without hand landmarks OK')
   }
 })
 await page.screenshot({path:'torso-turn.png'})
 await page.evaluate(()=>window.testShoulders())
 await page.screenshot({path:'shoulder-turn.png'})
 await page.evaluate(()=>window.testArmPath())
 await page.screenshot({path:'arm-path.png'})
 const straight=await page.evaluate(()=>window.testWrist())
 await page.screenshot({path:'wrist-turn.png'})
 const bent=await page.evaluate(()=>window.testWrist(true))
 await page.screenshot({path:'elbow-turn.png'})
 for(const [min,max] of [straight,bent])assert.ok(min>.975&&max<1.025,'Elbow radial distortion '+[min,max])
 await page.evaluate(()=>window.testDepth())
 await page.evaluate(()=>window.reachModel())
 await page.screenshot({path:'reach.png'})
 await page.evaluate(()=>window.legModel())
 await page.screenshot({path:'leg-lift.png'})
 // Release the synthetic rigs and their separate WebGL contexts before
 // measuring the camera pipeline on a fresh page.
 await browser.close()
 browser=await launch()
 page=await openMirror()
 if(fixture){
   await page.setViewportSize({width:420,height:665})
   await page.evaluate(async data=>{
     // Feed a known frame through the real video, WASM graph and renderer.
     const img=new Image()
     img.src='data:image/jpeg;base64,'+data
     await img.decode()
     const input=document.createElement('canvas')
     input.width=img.width
     input.height=img.height
     const ctx=input.getContext('2d')
     window.lenses=[]
     window.cameras=[]
     window.zoomChanges=[]
     navigator.mediaDevices.getUserMedia=async({video,audio})=>{
       if(audio||window.cameras.some(s=>s.active))throw Error('Previous camera still active or microphone requested')
       const facing=video.facingMode.exact||video.facingMode
       window.lenses.push(facing)
       if(window.missingRear&&facing==='environment')throw new DOMException('No rear camera','NotFoundError')
       if(window.delayCamera)await new Promise(resolve=>window.finishOpen=resolve)
       input.width=window.squareSource?img.height:img.width
       const stream=input.captureStream(15)
       window.cameras.push(stream)
       const track=stream.getVideoTracks()[0]
       const settings=track.getSettings.bind(track)
       let zoom=1
       track.getSettings=()=>({...settings(),facingMode:facing,deviceId:facing,zoom})
       track.getCapabilities=()=>({zoom:{min:.5,max:2}})
       track.applyConstraints=async constraints=>{
         if(facing!=='user')throw Error('Wide zoom applied to rear camera')
         zoom=constraints.advanced[0].zoom
         window.zoomChanges.push(zoom)
       }
       function draw(){
         if(!stream.active)return
         if(window.squareSource){
           // Mark all four edges of a square camera frame.
           ctx.fillStyle='#00ff00'
           ctx.fillRect(0,0,input.width,input.height)
           ctx.drawImage(img,(input.width-img.width)/2,0)
           ctx.fillRect(0,0,input.width,16)
           ctx.fillRect(0,input.height-16,input.width,16)
         }else if(window.cropSample){
           ctx.drawImage(img,55,0,402,630,0,0,input.width,input.height)
         }else ctx.drawImage(img,0,0)
         if(window.markEdges){
           // Mark the edges of the expected crop, not the uncropped sensor.
           const w=Math.min(input.width,input.height*window.markEdges)
           const h=w/window.markEdges
           const x=(input.width-w)/2,y=(input.height-h)/2
           ctx.fillStyle='#ff0000'
           ctx.fillRect(x,y,14,h)
           ctx.fillStyle='#00ff00'
           ctx.fillRect(x+w-14,y,14,h)
           ctx.fillStyle='#0000ff'
           ctx.fillRect(x,y,w,14)
           ctx.fillRect(x,y+h-14,w,14)
         }
         requestAnimationFrame(draw)
       }
       draw()
       return stream
     }
     const {HolisticLandmarker}=await import('./node_modules/@mediapipe/tasks-vision/vision_bundle.mjs')
     const detect=HolisticLandmarker.prototype.detectForVideo
     window.framesSeen=0
     HolisticLandmarker.prototype.detectForVideo=function(frame,time,callback){
       return detect.call(this,frame,time,r=>{
         const n=key=>r[key]?.[0]?.length||0
         const categories=r.faceBlendshapes?.[0]?.categories??[]
         window.detected={
           face:n('faceLandmarks'),pose:n('poseLandmarks'),poseWorld:n('poseWorldLandmarks'),
           left:n('leftHandLandmarks'),right:n('rightHandLandmarks'),
           leftWorld:n('leftHandWorldLandmarks'),rightWorld:n('rightHandWorldLandmarks'),
           expressions:categories.length,jaw:categories.find(c=>c.categoryName==='jawOpen')?.score,
           mask:r.poseSegmentationMasks?.[0]?.width
         }
         if(++window.framesSeen===2)console.log('Holistic',JSON.stringify(window.detected))
         window.sample={...r,poseSegmentationMasks:[]}
         callback(r)
         window.bothFrames=document.querySelector('#status').textContent.includes('双手')
           ?(window.bothFrames||0)+1:0
       })
     }
   },readFileSync(fixture).toString('base64'))
   await page.click('#start')
   await page.waitForFunction(()=>window.framesSeen>=4||!document.querySelector('#start').disabled)
   const observed=await page.evaluate(()=>window.detected)
   console.log(observed)
   assert.equal(observed.face,478)
   assert.equal(observed.pose,33)
   assert.equal(observed.poseWorld,33)
   for(const hand of ['left','right','leftWorld','rightWorld'])assert.equal(observed[hand],21,hand)
   assert.equal(observed.expressions,52)
   assert.ok(Number.isFinite(observed.jaw)&&observed.mask>0)
   assert.ok(await page.evaluate(()=>window.statusLog.includes('加载跟踪模型 100%')))
   const checkMenu=async open=>{
     assert.ok(await page.isHidden('#version'))
     assert.equal(await page.getAttribute('#settings','aria-expanded'),String(open))
     for(const id of ['status','flip','points','arms','hands','lockFront','mode','square','wide','owner']){
       assert.equal(await page.isVisible('#'+id),open,id)
     }
     assert.ok(await page.isVisible('#photo'))
     assert.ok(await page.isVisible('#settings'))
   }
   await checkMenu(false)
   await page.screenshot({path:'ar-clean.png'})
   await page.click('#settings')
   await checkMenu(true)
   // Capturing a WebGL screenshot can stall a software renderer long
   // enough to restart hand confirmation. Check consecutive video frames.
   const waitForBothHands=async()=>{
     await page.evaluate(()=>{window.bothFrames=0})
     await page.waitForFunction(()=>window.bothFrames>=2)
   }
   await waitForBothHands()
   await page.evaluate(()=>{
     const bg=document.querySelector('#background')
     const pixels=bg.getContext('2d').getImageData(0,0,bg.width,bg.height).data
     for(let i=3;i<pixels.length;i+=4)if(pixels[i]<254)throw Error('Background has holes')
   })
   await page.screenshot({path:'holistic.png'})
   await page.click('#points')
   await page.waitForFunction(()=>document.querySelector('#expressions').textContent.includes('%'))
   assert.equal(await page.getAttribute('#points','aria-pressed'),'true')
   assert.ok(await page.isVisible('#landmarks'))
   assert.ok(!/NaN/.test(await page.innerText('#expressions')))
   await page.screenshot({path:'holistic-points.png'})
   await page.click('#settings')
   await checkMenu(false)
   assert.ok(await page.isHidden('#landmarks'))
   assert.ok(await page.isHidden('#expressions'))
   await page.click('#settings')
   await checkMenu(true)
   assert.ok(await page.isVisible('#landmarks'))
   const checkLens=async (rear,arms=true,hands=arms)=>{
     await page.waitForFunction(([rear,hands])=>!document.querySelector('#flip').disabled&&
       document.querySelector('main').classList.contains('rear')===rear&&
       document.querySelector('#status').textContent===(hands?'全身 · 双手':'全身'),[rear,hands])
     assert.equal(await page.getAttribute('#arms','aria-pressed'),String(arms))
     assert.equal(await page.getAttribute('#hands','aria-pressed'),String(hands))
     assert.equal(await page.isDisabled('#hands'),!arms)
     assert.equal(await page.innerText('#flip'),rear?'切到前置':'切到后置')
     assert.equal(await page.getAttribute('#points','aria-pressed'),'true')
     assert.equal(await page.isVisible('#square'),!rear)
     assert.equal(await page.isVisible('#wide'),!rear)
     if(rear)assert.equal(await page.locator('main.square,main.wide').count(),0)
     const {mirrors,active,lens}=await page.evaluate(()=>({
       mirrors:[...document.querySelectorAll('main canvas,video')].map(el=>getComputedStyle(el).transform!=='none'),
       active:window.cameras.filter(s=>s.active).length,
       lens:document.querySelector('video').srcObject.getVideoTracks()[0].getSettings().facingMode
     }))
     assert.deepEqual(mirrors,Array(4).fill(!rear))
     assert.equal(active,1)
     assert.equal(lens,rear?'environment':'user')
   }
   await checkLens(false)
   assert.equal(await page.getAttribute('#lockFront','aria-pressed'),'false')
   await page.click('#lockFront')
   await page.click('#hands')
   await checkLens(false,true,false)
   await page.click('#arms')
   await checkLens(false,false)
   await page.click('#flip')
   await checkLens(true,false)
   assert.equal(await page.getAttribute('#lockFront','aria-pressed'),'true')
   await page.click('#lockFront')
   await page.click('#points')
   await page.evaluate(()=>window.framesSeen=0)
   await page.waitForFunction(()=>window.framesSeen>10)
   await page.screenshot({path:'rear-arms-off.png'})
   await page.click('#points')
   await page.waitForFunction(()=>document.querySelector('#expressions').textContent.includes('%'))
   await page.screenshot({path:'rear-points-off.png'})
   await page.click('#arms')
   await checkLens(true,true,false)
   await page.evaluate(()=>window.framesSeen=0)
   await page.waitForFunction(()=>window.framesSeen>10)
   await page.screenshot({path:'rear-arms-only.png'})
   await page.click('#hands')
   await checkLens(true)
   await page.screenshot({path:'rear-points.png'})
   await page.evaluate(()=>{
     const encode=HTMLCanvasElement.prototype.toBlob
     HTMLCanvasElement.prototype.toBlob=function(...args){
       window.photoDirection=this.getContext('2d').getTransform().a
       return encode.apply(this,args)
     }
   })
   await Promise.all([page.waitForEvent('download'),page.click('#photo')])
   assert.equal(await page.evaluate(()=>window.photoDirection),1)
   await page.click('#flip')
   await checkLens(false)
   assert.deepEqual(await page.evaluate(()=>window.lenses),['user','environment','user'])
   const checkSquare=async()=>{
     await page.waitForFunction(()=>!document.querySelector('#photo').disabled&&document.querySelector('main').classList.contains('square'))
     const view=await page.evaluate(()=>{
       const video=document.querySelector('video')
       const size=Math.min(video.videoWidth,video.videoHeight,1280)
       const layers=[...document.querySelectorAll('#viewfinder canvas')].map(c=>{
         const {width,height,x,y}=c.getBoundingClientRect()
         return [width,height,x,y,c.width,c.height]
       })
       return {size,layers}
     })
     const {width,height}=page.viewportSize()
     const side=Math.min(width,height)
     for(const layer of view.layers){
       assert.deepEqual(layer.slice(0,4),[side,side,(width-side)/2,(height-side)/2])
       assert.equal(layer[4],layer[5])
     }
     assert.equal(view.layers[1][4],view.size)
     return view.size
   }
   await page.click('#square')
   const size=await checkSquare()
   await page.screenshot({path:'square-points.png'})
   await page.click('#settings')
   await checkMenu(false)
   await page.screenshot({path:'square.png'})
   const [squarePhoto]=await Promise.all([page.waitForEvent('download'),page.click('#photo')])
   const png=readFileSync(await squarePhoto.path())
   assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[size,size])
   assert.equal(await page.evaluate(()=>window.photoDirection),-1)
   assert.deepEqual(await page.evaluate(()=>window.lenses),['user','environment','user'])
   await page.click('#settings')
   await page.click('#flip')
   await checkLens(true)
   await page.click('#flip')
   await checkLens(false)
   await checkSquare()
   await page.click('#square')
   await page.waitForFunction(()=>!document.querySelector('#photo').disabled)
   assert.ok(await page.evaluate(()=>document.querySelector('#avatar').clientHeight>document.querySelector('#avatar').clientWidth))
   console.log('Square framing, mirrored PNG, toggle and lens switching OK')
   await page.setViewportSize({width:390,height:710})
   await page.evaluate(()=>{window.markEdges=9/16;window.framesSeen=0})
   await page.click('#wide')
   const checkWide=async()=>{
     await page.waitForFunction(()=>window.framesSeen>=4&&document.querySelector('main.wide #photo:enabled'))
     assert.equal(await page.getAttribute('#wide','aria-pressed'),'true')
     assert.equal(await page.getAttribute('#square','aria-pressed'),'false')
     return page.evaluate(()=>{
       const w=9,h=16
       const scale=Math.min(innerWidth/w,innerHeight/h)
       for(const c of document.querySelectorAll('#viewfinder canvas')){
         const rect=c.getBoundingClientRect()
         if(Math.abs(rect.width-w*scale)>1||Math.abs(rect.height-h*scale)>1||
            Math.abs(rect.left*2+rect.width-innerWidth)>1||Math.abs(rect.top*2+rect.height-innerHeight)>1||
            c.width*h!==c.height*w)throw Error('Mismatched wide layer '+c.id)
       }
       const avatar=document.querySelector('#avatar')
       return [avatar.width,avatar.height]
     })
   }
   const wideSize=await checkWide()
   const edgeColors=async data=>{
     const canvas=document.querySelector('#background')
     let ctx=canvas.getContext('2d')
     if(data){
       const img=new Image()
       img.src='data:image/png;base64,'+data
       await img.decode()
       ctx=document.createElement('canvas').getContext('2d')
       ctx.canvas.width=img.width
       ctx.canvas.height=img.height
       ctx.drawImage(img,0,0)
     }
     const {width:w,height:h}=ctx.canvas
     return [[5,60],[w-5,60],[60,5],[60,h-5]].map(([x,y])=>{
       const rgba=ctx.getImageData(x,y,1,1).data
       return ['red','green','blue'].find((_,i)=>rgba[i]>200)
     })
   }
   assert.deepEqual(await page.evaluate(edgeColors),['red','green','blue','blue'])
   await page.waitForSelector('#notice',{state:'hidden'})
   await page.screenshot({path:'wide-points.png'})
   await page.click('#settings')
   await checkMenu(false)
   await page.screenshot({path:'wide.png'})
   const checkWidePhoto=async expected=>{
     const [photo]=await Promise.all([page.waitForEvent('download'),page.click('#photo')])
     const png=readFileSync(await photo.path())
     assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],expected)
     assert.deepEqual(await page.evaluate(edgeColors,png.toString('base64')),['green','red','blue','blue'])
   }
   await checkWidePhoto(wideSize)
   await page.evaluate(()=>window.markEdges=false)
   await page.click('#settings')
   await page.setViewportSize({width:710,height:390})
   await checkWide()
   await page.setViewportSize({width:420,height:665})
   await page.click('#flip')
   await checkLens(true)
   await page.click('#flip')
   await checkLens(false)
   await checkWide()
   await page.evaluate(()=>{window.markEdges=1;window.framesSeen=0})
   await page.click('#square')
   const wideSide=await checkSquare()
   await page.waitForFunction(()=>window.framesSeen>=4)
   assert.equal(await page.getAttribute('#wide','aria-pressed'),'true')
   assert.deepEqual(await page.evaluate(edgeColors),['red','green','blue','blue'])
   await page.waitForSelector('#notice',{state:'hidden'})
   await page.screenshot({path:'wide-square.png'})
   await checkWidePhoto([wideSide,wideSide])
   await page.evaluate(()=>window.markEdges=false)
   await page.click('#square')
   assert.deepEqual(await checkWide(),wideSize)
   assert.deepEqual(await page.evaluate(()=>window.zoomChanges),[.5,.5])
   await page.click('#square')
   await page.click('#wide')
   await checkSquare()
   assert.equal(await page.getAttribute('#wide','aria-pressed'),'false')
   await page.click('#wide')
   await checkSquare()
   assert.equal(await page.getAttribute('#wide','aria-pressed'),'true')
   await page.click('#wide')
   await page.click('#square')
   assert.deepEqual(await page.evaluate(()=>window.zoomChanges),[.5,.5,1,.5,1])
   assert.equal(await page.locator('main.square,main.wide').count(),0)
   console.log('Wide 9:16 and 1:1, mirrored PNG, rotation, lens and independent toggles OK',wideSize,wideSide)
   await page.evaluate(()=>window.missingRear=true)
   await page.click('#flip')
   await page.waitForSelector('#notice:visible')
   await checkLens(false)
   await page.evaluate(()=>window.missingRear=false)
   console.log('Front, rear, independent arm and hand toggles, overlay, photo orientation and lens recovery OK')
   await page.setViewportSize({width:390,height:700})
   await page.evaluate(()=>{window.cropSample=true;window.framesSeen=0})
   await page.waitForFunction(()=>window.framesSeen>=7)
   await waitForBothHands()
   console.log('Close-up',await page.evaluate(()=>window.detected))
   const projection=await page.evaluate(async()=>{
     const {createRig}=await import('./rig.mjs')
     const {bones,update,projectPoint}=await createRig(document.createElement('canvas'))
     const r=window.sample,pose=r.poseLandmarks[0]
     const hands={sides:['L','R'],landmarks:[r.rightHandLandmarks[0],r.leftHandLandmarks[0]],
       worldLandmarks:[r.rightHandWorldLandmarks[0],r.leftHandWorldLandmarks[0]]}
     const ratio=638/1000
     const world=r.poseWorldLandmarks[0]
     update(r,pose,hands,ratio,1,0,world)
     const errors={}
     function compare(joint,p){
       const v=bones[joint].getWorldPosition(bones.Head.position.clone())
       const measured=[(p.x-.5)*ratio*innerHeight,(.5-p.y)*innerHeight]
       const screen=projectPoint(v,joint.startsWith('upper_arm.')?0:1)
       const modeled=[(screen.x-.5)*innerWidth,(.5-screen.y)*innerHeight]
       errors[joint]=Math.round(Math.hypot(modeled[0]-measured[0],modeled[1]-measured[1]))
     }
     for(const [i,side] of hands.sides.entries()){
       compare('upper_arm.'+side,pose[12-i])
       compare('forearm.'+side,pose[14-i])
       compare('hand.'+side,hands.landmarks[i][0])
       compare('f_middle.03.'+side,hands.landmarks[i][11])
     }
     if(!update({},pose,hands,ratio,1,80,world))throw Error('Lost body when face is occluded')
     if(update({},[],{},ratio,1,160,[]))throw Error('Stale pose after tracking loss')
     return errors
   })
   console.log('Joint projection errors in CSS px',projection)
   for(const [joint,error] of Object.entries(projection)){
     assert.ok(error<=(joint.startsWith('hand.')?12:26),joint+' error '+error)
   }
   await page.screenshot({path:'holistic-crop-points.png'})
   const download=page.waitForEvent('download')
   await page.click('#photo')
   assert.match((await download).suggestedFilename(),/^Canine-\d+\.png$/)
   assert.equal(await page.evaluate(()=>window.photoDirection),-1)
   await page.click('#points')
   assert.ok(await page.isHidden('#landmarks'))
   await page.screenshot({path:'holistic-crop.png'})
   await page.click('#mode')
   await page.waitForFunction(()=>document.querySelector('#background').getContext('2d').getImageData(0,0,1,1).data[3]===0)
   await page.click('#flip')
   await page.waitForFunction(()=>!document.querySelector('#flip').disabled&&document.querySelector('main').classList.contains('rear'))
   assert.equal(await page.innerText('#mode'),'切换到实景')
   await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
   assert.ok(await page.isHidden('#points'))
   assert.ok(await page.isHidden('#flip'))
   assert.ok(await page.evaluate(()=>document.querySelector('video').srcObject===null))
   assert.ok(await page.isVisible('#version'))
   await page.evaluate(()=>{window.squareSource=true})
   await page.click('#start')
   await page.waitForFunction(()=>!document.querySelector('#photo').disabled&&document.querySelector('#status').textContent.includes('双手'))
   await checkMenu(false)
   await page.click('#settings')
   assert.equal(await page.getAttribute('#points','aria-pressed'),'false')
   assert.equal(await page.innerText('#flip'),'切到后置')
   await page.click('#mode')
   await page.click('#points')
   await page.click('#square')
   assert.equal(await checkSquare(),1000)
   await page.waitForFunction(()=>document.querySelector('#background').getContext('2d').getImageData(0,0,1,1).data[3]===255)
   const edges=await page.evaluate(()=>{
     const canvas=document.querySelector('#background')
     const ctx=canvas.getContext('2d')
     const mid=canvas.width/2,end=canvas.width-3
     return [[mid,3],[mid,end],[3,mid],[end,mid]].map(([x,y])=>[...ctx.getImageData(x,y,1,1).data])
   })
   assert.ok(edges.every(([r,g,b])=>g>200&&r<40&&b<40),JSON.stringify(edges))
   await page.screenshot({path:'square-native.png'})
   await page.click('#square')
   await page.evaluate(()=>window.delayCamera=true)
   await page.click('#flip')
   await page.waitForFunction(()=>!!window.finishOpen)
   await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
   await page.evaluate(()=>window.finishOpen())
   await page.waitForFunction(()=>window.cameras.every(s=>!s.active))
   assert.ok(await page.isHidden('#flip'))
   console.log('Holistic camera, overlay, photo, studio, stop and restart OK')
 }else if(process.argv.includes('live')){
   await page.click('#start',{timeout:10000})
   await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('请对准面部'))
   assert.ok(await page.isDisabled('#photo'))
   await page.screenshot({path:new URL('live.png',import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/,'')})
   await page.evaluate(()=>window.dispatchEvent(new Event('pagehide')))
   if(await page.evaluate(()=>document.querySelector('video').srcObject!==null))throw Error('camera not stopped')
 }
 assert.deepEqual(errors,[])
}finally{await browser.close();server?.close()}
