import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import fs from 'node:fs'
import os from 'node:os'
import {isIPv4} from 'node:net'
const run=promisify(execFile)
const macPattern=/^(?:[0-9a-f]{1,2}:){5}[0-9a-f]{1,2}$/i
const number=ip=>ip.split('.').reduce((n,x)=>n*256+Number(x),0)
export function neighbors(output,local,mask){
  const found=new Map()
  const network=number(local)&number(mask)
  for(const line of output.split('\n')){
    const m=line.match(/\(([\d.]+)\) at ([\da-f:]+) on /i)
    if(!m||!isIPv4(m[1])||!macPattern.test(m[2]))continue
    const n=number(m[1])
    if((n&number(mask))!==network || (n|number(mask))===-1 || n>=0xe0000000)continue
    const mac=m[2].split(':').map(x=>x.padStart(2,'0')).join(':').toUpperCase()
    if((parseInt(mac.slice(0,2),16)&1)||mac==='00:00:00:00:00:00')continue
    found.set(mac,m[1])
  }
  return found
}
export function established(output,local){
  const peers=new Set()
  for(const line of output.split('\n')){
    const [proto,,,src,dst,state]=line.trim().split(/\s+/)
    if(proto==='tcp4'&&state==='ESTABLISHED'&&src?.startsWith(local+'.'))peers.add(dst.slice(0,dst.lastIndexOf('.')))
  }
  return peers
}
export function monitor(file,local){
  const entries=new Map()
  if(fs.existsSync(file))for(const row of JSON.parse(fs.readFileSync(file,'utf8')))entries.set(row.mac,row)
  let snapshot,flight,dirty=false
  function save(){
    fs.writeFileSync(file+'.tmp',JSON.stringify([...entries.values()]),{mode:0o600})
    fs.renameSync(file+'.tmp',file)
    dirty=false
  }
  async function sample(){
    const match=Object.entries(os.networkInterfaces()).find(([,items])=>items.some(i=>i.address===local&&!i.internal))
    if(!match||process.platform!=='darwin')throw Error('No interface')
    const [iface,items]=match
    const mask=items.find(i=>i.address===local).netmask
    const opts={timeout:3500,maxBuffer:4*1024*1024}
    const [arp,tcp]=await Promise.all([
      run('/usr/sbin/arp',['-an','-i',iface],opts),
      run('/usr/sbin/netstat',['-an','-p','tcp'],opts).catch(()=>null)
    ])
    const seen=neighbors(arp.stdout,local,mask),peers=established(tcp?.stdout||'',local)
    const at=Date.now()
    for(const [mac,ip] of seen){
      const old=entries.get(mac)
      if(!old||old.ip!==ip||at-old.last>=60000){
        entries.set(mac,{...old,mac,ip,last:at})
        dirty=true
      }
    }
    for(const [mac,e] of entries)if(!e.name&&at-e.last>30*86400000){entries.delete(mac);dirty=true}
    if(dirty)save()
    snapshot={at,seen,peers}
  }
  return {
    async list(){
      if(!snapshot || Date.now()-snapshot.at>4000){
        flight??=sample().finally(()=>flight=null)
        await flight
      }
      const {at,seen,peers}=snapshot
      const rows=[...entries.values()].map(e=>({...e,privateMac:Boolean(parseInt(e.mac.slice(0,2),16)&2),
        status:!seen.has(e.mac)?'历史记录':e.ip===local?'本机':peers.has(e.ip)?'与主机连接中':'缓存可见'}))
      rows.sort((a,b)=>Number(seen.has(b.mac))-Number(seen.has(a.mac))||number(a.ip)-number(b.ip))
      return {at,rows}
    },
    rename(mac,name){
      const row=entries.get(mac)
      if(!row||typeof name!=='string'||name.length>48||/[\x00-\x1f]/.test(name))return false
      const original=row.name
      row.name=name.trim()
      try{save()}catch(err){row.name=original;throw err}
      return true
    }
  }
}
