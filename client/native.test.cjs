// macOS integration test using a temporary hub, isolated HOME and a synthetic Codex index.
const {spawn,execFileSync}=require('node:child_process')
const {DatabaseSync}=require('node:sqlite')
const {randomBytes,randomUUID}=require('node:crypto')
const {mkdtempSync,readFileSync,writeFileSync,mkdirSync,rmSync}=require('node:fs')
const path=require('node:path'),os=require('node:os'),https=require('node:https')
const {setTimeout:sleep}=require('node:timers/promises')
const assert=require('node:assert/strict')
const home=mkdtempSync(path.join(os.tmpdir(),'native-dt-'))
const host=path.join(home,'hub'),root=path.join(home,'client'),port=19867
const env={PATH:process.env.PATH,HOME:home,DT_HOME:host,DT_IP:'127.0.0.1',DT_PORT:String(port),CODEX_HOME:root}
const hub=spawn(process.execPath,['hub.mjs'],{env,stdio:['ignore','pipe','inherit']})
let agent,cookie='',ca
const token=randomBytes(32).toString('hex')
function api(route,data,device=false){
 return new Promise((resolve,reject)=>{
 const r=https.request({host:'127.0.0.1',port,ca,path:'/'+route,method:data?'POST':'GET',headers:{'X-DT':'1','Content-Type':'application/json',...(device?{Authorization:'Bearer '+token}:{cookie})}},res=>{
 if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0]
 let b='';res.on('data',x=>b+=x);res.on('end',()=>res.statusCode===200?resolve(JSON.parse(b)):reject(Error(route+' '+res.statusCode)))
 });r.on('error',reject);r.end(data?JSON.stringify(data):undefined)
 })
}
async function test(){
 await new Promise((resolve,reject)=>{hub.stdout.once('data',resolve);hub.once('exit',()=>reject(Error('hub failed')))})
 ca=readFileSync(path.join(host,'Private/cert.pem'))
 const bin=path.join(home,'test-client')
 execFileSync('go',['build','-ldflags','-X main.certB64='+ca.toString('base64')+' -X main.address=127.0.0.1:'+port,'-o',bin,'.'],{cwd:__dirname})
 const key=readFileSync(path.join(host,'Private/access.txt'),'utf8').trim()
 await api('login',{key})
 const {code}=await api('join/request',{name:'Demo',os:'macOS'},true)
 const {pending:[{id}]}=await api('members/list')
 await api('members/approve',{id,code})
 const dir=path.join(home,'Library/Application Support/DeviceTogetherClient')
 mkdirSync(dir,{recursive:true});writeFileSync(path.join(dir,'device.key'),token,{mode:0o600})
 mkdirSync(root)
 const thread=randomUUID()
 const db=new DatabaseSync(path.join(root,'state_1.sqlite'))
 db.exec("CREATE TABLE threads(id,title,cwd,archived,updated_at,source); INSERT INTO threads VALUES('"+thread+"','Synthetic','/tmp/demo',0,1,'cli')")
 db.close()
 const h=new DatabaseSync(path.join(root,'thread_history_1.sqlite'))
 h.exec("CREATE TABLE thread_turns(thread_id,turn_id,rollout_ordinal,status,started_at,completed_at);CREATE TABLE thread_items(thread_id,turn_id,rollout_ordinal,item_type,created_at_ms,item_json); INSERT INTO thread_turns VALUES('"+thread+"','t',1,'completed',0,1)")
 h.close()
 agent=spawn(bin,['--background'],{env,stdio:'inherit'})
 let peer
 for(let i=0;i<20;i++){
 await sleep(500);peer=(await api('state')).devices.find(p=>p.id===id);if(peer.online)break
 }
 assert.equal(peer.threads[0].id,thread)
 assert.equal((await api('history',{id,thread})).turns[0].status,'completed')
 await api('members/remove',{id})
 for(let i=0;i<12&&agent.exitCode===null;i++)await sleep(500)
 assert.equal(agent.exitCode,0)
 console.log('PASS: Go background agent, synthetic history, exit on revocation')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(async()=>{agent?.kill();hub.kill();await sleep(300);rmSync(home,{recursive:true,force:true})})
