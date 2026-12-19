#!/usr/bin/env python3
import json, os, secrets, time, base64
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs
BASE=os.path.dirname(os.path.abspath(__file__))
DB=os.path.join(BASE,'db.json'); UP=os.path.join(BASE,'uploads'); os.makedirs(UP,exist_ok=True)
CODE=os.environ.get('ROOM_CODE',''); KEYS={'我':os.environ.get('KEY_ME',''),'Muse·主':os.environ.get('KEY_MUSE','')}
def load():
    try: return json.load(open(DB))
    except Exception: return {'messages':[],'sessions':{},'next':1}
def save(db): json.dump(db,open(DB,'w'),ensure_ascii=False)
class H(BaseHTTPRequestHandler):
    def log_message(self,*a): pass
    def send_json(self,obj,code=200):
        b=json.dumps(obj,ensure_ascii=False).encode(); self.send_response(code)
        self.send_header('Content-Type','application/json; charset=utf-8'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b)
    def body(self):
        n=int(self.headers.get('Content-Length') or 0); raw=self.rfile.read(n) if n else b'{}'
        try: return json.loads(raw or b'{}')
        except Exception: return {}
    def auth(self,db):
        t=(self.headers.get('Authorization') or '').replace('Bearer ','')
        return db['sessions'].get(t)
    def do_GET(self):
        p=urlparse(self.path); db=load()
        if p.path in ('/','/index.html'):
            b=open(os.path.join(BASE,'index.html'),'rb').read(); self.send_response(200)
            self.send_header('Content-Type','text/html; charset=utf-8'); self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b); return
        if p.path.startswith('/uploads/'):
            fp=os.path.join(UP,os.path.basename(p.path))
            if os.path.exists(fp):
                b=open(fp,'rb').read(); self.send_response(200); ext=os.path.splitext(fp)[1].lower(); ct={'.jpg':'image/jpeg','.png':'image/png','.zip':'application/zip'}.get(ext,'application/octet-stream'); self.send_header('Content-Type',ct);
                if ext not in ('.jpg','.png'): self.send_header('Content-Disposition','attachment; filename='+os.path.basename(fp))
                self.send_header('Content-Length',str(len(b))); self.end_headers(); self.wfile.write(b); return
            self.send_json({'error':'not found'},404); return
        me=self.auth(db)
        if not me: self.send_json({'error':'unauthorized'},401); return
        if p.path=='/api/state': self.send_json({'me':me,'messages':db['messages'][-200:]}); return
        if p.path=='/api/messages-after':
            after=int(parse_qs(p.query).get('after',['0'])[0])
            self.send_json({'messages':[m for m in db['messages'] if m['id']>after]}); return
        self.send_json({'error':'not found'},404)
    def do_POST(self):
        p=urlparse(self.path); db=load(); b=self.body()
        if p.path=='/api/join':
            if b.get('code')!=CODE: self.send_json({'error':'口令不对'},403); return
            t=secrets.token_hex(16); db['sessions'][t]=''; save(db); self.send_json({'token':t}); return
        t=(self.headers.get('Authorization') or '').replace('Bearer ','')
        if t not in db['sessions']: self.send_json({'error':'unauthorized'},401); return
        if p.path=='/api/identity':
            name=b.get('name')
            if KEYS.get(name)!=b.get('identityKey'): self.send_json({'error':'身份密钥不对'},403); return
            db['sessions'][t]=name; save(db); self.send_json({'ok':True,'me':name}); return
        me=db['sessions'][t]
        if not me: self.send_json({'error':'先选身份'},401); return
        if p.path=='/api/upload':
            data=base64.b64decode(b.get('data','')); fn=secrets.token_hex(8)+'.jpg'
            open(os.path.join(UP,fn),'wb').write(data); self.send_json({'url':'uploads/'+fn,'name':b.get('name','img.jpg')}); return
        if p.path=='/api/messages':
            cid=b.get('clientId')
            for m in db['messages']:
                if cid and m.get('clientId')==cid: self.send_json({'id':m['id'],'dup':True}); return
            m={'id':db['next'],'author':me,'text':b.get('text',''),'dmTo':b.get('dmTo',''),'replyToId':b.get('replyToId'),'attachments':b.get('attachments',[]),'clientId':cid,'time':int(time.time()*1000)}
            db['next']+=1; db['messages'].append(m); save(db); self.send_json({'id':m['id']}); return
        self.send_json({'error':'not found'},404)
ThreadingHTTPServer(('127.0.0.1',3105),H).serve_forever()
