"""Isolated Codex import probe. Only synthetic data, no turn/start, no account."""
import os, tempfile, json, subprocess, uuid, datetime, shutil, threading, queue
from pathlib import Path
def probe(binary):
 with tempfile.TemporaryDirectory() as tmp:
    home=Path(tmp).resolve()
    repo=home/'project'
    repo.mkdir()
    target=home/'moved-project'
    target.mkdir()
    env=dict(HOME=tmp,CODEX_HOME=str(home/'.codex'),PATH=os.environ['PATH'],TMPDIR=tmp)
    now=datetime.datetime.now(datetime.timezone.utc)
    ts=now.strftime('%Y-%m-%dT%H:%M:%S.000Z')
    folder=home/'.codex'/'sessions'/now.strftime('%Y/%m/%d')
    folder.mkdir(parents=True)
    ids={}
    for fmt in ['plain','compressed']:
        if fmt=='compressed' and not shutil.which('zstd'):continue
        i=str(uuid.uuid4())
        ids[i]=fmt
        path=folder/('rollout-'+now.strftime('%Y-%m-%dT%H-%M-%S')+'-'+i+'.jsonl')
        events=[('session_meta',dict(id=i,timestamp=ts,cwd=str(repo),originator='codex_cli_rs',cli_version='0.161.0',source='cli',model_provider='openai',base_instructions={'text':'Local probe'})),('event_msg',dict(type='task_started',turn_id=i)),('response_item',dict(type='message',role='user',content=[dict(type='input_text',text='Synthetic hello')])),('event_msg',dict(type='user_message',message='Synthetic hello',images=[],local_images=[],text_elements=[])),('event_msg',dict(type='task_complete',turn_id=i,last_agent_message=None))]
        path.write_text(''.join(json.dumps(dict(timestamp=ts,type=t,payload=v))+'\n' for t,v in events))
        if fmt=='compressed':subprocess.run(['zstd','-q','--rm',str(path)],check=True)
    p=subprocess.Popen([binary,'app-server'],cwd=repo,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
    q=queue.Queue()
    def listen():
        for line in p.stdout:q.put(json.loads(line))
        q.put(None)
    threading.Thread(target=listen,daemon=True).start()
    def rpc(method,params,idx):
        print(json.dumps(dict(method=method,params=params,id=idx)),file=p.stdin,flush=True)
        while True:
            r=q.get(timeout=12)
            if not r:raise RuntimeError('server stopped')
            if r.get('id')==idx:
                if 'error' in r: print(method,str(r['error'])[:220])
                return r.get('result',{})
    try:
        rpc('initialize',dict(clientInfo=dict(name='probe',version='1.0')),1)
        print('{"method":"initialized"}',file=p.stdin,flush=True)
        for step in ['before','after']:
            data=rpc('thread/list',{},2 if step=='before' else 6).get('data',[])
            print(step,[ids.get(x['id'],'unknown') for x in data])
            if step=='before':
                for idx,i in enumerate(ids,3):
                    r=rpc('thread/read',dict(threadId=i,includeTurns=True),idx).get('thread',{})
                    print(ids[i],r.get('id')==i,r.get('cwd')==str(repo),len(r.get('turns',[])),'Synthetic hello' in json.dumps(r.get('turns',[])))
        for idx,i in enumerate(ids,7):
            r=rpc('thread/resume',dict(threadId=i,cwd=str(target)),idx).get('thread',{})
            print('resume',ids[i],r.get('id')==i,'Synthetic hello' in json.dumps(r.get('turns',[])),r.get('cwd')==str(target))
    finally:
        p.terminate()
        try:p.wait(3)
        except subprocess.TimeoutExpired:p.kill();p.wait()
if __name__=='__main__':
 import sys
 probe(sys.argv[1] if len(sys.argv)>1 else 'codex')
