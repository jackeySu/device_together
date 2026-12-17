import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import https from 'node:https'
import {DatabaseSync} from 'node:sqlite'
import {createInterface} from 'node:readline'
import {execFile,spawn} from 'node:child_process'
import {promisify} from 'node:util'
import {pathToFileURL} from 'node:url'
const run=promisify(execFile)
const mac='/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex'
const windowsScript=path.join(process.env.APPDATA||'', 'npm','node_modules','@openai','codex','bin','codex.js')
const cli=process.env.DT_CODEX || (fs.existsSync(mac)?mac:process.platform==='win32'&&fs.existsSync(windowsScript)?windowsScript:'codex')
const codex=(args,opts)=>cli.endsWith('.js')?run(process.execPath,[cli,...args],opts):run(cli,args,opts)
const root=process.env.CODEX_HOME || path.join(os.homedir(),'.codex')
let lastCheck=0,supported=false,projects=[],scanAt=0
async function opened(){
  try {
    if(process.platform==='win32'){
      const {stdout}=await run('tasklist.exe',['/FO','CSV','/NH'],{windowsHide:true,timeout:4000})
      return /^"(Codex|ChatGPT)\.exe"/im.test(stdout)
    }
    const {stdout}=await run('ps',['-axo','comm='],{timeout:3000})
    return /(?:^|\/)(ChatGPT|Codex)$/m.test(stdout)
  } catch(e){return null}
}
export function threads(dir=root){
  const file=fs.readdirSync(dir).filter(x=>/^state_\d+\.sqlite$/.test(x)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).pop()
  if(!file) throw Error('No index')
  const db=new DatabaseSync(path.join(dir,file),{readOnly:true})
  try{
    const cols=db.prepare('pragma table_info(threads)').all().map(x=>x.name)
    const title=cols.includes('name')?"coalesce(nullif(name,''),title)":"title"
    return db.prepare("SELECT id,substr("+title+",1,76) label,cwd,archived,updated_at FROM threads WHERE source IN ('vscode','cli','appServer','app_server') ORDER BY updated_at DESC LIMIT 300").all()
      .filter(t=>/^[0-9a-f-]{36}$/i.test(t.id)).map(t=>({id:t.id,archived:!!t.archived,updated:t.updated_at,label:t.label||'未命名会话',project:path.basename(t.cwd||'')||'其他'}))
  } finally {db.close()}
}
export async function status(){
  if(Date.now()-scanAt>60000){
    scanAt=Date.now()
    scanProjects().then(rows=>projects=rows).catch(()=>projects=[])
  }
  const base={settings:true,history:true,projects,os:os.type().replace('Darwin','macOS').replace('Windows_NT','Windows'),threads:[]}
  try{base.threads=threads()}catch{return {...base,state:'索引不可用'}}
  const active=await opened()
  if(!active)return {...base,state:active===null?'检测受限':'未打开'}
  if(Date.now()-lastCheck>60000){
    supported=await codex(['queue','--help'],{timeout:5000,windowsHide:true}).then(r=>r.stdout.includes('--thread')).catch(()=>false)
    lastCheck=Date.now()
  }
  if(!supported)return {...base,state:'缺少 CLI'}
  return {...base,state:'已打开'}
}
export async function queue(job){
  const s=await status()
  if(!s.threads.some(t=>!t.archived&&t.id===job.thread))return '目标不可用'
  if(job.kind==='settings')return applySettings(job)
  if(s.state!=='已打开')return '目标不可用'
  try{
    await codex(['queue','--thread',job.thread,'--message',job.text],{timeout:12000,windowsHide:true})
    return '已入队'
  }catch(e){return e.killed?'回执超时，请检查原会话':'入队失败，请检查设备上的 Codex'}
}
async function start(config){
  const cfg=JSON.parse(fs.readFileSync(config))
  if(new URL(cfg.url).protocol!=='https:')throw Error('HTTPS required')
  const poll=data=>new Promise((resolve,reject)=>{
    const req=https.request(cfg.url+'/pulse',{method:'POST',ca:cfg.ca,headers:{authorization:'Bearer '+cfg.key,'content-type':'application/json'}},res=>{
      let body=''
      res.on('data',b=>body+=b)
      res.on('end',()=>{try{resolve(JSON.parse(body))}catch{reject(Error('hub'))}})
    })
    req.on('error',reject).setTimeout(8000,()=>req.destroy(Error('timeout')))
    req.end(JSON.stringify(data))
  })
  let answer=null,receipt=null,previous=''
  for(;;){
    try{
      const info=await status()
      const res=await poll({...info,receipt,answer})
      if(res.error)throw Error('not paired')
      receipt=null
      answer=null
      if(previous!==info.state)console.log('已连接',cfg.url,info.state)
      previous=info.state
      if(res.read){
        const {rid,thread,before,version}=res.read
        answer={rid,data:history({thread,before,version})}
      }
      if(res.job){
        receipt={id:res.job.id,result:await queue(res.job)}
        continue
      }
      if(answer)continue
    }catch{if(previous!=='offline')console.error('无法连接，请检查主机、证书或配对文件');previous='offline'}
    await new Promise(r=>setTimeout(r,4000))
  }
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href)await start(process.argv[2]||'device.json')

