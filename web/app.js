const $=id=>document.getElementById(id)
const icons={
 refresh:'M20 11a8 8 0 1 0-2 6M20 4v7h-7',
 up:'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5',
 down:'M12 3v13m-5-5 5 5 5-5M4 16v4h16v-4',
 folder:'M2 6q0-2 2-2h5l3 3h8q2 0 2 2v9q0 2-2 2H4q-2 0-2-2Z',
 terminal:'M3 4h18v16H3zM7 9l3 3-3 3m6 0h4',
 send:'M3 10 21 3l-7 18-3-8zM11 13 21 3',
 cloud:'M7 18H6a5 5 0 0 1-1-10 7 7 0 0 1 13 1 4.5 4.5 0 0 1 0 9h-1M12 21V11m-4 4 4-4 4 4',
 monitor:'M2 4h20v13H2zM12 17v4m-5 0h10',
 file:'M5 2h9l5 5v15H5zM14 2v6h5M9 13h6m-6 4h4',
 go:'M9 5l7 7-7 7'
}
function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),p=document.createElementNS(svg.namespaceURI,'path')
 for(const [k,v] of Object.entries({viewBox:'0 0 24 24',stroke:'currentColor',fill:'none','stroke-width':1.7,'stroke-linecap':'round','stroke-linejoin':'round'}))svg.setAttribute(k,v)
 p.setAttribute('d',icons[name]);svg.append(p);return svg}
