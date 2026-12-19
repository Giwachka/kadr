const fs=require('fs'),http=require('http'),{DatabaseSync}=require('node:sqlite'),{randomUUID:uuid,createHash}=require('crypto')
const db=new DatabaseSync('watch.db')
db.exec('CREATE TABLE IF NOT EXISTS data(k TEXT PRIMARY KEY,v TEXT)')
function get(k,d){return JSON.parse(db.prepare('select v from data where k=?').get(k)?.v||'null')||d}
function put(k,v){db.prepare('insert or replace into data values(?,?)').run(k,JSON.stringify(v))}
const ipHits=new Map(),ipConn=new Map(),TRUST=!!process.env.TRUST_PROXY
const ipOf=(q)=>TRUST?String(q.headers['x-forwarded-for']||'').split(',').pop().trim()||q.socket.remoteAddress:q.socket.remoteAddress
setInterval(()=>ipHits.clear(),60000)
const ICE=[{urls:'stun:stun.l.google.com:19302'}]
if(process.env.TURN_URL)ICE.push({urls:process.env.TURN_URL.split(','),username:process.env.TURN_USER,credential:process.env.TURN_PASS})
const server=http.createServer((q,r)=>{
if(q.url.startsWith('/socket.io/'))return
r.setHeader('X-Content-Type-Options','nosniff');r.setHeader('Referrer-Policy','strict-origin-when-cross-origin');r.setHeader('X-Frame-Options','DENY');r.setHeader('Cache-Control','no-store, no-cache, must-revalidate, proxy-revalidate');r.setHeader('Pragma','no-cache');r.setHeader('Expires','0')
if(q.url==='/health'){r.writeHead(200);return r.end('ok')}
if(q.url==='/ice'){r.setHeader('Content-Type','application/json');return r.end(JSON.stringify(ICE))}
let f=q.url.split('?')[0].slice(1)||'index.html'
if(!/^[\w-]+\.(html|js|jpg|svg|css)$/.test(f)||!fs.existsSync('public/'+f)){r.writeHead(404);return r.end()}
r.setHeader('Content-Type',({js:'text/javascript',html:'text/html',jpg:'image/jpeg',svg:'image/svg+xml',css:'text/css'})[f.split('.')[1]])
fs.createReadStream('public/'+f).pipe(r)})
const io=require('socket.io')(server,{maxHttpBufferSize:20000,pingTimeout:20000}), online=new Map(),rooms=new Map()
function profile(id){let p=get(id,{});online.get(id)?.emit('profile',{...p,id,friends:(p.friends||[]).map(i=>({id:i,name:get(i,{}).name})),requests:(p.requests||[]).map(i=>({id:i,name:get(i,{}).name}))})}
io.use((s,n)=>{
let ip=ipOf(s.request);s.ip=ip
let h=(ipHits.get(ip)||0)+1;ipHits.set(ip,h)
if(h>30||(ipConn.get(ip)||0)>=8)return n(new Error('limit'))
n()})
io.on('connection',s=>{
ipConn.set(s.ip,(ipConn.get(s.ip)||0)+1);s.on('disconnect',()=>{let c=(ipConn.get(s.ip)||1)-1;c?ipConn.set(s.ip,c):ipConn.delete(s.ip)})
let tokens=20,last=Date.now()
let key=s.handshake.auth.key
if(typeof key!='string'||key.length<30)return s.disconnect()
let id=createHash('sha256').update(key).digest('hex'),p=get(id,{name:'Зритель '+id.slice(0,4),friends:[],requests:[]})
put(id,p);online.get(id)?.disconnect();online.set(id,s);profile(id)
let r
function sync(){io.to(r.code).emit('room',r)}
function leave(){if(!r)return
s.leave(r.code);delete r.people[id]
if(r.screen===id)r.screen=null
if(r.host===id)r.host=Object.keys(r.people)[0]
if(!r.host)rooms.delete(r.code);else sync()
r=null}
s.on('disconnect',()=>{leave();online.delete(id)})
s.on('act',({a,v}={})=>{
let now=Date.now();tokens=Math.min(20,tokens+(now-last)/200);last=now
if(tokens<1)return s.emit('errorMsg','Слишком часто. Подождите немного');tokens--
if(typeof a!=='string')return
if(a==='join'||a==='create'){
if(a==='join'&&typeof v!=='string')return
if(a==='create'&&rooms.size>=(+process.env.MAX_ROOMS||500))return s.emit('errorMsg','Сервер занят, попробуйте позже')
let code=a==='create'?uuid():v
if(a==='create')rooms.set(code,{code,host:id,people:{},chat:[],ban:[],queue:[]})
let t=rooms.get(code)
if(!t||t.ban.includes(id))return s.emit('errorMsg','Комната закрыта или доступ ограничен')
if(t===r)return
if(Object.keys(t.people).length>=(+process.env.MAX_PEOPLE||12))return s.emit('errorMsg','Комната заполнена')
leave();r=t;s.join(code);r.people[id]={name:get(id).name};sync();return}
if(a==='name'&&typeof v==='string'){p=get(id);p.name=v.trim().slice(0,24)||p.name;put(id,p);profile(id);if(r){r.people[id].name=p.name;sync()}return}
if(a==='friend'&&typeof v==='string'&&v!==id){
p=get(id);if(!p.requests.includes(v)&&!r?.people[v])return
let q=get(v);if(!q||p.friends.includes(v))return
if(p.friends.length>=200||q.friends.length>=200)return
if(p.requests.includes(v)){p.requests=p.requests.filter(i=>i!==v);p.friends.push(v);q.friends.push(id)}
else if(!q.requests.includes(id)&&q.requests.length<100)q.requests.push(id)
put(id,p);put(v,q);profile(id);profile(v);return}
if(!r)return
let host=r.host===id,control=host||r.people[id].control
if(a==='leave')return leave()
if(a==='signal'&&r.people[v?.to]&&[id,v.to].includes(r.screen))return online.get(v.to)?.emit('signal',{from:id,data:v.data})
if(a==='chat'&&typeof v==='string'&&!r.people[id].mute){r.chat.push([r.people[id].name,v.slice(0,500)]);r.chat=r.chat.slice(-80)}
if(host&&v!==id&&r.people[v]){
if(a==='host')r.host=v
if(['control','mute'].includes(a))r.people[v][a]=!r.people[v][a]
if(a==='kick'){r.ban.push(v);online.get(v)?.emit('kicked');online.get(v)?.disconnect()}}
if(control&&['media','enqueue'].includes(a)&&typeof v?.url==='string'&&/^https:\/\//.test(v.url)&&typeof v.title==='string'&&v.url.length<=500&&v.title.length<=100){
v={url:v.url,title:v.title.trim()||'Видео'}
if(a==='enqueue'){if(r.queue.length<30)r.queue.push(v)}
else{r.screen=null;r.media=v;r.state={time:0,playing:false,at:Date.now()}}}
if(control&&a==='next'&&r.queue.length){r.media=r.queue.shift();r.screen=null;r.state={time:0,playing:false,at:Date.now()}}
if(control&&a==='state'&&Number.isFinite(v?.time)){r.state={time:v.time,playing:!!v.playing,at:Date.now()};return s.to(r.code).emit('state',r.state)}
if(control&&a==='screen'){r.screen=id;r.media=null}
if(a==='stop'&&r.screen===id)r.screen=null
sync()
})})
process.on('uncaughtException',e=>console.error(e))
server.listen(process.env.PORT||3000,process.env.HOST||'0.0.0.0')
