import https from 'node:https'
import {createReadStream,existsSync} from 'node:fs'
import {networkInterfaces} from 'node:os'
import selfsigned from 'selfsigned'
import {randomBytes} from 'node:crypto'
const lan=process.argv.includes('--lan')
const host=lan?process.argv[process.argv.indexOf('--lan')+1]:'127.0.0.1'
const key=lan?randomBytes(18).toString('hex')+'/':''
const port=Number(process.env.MIRROR_PORT||8443)

const ip = Object.values(networkInterfaces()).flat().filter(a=>a.family==='IPv4'&&!a.internal&&/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)).map(a=>a.address)
const cert = selfsigned.generate([{name:'commonName',value:'Canine Mirror'}],{
  keySize:2048,days:30,algorithm:'sha256',extensions:[{name:'subjectAltName',altNames:[
    {type:2,value:'localhost'},...['127.0.0.1',...ip].map(ip=>({type:7,ip}))
  ]}]
})
const types={html:'text/html; charset=utf-8',css:'text/css',mjs:'text/javascript',js:'text/javascript',wasm:'application/wasm',jpg:'image/jpeg'}
import {siteFiles} from './site-files.mjs'
const files = new Set(siteFiles)
if(lan&&!ip.includes(host))throw Error('请指定本机的局域网 IPv4 地址')
export const server=https.createServer({key:cert.private,cert:cert.cert},(req,res)=>{
  const url=req.url.split('?')[0].slice(1)
  if(!url.startsWith(key))return res.writeHead(404).end()
  const path=url.slice(key.length)||'index.html'
  // Private data is outside the build manifest. Only the same-origin app on
  // loopback or the current unguessable LAN link can request a reference.
  if(path==='owner-profile'){
    const file=new URL('.private/owner-v1.json',import.meta.url)
    if(req.method!=='GET'||req.headers['x-canine-mirror']!=='owner'||
      (req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')||
      !existsSync(file))return res.writeHead(404).end()
    res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'private, no-store',
      'Cross-Origin-Resource-Policy':'same-origin','X-Content-Type-Options':'nosniff'})
    return createReadStream(file).pipe(res)
  }
  if(!files.has(path)||!existsSync(new URL(path,import.meta.url)))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':types[path.split('.').pop()]||'application/octet-stream','Cache-Control':'no-cache'})
  createReadStream(new URL(path,import.meta.url)).pipe(res)
}).listen(port,host,()=>console.log('https://'+host+':'+server.address().port+'/'+key))