document.querySelectorAll('i').forEach(i=>i.append(icon(i.dataset.icon)))
function el(tag,cls='',text=''){const e=document.createElement(tag);e.className=cls;e.textContent=text;return e}
let dir='',devices=[],timer,busy=false,online=false,seq=0
const join=name=>[dir,name].filter(Boolean).join('/')
const size=n=>{let i=0;while(n>=1024&&i<4){n/=1024;i++}return +n.toFixed(1)+' '+['B','KiB','MiB','GiB','TiB'][i]}
function toast(t){clearTimeout(timer);$('toast').textContent=t;$('toast').hidden=false;timer=setTimeout(()=>$('toast').hidden=true,4500)}
function logged(v){online=v;document.querySelector('main').hidden=$('manage').hidden=$('logout').hidden=!v;$('login').hidden=v}
async function api(route,data){
 const res=await fetch('/'+route,data?{method:'POST',headers:{'X-DT':1,'Content-Type':'application/json'},body:JSON.stringify(data)}:{})
 if(res.status===401){if(online){$('modal').close();location.replace('/')}logged(false)}
 const obj=await res.json()
 if(!res.ok)throw Error(obj.error)
 return obj
}
$('cancelDialog').onclick=()=>$('modal').close('cancel')
function ask(title,message,field=false){
 const modal=$('modal')
 modal.querySelector('h2').textContent=title
 modal.querySelector('p').textContent=message
 $('field').placeholder='文件夹名称';$('field').maxLength=100; $('field').required=field;$('field').hidden=!field;$('field').value=''
 modal.querySelector('[type=submit]').textContent=title==='设备备注'?'保存':'确认'
 modal.returnValue='';modal.showModal()
 return new Promise(resolve=>modal.onclose=()=>resolve(modal.returnValue==='ok'?(field?$('field').value.trim():true):false))
}
$('login').onsubmit=async e=>{
 e.preventDefault()
 try{await api('login',{key:$('key').value.trim(),trust:$('trust').checked});$('key').value='';$('err').textContent='';await refresh()}catch(e){$('err').textContent=e.message}
}
$('logout').onclick=async()=>{await api('logout',{});location.reload()}
$('pair').onclick=()=>location.assign('/join')
function options(select,rows,empty){
 const value=select.value
 select.replaceChildren(...rows.map(([text,id])=>new Option(text,id)))
 if(!rows.length)select.add(new Option(empty,''))
 if(rows.some(x=>x[1]===value))select.value=value
}
function choose(){
 const d=devices.find(d=>d.id===$('device').value)
 $('host').textContent=d?.name||''
 $('projects').replaceChildren()
 for(const row of d?.projects||[]){
   const item=el('div','row file')
   item.append(el('b','',row.name),el('small','',row.branch),el('span','spacer'),el('small','',row.summary))
   $('projects').append(item)
 }
 if(!d?.projects?.length)$('projects').append(el('p','empty',d?.online?'暂未发现项目':'设备离线'))
 const threads=d?.state==='已打开'?d.threads.filter(t=>!t.archived):[]
 const old=$('thread').value
 options($('thread'),threads.map(t=>[t.project+' / '+t.label,t.id]),'没有可用会话')
 if(threads.length && !threads.some(t=>t.id===old))$('thread').add(new Option('选择已有会话','',true,true),0)
 if(threads.length && !threads.some(t=>t.id===old))$('thread').value=''
 $('thread').disabled=!threads.length
 $('send').disabled=busy||!threads.length||!$('thread').value
 $('help').textContent=threads.length?'消息将加入所选会话的队列。可在「Codex 对话」查看进度和回复。':(!d?.online?'设备离线，请检查连接。':'Codex '+d.state+'。请确认桌面端已打开、有会话且 CLI 支持 queue。')
 for(const b of $('devices').children)b.classList.toggle('active',b.dataset.id===d?.id)
}
$('device').onchange=choose
$('thread').onchange=()=>{$('send').disabled=busy||!$('thread').value}
let allowed=false
async function state(force=false){
 const s=await api('state');logged(true)
 $('manage').hidden=!s.owner
 $('pair').textContent=s.pending?'待审批 · '+s.pending:'＋ 接入设备'
 document.querySelector('.files').hidden=!s.files
 $('locked').hidden=s.files
 const reload=s.files&&(!allowed||force)
 allowed=s.files
 if(!allowed)$('files').replaceChildren()
 if(reload)await list()
 $('free').textContent='可用 '+size(s.free)
 if(JSON.stringify(devices.map(({at,...d})=>d))===JSON.stringify(s.devices.map(({at,...d})=>d))&&devices.length)return
 devices=s.devices
 $('count').textContent=devices.filter(d=>d.online).length+' / '+devices.length+' 在线'
 $('devices').replaceChildren()
 options($('device'),devices.map(d=>[d.name+' · '+d.state,d.id]),'正在连接')
 for(const d of devices){
   const b=el('button','unit'),badge=el('span','badge'),meta=el('span','meta'),sub=el('small')
   b.dataset.id=d.id;badge.append(icon('monitor'))
   sub.append(el('span','dot'+(d.online?' on':'')),d.online?d.os+' 在线 · Codex '+d.state:'离线')
   meta.append(el('b','',d.name),sub);b.append(badge,meta)
   b.onclick=()=>{$('device').value=d.id;choose();if(innerWidth<821)$('compose').scrollIntoView({behavior:'smooth'})}
   $('devices').append(b)
 }
 choose()
}
$('compose').onsubmit=async e=>{
 e.preventDefault()
 const id=$('device').value,thread=$('thread').value,text=$('text').value.trim(),d=devices.find(d=>d.id===id)
 const title=$('thread').selectedOptions[0].text
 if(!text||busy||!await ask('确认发送到 '+d.name,title+'\n\n'+text+'\n\n该设备将按原会话权限处理此消息。'))return
 busy=true;$('send').disabled=true;$('receipt').textContent='正在等待 '+d.name+' 回执…'
 try{const r=await api('send',{id,thread,text});$('receipt').textContent=d.name+' · '+r.result
 if(r.result==='已入队'&&$('text').value.trim()===text)$('text').value=''}
 catch(e){$('receipt').textContent=e.message+'，请先检查原会话，避免重复发送。'}
 finally{busy=false;choose()}
}
async function list(target=dir){
 const index=++seq
 const files=await api('list?path='+encodeURIComponent(target))
 if(index!==seq)return
 dir=target
 $('path').replaceChildren()
 const parts=dir?dir.split('/'):[]
 ;['共享目录',...parts].forEach((name,i)=>{
   const b=el('button','',name);b.onclick=()=>list(parts.slice(0,i).join('/')).catch(e=>toast(e.message))
   if(i)$('path').append('/');$('path').append(b)
 })
 $('files').replaceChildren()
 if(!files.length)$('files').append(el('p','empty','此文件夹为空'))
 for(const f of files){
   const row=el('div','row file'),meta=el('div','meta'),badge=el('div','badge'+(f.folder?' dir':'')),action=el(f.folder?'button':'a','download')
   badge.append(icon(f.folder?'folder':'file'))
   meta.append(el('b','',f.name),el('small','',(f.folder?'文件夹':size(f.size))+' · '+new Date(f.time).toLocaleString('zh-CN',{hour12:false})))
   const target=join(f.name)
   action.append(icon(f.folder?'go':'down'))
   action.setAttribute('aria-label',(f.folder?'打开':'下载')+f.name)
   if(f.folder){row.onclick=()=>list(target).catch(e=>toast(e.message));row.classList.add('folder')}
   else{action.href='/download?path='+encodeURIComponent(target);action.download=f.name}
   row.append(badge,meta,el('span','spacer'),action);$('files').append(row)
 }
}
$('mkdir').onclick=async()=>{
 const name=await ask('新建文件夹',dir||'共享目录',true)
 if(name)try{await api('mkdir?'+new URLSearchParams({path:dir,name}),{});await list()}catch(e){toast(e.message)}
}
$('upload').onclick=$('drop').onclick=()=>$('picker').click()
$('picker').onchange=()=>{upload([...$('picker').files]);$('picker').value=''}
$('drop').ondragover=e=>{e.preventDefault();$('drop').classList.add('over')}
$('drop').ondragleave=()=>$('drop').classList.remove('over')
$('drop').ondrop=e=>{e.preventDefault();$('drop').ondragleave();upload([...e.dataTransfer.files])}
async function upload(files){
 if(!$('progress').hidden||!files.length)return
 const folder=dir,failed=[]
 $('progress').hidden=false;$('upload').disabled=$('drop').disabled=true
 for(const [i,f] of files.entries()){
  $('note').textContent=(i+1)+' / '+files.length+' · '+f.name
  const bar=document.querySelector('progress');bar.value=0
  await new Promise(resolve=>{
    const x=new XMLHttpRequest()
    x.open('POST','/upload?'+new URLSearchParams({path:folder,name:f.name}))
    x.setRequestHeader('X-DT','1')
    x.upload.onprogress=e=>bar.value=100*e.loaded/(e.total||1)
    x.responseType='json'
    x.onloadend=()=>{if(x.status!==200)failed.push(f.name+' · '+(x.response?.error||'传输失败'));resolve()}
    x.send(f)
  })
 }
 $('progress').hidden=true;$('upload').disabled=$('drop').disabled=false
 if(failed.length)toast(failed.join('，'));else toast(files.length+' 个文件已上传')
 refresh()
}
let lastLan='',lanSeq=0
async function editLan(row){
 const modal=$('modal')
 const pending=ask('设备备注',row.mac+' · 保存空白可清除备注',true)
 const field=$('field')
 field.placeholder='例如 Apple Watch'
 field.maxLength=48
 field.required=false
 field.value=row.name||''
 field.focus()
 const name=await pending
 if(name===false)return
 try{await api('lan/name',{mac:row.mac,name});await loadLan();toast('备注已更新')}
 catch(e){toast(e.message)}
}
async function loadLan(){
 if(!online||document.hidden)return
 const seq=++lanSeq
 try{
   const {at,rows}=await api('lan')
   if(seq!==lanSeq)return
   const pending=rows.filter(r=>!r.name&&r.status!=='本机').length
   $('lanCount').textContent=rows.length+' 条记录'+(pending?' · '+pending+' 待确认':'')
   $('lanTime').textContent=new Date(at).toLocaleTimeString('zh-CN',{hour12:false})+' 更新'
   const version=JSON.stringify(rows)
   if(lastLan===version)return
   lastLan=version
   const list=$('lanRows')
   list.replaceChildren()
   for(const row of rows){
     const box=el('div','lanRow')
     const meta=el('div','lanName')
     meta.append(el('b','',row.name||(row.status==='本机'?'本机':'待确认设备')),el('small','',row.status))
     const address=el('div','lanAddress')
     address.append(el('span','',row.ip),el('small','',row.mac+(row.privateMac?' · 本地管理地址':'')))
     const time=el('small','lanDate','最近记录 '+new Date(row.last).toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false}))
     const edit=el('button','',row.name?'修改备注':'添加备注')
     edit.onclick=()=>editLan(row)
     edit.setAttribute('aria-label',row.ip+' '+edit.textContent)
     box.append(meta,address,time,edit)
     list.append(box)
   }
   if(!rows.length)list.append(el('p','empty','当前没有可显示的缓存记录'))
 }catch(e){$('lanTime').textContent='更新失败';$('lanCount').textContent='';lastLan='';$('lanRows').replaceChildren(el('p','',e.message))}
}
setInterval(loadLan,15000)
async function refresh(){
 try{await state(true);loadLan()}catch(e){if(online)toast(e.message);else logged(false)}
}
$('refresh').onclick=refresh
refresh()
setInterval(()=>{if(online&&!document.hidden)state().catch(()=>{$('count').textContent='连接中断';$('send').disabled=true;devices=[]})},6000)
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&online)refresh()})