async function scanProjects(){
  const base=process.env.DT_PROJECTS || path.join(os.homedir(),'codexProject')
  if(!fs.existsSync(base))return []
  const rows=[]
  for(const item of fs.readdirSync(base,{withFileTypes:true})){
    if(!item.isDirectory()||item.name.startsWith('.')||rows.length>=100)continue
    const cwd=path.join(base,item.name)
    const row={name:item.name,branch:'',summary:'未建仓库'}
    rows.push(row)
    if(!fs.existsSync(path.join(cwd,'.git')))continue
    try{
      const {stdout}=await run('git',['--no-optional-locks','-c','core.fsmonitor=false','status','--ignore-submodules=all','--porcelain=v2','--branch'],{cwd,timeout:5000,windowsHide:true})
      row.branch=stdout.match(/^# branch.head (.+)$/m)?.[1]||''
      const ahead=stdout.match(/^# branch.ab (.+)$/m)?.[1]
      row.summary=(/^[12u?] /m.test(stdout)?'有改动':'干净')+(ahead?' · '+ahead:' · 无跟踪分支')
    }catch{row.summary='Git 不可用'}
  }
  return rows
}

// Read a consistent page of turns. Never return raw tool data or internal items.
function indexDB(prefix,dir){
  const file=fs.readdirSync(dir).filter(f=>f.startsWith(prefix+'_')&&/^\d+\.sqlite$/.test(f.slice(prefix.length+1)))
    .sort((a,b)=>a.localeCompare(b,'en',{numeric:true})).pop()
  if(!file)throw Error('missing index')
  return new DatabaseSync(path.join(dir,file),{readOnly:true})
}
export function history({thread,before=null,version=''},dir=root){
  let db
  try{
    if(!threads(dir).some(t=>t.id===thread))return {error:'会话不在本机列表中'}
    db=indexDB('thread_history',dir)
    db.exec('BEGIN')
    const turns=db.prepare(`SELECT turn_id id, rollout_ordinal seq,status,started_at started,completed_at ended
      FROM thread_turns WHERE thread_id=? AND rollout_ordinal<? ORDER BY rollout_ordinal DESC LIMIT 13`)
      .all(thread,before??Number.MAX_SAFE_INTEGER)
    let queued=null
    if(before===null){
      let q
      try{
        q=indexDB('queue',dir)
        queued=q.prepare('SELECT count(*) n FROM queued_items WHERE thread_id=?').get(thread).n
      }catch{}finally{q?.close()}
    }
    const select=db.prepare(`SELECT item_type type,created_at_ms stamp,
      CASE WHEN item_type='agentMessage' AND json_type(item_json,'$.questions')='array' THEN json_extract(item_json,'$.questions') END questions,
      CASE WHEN item_type='userMessage' THEN json_extract(item_json,'$.content')
           WHEN item_type='agentMessage' THEN json_extract(item_json,'$.text')
           ELSE json_extract(item_json,'$.status') END value
      FROM thread_items WHERE thread_id=? AND turn_id=?
      AND item_type IN ('userMessage','agentMessage','commandExecution','fileChange','webSearch','mcpToolCall','imageGeneration','imageView')
      ORDER BY rollout_ordinal`)
    const more=turns.length>12
    if(more)turns.pop()
    for(const turn of turns){
      turn.messages=[]
      turn.tools={}
      for(const {type,value,stamp,questions} of select.iterate(thread,turn.id)){
        if(type==='userMessage'){
          const text=JSON.parse(value||'[]').map(x=>x.type==='text'?x.text:'[附件或引用]').join('\n')
          turn.messages.push({role:'user',text,stamp})
        }else if(type==='agentMessage'){
          const prompts=JSON.parse(questions||'[]').filter(q=>typeof q?.title==='string').map(q=>({
            title:q.title,options:Array.isArray(q.options)?q.options.filter(v=>typeof v==='string'):[]
          }))
          if(value||prompts.length)turn.messages.push({role:'agent',text:value||'',stamp,questions:prompts})
        }else{
          const group=turn.tools[type]??={count:0,failed:0,running:0}
          group.count++
          if(value==='failed')group.failed++
          if(value==='inProgress'&&turn.status==='inProgress')group.running++
        }
      }
    }
    const data={turns:turns.reverse(),more,queued,settings:before===null?preferences(thread,dir):null}
    const digest=createHash('sha256').update(JSON.stringify(data)).digest('hex')
    return version===digest?{unchanged:true}:{...data,version:digest}
  }catch{return {error:'无法读取历史索引，请检查该设备的 Codex 版本或稍后重试'}}
  finally{db?.close()}
}

function preferences(thread,dir){
  let db
  try{
    db=indexDB('state',dir)
    const row=db.prepare('SELECT model,reasoning_effort effort,model_provider provider FROM threads WHERE id=?').get(thread)
    if(!row)return null
    const data={model:row.model,effort:row.effort,choices:[]}
    const catalog=row.provider==='openai'?'models_cache.json':row.provider==='custom'&&row.model?.startsWith('deepseek-')?'cc-switch-model-catalog.json':null
    if(!catalog||!fs.existsSync(path.join(dir,catalog)))return data
    const models=JSON.parse(fs.readFileSync(path.join(dir,catalog),'utf8')).models
    data.choices=models.filter(m=>m.visibility==='list'&&m.slug&&Array.isArray(m.supported_reasoning_levels))
      .map(m=>({model:m.slug,name:m.display_name||m.slug,default:m.default_reasoning_level,levels:m.supported_reasoning_levels.map(l=>l.effort).filter(x=>typeof x==='string')}))
      .filter(m=>m.levels.length)
    return data
  }catch{return null}finally{db?.close()}
}

// A short-lived native app-server is used only for explicit idle-thread settings
// changes. Never start a turn, approve tools, write SQLite, or force a writer lock.
export async function applySettings({thread,model,effort}){
  const snap=history({thread})
  if(!snap.settings?.choices.some(m=>m.model===model&&m.levels.includes(effort)))return '不支持的模型或思考程度'
  if(threads().find(t=>t.id===thread)?.archived)return '归档会话只能查看'
  if(snap.turns.at(-1)?.status==='inProgress'||snap.queued)return '会话正在执行或有排队消息，请空闲后再试'
  if(snap.settings.model===model&&snap.settings.effort===effort)return '已保存'
  const child=spawn(cli.endsWith('.js')?process.execPath:cli,cli.endsWith('.js')?[cli,'app-server']:['app-server'],{
    cwd:os.homedir(),windowsHide:true,stdio:['pipe','pipe','ignore']
  })
  let id=0,waiting,changed=false,phase='启动',timedOut=false
  const timer=setTimeout(()=>{timedOut=true;child.kill()},12500)
  const closed=new Promise(resolve=>child.once('close',resolve))
  const fail=()=>{waiting?.reject(Error('停止'));waiting=null}
  child.on('error',fail);child.stdin.on('error',fail);child.on('close',fail)
  const send=obj=>child.stdin.write(JSON.stringify(obj)+'\n')
  const call=(method,params)=>new Promise((resolve,reject)=>{
    if(child.exitCode!==null||!child.stdin.writable)return reject(Error('停止'))
    phase=method
    waiting={resolve,reject}
    send({method,params,id:++id})
  })
  createInterface({input:child.stdout}).on('line',line=>{
    let r
    try{r=JSON.parse(line)}catch{return}
    if(r.method){
      if(r.id!=null)send({id:r.id,error:{code:-32601,message:'No interactive approvals'}})
      return
    }
    if(!waiting||r.id!==id)return
    if(r.error)waiting.reject(Object.assign(Error('RPC'),{rpc:r.error}))
    else waiting.resolve(r.result)
    waiting=null
  })
  try{
    await call('initialize',{clientInfo:{name:'device_together',version:'1.0'},capabilities:{experimentalApi:true}})
    send({method:'initialized'})
    const result=await call('thread/resume',{threadId:thread,excludeTurns:true})
    if(result.thread?.id!==thread||result.thread.status?.type!=='idle'||result.thread.canAcceptDirectInput===false)return '会话非空闲或只读，未应用'
    const check=history({thread})
    if(check.error||check.queued||check.turns.at(-1)?.status==='inProgress')return '会话忙，未应用'
    await call('thread/settings/update',{threadId:thread,model,effort})
    changed=true
    const {thread:verified}=await call('thread/read',{threadId:thread})
    if(verified.model!==model||verified.reasoningEffort!==effort)return '原生设置未确认，请刷新后检查'
  }catch(err){
    const reason=String(err.rpc?.message||'')
    const code=Number.isInteger(err.rpc?.code)?' ('+err.rpc.code+')':''
    if(changed)return '设置已提交，但读取验证失败，请刷新核对 · '+phase+code
    if(phase==='thread/resume'&&/active writer|writer lock|open in another app/i.test(reason))return '会话写锁占用'
    if(timedOut)return 'Codex 响应超时，请刷新核实 · '+phase
    if(err.rpc?.code===-32601)return '该版本不支持 '+phase+'，请升级目标机 Codex'
    if(err.rpc?.code===-32602)return 'Codex 不接受此参数，请核对模型与档位 · '+phase+code
    if(/model|effort|reasoning/i.test(reason))return '目标 Codex 不接受该模型或思考程度 · '+phase+code
    if(/not found|no rollout|missing rollout/i.test(reason))return '未找到会话文件，请在原机确认会话还存在 · '+phase+code
    if(/unauthorized|login|authentication/i.test(reason))return '请检查目标机的 Codex 登录状态 · '+phase+code
    if(/permission denied|not permitted/i.test(reason))return '目标机拒绝访问 · '+phase+code
    if(phase==='initialize'&&!err.rpc)return '无法启动 Codex，请检查目标机 CLI 安装及配置'
    return '保存失败 · '+phase+code+'，请检查目标机上的 Codex'
  }
  finally{
    child.stdin.end()
    await closed
    clearTimeout(timer)
  }
  const saved=preferences(thread,root)
  return saved?.model===model&&saved?.effort===effort?'已保存':'设置未持久化，请在原机检查'
}
