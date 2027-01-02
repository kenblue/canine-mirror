// node check-ground.mjs [--screenshots]. Synthetic poses, loopback only.
// The bottom of the rendered paw, including skin and pads, is what matters.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {chromium} from 'playwright-core'

const baseline=execFileSync('git',['show','0cf14a8:rig.mjs'],{encoding:'utf8'})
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
      'div{position:relative}canvas{display:block;transform:scaleX(-1)}canvas+canvas{position:absolute;inset:0}span{position:absolute;top:8px;left:12px}</style>'})
    if(url===origin+'baseline.mjs')return route.fulfill({contentType:'text/javascript',body:baseline})
    return route.continue()
  })
  await page.goto(origin)
  await page.evaluate(async()=>{
    const {Vector3}=await import('./node_modules/three/build/three.module.js')
    const w=405,h=720,ratio=w/h,rigs=[]
    const image=document.createElement('canvas')
    image.width=w;image.height=h
    const ctx=image.getContext('2d',{willReadFrequently:true})
    const joints=['shin.L','shin.R','foot.L','foot.R','toe.L','toe.R']
    for(const [label,file] of [['V18.12','baseline'],['Current','rig']]){
      const wrap=document.createElement('div'),title=document.createElement('span')
      const canvas=document.createElement('canvas'),marks=document.createElement('canvas')
      canvas.width=marks.width=w;canvas.height=marks.height=h
      title.textContent=label
      wrap.append(canvas,marks,title)
      document.body.append(wrap)
      const {createRig}=await import('./'+file+'.mjs')
      const rig=await createRig(canvas)
      rigs.push({canvas,pen:marks.getContext('2d'),rig,lengths:joints.map(n=>rig.bones[n].position.length())})
    }
    let time=0
    window.sample=({extra=0,raised=false,confidence=1,outlier=false,seated=false,shoes=0,frames=14,continuous=false})=>{
      const pose=Array.from({length:33},()=>({visibility:0})),world=[],face=[]
      const point=(x,y,z=0)=>({x,y,z,visibility:1})
      if(seated){
        // Same steep viewing direction and asymmetric feet as check-perspective.
        for(const [i,x,y,X,Y,Z] of [
          [11,181,493,.15,.35,-.24],[12,342,499,-.15,.36,-.24],
          [23,205,642,.11,0,0],[24,317,647,-.11,0,0],
          [25,109,572,.22,.06,.29],[26,420,594,-.22,-.04,.27],
          [27,145,870,.2,-.34,.34],[28,403,896,-.14,-.42,.31],
          [29,175,913,.21,-.39,.34],[30,377,933,-.14,-.46,.31],
          [31,103,989,.23,-.47,.43],[32,462,1008,-.18,-.52,.42]
        ]){
          pose[i]=point(1-x/589,(y-92)/1047,-Z)
          world[i]={x:X,y:-Y,z:-Z}
        }
        for(const [i,x,y,z] of [[33,282,390,.01],[263,250,387,.01],[234,301,403,.05],
          [454,231,399,.05],[10,268,363,.01],[152,265,445,-.01],[1,267,406,-.03]]){
          face[i]=point(1-x/589,(y-92)/1047,z)
        }
      }else{
        const scale=.425
        const p=(x,y,z=0)=>point(.5+x*scale/ratio,.155+y*scale,z*scale/ratio)
        for(const [i,x,y] of [[33,-.044,0],[263,.044,0],[234,-.08,0],[454,.08,0],[10,0,-.09],[152,0,.13]])face[i]=p(x,y)
        for(const side of [0,1]){
          const sign=side?-1:1,lift=raised&&side===0
          const add=(i,x,y,z=0)=>{
            world[i+side]={x:x*sign,y:y-.715,z}
            pose[i+side]=p(x*sign,y,z)
          }
          add(11,.167,.242)
          add(23,.115,.715)
          add(25,.124,lift ? .85 : 1.11+extra*.5,lift?-.37:0)
          const ankle=lift?1.27:1.56+extra
          const z=lift?-.29:0
          add(27,.127,ankle,z)
          add(29,.127,ankle+.063,z+.045)
          add(31,.143,ankle+.102,z-.14)
          for(const i of [29+side,31+side]){
            pose[i].visibility=confidence
            if(outlier)pose[i].y=.985
          }
        }
      }
      const result={faceLandmarks:[face],poseLandmarks:[pose],poseWorldLandmarks:[world]}
      const mask=shoes?{width:w,height:h,pixels:new Float32Array(w*h)}:null
      if(mask)for(const j of [0,1]){
        const x=Math.round(w*pose[27+j].x)
        const end=Math.round(h*pose[31+j].y+shoes)
        for(let y=Math.floor(h*pose[27+j].y)-10;y<end;y++){
          mask.pixels.fill(1,y*w+x-18,y*w+x+18)
        }
        // A disconnected mark below the shoe should not attract the paw.
        mask.pixels.fill(1,(end+5)*w+x-12,(end+5)*w+x+12)
      }
      return rigs.map(({canvas,pen,rig,lengths})=>{
        if(!continuous)rig.clear()
        const {bones}=rig,root=bones.Hips.parent
        const pos=name=>bones[name].getWorldPosition(new Vector3())
        for(let i=0;i<frames;i++){
          time+=40
          if(!rig.update(result,pose,{sides:[],landmarks:[]},ratio,1,time,world,false,false,null,{wide:true,zoom:1},mask))throw Error('Pose lost')
          const {x,y,z}=root.scale
          if(x!==y||y!==z||!(x>0))throw Error('Non-uniform scale')
          for(const [j,n] of joints.entries()){
            const length=pos(n).distanceTo(pos(bones[n].parent.name))/x
            if(!Number.isFinite(length)||Math.abs(length-lengths[j])>1e-6)throw Error('Bone length changed '+n)
          }
        }
        const gap=(a,b,u,v)=>{
          const p=rig.projectPoint(pos(a).lerp(pos(b),.5),0)
          return Math.hypot((p.x-(u.x+v.x)/2)*w,(p.y-(u.y+v.y)/2)*h)
        }
        ctx.clearRect(0,0,w,h)
        ctx.drawImage(canvas,0,0,w,h)
        const pixels=ctx.getImageData(0,0,w,h).data
        pen.clearRect(0,0,w,h)
        const feet=[0,1].map(i=>{
          const [ankle,heel,toe]=[27,29,31].map(k=>pose[k+i])
          const target=Math.max(heel.y,toe.y)*h+shoes
          const x=Math.round((ankle.x+toe.x)*w/2)
          const radius=Math.min(37,Math.floor(Math.abs(x-w/2))-2)
          // Scan each paw separately. Ignore isolated anti-aliased pixels.
          let bottom=0
          for(let y=h-1;y>h*.5;y--){
            let count=0
            for(let j=x-radius;j<=x+radius;j++)if(pixels[4*(y*w+j)+3]>=128)count++
            if(count>=3){bottom=y+1;break}
          }
          if(!bottom||bottom===h)throw Error('Missing or clipped foot '+i)
          pen.fillStyle='#32e4ff';pen.fillRect(x-radius,bottom,2*radius,2)
          pen.fillStyle='#ddff70';pen.fillRect(x-radius,target,2*radius,2)
          return {bottom,error:target-bottom}
        })
        return {feet,contacts:rig.contacts?.length,eyes:gap('LeftEye','RightEye',face[33],face[263]),
          shoulders:gap('upper_arm.L','upper_arm.R',pose[11],pose[12])}
      })
    }
  })
  const cases={standing:{},longer:{extra:.18},shoes:{shoes:24},lift:{raised:true,shoes:8},seated:{seated:true},
    missing:{confidence:0},unreliable:{confidence:.08,outlier:true}}
  const values={}
  for(const [name,params] of Object.entries(cases)){
    const [before,now]=await page.evaluate(input=>window.sample(input),params)
    values[name]={before,now}
    if(process.argv.includes('--screenshots'))await page.screenshot({path:'ground-'+name+'.png'})
  }
  console.table(Object.fromEntries(Object.entries(values).map(([key,{before,now}])=>[key,{
    oldR:Math.round(before.feet[0].error),oldL:Math.round(before.feet[1].error),
    gapR:Math.round(now.feet[0].error),gapL:Math.round(now.feet[1].error),
    eyes:Math.round(now.eyes),shoulders:Math.round(now.shoulders)
  }])))
  assert.deepEqual(errors,[])
  const worst=r=>Math.max(...r.feet.map(f=>Math.abs(f.error)))
  for(const key of ['standing','longer','lift','seated']){
    const {now}=values[key]
    assert.ok(now.eyes<18&&now.shoulders<18,key+' body shifted')
  }
  assert.ok(worst(values.standing.now)<12,'Normal stance')
  assert.ok(worst(values.longer.now)<12&&worst(values.longer.now)<worst(values.longer.before)*.6,'Longer legs still floating')
  assert.ok(worst(values.shoes.now)<4&&values.shoes.now.contacts===2,'Mask edge below the toe landmark')
  assert.equal(values.lift.now.contacts,1,'Raised paw should not cast a contact shadow')
  assert.ok(worst(values.seated.now)<20,'Low camera seated pose')
  const [raised,support]=values.lift.now.feet
  assert.ok(support.bottom-raised.bottom>55&&Math.abs(support.error)<13,'Lifted foot pulled down or support lost')
  for(const [i,f] of values.unreliable.now.feet.entries()){
    assert.ok(Math.abs(f.bottom-values.missing.now.feet[i].bottom)<3,'Unreliable heel/toe moved foot')
  }
  const dropout=await page.evaluate(()=>{
    const bottom=p=>window.sample({frames:1,...p})[1].feet[0].bottom
    const first=bottom({shoes:24})
    const path=Array.from({length:12},()=>bottom({confidence:0,continuous:true}))
    return {first,path}
  })
  console.log('Loss of foot landmarks',dropout)
  assert.ok(Math.abs(dropout.first-dropout.path[0])<5,'Single dropped frame moved the avatar')
  assert.ok(Math.abs(dropout.path.at(-1)-values.missing.now.feet[0].bottom)<5,'Correction did not release')
}finally{await browser.close();server.close()}
