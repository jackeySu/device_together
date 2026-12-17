'use strict'
const $=id=>document.getElementById(id)
const el=(tag,cls='',text='')=>{const n=document.createElement(tag);n.className=cls;n.textContent=text;return n}
const date=ms=>ms?new Date(ms).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}):''
const states={inProgress:'执行中',completed:'已完成',interrupted:'已中断',failed:'失败',cancelled:'已取消'}
const tools={commandExecution:'命令',fileChange:'文件操作',webSearch:'搜索',mcpToolCall:'工具调用',imageGeneration:'生成图片',imageView:'查看图片'}
const stream=$('stream')
let devices=[],current=null,logged=false,ready=false,connected=false,signature='',pending=false
const drafts=new Map(),receipts=new Map()
function auth(v){
 logged=v
 $('login').hidden=v
 $('shell').hidden=$('manage').hidden=$('logout').hidden=!v
 if(!v){
   closeThread();devices=[];signature='';$('threads').replaceChildren();$('host').replaceChildren()
   drafts.clear();receipts.clear();$('sync').textContent='';$('settings').close();$('confirm').close();$('preview').textContent=''
 }
}
async function api(route,data){
 const response=await fetch('/'+route,{method:data?'POST':'GET',headers:data?{'X-DT':'1','Content-Type':'application/json'}:{},body:data?JSON.stringify(data):undefined,signal:AbortSignal.timeout(32000)})
 if(response.status===401)auth(false)
 const result=await response.json()
 if(!response.ok||result.error)throw Error(result.error||'请求失败')
 return result
}
$('login').onsubmit=async e=>{
 e.preventDefault()
 try{await api('login',{key:$('key').value.trim(),trust:$('trust').checked});$('key').value='';$('err').textContent='';await refresh()}
 catch(e){$('err').textContent=e.message}
}
$('logout').onclick=async()=>{await api('logout',{});location.reload()}
function notice(text){$('notice').textContent=text;$('notice').hidden=!text}
function device(){return devices.find(d=>d.id===$('host').value)}
function compose(){
 const d=device(),t=current
 $('composer').hidden=!t
 if(!t)return
 const reason=!connected||!d?.online?'设备离线':t.entry.archived?'已归档 · 只读':d.state!=='已打开'?'Codex '+d.state+' · 只读':!d.history?'请更新设备客户端':!t.loaded?'等待读取会话':''
 $('hint').textContent=reason|| (t.queued?t.queued+' 条排队中':'发送至 '+d.name)
 $('message').disabled=!!reason
 $('submit').disabled=!!reason||pending||!$('message').value.trim()
 $('feedback').textContent=receipts.get(t.key)||''
}
function closeThread(){
 if(current)drafts.set(current.key,$('message').value)
 $('settings').close();$('tune').hidden=true
 current=null;$('message').value='';$('shell').classList.remove('reading')
 $('turns').replaceChildren();$('title').textContent='选择会话';$('project').textContent=''
 for(const id of ['badge','composer','older','bottom'])$(id).hidden=true
 $('empty').hidden=false;notice('')
}
function selectThread(entry){
 const d=device()
 closeThread()
 current={entry,device:d.id,key:d.id+'/'+entry.id,version:'',rows:new Map(),queued:0,loaded:false}
 $('title').textContent=entry.label;$('project').textContent=d.name+' / '+entry.project
 $('shell').classList.add('reading');$('empty').hidden=true
 $('message').value=drafts.get(current.key)||''
 $('badge').hidden=false;$('badge').textContent='读取中';$('badge').className=''
 for(const b of $('threads').querySelectorAll('button'))b.setAttribute('aria-current',String(b.dataset.id===entry.id))
 compose();read(current)
}
function sidebar(){
 const d=device(),list=$('threads'),top=list.scrollTop
 const closed=new Set([...list.querySelectorAll('details:not([open])')].map(n=>n.dataset.name))
 const query=$('search').value.trim().toLowerCase()
 list.replaceChildren()
 const groups=new Map()
 for(const t of d?.threads||[]){
   if(![t.project,t.label].join(' ').toLowerCase().includes(query))continue
   if(!groups.has(t.project))groups.set(t.project,[])
   groups.get(t.project).push(t)
 }
 for(const [project,entries] of groups){
   const group=el('details'),heading=el('summary')
   group.open=!!query||!closed.has(project);group.dataset.name=project
   heading.append(el('span','',project),el('small','',entries.length));group.append(heading)
   for(const entry of entries){
     const b=el('button','thread')
     b.dataset.id=entry.id;b.title=entry.label;b.setAttribute('aria-current',String(entry.id===current?.entry.id))
     b.append(el('b','',entry.label),el('small','',(entry.archived?'已归档 · ':'')+date(entry.updated*1000)))
     b.onclick=()=>selectThread(entry);group.append(b)
   }
   list.append(group)
 }
 if(!groups.size)list.append(el('p','empty',!d?.online?'设备离线':query?'没有匹配的会话':'暂无可用会话'))
 list.scrollTop=top
}
$('search').oninput=()=>{sidebar();$('threads').scrollTop=0}
$('host').onchange=()=>{closeThread();$('search').value='';sidebar();$('threads').scrollTop=0}
$('back').onclick=()=>{closeThread();sidebar()}
async function refresh(){
 if(ready)return
 ready=true
 try{
   const s=await api('state')
   auth(true);$('manage').hidden=!s.owner;connected=true
   const sig=JSON.stringify(s.devices.map(d=>[d.id,d.name,d.state,d.history,d.threads]))
   if(sig!==signature){
     signature=sig;devices=s.devices
     const old=$('host').value
     $('host').replaceChildren(...devices.map(d=>new Option(d.name+' · '+(d.online?'Codex ':'')+d.state,d.id)))
     if(devices.some(d=>d.id===old))$('host').value=old
     if(current){
       if(device()?.id!==current.device)closeThread()
       else{
         const entry=device().threads.find(t=>t.id===current.entry.id)
         if(entry){current.entry=entry;$('title').textContent=entry.label}
         else if(device().online)closeThread()
       }
     }
     sidebar()
   }
   $('sync').textContent='已连接'
   if(current&&!device().online)notice('设备已离线，正在显示上次读取的记录。')
 }catch(e){
   if(logged){connected=false;$('sync').textContent='连接中断';notice('无法连接主机，正在重试。')}
   else{auth(false);if(e.message!=='请登录')$('err').textContent='连接主机失败，请重试'}
 }finally{ready=false;compose()}
}
// Build Markdown with DOM nodes. No HTML, remote media, or scriptable links.
function inline(parent,line){
 const re=/(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]{1,300}\]\(https?:\/\/[^\s)]+\))/g
 let pos=0
 for(const m of line.matchAll(re)){
   parent.append(line.slice(pos,m.index))
   const s=m[0];pos=m.index+s.length
   if(s[0]==='['){
     const mid=s.indexOf(']('),link=el('a','',s.slice(1,mid))
     link.href=s.slice(mid+2,-1);link.target='_blank';link.rel='noopener noreferrer';parent.append(link)
   }else parent.append(s[0]==='*'?el('strong','',s.slice(2,-2)):el('code','',s.slice(1,-1)))
 }
 parent.append(line.slice(pos))
}
function markdown(body,text){
 const lines=text.split(/\r?\n/);let list
 for(let i=0;i<lines.length;i++){
   const line=lines[i],s=line.trim()
   if(s.startsWith('```')){
     list=null
     const chunks=[]
     while(++i<lines.length&&!lines[i].trim().startsWith('```'))chunks.push(lines[i])
     const head=el('div','row codehead',s.slice(3).trim()||'代码'),copy=el('button','','复制'),pre=el('pre','',chunks.join('\n'))
     copy.onclick=async()=>{try{await navigator.clipboard.writeText(pre.textContent);copy.textContent='已复制'}catch{copy.textContent='请长按复制'}}
     head.append(el('span','spacer'),copy);body.append(head,pre);continue
   }
   if(s.startsWith('|')&&/^\s*\|[\s:|-]+\|\s*$/.test(lines[i+1]||'')){
     list=null
     const wrap=el('div','grid'),table=el('table')
     const add=(src,tag)=>{const tr=el('tr');for(const part of src.trim().replace(/^\||\|$/g,'').split('|')){const td=el(tag);inline(td,part.trim());tr.append(td)}table.append(tr)}
     add(s,'th');i++
     while(lines[i+1]?.trim().startsWith('|'))add(lines[++i],'td')
     wrap.append(table);body.append(wrap);continue
   }
   const bullet=s.match(/^([-*]|\d+\.)\s+(.+)/)
   if(bullet){
     const tag=bullet[1].endsWith('.')?'ol':'ul'
     if(list?.localName!==tag){list=el(tag);body.append(list)}
     const li=el('li');inline(li,bullet[2]);list.append(li);continue
   }
   list=null
   if(!s)continue
   if(s==='---'){body.append(el('hr'));continue}
   const h=s.match(/^(#{1,6})\s+(.+)/),block=el(h?h[1].length<=2?'h3':'h4':'p')
   inline(block,h?h[2]:line);body.append(block)
 }
}
function render(turn){
 const article=el('article')
 for(const msg of turn.messages){
   const user=msg.role==='user',bubble=el('div','bubble '+(user?'user':'agent')),by=el('div','by',user?'你':'Codex')
   by.append(el('small','',date(msg.stamp)));const body=el('div','body')
   if(user)body.textContent=msg.text;else markdown(body,msg.text)
   if(!user&&msg.questions?.length)questions(body,msg.questions)
   bubble.append(by,body);article.append(bubble)
 }
 const progress=el('div','progress')
 progress.append(el('b','',states[turn.status]||'状态未知'))
 for(const [kind,n] of Object.entries(turn.tools)){
   progress.append(el('span','',(tools[kind]||'操作')+' × '+n.count+(n.running?' · '+n.running+' 进行中':'')+(n.failed?' · '+n.failed+' 失败':'')))
 }
 if(turn.ended&&turn.started)progress.append(el('small','',Math.max(0,turn.ended-turn.started)+' 秒'))
 article.append(progress)
 return article
}
function nearBottom(){return stream.scrollHeight-stream.scrollTop-stream.clientHeight<90}
function jump(){stream.scrollTop=stream.scrollHeight;$('bottom').hidden=true}
stream.onscroll=()=>{$('bottom').hidden=nearBottom()||!current?.loaded}
$('bottom').onclick=jump
async function read(t,older=false){
 if(!t||t!==current||t.loading||!connected||!device()?.online)return
 t.loading=true
 $('older').disabled=true
 try{
   const data=await api('history',{id:t.device,thread:t.entry.id,before:older?t.first:null,version:older?'':t.version})
   if(t!==current)return
   notice('')
   if(data.unchanged)return
   const follow=nearBottom()||!t.loaded,top=stream.scrollTop,height=stream.scrollHeight
   const panel=$('turns')
   if(!older){
     t.version=data.version;t.queued=data.queued
     const last=data.turns.at(-1)
     t.running=last?.status==='inProgress'
     t.settings=data.settings
     showPreferences(t)
     if($('settings').open&&!pending)explain()
     const badge=$('badge')
     badge.textContent=(last?states[last.status]||'未知':'无历史')+(data.queued?' · 排队 '+data.queued:'')
     badge.className=last?.status==='inProgress'?'active':['failed','interrupted'].includes(last?.status)?'warn':''
     if(!t.loaded||!t.hasOlder){
       t.first=Math.min(t.first??Infinity,data.turns[0]?.seq??Infinity)
       $('older').hidden=!data.more
     }
   }else{t.first=data.turns[0]?.seq;t.hasOlder=true;$('older').hidden=!data.more}
   panel.querySelector('.empty')?.remove()
   for(const turn of data.turns){
     const old=t.rows.get(turn.id),sig=JSON.stringify(turn)
     if(old?.sig===sig)continue
     const node=render(turn)
     if(old)old.node.replaceWith(node)
     t.rows.set(turn.id,{node,sig,seq:turn.seq})
   }
   let next=panel.firstChild
   for(const {node} of [...t.rows.values()].sort((a,b)=>a.seq-b.seq)){
     if(node!==next)panel.insertBefore(node,next)
     next=node.nextSibling
   }
   if(!t.rows.size)panel.append(el('p','empty','本机暂无已索引的对话，请在原客户端打开一次。'))
   t.loaded=true;compose()
   if(older)stream.scrollTop=top+stream.scrollHeight-height
   else if(follow)jump()
   else $('bottom').hidden=nearBottom()
 }catch(e){if(t===current){notice(e.message+' · 将自动重试');if(!t.loaded)$('badge').textContent='读取失败'}}
 finally{t.loading=false;if(t===current)$('older').disabled=false}
}
$('older').onclick=()=>read(current,true)
$('message').oninput=compose
$('message').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&!e.isComposing&&!$('submit').disabled)$('composer').requestSubmit()}
$('composer').onsubmit=async e=>{
 e.preventDefault()
 const t=current,text=$('message').value.trim()
 if(!t||!text||$('submit').disabled)return
 const modal=$('confirm')
 $('preview').textContent=device().name+' / '+t.entry.project+'\n'+t.entry.label+'\n\n'+text+'\n\n目标 Codex 将按原会话的权限处理。'
 modal.returnValue='';modal.showModal()
 await new Promise(r=>modal.onclose=r)
 $('preview').textContent=''
 if(modal.returnValue!=='send'||t!==current||pending)return
 pending=true;receipts.set(t.key,'等待设备回执…');compose()
 try{
   const {result}=await api('send',{id:t.device,thread:t.entry.id,text})
   if(!logged)return
   if(result==='已入队'){
     if(current?.key===t.key&&$('message').value.trim()===text)$('message').value=''
     if(drafts.get(t.key)?.trim()===text)drafts.delete(t.key)
   }
   receipts.set(t.key,new Date().toLocaleTimeString('zh-CN')+' · '+result+(result==='已入队'?' · 请以原会话进度为准':''))
   if(t===current){jump();read(t)}
 }catch{receipts.set(t.key,'未确认送达，请先核对原会话再决定是否重发。')}
 finally{pending=false;compose()}
}
refresh()
setInterval(()=>{if(logged&&!document.hidden)refresh()},5500)
setInterval(()=>{if(logged&&!document.hidden)read(current)},1800)
document.addEventListener('visibilitychange',async()=>{if(!document.hidden&&logged){await refresh();read(current)}})

