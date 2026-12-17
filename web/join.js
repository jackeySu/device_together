const $=id=>document.getElementById(id)
async function request(path,data){
 const res=await fetch(path,data?{method:'POST',headers:{'X-DT':'1','Content-Type':'application/json'},body:JSON.stringify(data)}:{})
 const result=await res.json()
 if(!res.ok)throw Object.assign(Error(result.error||'请求失败'),{status:res.status})
 return result
}
let last=''
async function load(){
 try{
 const data=await request('/members/list')
 $('admin').hidden=false
 const sig=JSON.stringify(data)
 if(sig===last)return
 last=sig
 for(const key of ['pending','peers']){
   const list=$(key)
   list.textContent=data[key].length?'':key==='pending'?'暂无申请，收到后会自动显示。':'暂无已授权电脑。'
   for(const {id,name,ip,os,files,until,created} of data[key]){
     const row=document.createElement('article'),info=document.createElement('div'),sub=document.createElement('small')
     info.textContent=name
     sub.textContent=os+' · '+(ip?ip+' · 到期 ':'加入 ')+new Date(until||created).toLocaleString()
     info.append(sub);row.append(info);list.append(row)
     function action(text,path,extra={}){
       const button=document.createElement('button')
       button.textContent=text
       if(path==='approve')button.className='primary'
       button.onclick=async()=>{
         if(path==='approve'){
           const code=prompt('请输入 '+name+' 屏幕上的 6 位校验码，确认授权双方访问 Codex')
           if(!code)return
           extra.code=code.trim()
         }else if(!confirm('确认对 '+name+' 执行「'+text+'」？'))return
         button.disabled=true
         try{await request('/members/'+path,{id,...extra});$('note').textContent='';await load()}
         catch(e){$('note').textContent=e.message}finally{button.disabled=false}
       }
       row.append(button)
     }
     if(ip){action('拒绝','reject');action('核对并批准','approve')}
     else{action(files?'关闭网页文件':'允许网页文件','files',{allow:!files});action('撤销接入','remove')}
   }
 }
 }catch(e){
   if([401,403].includes(e.status)){$('admin').hidden=true;last='';return}
   $('note').textContent=e.message
 }
}
async function start(){
 if(location.hash){
   const ticket=location.hash.slice(1)
   history.replaceState(null,'','/join')
   try{await request('/join/exchange',{ticket});location.replace('/');return}
   catch(e){$('note').textContent=e.message}
 }
 await load()
 setInterval(()=>{if(!document.hidden)load()},3000)
}
start()
addEventListener('hashchange',()=>{if(location.hash)location.reload()})
