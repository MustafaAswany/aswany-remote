# Stands in for the other computer: answers /ping and the first steps of the connection.
import socket, threading, hashlib, base64, json
def log(s): open('fake.log','a').write(s+'\n')
def txt(o): b=json.dumps(o).encode(); return bytes([0x81,len(b)])+b
def rd(c):
    h=c.recv(2); n=h[1]&127
    if n==126: n=int.from_bytes(c.recv(2),'big')
    m=c.recv(4); d=c.recv(n); return bytes(x^m[i%4] for i,x in enumerate(d)).decode('utf8','ignore')
def go(c):
    r=b''
    while b'\r\n\r\n' not in r: r+=c.recv(4096)
    r=r.decode()
    if r.startswith('GET /ping'):
        b=json.dumps({'app':'aswany-remote','name':'Test PC','id':'fakefakefake','port':8766}); c.sendall(f'HTTP/1.1 200 OK\r\nContent-Length: {len(b)}\r\nConnection: close\r\n\r\n{b}'.encode()); c.close(); return
    k=[l for l in r.split('\r\n') if l.lower().startswith('sec-websocket-key')][0].split(':',1)[1].strip()
    a=base64.b64encode(hashlib.sha1((k+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').encode()).digest()).decode()
    c.sendall(f'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {a}\r\n\r\n'.encode()+txt({'t':'hi','nonce':'aa','name':'Test PC','id':'fakefakefake','ver':'1.0'}))
    m=rd(c); log('window said: '+m)
    if 'pairreq' in m: c.sendall(txt({'t':'needpin'})); log('code asked')
    threading.Event().wait()
s=socket.socket(); s.setsockopt(socket.SOL_SOCKET,socket.SO_REUSEADDR,1); s.bind(('127.0.0.1',8766)); s.listen(9); log('ready')
while True: threading.Thread(target=go,args=(s.accept()[0],),daemon=True).start()
