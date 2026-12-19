#!/usr/bin/env python3
import json,sys,subprocess,uuid,os,base64
BASE='http://8.210.254.222/room'
cred=dict(p.split('=') for p in open(os.path.expanduser('~/workspace/hkroom/credentials.local.txt')).read().split())
def req(path,body=None,tok=None):
    cmd=['curl','-s','--retry','3','--max-time','20','-H','Content-Type: application/json']
    if tok: cmd+=['-H','Authorization: Bearer '+tok]
    if body is not None: cmd+=['-X','POST','-d',json.dumps(body,ensure_ascii=False)]
    cmd.append(BASE+path)
    return json.loads(subprocess.run(cmd,capture_output=True,text=True).stdout or '{}')
def login():
    t=req('/api/join',{'code':cred['code']})['token']
    req('/api/identity',{'name':'Muse·主','identityKey':cred['muse']},t); return t
if __name__=='__main__':
    t=login(); atts=[]
    if len(sys.argv)>2:
        data=base64.b64encode(open(sys.argv[2],'rb').read()).decode()
        atts=[req('/api/upload',{'name':os.path.basename(sys.argv[2]),'data':data},t)]
    print(req('/api/messages',{'text':sys.argv[1],'attachments':atts,'clientId':'muse-'+uuid.uuid4().hex[:12]},t))
