"""Exercise native settings persistence on a synthetic session without model calls."""
import json, os, tempfile, subprocess, uuid, datetime, pathlib, shutil, sqlite3
base=pathlib.Path(__file__).resolve().parent
cli='/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex'
with tempfile.TemporaryDirectory() as tmp:
    home=pathlib.Path(tmp).resolve()
    app=home/'.codex'
    env=dict(HOME=str(home),CODEX_HOME=str(app),TMPDIR=tmp,PATH=os.environ['PATH'])
    now=datetime.datetime.now(datetime.timezone.utc)
    ts=now.strftime('%Y-%m-%dT%H:%M:%S.000Z')
    folder=app/'sessions'/now.strftime('%Y/%m/%d')
    folder.mkdir(parents=True)
    i=str(uuid.uuid4())
    f=folder/('rollout-'+now.strftime('%Y-%m-%dT%H-%M-%S')+'-'+i+'.jsonl')
    events=[('session_meta',dict(id=i,timestamp=ts,cwd=str(home),originator='codex_cli_rs',cli_version='0.161.0',source='cli',model_provider='openai',base_instructions={'text':'Local probe'})),('event_msg',dict(type='task_started',turn_id=i)),('event_msg',dict(type='user_message',message='Test',images=[],local_images=[],text_elements=[])),('event_msg',dict(type='task_complete',turn_id=i,last_agent_message=None))]
    f.write_text(''.join(json.dumps(dict(timestamp=ts,type=t,payload=v))+'\n' for t,v in events))
    def execute(while_locked=None):
        p=subprocess.Popen([cli,'app-server'],cwd=home,env=env,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True)
        try:
            for n,(method,params) in enumerate([('initialize',dict(clientInfo=dict(name='probe',version='1'))),('thread/list',{}),('thread/resume',dict(threadId=i,excludeTurns=True))],1):
                print(json.dumps(dict(id=n,method=method,params=params)),file=p.stdin,flush=True)
                for line in p.stdout:
                    obj=json.loads(line)
                    if obj.get('id')==n:break
                assert 'error' not in obj,obj.get('error')
                if n==1:print('{"method":"initialized"}',file=p.stdin,flush=True)
            if while_locked:while_locked()
            return obj['result']
        finally:
            p.stdin.close()
            p.wait(8)
    execute()
    if not (app/'thread_history_1.sqlite').exists():
        c=sqlite3.connect(app/'thread_history_1.sqlite')
        c.executescript('create table thread_turns(thread_id text, turn_id text,rollout_ordinal int,status text,started_at int,completed_at int);create table thread_items(thread_id text,turn_id text,rollout_ordinal int,item_type text,created_at_ms int,item_json text)')
        c.close()
    shutil.copyfile(pathlib.Path.home()/'.codex/models_cache.json',app/'models_cache.json')
    env['SYNTHETIC']=i
    def check_locked():
        subprocess.run(['node','--input-type=module','-e',"""
import {applySettings} from './agent.mjs'
import assert from 'node:assert/strict'
const result=await applySettings({thread:process.env.SYNTHETIC,model:'gpt-6.2-sol',effort:'high'})
assert.equal(result,'会话写锁占用')
console.log('PASS: native busy writer correctly detected')
"""],cwd=base,env=env,check=True,timeout=22)
    execute(check_locked)
    subprocess.run(['node','--input-type=module' ,'-e',"""
import {applySettings,history,queue} from './agent.mjs'
import assert from 'node:assert/strict'
const thread=process.env.SYNTHETIC
const params={thread,model:'gpt-6.2-sol',effort:'high'}
const snap=history({thread})
console.log('isolated snapshot',snap.error,snap.turns?.length,snap.settings?.choices.length)
assert.match(await applySettings({...params,effort:'fake'}),/不支持/)
assert.equal(await queue({...params,kind:'settings'}),'已保存')
"""],cwd=base,env=env,check=True,timeout=22)
    result=execute()
    assert (result['model'],result['reasoningEffort'])==('gpt-6.2-sol','high')
    print('PASS: settings persisted after fresh app-server resume')
