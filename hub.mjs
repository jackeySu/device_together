import {announce} from './membership.mjs'
import {access} from './access.mjs'
import {monitor} from './lan.mjs'
import https from 'node:https'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import {execFileSync} from 'node:child_process'
import {randomBytes,randomUUID,X509Certificate} from 'node:crypto'
import {pipeline} from 'node:stream/promises'
import {status,queue,history} from './agent.mjs'

process.umask(0o077)
if(process.env.DT_HOST_PID){
  const parent=Number(process.env.DT_HOST_PID)
  setInterval(()=>{if(process.ppid!==parent)process.exit(0)},1500).unref()
}
const data=path.resolve(process.env.DT_HOME||path.join(os.homedir(),'DeviceTogether'))
const priv=path.join(data,'Private'), root=path.join(data,'Shared')
for(const d of [priv,root])fs.mkdirSync(d,{recursive:true,mode:0o700})
const actualRoot=path.join(fs.realpathSync(data),'Shared')
if(fs.realpathSync(root)!==actualRoot)throw Error('Share cannot be a symlink')
const secret=()=>randomBytes(24).toString('base64url')
const file=n=>path.join(priv,n)
const env=process.env
const ip=env.DT_IP||'127.0.0.1',port=Number(env.DT_PORT||8443)
if(!/^(127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(ip))throw Error('Use a private LAN IPv4 address')
const key=file('key.pem'),cert=file('cert.pem'),pass=file('access.txt')
if(!fs.existsSync(cert)){
  fs.writeFileSync(file('openssl.cnf'),'[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=Device Together\n[ext]\nsubjectAltName=DNS:localhost,IP:127.0.0.1,IP:'+ip+'\nbasicConstraints=critical,CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n')
  execFileSync('openssl',['req','-new','-x509','-newkey','rsa:2048','-nodes','-days','365','-config',file('openssl.cnf'),'-keyout',key,'-out',cert],{stdio:'ignore'})
}
const ca=fs.readFileSync(cert,'utf8'),x509=new X509Certificate(ca)
if(!x509.checkIP(ip))throw Error('IP changed. See README for certificate rotation.')
if(!fs.existsSync(pass))fs.writeFileSync(pass,secret()+'\n')
const password=fs.readFileSync(pass,'utf8').trim()
if(password.length<16)throw Error('Invalid key')
const url='https://'+ip+':'+port
const pairs=()=>fs.readdirSync(priv).filter(x=>x.endsWith('.pair.json')).map(n=>JSON.parse(fs.readFileSync(file(n))))
if(process.argv[2]==='pair'){
  const name=process.argv[3]
  if(!name||!/^[-\p{L}\d_ ]{1,36}$/u.test(name))throw Error('Provide a device name')
  const id=randomUUID(), token=secret()
  const dir=file(name+'-'+id.slice(0,6))
  fs.mkdirSync(dir)
  fs.writeFileSync(file(id+'.pair.json'),JSON.stringify({id,name,key:token}))
  fs.writeFileSync(path.join(dir,'device.json'),JSON.stringify({url,ca,key:token}))
  fs.copyFileSync(new URL('./agent.mjs',import.meta.url),path.join(dir,'agent.mjs'))
  console.log('仅复制此目录到受信设备：',dir)
  process.exit()
}
const lan=monitor(file('lan.json'),ip)
const devices=new Map()
function disconnect(id){
  const d=devices.get(id)
  d?.wait?.finish('设备已撤销')
  if(d?.reads)for(const query of d.reads.values())query.finish({error:'设备已撤销'})
  devices.delete(id)
}
const authorize=access({file,password,url,json,check,disconnect})
const members=authorize.members
const packages=new Map([['mac','DeviceTogether-Mac.zip'],['windows','DeviceTogether-Windows-x64.exe']])
const live=d=>d && Date.now()-d.at<16000
function update(id,name,info){
  const d=devices.get(id)||{id,name}
  Object.assign(d,{at:Date.now(),settings:info.settings===true,history:!!info.history,state:info.state,os:info.os,threads:info.threads,projects:info.projects})
  devices.set(id,d)
  return d
}
async function refresh(){
  try{update('local',env.DT_NAME||'主机',await status())}finally{setTimeout(refresh,5000)}
}
refresh()
function check(ok,msg='无效请求',code=400){if(!ok)throw Object.assign(Error(msg),{http:code})}
function part(n){
  check(typeof n==='string' && n.length && Buffer.byteLength(n)<240 && !/^[. ]|[. ]$|[\\/:*?"<>|\x00-\x1f\x7f]/.test(n) && !/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n),'文件名不可用')
  return n
}
function locate(rel,folder=true){
  check(fs.realpathSync(root)===actualRoot,"共享目录已变化")
  let dest=root
  const pieces=rel?rel.split('/'):[]
  for(const item of pieces){
    dest=path.join(dest,part(item))
    check(!fs.lstatSync(dest).isSymbolicLink(),'不支持链接')
  }
  const stat=fs.lstatSync(dest)
  check(folder?stat.isDirectory():stat.isFile()&&stat.nlink===1,'无法访问')
  return dest
}
async function json(req,limit=16000){
  check(req.headers['content-type']==='application/json')
  let n=0,b=[]
  for await(const chunk of req){n+=chunk.length;check(n<=limit);b.push(chunk)}
  try{return JSON.parse(Buffer.concat(b).toString())}catch{check(false)}
}
const assets={'/join':'join.html','/join.js':'join.js','/join.css':'join.css','/access':'access.html','/scan':'access.html','/access.js':'access.js','/access.css':'access.css','/codex':'codex.html','/codex.js':'codex.js','/codex.css':'codex.css','/':'index.html','/app.js':'app.js','/style.css':'style.css'}
const busy=new Set()
const server=https.createServer({cert:ca,key:fs.readFileSync(key)},async(req,res)=>{
  const reply=(o,code=200)=>{res.writeHead(code,{'Content-Type':'application/json'});res.end(JSON.stringify(o))}
  res.setHeader('Cache-Control','no-store')
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Content-Security-Policy',"default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'")
  res.setHeader('Referrer-Policy','no-referrer')
  try{
    const u=new URL(req.url,url),r=u.pathname,q=k=>u.searchParams.get(k)||'',post=req.method==='POST'
    const origin=req.headers.origin
    check(!origin||origin==='https://'+req.headers.host,'跨站请求已拒绝',403)
    if(Object.hasOwn(assets,r)){
      res.setHeader('Content-Type',({'/join':'text/html','/join.js':'text/javascript','/join.css':'text/css','/access':'text/html','/scan':'text/html','/access.js':'text/javascript','/access.css':'text/css','/codex':'text/html','/codex.css':'text/css','/codex.js':'text/javascript','/':'text/html','/style.css':'text/css','/app.js':'text/javascript'})[r]+'; charset=utf-8')
      return res.end(fs.readFileSync(new URL('./web/'+assets[r],import.meta.url)))
    }
    if(!post&&r==='/discover')return reply({app:'Device Together',version:1})
    if(!post&&r==='/installer'){
      const name=packages.get(q('os'))
      check(name,'不支持该系统',404)
      const f=new URL('./dist/'+name,import.meta.url)
      check(fs.existsSync(f),'客户端正在构建',503)
      res.setHeader('Content-Type','application/octet-stream')
      res.setHeader('Content-Disposition','attachment; filename="'+name+'"')
      res.setHeader('Content-Length',fs.statSync(f).size)
      return await pipeline(fs.createReadStream(f),res)
    }
    if(post && r==='/pulse'){
      const native=members.identify(req)
      const p=native||pairs().find(p=>req.headers.authorization==='Bearer '+p.key)
      check(p,'未配对',403)
      const info=await json(req,6000000)
      check(!native||members.identify(req),'授权已撤销',403)
      check(Array.isArray(info.threads)&&info.threads.length<=300)
      const d=update(p.id,p.name,info)
      if(d.wait && info.receipt?.id===d.wait.id)d.wait.finish(info.receipt.result)
      if(info.answer)d.reads?.get(info.answer.rid)?.finish(info.answer.data)
      const pending=d.reads&&[...d.reads.values()].find(x=>!x.sent)
      if(pending)pending.sent=true
      const job=d.job
      d.job=null
      return reply({job,read:pending?.params})
    }
    if(await authorize(req,res,r,reply)!==false)return
    if(!post&&r==='/lan'){
      try{return reply(await lan.list())}catch{return reply({error:'暂时无法读取主机网络缓存'},503)}
    }
    if(post&&r==='/lan/name'){
      const {mac,name}=await json(req)
      check(lan.rename(mac,name),'备注无效或记录已过期')
      return reply({})
    }
    if(!post&&r==='/state'){
      for(const p of [...pairs(),...members.peers()])if(!devices.has(p.id))devices.set(p.id,{id:p.id,name:p.name,at:0})
      const disk=fs.statfsSync(root)
      return reply({owner:req.owner,pending:req.owner?members.waiting():0,files:req.files,free:req.files?disk.bavail*disk.bsize:0,devices:[...devices.values()].map(d=>({id:d.id,name:d.name,history:d.history,at:d.at,os:d.os,online:!!live(d),state:live(d)?d.state:'离线',threads:live(d)?d.threads:[],projects:live(d)?d.projects:[]}))})
    }
    if(post&&r==='/history'){
      const {id,thread,before=null,version=''}=await json(req)
      const d=devices.get(id)
      check(live(d)&&d.threads.some(t=>t.id===thread),'设备或会话不可用',404)
      check(d.history,'请更新目标设备的 agent.mjs',409)
      check((before===null||Number.isSafeInteger(before)&&before>=0)&&typeof version==='string'&&version.length<=64)
      const params={rid:randomUUID(),thread,before,version}
      if(id==='local')return reply(history(params))
      d.reads??=new Map()
      check(d.reads.size<8,'设备繁忙，稍后重试',429)
      const data=await new Promise(resolve=>{
        const finish=value=>{clearTimeout(timer);d.reads.delete(params.rid);resolve(value)}
        const timer=setTimeout(()=>finish({error:'设备未回应'}),15000)
        d.reads.set(params.rid,{params,finish})
        res.once('close',()=>{if(d.reads.has(params.rid))finish(null)})
      })
      if(!res.destroyed)return reply(data)
      return
    }
    if(post&&(r==='/send'||r==='/settings')){
      const {id,text,thread,model,effort}=await json(req)
      const change=r==='/settings'
      const d=devices.get(id)
      check(live(d)&&(change||d.state==='已打开')&&d.threads.some(x=>!x.archived&&x.id===thread),'设备或会话不可用')
      if(change){
        check(d.settings,'请先更新目标设备的 agent.mjs')
        check([model,effort].every(v=>typeof v==='string'&&v.length>0&&v.length<=120))
      }else check(typeof text==='string'&&text.trim()&&text.length<=2000&&!text.includes('\0'))
      check(!d.wait&&!d.sending,'设备正在处理另一个请求，请稍后再试')
      const job={thread,id:randomUUID(),...(change?{kind:'settings',model,effort}:{text})}
      if(id==='local'){
        d.sending=true
        try{return reply({result:await queue(job)})}finally{d.sending=false}
      }
      const result=await new Promise(resolve=>{
        const timer=setTimeout(()=>d.wait.finish(d.job?'未送达':'回执超时，请检查原会话'),25000)
        d.wait={id:job.id,finish(v){clearTimeout(timer);d.wait=d.job=null;resolve(v)}}
        d.job=job
      })
      return reply({result})
    }
    check(req.files,'网页文件访问需由主机单独授权',403)
    if(!post&&r==='/download'){
      const f=locate(q('path'),false)
      res.setHeader('Content-Type','application/octet-stream')
      res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+encodeURIComponent(path.basename(f)).replaceAll("'","%27"))
      res.setHeader('Content-Length',fs.statSync(f).size)
      return await pipeline(fs.createReadStream(f,{flags:fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW}),res)
    }
    const dir=locate(q('path'))
    if(!post&&r==='/list'){
      const files=[]
      for(const name of fs.readdirSync(dir)){
        try{
          const s=fs.lstatSync(path.join(dir,part(name)))
          if(s.isDirectory()||s.isFile()&&s.nlink===1)files.push({name,folder:s.isDirectory(),size:s.size,time:s.mtimeMs})
        }catch{}
      }
      return reply(files.sort((a,b)=>b.folder-a.folder||b.time-a.time))
    }
    if(post&&r==='/mkdir'){fs.mkdirSync(path.join(dir,part(q('name'))));return reply({})}
    if(post&&r==='/upload'){
      const name=part(q('name')),dest=path.join(dir,name),temp=path.join(dir,'.upload-'+randomUUID())
      check(!fs.existsSync(dest),'已存在同名文件',409)
      const length=Number(req.headers['content-length']),disk=fs.statfsSync(root)
      check(Number.isSafeInteger(length)&&length>=0&&length<=4294967296,'单个文件最大 4 GiB')
      check(disk.bavail*disk.bsize-[...busy].reduce((a,x)=>a+x.length,0)-length>2147483648,'可用磁盘空间不足')
      const record={length};busy.add(record)
      try{
        await pipeline(req,fs.createWriteStream(temp,{flags:'wx'}))
        check(fs.statSync(temp).size===length&&locate(q('path'))===dir,'上传未完成')
        fs.linkSync(temp,dest)
      }finally{busy.delete(record);fs.rmSync(temp,{force:true})}
      return reply({})
    }
    check(false,'未找到',404)
  }catch(e){
    if(!res.headersSent&&!res.destroyed)reply({error:e.http?e.message:e.code==='EEXIST'?'已存在同名项目':'操作失败，请刷新后重试'},e.http||400)
  }
})
server.requestTimeout=1800000
server.listen(port,ip,()=>{announce(ip,port);console.log(url,'\n共享目录',root,'\n访问码文件',pass,'\n证书 SHA256',x509.fingerprint256)})
