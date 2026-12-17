import {membership} from './membership.mjs'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes,randomUUID,randomInt,createHmac} from 'node:crypto'
import qrcode from './vendor/qrcode.mjs'

const day=86400000, lifetime=365*day, windowMs=120000
const nonce=()=>randomBytes(32).toString('base64url')
function browser(req){
  const ua=req.headers['user-agent']||''
  const os=/iPhone/.test(ua)?'iPhone':/iPad/.test(ua)?'iPad':/HarmonyOS|Huawei/i.test(ua)?'华为':/Android/.test(ua)?'Android':/Windows/.test(ua)?'Windows':/Macintosh/.test(ua)?'Mac':/Linux/.test(ua)?'Linux':'未知设备'
  const app=/MicroMessenger/.test(ua)?'微信':/Edg/.test(ua)?'Edge':/Firefox|FxiOS/.test(ua)?'Firefox':/Chrome|CriOS/.test(ua)?'Chrome':/Safari/.test(ua)?'Safari':'浏览器'
  return os+' · '+app
}
function matrix(text){
  const code=qrcode(0,'M')
  code.addData(text);code.make()
  const n=code.getModuleCount()
  return Array.from({length:n},(_,y)=>Array.from({length:n},(_,x)=>code.isDark(y,x)?'1':'0').join(''))
}

