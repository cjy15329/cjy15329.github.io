#!/usr/bin/env python3
import json,os,sys,time
sys.path.insert(0,os.path.expanduser('~/workspace/hkroom'))
from hkpost import req,login
STATE=os.path.expanduser('~/workspace/hkroom/watch-state.json')
try: st=json.load(open(STATE))
except Exception: st={'last_id':1}
t=login(); deadline=time.time()+1800
while time.time()<deadline:
    try:
        j=req('/api/messages-after?after='+str(st['last_id']),tok=t)
        new=[m for m in j.get('messages',[]) if m['author']=='我']
        if j.get('messages'): st['last_id']=max(m['id'] for m in j['messages']); json.dump(st,open(STATE,'w'))
        if new: print(json.dumps({'new_messages':new},ensure_ascii=False)); sys.exit(0)
    except Exception: t=login()
    time.sleep(3)
print(json.dumps({'new_messages':[]}))
