// Explicit local preparation only. No personal data is part of the site build.
import {chromium} from 'playwright-core'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {once} from 'node:events'
const files=process.argv.slice(2)
if(!files.length||files.length>5)throw Error('请提供同一个人的 1–5 张单人照片')
process.env.MIRROR_PORT='0'
const {server}=await import('./server.mjs')
if(!server.listening)await once(server,'listening')
server.unref()
const origin='https://127.0.0.1:'+server.address().port+'/'
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',
  args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
try{
  const page=await browser.newPage({ignoreHTTPSErrors:true})
  await page.route('**/*',route=>{
    const url=route.request().url()
    if(url===origin)return route.fulfill({contentType:'text/html',body:'<body></body>'})
    if(url.startsWith(origin)&&route.request().method()==='GET')return route.continue()
    return route.abort()
  })
  await page.goto(origin)
  const samples=[]
  for(const file of files){
    const vector=await page.evaluate(async data=>{
      const {loadIdentity}=await import('./identity.mjs')
      const img=new Image()
      img.src='data:image/jpeg;base64,'+data
      await img.decode()
      const frame=document.createElement('canvas'),scale=Math.min(1,640/Math.max(img.width,img.height))
      frame.width=Math.round(img.width*scale)
      frame.height=Math.round(img.height*scale)
      frame.getContext('2d').drawImage(img,0,0,frame.width,frame.height)
      return (await loadIdentity()).enroll(frame)
    },readFileSync(file).toString('base64'))
    if(!vector)throw Error('第 '+(samples.length+1)+' 张照片中没有唯一清晰的人脸，未更新本机设置')
    samples.push(vector)
  }
  const dir=new URL('.private/',import.meta.url)
  mkdirSync(dir,{recursive:true})
  writeFileSync(new URL('.gitignore',dir),'*\n')
  writeFileSync(new URL('owner-v1.json',dir),JSON.stringify({version:1,samples}),{mode:0o600})
  console.log('已生成 '+samples.length+' 份本机参考特征，未复制原图。')
}finally{
  await browser.close()
  server.close()
}
