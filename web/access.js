'use strict'
const $=id=>document.getElementById(id)
const el=(tag,s)=>{const node=document.createElement(tag);node.textContent=s;return node}
const date=t=>new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false})
let ticket=null,scanned=null
async function api(path,body){
 const res=await fetch('/'+path,body?{method:'POST',headers:{'Content-Type':'application/json','X-DT':'1'},body:JSON.stringify(body)}:{})
 if(res.status===401){location.replace('/');throw Error('需要先登录')}
 const data=await res.json()
 if(!res.ok)throw Object.assign(Error(data.error),{status:res.status})
 return data
}
function error(e){$('error').textContent=e.message}
async function list(){
 const {current,rows}=await api('browsers')
 $('manager').hidden=false
 $('list').replaceChildren()
 for(const row of rows.sort((a,b)=>Number(b.id===current)-Number(a.id===current))){
   const here=current===row.id
   const box=el('article',''),info=el('div',''),button=el('button',here?'退出':'撤销')
   info.append(el('b',row.label+(here?' · 当前':'')),el('small',row.ip+' · '+(row.trusted?'长期信任':'临时登录')),el('small','最近使用 '+date(row.seen)+' · 授权于 '+date(row.created)))
   button.onclick=async()=>{
     const modal=$('ask')
     $('detail').textContent=row.label+' · '+row.ip+(here?'，确认后此浏览器将退出。':'，确认后此浏览器无法再访问工作台。')
     modal.returnValue='';modal.showModal()
     await new Promise(r=>modal.onclose=r)
     if(modal.returnValue!=='ok')return
     try{await api('revoke',{id:row.id});if(here)location.replace('/');else await list()}catch(e){error(e)}
   }
   if(row.computer===''){
     const grant=el('button',row.files?'关闭网页文件':'允许网页文件')
     grant.onclick=async()=>{if(confirm(grant.textContent+' · '+row.ip+'？'))try{await api('members/files',{id:row.id,allow:!row.files});await list()}catch(e){error(e)}}
     info.append(grant)
   }
   box.append(info,button);$('list').append(box)
 }
}
function reset(note){
 ticket=scanned=null
 $('new').hidden=false;$('cancel').hidden=$('code').hidden=$('who').hidden=true
 $('allow').disabled=false;$('note').textContent=note
 $('code').querySelector('canvas').width=600
}
function draw(pixels){
 const canvas=document.querySelector('canvas'),n=pixels.length,scale=Math.floor(600/(n+8))
 canvas.width=canvas.height=(n+8)*scale
 const ctx=canvas.getContext('2d')
 ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#071c18'
 pixels.forEach((row,y)=>[...row].forEach((p,x)=>{if(p==='1')ctx.fillRect((x+4)*scale,(y+4)*scale,scale,scale)}))
}
$('new').onclick=async()=>{
 $('new').disabled=true;$('error').textContent=''
 try{
   const data=await api('qr/create',{})
   reset('');ticket=data;draw(data.pixels)
   $('new').hidden=true;$('cancel').hidden=$('code').hidden=false
   tick();watch(ticket)
 }catch(e){error(e)}finally{$('new').disabled=false}
}
function tick(){
 if(!ticket)return
 const s=Math.ceil((ticket.until-Date.now())/1000)
 if(s<=0)reset('二维码已过期，请重新生成')
 else $('left').textContent=s+' 秒内有效 · 限一台设备'
}
async function watch(t){
 if(ticket!==t)return
 try{
   const data=await api('qr/status',{id:t.id})
   if(ticket!==t)return
   if(data.code){
     scanned=data
     $('code').hidden=true;$('who').hidden=false
     $('browser').textContent=data.label
     $('from').textContent=data.ip+' · '+(data.trust?'长期信任':'临时登录')
     $('digits').textContent=data.code
   }
   if(data.approved){
     $('note').textContent='已确认，等待新设备登录…'
     $('allow').disabled=true
   }
 }catch(e){
   if(ticket!==t)return
   if(e.status===410){reset('此次登录请求已结束');list().catch(error);return}
   error(e)
 }
 setTimeout(()=>watch(t),1300)
}
$('allow').onclick=async()=>{
 if(!ticket||!scanned)return
 $('allow').disabled=true
 try{await api('qr/approve',{id:ticket.id,code:scanned.code});$('note').textContent='已确认，等待新设备登录…'}
 catch(e){error(e);$('allow').disabled=false}
}
$('cancel').onclick=async()=>{
 if(!ticket)return
 try{await api('qr/cancel',{id:ticket.id});reset('已取消')}catch(e){error(e)}
}
$('reload').onclick=()=>list().catch(error)
function scan(){
 const [id,secret]=location.hash.slice(1).split('.')
 history.replaceState(null,'','/scan')
 $('scanner').hidden=false
 if(!id||!secret){$('claim').disabled=true;error(Error('请重新扫描已登录工作台上的二维码'));return}
 $('claim').onclick=async()=>{
   $('claim').disabled=true
   try{
     const {claim,code}=await api('qr/claim',{id,secret,trust:$('trust').checked})
     $('check').hidden=false;$('match').textContent=code;$('claim').hidden=true;$('trust').disabled=true
     async function poll(){
       try{
         const result=await api('qr/redeem',{id,claim})
         if(result.ok){location.replace('/');return}
       }catch(e){error(e);if(e.status){$('check').hidden=true;return}}
       setTimeout(poll,1300)
     }
     poll()
   }catch(e){error(e);$('claim').disabled=false}
 }
}
if(location.pathname==='/scan')scan()
else{
 list().catch(error)
 setInterval(tick,1000)
 setInterval(()=>{if(!document.hidden&&!$('ask').open)list().catch(error)},12000)
}