function questions(body,prompts){
 const card=el('div','questions')
 card.append(el('b','','Codex 提问'),el('small','','选择只会填入草稿，确认后再发送'))
 for(const q of prompts){
   const group=el('div','prompt')
   group.append(el('strong','',q.title))
   const insert=answer=>{
     if($('message').disabled||current?.entry.archived)return
     const box=$('message'),prefix=q.title+'\n答：'
     const old=box.value,index=old.indexOf(prefix)
     const end=index<0?-1:old.indexOf('\n',index+prefix.length)
     const next=index<0?[old,prefix+answer].filter(Boolean).join('\n\n'):
       old.slice(0,index)+prefix+answer+(end<0?'':old.slice(end))
     if(next.length>box.maxLength){notice('草稿超过 2000 字，请缩短后再填写。');return}
     box.value=next
     for(const b of group.querySelectorAll('button'))b.setAttribute('aria-pressed',String(b.textContent===answer&&!!answer))
     compose();box.focus({preventScroll:true})
     const caret=next.indexOf(prefix)+prefix.length+answer.length
     box.setSelectionRange(caret,caret)
   }
   for(const option of [...q.options,'']){
     const b=el('button','',option||'自行填写')
     b.type='button';b.disabled=current.entry.archived
     b.onclick=()=>insert(option)
     group.append(b)
   }
   card.append(group)
 }
 body.append(card)
}
const levels={minimal:'极低',low:'低',medium:'中',high:'高',xhigh:'超高',max:'最大',ultra:'极高',persistent:'持续'}
const levelName=value=>levels[value]||value||'默认'
function showPreferences(t){
 const s=t.settings
 $('tune').hidden=!s
 if(!s)return
 const name=s.choices.find(m=>m.model===s.model)?.name||s.model||'默认模型'
 $('tune').textContent=name+'  ·  '+levelName(s.effort)+'  ⌄'
 $('tune').title='当前记录的会话设置 · '+name+' / '+(s.effort||'默认')
}
let retry=null
function cancelRetry(){
 retry=null
 $('model').disabled=$('effort').disabled=false
 $('dismiss').textContent='关闭'
}
$('settings').addEventListener('close',cancelRetry)
$('settings').addEventListener('cancel',event=>{if(pending)event.preventDefault()})
function canChange(t){
 if(!t?.settings?.choices?.length)return '设备上没有匹配的模型目录，暂时只能查看当前设置。'
 if(t.entry.archived)return '已归档会话只读。'
 if(!connected||!device()?.online)return '请先连接目标设备。'
 if(t.running||t.queued)return '正在执行或有排队消息。请等待会话空闲再应用。'
 if(pending)return '正在处理上一次请求。'
 return ''
}
function explain(){
 const reason=canChange(current)
 if(retry){
   $('explain').textContent='请在目标电脑退出持有此会话的桌面端或 CLI，保留工作台和此页面。检测到桌面端退出后自动重试一次。'
   $('apply').disabled=true
   return
 }
 $('explain').textContent=reason||'更改会保存在此会话，影响后续消息，不修改其他会话。可选项来自目标设备的模型目录，实际可用性取决于账号。'
 $('apply').disabled=!!reason||!$('model').value||!$('effort').value
}
function fillLevels(){
 const s=current.settings,model=s.choices.find(m=>m.model===$('model').value)
 const levels=model?.levels||[]
 $('effort').replaceChildren(...levels.map(v=>new Option(levelName(v)+' · '+v,v)))
 const preferred=model?.model===s.model?s.effort:model?.default
 if(levels.includes(preferred))$('effort').value=preferred
 else if(levels.includes(model?.default))$('effort').value=model.default
 explain()
}
$('model').onchange=fillLevels
$('dismiss').onclick=()=>$('settings').close()
$('tune').onclick=()=>{
 const s=current.settings
 if(!s)return
 $('applied').textContent=''
 $('target').textContent=device().name+' / '+current.entry.project+' · '+current.entry.label
 $('model').replaceChildren(...s.choices.map(m=>new Option(m.name,m.model)))
 if(s.choices.some(m=>m.model===s.model))$('model').value=s.model
 else $('model').add(new Option('请选择模型','',true,true),0)
 fillLevels()
 $('settings').showModal()
}
$('options').onsubmit=async event=>{
 event.preventDefault()
 await saveSettings(false)
}
async function saveSettings(retried){
 const t=current,model=$('model').value,effort=$('effort').value
 if(!model||!effort||canChange(t)){explain();return}
 pending=true;compose()
 $('applied').textContent='正在通过目标设备的 Codex 保存并核对…'
 for(const id of ['model','effort','apply','dismiss'])$(id).disabled=true
 try{
   const {result}=await api('settings',{id:t.device,thread:t.entry.id,model,effort})
   if(current!==t)return
   if(result==='会话写锁占用'){
     if(!retried&&device().state==='已打开'){
       retry={t,until:Date.now()+180000}
       $('dismiss').textContent='取消等待'
       $('applied').textContent='原会话仍由其他进程占用。切换聊天窗口不会释放写锁。最多等待 3 分钟。'
     }else $('applied').textContent='原会话仍被占用。请确认对应的 Codex 桌面端或 CLI 已完全退出后再应用。'
   }else $('applied').textContent=result
   if(result==='已保存'){
     Object.assign(t.settings,{model,effort})
     showPreferences(t);t.version=''
     receipts.set(t.key,'已保存会话设置')
     $('settings').close()
   }
   read(t)
 }catch(e){$('applied').textContent=e.message+'，请刷新核实后再试。'}
 finally{
   pending=false
   for(const id of ['model','effort','dismiss'])$(id).disabled=false
   if(retry)$('model').disabled=$('effort').disabled=true
   if(current===t)explain()
   compose()
 }
}

setInterval(()=>{
 if(!retry)return
 if(!logged||current!==retry.t||!$('settings').open){cancelRetry();return}
 if(Date.now()>retry.until||current.running||current.queued||current.entry.archived){
   cancelRetry();$('applied').textContent='已停止等待，未更改设置。';explain();return
 }
 if(!document.hidden&&connected&&device()?.online&&device().state==='未打开'&&!pending){
   cancelRetry()
   saveSettings(true)
 }
},1000)
