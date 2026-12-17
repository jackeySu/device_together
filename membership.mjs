import {randomBytes,randomUUID,randomInt,createHash} from 'node:crypto'
import dgram from 'node:dgram'
import os from 'node:os'
import {isIPv4} from 'node:net'
const digest=s=>createHash('sha256').update(s).digest('hex')
export function announce(ip,port){
 if(ip==='127.0.0.1')return
 const network=Object.values(os.networkInterfaces()).flat().find(i=>i.address===ip)
 if(!network)return
 const number=s=>s.split('.').reduce((sum,n)=>sum*256+Number(n),0)
 const sock=dgram.createSocket('udp4')
 sock.on('error',()=>{console.warn('自动发现不可用，将使用安装包内的主机地址')})
 sock.on('message',(message,peer)=>{
   if(message.toString()!=='device-together/discover/1'||!isIPv4(peer.address))return
   if(((number(peer.address)^number(ip))&number(network.netmask))!==0)return
   sock.send('DT1 '+ip+':'+port,peer.port,peer.address)
 })
 sock.bind(48443,'0.0.0.0')
}
export function membership(db,{json,check,disconnect}){
 db.exec(`CREATE TABLE IF NOT EXISTS computers(id TEXT PRIMARY KEY, name TEXT, os TEXT, hash TEXT UNIQUE, created INTEGER, files INTEGER DEFAULT 0);
 CREATE TABLE IF NOT EXISTS grants(login TEXT PRIMARY KEY, computer TEXT, files INTEGER DEFAULT 0);`)
 const pending=new Map(), links=new Map(), counters=new Map()
 const find=hash=>db.prepare('SELECT id,name,files FROM computers WHERE hash=?').get(hash)
 const byId=id=>db.prepare('SELECT id,name,files FROM computers WHERE id=?').get(id)
 const peers=()=>db.prepare('SELECT id,name,os,created,files FROM computers').all()
 function identify(req){
   const token=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
   return token&&find(digest(token))
 }
 function cleanup(){
   const now=Date.now()
   for(const entries of [pending,links,counters])for(const [key,v] of entries)if(v.until<=now)entries.delete(key)
   db.exec('DELETE FROM grants WHERE login NOT IN (SELECT id FROM logins)')
 }
 setInterval(cleanup,30000).unref()
 function entry(member){
   const proof=randomBytes(32).toString('hex')
   links.set(digest(proof),{member:member.id,until:Date.now()+60000})
   return {ticket:proof}
 }
 async function publicRoute(req,route,reply,issue){
   if(!['/join/request','/join/poll','/join/open','/join/exchange','/join/leave'].includes(route))return false
   check(req.method==='POST'&&req.headers['x-dt']==='1','请求无效',403)
   const body=await json(req,2048)
   if(route==='/join/exchange'){
     check(typeof body.ticket==='string','登录票据无效',403)
     const hash=digest(body.ticket),link=links.get(hash)
     links.delete(hash)
     check(link&&link.until>Date.now()&&byId(link.member),'票据失效，请在客户端重新打开工作台',403)
     return issue(true,link.member)
   }
   const token=req.headers.authorization?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
   check(token,'凭证无效',403)
   const hash=digest(token),addr=req.socket.remoteAddress,member=find(hash)
   if(route==='/join/open'){check(member,'未经授权',403);return reply(entry(member))}
   if(route==='/join/leave'){if(member)remove(member.id);pending.delete(hash);return reply({ok:true})}
   if(route==='/join/poll'){
     if(member)return reply({state:'accepted'})
     const p=pending.get(hash)
     return reply({state:!p||p.until<=Date.now()?'expired':'waiting'})
   }
   cleanup()
   check(!member,'此电脑已经授权',409)
   if(pending.has(hash))return reply({code:pending.get(hash).code})
   check(typeof body.name==='string'&&/^[-.\p{L}\p{N}_ ]{1,64}$/u.test(body.name)&&['macOS','Windows'].includes(body.os),'设备名称或系统无效')
   const limit=counters.get(addr)||{until:Date.now()+60000,count:0}
   counters.set(addr,limit)
   check(++limit.count<=6&&pending.size<32,'申请太频繁，请过一分钟再试',429)
   const code=String(randomInt(100000,1000000))
   pending.set(hash,{id:randomUUID(),name:body.name,os:body.os,ip:addr,code,until:Date.now()+300000})
   return reply({code})
 }
 function remove(id){
   db.prepare('DELETE FROM computers WHERE id=?').run(id)
   db.prepare('DELETE FROM logins WHERE id IN (SELECT login FROM grants WHERE computer=?)').run(id)
   db.prepare('DELETE FROM grants WHERE computer=?').run(id)
   disconnect(id)
 }
 async function adminRoute(req,route,reply,owner){
   if(!route.startsWith('/members/'))return false
   check(owner,'仅限在 主机本机审批',403)
   if(route==='/members/list'&&req.method==='GET'){
     cleanup();return reply({pending:[...pending.values()].map(({code,...item})=>item),peers:peers()})
   }
   check(req.method==='POST','需要确认')
   const {id,code,allow}=await json(req,1024)
   check(owner&&typeof id==='string','无效申请')
   if(route==='/members/approve'||route==='/members/reject'){
     const item=[...pending].find(([,p])=>p.id===id)
     check(item&&item[1].until>Date.now(),'申请已失效',410)
     const [hash,p]=item
     if(route==='/members/approve'){
       check(p.code===code,'校验码不一致')
       db.prepare('INSERT INTO computers(id,name,os,hash,created) VALUES(?,?,?,?,?)').run(p.id,p.name,p.os,hash,Date.now())
     }
     pending.delete(hash)
   }else if(route==='/members/remove'){check(byId(id),'电脑不存在');remove(id)}
   else if(route==='/members/files'){
     check(typeof allow==='boolean','权限无效')
     if(byId(id))db.prepare('UPDATE computers SET files=? WHERE id=?').run(+allow,id)
     else check(db.prepare("UPDATE grants SET files=? WHERE login=? AND computer=''").run(+allow,id).changes,'浏览器已失效')
   }else check(false,'未知操作',404)
   return reply({ok:true})
 }
 return {waiting:()=>[...pending.values()].filter(p=>p.until>Date.now()).length,peers,identify,byId,publicRoute,adminRoute}
}
