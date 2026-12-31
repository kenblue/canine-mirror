// Compare actual rendered silhouettes, including the vertex shader, on
// identical camera landmarks. The reference modules come from local Git.
import {execFileSync} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'

const refs={'v15':'v15-before-3d-reach','v16':'v16-before-framing'}
const modules=Object.fromEntries(Object.entries(refs).map(([name,ref])=>
  [name,execFileSync('git',['show',ref+':rig.mjs'],{encoding:'utf8'})]))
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
  const page=await browser.newPage({ignoreHTTPSErrors:true,viewport:{width:1170,height:844}})
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
  await page.route(origin,route=>route.fulfill({contentType:'text/html',body:
    '<style>body{margin:0;display:flex;background:#433762;color:white;font:16px sans-serif}section{text-align:center}</style><body></body>'}))
  for(const [name,body] of Object.entries(modules)){
    await page.route(origin+name+'.mjs',route=>route.fulfill({body,contentType:'text/javascript'}))
  }
  await page.goto(origin)
  await page.evaluate(async()=>{
    const rigs=[]
    for(const [label,file] of [['V15','v15'],['V16','v16'],['V17.1','rig']]){
      const section=document.createElement('section')
      const canvas=document.createElement('canvas')
      document.body.append(section)
      section.append(label,canvas)
      canvas.style.display='block'
      const {createRig}=await import('./'+file+'.mjs')
      rigs.push({canvas,rig:await createRig(canvas)})
    }
    window.measure=({width,height,size=1,eyeY=.3,offset=0,yaw=0,arms=false,full=false,preview=false})=>{
      const aspect=width/height,ratio=.75,crop=Math.max(1,aspect/ratio)
      const p=(x,y,z=0)=>({x:.5+(offset+x*size)/(ratio*crop),y:.5+(eyeY-.5+y*size)/crop,z:z*size/(ratio*crop),visibility:1})
      const face=Array.from({length:478},()=>p(0,0))
      const pose=Array.from({length:33},()=>({visibility:0}))
      const world=[]
      face[10]=p(0,-.09);face[152]=p(0,.13)
      for(const i of [0,1]){
        const sign=i?-1:1
        face[i?33:263]=p(sign*.045,0)
        face[i?234:454]=p(sign*.08,0)
        const point=(k,x,y,z=0)=>{
          const a=sign*x*Math.cos(yaw),b=sign*x*Math.sin(yaw)+z
          pose[k+i]=p(a,y,b)
          world[k+i]={x:a,y:y-.242,z:b}
        }
        point(11,.167,.242)
        if(arms){point(13,.244,.49,-.06);point(15,.32,.69,-.14)}
        if(full){point(23,.115,.715);point(25,.12,1.11);point(27,.121,1.56)}
      }
      const masks=rigs.map(({canvas,rig})=>{
        canvas.style.width=width+'px';canvas.style.height=height+'px'
        rig.resize()
        if(preview)rig.preview()
        else{
          rig.clear()
          rig.update({faceLandmarks:[face]},pose,{landmarks:[],sides:[]},ratio,crop,0,world,false,arms)
        }
        const image=document.createElement('canvas')
        image.width=width;image.height=height
        const ctx=image.getContext('2d')
        ctx.drawImage(canvas,0,0)
        const data=ctx.getImageData(0,0,width,height).data
        const mask=new Uint8Array(width*height)
        // When tracking arms, compare the head above the moving shoulders.
        const rows=arms?Math.floor((eyeY+.135*size)*height):height
        for(let i=0;i<width*rows;i++)mask[i]=Number(data[i*4+3]>127)
        return mask
      })
      return masks.map(mask=>{
        let area=0,diff=0
        for(let i=0;i<mask.length;i++){area+=mask[i];diff+=mask[i]^masks[0][i]}
        return {area,diff}
      })
    }
  })
  for(const [name,params] of Object.entries({
    welcome:{preview:true,width:393,height:710},
    portrait:{size:1.1,eyeY:.32},
    close:{size:1.58,eyeY:.39,offset:.035},
    square:{width:520,height:520,size:1.18,eyeY:.31,offset:-.08},
    turn:{size:.86,eyeY:.27,yaw:.75,offset:.025},
    standing:{size:.47,eyeY:.14,full:true},
    tracked:{size:1.25,eyeY:.36,arms:true},
    welcomeAfterTracking:{preview:true,width:393,height:710},
    welcomeLandscape:{preview:true,width:710,height:393},
    welcomeTall:{preview:true,width:390,height:844}
  })){
    const settings={width:390,height:820,...params}
    await page.setViewportSize({width:settings.width*3,height:settings.height+24})
    const [old,previous,current]=await page.evaluate(settings=>window.measure(settings),settings)
    console.log(name,'area V15/V16/current',old.area,previous.area,current.area,'changed mask pixels',current.diff)
    if(process.argv.includes('--screenshots'))await page.screenshot({path:'framing-'+name+'.png'})
    assert.ok(old.area>10000&&current.diff<old.area*.005,name+' differs from V15')
  }
  assert.deepEqual(errors,[])
}finally{await browser.close();server.close()}
