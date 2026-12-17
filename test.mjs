import {spawn,execFileSync} from 'node:child_process'
import {DatabaseSync} from 'node:sqlite'
import {randomUUID} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import https from 'node:https'
import os from 'node:os'
import assert from 'node:assert/strict'
import {setTimeout as pause} from 'node:timers/promises'
const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'dt-test-')))
const priv=path.join(home,'Private'),port=19567,app=path.join(home,'.codex')
const env={HOME:home,CODEX_HOME:app,DT_HOME:home,DT_PORT:port,PATH:process.env.PATH,TMPDIR:home}
const thread=randomUUID(),t=new Date().toISOString(),dir=path.join(app,'sessions',...t.slice(0,10).split('-'))
fs.mkdirSync(dir,{recursive:true})
const rollout=path.join(dir,'rollout-'+t.slice(0,19).replaceAll(':','-')+'-'+thread+'.jsonl')
fs.writeFileSync(rollout,JSON.stringify({timestamp:t,type:'session_meta',payload:{id:thread,timestamp:t,cwd:home,originator:'codex_cli_rs',cli_version:'0.161.0',source:'cli',model_provider:'openai',base_instructions:{text:'Test only'}}})+'\n')
const db=new DatabaseSync(path.join(app,'state_99.sqlite'))
db.exec('create table threads(id text, title text,cwd text,archived int,source text,updated_at int)')
db.prepare("insert into threads values(?, 'Synthetic', ?, 0,'cli', 1)").run(thread,home)
db.exec("alter table threads add column model text default 'm1';alter table threads add column model_provider text default 'openai';alter table threads add column reasoning_effort text default 'low'")
fs.writeFileSync(path.join(app,'models_cache.json'),JSON.stringify({models:['m1','m2'].map(slug=>({slug,visibility:'list',default_reasoning_level:'low',supported_reasoning_levels:(slug==='m1'?['low','high']:['low','medium']).map(effort=>({effort}))}))}))
db.close()
const hist=new DatabaseSync(path.join(app,'thread_history_1.sqlite'))
hist.exec("create table thread_turns(thread_id text, turn_id text,rollout_ordinal int,status text,started_at int,completed_at int);create table thread_items(thread_id text,turn_id text,rollout_ordinal int,item_type text,created_at_ms int,item_json text)")
for(let i=1;i<=14;i++){
 const now=Date.now()
 hist.prepare('insert into thread_turns values(?,?,?,?,?,?)').run(thread,String(i),i,i===14?'inProgress':'completed',Math.floor(now/1000),null)
 const item=(n,type,data)=>hist.prepare('insert into thread_items values(?,?,?,?,?,?)').run(thread,String(i),n,type,now,JSON.stringify(data))
 item(1,'userMessage',{content:[{type:'text',text:'hello '+i}]})
 item(2,'commandExecution',{status:'completed',aggregatedOutput:'PRIVATE_TOOL_DATA'})
 item(3,'agentMessage',{text:'## 测试\n<img src=x>\n```js\nhello()\n```'})
 if(i===14)item(5,'agentMessage',{text:'',questions:[{title:'选择颜色',options:['蓝色','绿色']},{title:'补充说明'}]})
 item(4,'reasoning',{text:'PRIVATE_REASONING'})
}
const node=process.execPath
let agent,hub,cookie=''
try{
 execFileSync(node,['hub.mjs','pair','TestDevice'],{env})
 const conf=path.join(priv,fs.readdirSync(priv).find(x=>x.startsWith('TestDevice-')),'device.json')
 const ca=fs.readFileSync(path.join(priv,'cert.pem'))
 const call=(route,data)=>new Promise((resolve,reject)=>{
   const req=https.request({hostname:'127.0.0.1',port,ca,path:route,method:data?'POST':'GET',headers:{'Content-Type':'application/json','X-DT':1,Cookie:cookie}},res=>{
     if(res.headers['set-cookie'])cookie=res.headers['set-cookie'][0].split(';')[0]
     let body='';res.on('data',c=>body+=c);res.on('end',()=>resolve(JSON.parse(body)))
   })
   req.on('error',reject)
   req.end(data?JSON.stringify(data):undefined)
 })
 hub=spawn(node,['hub.mjs'],{env,stdio:['ignore','pipe','inherit']})
 await new Promise((resolve,reject)=>{hub.stdout.once('data',resolve);hub.on('exit',()=>reject(Error('hub failed')))})
 agent=spawn(node,['agent.mjs',conf],{env,stdio:'inherit'})
 assert.equal((await call('/state')).error,'请登录')
 assert.equal((await call('/history',{id:'local',thread})).error,'请登录')
 await call('/login',{key:fs.readFileSync(path.join(priv,'access.txt'),'utf8').trim()})
 await pause(1500)
 const d=(await call('/state')).devices.find(d=>d.id!=='local')
 assert.equal(d.state,'已打开')
 assert.equal(d.threads[0].id,thread)
 assert.equal((await call('/send',{id:d.id,thread:randomUUID(),text:'test'})).error,'设备或会话不可用')
 const first=await call('/history',{id:'local',thread})
 assert.equal(first.turns.length,12)
 assert.equal(first.turns.at(-1).messages.at(-1).questions.length,2)
 assert.equal(first.settings.choices.length,2)
 assert.match((await call('/settings',{id:'local',thread,model:'m2',effort:'high'})).result,/不支持/)
 assert.match((await call('/settings',{id:'local',thread,model:'m2',effort:'medium'})).result,/正在执行/)
 assert.match((await call('/settings',{id:d.id,thread,model:'m2',effort:'medium'})).result,/正在执行/)
 assert(!JSON.stringify(first).includes('PRIVATE'))
 assert.equal(first.turns.at(-1).tools.commandExecution.count,1)
 assert((await call('/history',{id:'local',thread,version:first.version})).unchanged)
 const older=await call('/history',{id:'local',thread,before:first.turns[0].seq})
 assert.equal(older.turns.length,2)
 assert.equal((await call('/history',{id:'local',thread:randomUUID()})).error,'设备或会话不可用')
 assert.deepEqual((await call('/history',{id:d.id,thread})).turns,first.turns)
 const result=await call('/send',{id:d.id,thread,text:'Synthetic test only'})
 assert.equal(result.result,'已入队')
 assert(fs.existsSync(path.join(app,'queue_1.sqlite')))
 if(process.env.DT_UI_TEST)await (await import(process.env.DT_UI_TEST)).default({port,key:fs.readFileSync(path.join(priv,'access.txt'),'utf8').trim(),hist,thread})
 console.log('PASS: HTTPS pairing, heartbeat, validation, isolated native Codex queue')
}finally{hist.close();agent?.kill();hub?.kill();await pause(250);fs.rmSync(home,{recursive:true,force:true})}