export function access({file,password,url,json,check,disconnect=()=>{}}){
  const digest=value=>createHmac('sha256',password).update(value).digest('hex')
  const db=new DatabaseSync(file('browsers.sqlite'))
  db.exec(`CREATE TABLE IF NOT EXISTS logins(
    id TEXT PRIMARY KEY, digest TEXT UNIQUE NOT NULL, label TEXT NOT NULL, ip TEXT NOT NULL,
    created INTEGER NOT NULL, seen INTEGER NOT NULL, expires INTEGER NOT NULL, trusted INTEGER NOT NULL
  ); CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT)`)
  // Changing the access code invalidates all existing browser grants.
  const epoch=digest('DeviceTogether web login v1')
  if(db.prepare("SELECT value FROM meta WHERE key='epoch'").get()?.value!==epoch){
    db.exec('BEGIN IMMEDIATE;DELETE FROM logins')
    db.prepare("INSERT OR REPLACE INTO meta VALUES('epoch',?)").run(epoch)
    db.exec('COMMIT')
  }
  const members=membership(db,{json,check,disconnect})
  const local=new URL(url).hostname
  if(!db.prepare("SELECT value FROM meta WHERE key='owner-v1'").get()){
    db.prepare('DELETE FROM logins WHERE ip<>?').run(local)
    db.prepare("INSERT INTO meta VALUES('owner-v1','1')").run()
  }
  const tickets=new Map(),fails=new Map()
  function revoke(id){
    db.prepare('DELETE FROM logins WHERE id=?').run(id)
    for(const [key,t] of tickets)if(t.owner===id)tickets.delete(key)
  }
  const valid=id=>db.prepare('SELECT 1 FROM logins WHERE id=? AND expires>?').get(id,Date.now())
  function clean(){
    const now=Date.now()
    db.prepare('DELETE FROM logins WHERE expires<=?').run(now)
    for(const [id,t] of tickets)if(t.until<=now||!valid(t.owner))tickets.delete(id)
    for(const [addr,f] of fails)if(now-f.time>=60000)fails.delete(addr)
  }
  clean()
  setInterval(clean,60000).unref()
  async function handle(req,res,route,reply){
    const post=req.method==='POST',addr=req.socket.remoteAddress
    if(post)check(req.headers['x-dt']==='1','需要工作台请求',403)
    const raw=(req.headers.cookie||'').split(/;\s*/).find(s=>s.startsWith('__Host-dt='))?.slice(10)
    const get=()=>raw&&db.prepare('SELECT * FROM logins WHERE digest=? AND expires>?').get(digest(raw),Date.now())
    const cookie=(value,age)=>res.setHeader('Set-Cookie','__Host-dt='+value+'; Secure; HttpOnly; SameSite=Strict; Path=/; Max-Age='+Math.floor(age/1000))
    const onHost=addr===local
    function issue(trusted,computer=null){
      // Preserve any existing owner login when opening a device ticket on the host.
      if(computer&&onHost&&get()&&!db.prepare('SELECT 1 FROM grants WHERE login=?').get(get().id))return reply({ok:true})
      const old=get()
      if(old)revoke(old.id)
      const token=nonce(),now=Date.now(),age=trusted?lifetime:day
      const login=randomUUID()
      db.prepare('INSERT INTO logins VALUES(?,?,?,?,?,?,?,?)').run(login,digest(token),browser(req),addr,now,now,now+age,+trusted)
      if(computer!==null)db.prepare('INSERT INTO grants(login,computer) VALUES(?,?)').run(login,computer)
      cookie(token,age)
      reply({ok:true})
    }
    if(await members.publicRoute(req,route,reply,issue)!==false)return
    if(post&&route==='/login'){
      check(onHost,'仅主机可使用访问码。请下载客户端申请加入，或用主机二维码登录。',403)
      const {key,trust}=await json(req)
      const f=fails.get(addr),now=Date.now()
      check(!f||f.n<8||now-f.time>=60000,'稍后重试',429)
      if(key!==password){
        fails.set(addr,{n:f&&now-f.time<60000?f.n+1:1,time:now})
        check(false,'访问码错误',401)
      }
      fails.delete(addr)
      return issue(trust===true)
    }
    // Only the scanner has the claim secret. The owner must approve its first claim.
    if(post&&['/qr/claim','/qr/redeem'].includes(route)){
      const {id,secret,trust,claim}=await json(req)
      const t=tickets.get(id)
      check(t&&t.until>Date.now()&&valid(t.owner),'二维码已失效，请重新生成',410)
      check(!get(),'当前浏览器已经登录，直接返回工作台即可',409)
      if(route==='/qr/claim'){
        check(!t.claim&&typeof secret==='string'&&t.hash===digest(secret),'二维码已被扫描或无效',409)
        const proof=nonce()
        t.claim=digest(proof);t.code=String(randomInt(100000,1000000))
        t.trust=trust===true;t.label=browser(req);t.ip=addr
        return reply({claim:proof,code:t.code,until:t.until})
      }
      check(typeof claim==='string'&&t.claim===digest(claim),'登录请求无效',403)
      if(!t.approved)return reply({pending:true})
      tickets.delete(id)
      return issue(t.trust,'')
    }
    const me=get()
    check(me,'请登录',401)
    const now=Date.now()
    if(now-me.seen>=60000||me.ip!==addr){
      db.prepare('UPDATE logins SET seen=?,ip=? WHERE id=?').run(now,addr,me.id)
    }
    if(me.trusted&&me.expires-now<lifetime-day){
      db.prepare('UPDATE logins SET expires=? WHERE id=?').run(now+lifetime,me.id)
      cookie(raw,lifetime)
    }
    if(post&&route==='/logout'){revoke(me.id);cookie('',0);return reply({})}
    const right=db.prepare('SELECT computer,files FROM grants WHERE login=?').get(me.id)
    const owner=onHost&&!right
    const computer=right?.computer?members.byId(right.computer):null
    check(owner||right&&(right.computer===''||computer),'请由主机重新授权',401)
    req.owner=owner
    req.files=owner||!!(computer?computer.files:right?.files)
    if(await members.adminRoute(req,route,reply,owner)!==false)return
    if(['/browsers','/revoke','/qr/create','/qr/approve','/qr/status','/qr/cancel'].includes(route))check(owner,'仅主机可管理授权',403)
    if(route==='/browsers'&&!post){
      const rows=db.prepare('SELECT id,label,ip,seen,created,expires,trusted FROM logins WHERE expires>? ORDER BY seen DESC').all(now)
      for(const row of rows)Object.assign(row,db.prepare('SELECT computer,files FROM grants WHERE login=?').get(row.id))
      return reply({current:me.id,rows})
    }
    if(post&&route==='/revoke'){
      const {id}=await json(req)
      check(valid(me.id),'请登录',401)
      check(typeof id==='string'&&valid(id),'该授权已失效',404)
      revoke(id)
      if(id===me.id)cookie('',0)
      return reply({})
    }
    if(post&&route==='/qr/create'){
      clean()
      for(const [id,t] of tickets)if(t.owner===me.id)tickets.delete(id)
      check(tickets.size<64,'登录请求过多，请稍后再试',429)
      const id=randomUUID(),secret=nonce(),until=now+windowMs
      tickets.set(id,{owner:me.id,hash:digest(secret),until})
      return reply({id,until,pixels:matrix(url+'/scan#'+id+'.'+secret)})
    }
    if(post&&['/qr/status','/qr/approve','/qr/cancel'].includes(route)){
      const {id,code}=await json(req)
      const t=tickets.get(id)
      check(t&&t.owner===me.id&&valid(me.id)&&t.until>Date.now(),'二维码已过期或已使用',410)
      if(route==='/qr/cancel'){tickets.delete(id);return reply({})}
      if(route==='/qr/approve'){
        check(t.claim&&!t.approved&&t.code===code,'请重新核对扫码请求',409)
        t.approved=true
      }
      return reply({code:t.code,label:t.label,ip:t.ip,trust:t.trust,approved:t.approved})
    }
    return false
  }
  return Object.assign(handle,{members})
}
