import {chromium} from 'playwright-core'
process.env.MIRROR_PORT='8444'
await import('./server.mjs')
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',args:['--use-angle=swiftshader','--enable-unsafe-swiftshader','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']})
try{
 const page=await browser.newPage({viewport:{width:390,height:844},ignoreHTTPSErrors:true})
 page.on('pageerror',console.error)
 page.on('console',x=>console.log(x.text().slice(0,300)))
 await page.goto('https://127.0.0.1:8444/')
 await page.waitForTimeout(2200)
 await page.screenshot({path:new URL('preview.png',import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/,'')})
 await page.evaluate(async()=>{
   const {createRig}=await import('./rig.mjs')
   const canvas=document.createElement('canvas')
   document.querySelector('#avatar').replaceWith(canvas)
   const rig=await createRig(canvas)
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
 await page.setViewportSize({width:390,height:844})
 await page.reload()
 await page.waitForSelector('#start:enabled')
 if(process.argv.includes('live')){
   await page.click('#start',{timeout:10000})
   await page.waitForTimeout(8000)
   console.log(await page.locator('#status').innerText())
   await page.screenshot({path:new URL('live.png',import.meta.url).pathname.replace(/^\/(?=[A-Z]:)/,'')})
   await page.click('#stop',{timeout:2000})
   if(await page.evaluate(()=>document.querySelector('video').srcObject!==null))throw Error('camera not stopped')
 }
}finally{await browser.close();process.exit()}
