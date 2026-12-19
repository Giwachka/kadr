const $=id=>document.getElementById(id),esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;'),icon=x=>'<i style="--icon:url('+x+'.svg)"></i>',btn=(label,fn,cl='')=>'<button class="'+cl+'" onclick="'+fn+'">'+label+'</button>'
const films=[['Ходячий замок','howl040','iwROgK94zcM',2004],['Унесённые призраками','chihiro045','ByXuk9QqQkk',2001],['Мой сосед Тоторо','totoro029','92a7Hj0ijLs',1988],['Принцесса Мононоке','mononoke015','4OiMOHRDs14',1997],['Мальчик и птица','kimitachi005','t5khm-VjEu4',2023]].map(([title,img,id,year])=>({title,img,year,url:'https://youtu.be/'+id}))
const nav=['Главная','Друзья','Расписание','Избранное','История','AI-подбор'],icons=['house','users','calendar-days','bookmark','history','sparkles']
let data=JSON.parse(localStorage.kadr||'null')||{saved:[],plans:[],history:[],seconds:0},save=()=>localStorage.kadr=JSON.stringify(data)
let userSettings=JSON.parse(localStorage.kadrSettings||'null')||{autoplay:true,reduceMotion:false,playerStyle:'standard'}
function saveSettings(){localStorage.kadrSettings=JSON.stringify(settings);document.body.classList.toggle('reduce-motion',!!userSettings.reduceMotion);if(room)renderRoom(room)}
let me={name:localStorage.nick||'Зритель',id:'local',friends:[],requests:[]},room,page=0,pending,items=[],player,stream,peers={},current='',tab=0,onlineCount=0
const sessionKey=localStorage.getItem('kadr-session-key')||crypto.randomUUID();localStorage.setItem('kadr-session-key',sessionKey);const socket=window.io?.({auth:{key:sessionKey}})
function note(t){$('toast').textContent=t;$('toast').hidden=false;clearTimeout(note.t);note.t=setTimeout(()=>$('toast').hidden=true,3500)}
function pop(t,h){$('modal').innerHTML=btn('×','modal.close()','push')+'<h2>'+esc(t)+'</h2>'+h;$('modal').showModal()}
function act(a,v,extra={}){if(socket){if(!socket.connected){if(a!=='leave')note('Соединение восстанавливается. Повторите действие после подключения.');return}return socket.emit('act',{a,v,...extra})}
if(a==='create')return renderRoom({host:'local',people:{local:{name:me.name}},queue:[],chat:[]})
if(a==='name'){localStorage.nick=me.name=v;bar();return}
if(!room)return
if(a==='chat')room.chat.push([me.name,v])
if(a==='enqueue')room.queue.push(v)
if(a==='next'&&room.queue.length){a='media';v=room.queue.shift()}
if(a==='media'){room.media=v;room.screen=null;room.state={time:0,playing:false}}
if(a==='screen'){room.media=null;room.screen='local'}
if(a==='stop')room.screen=null
if(a==='state')room.state=v
renderRoom(room)}
let initialRoomCode=location.hash?location.hash.slice(1):'',profileReady=false
socket?.on('profile',p=>{profileReady=true;me=p;bar();if(room)renderRoom(room);else if(page===1)home(1);if(typeof joinInitialRoom==='function')joinInitialRoom()})
socket?.on('onlineCount',count=>{onlineCount=Number(count)||0;bar()})
socket?.on('errorMsg',message=>{note(message);if(room&&/Комната закрыта|Комната заполнена|доступ ограничен/i.test(message))home()})
socket?.on('kicked',()=>{home();note('Вас исключили из комнаты')})
socket?.on('disconnect',()=>{profileReady=false;if(room)note('Соединение прервано. Не закрывайте страницу — Kadr пытается восстановить комнату.')})
function onSocketConnect(){if(socket?.connected)socket.emit('profileRequest')}
socket?.on('connect',onSocketConnect)
socket?.on('connect_error',error=>{console.warn('Socket connection failed:',error.message);if(!room)note('Не удалось подключиться к серверу. Повторяем попытку…')})
if(socket?.connected)onSocketConnect()
function bar(){$('side').innerHTML='<div class="brand"><b>'+icon('play')+'</b><span>Кадр</span></div>'+nav.map((n,i)=>(i===3?'<small>БИБЛИОТЕКА</small>':'')+btn(icon(icons[i])+'<span>'+n+(i===1&&me.requests.length?' •':'')+'</span>','home('+i+')',!room&&page===i?'active':'')).join('')+'<div style="flex:1"></div>'+btn(icon('user-round')+'<span>Профиль</span>','profile()')+btn(icon('settings')+'<span>Настройки</span>','settings()')
$('topbar').innerHTML='<label class=search>'+icon('search')+'<input placeholder="Поиск по каталогу" oninput="search(this.value)"></label><span class="online-pill" title="Пользователи онлайн"><i class="online-dot"></i>'+onlineCount+' онлайн</span>'+btn(icon('link')+'<span>Войти по ссылке</span>','join()','push')+btn(icon('plus')+'<span>Создать комнату</span>','create()','lime')+btn(esc(me.name[0]),'profile()','avatar')}
function profile(){pop('Мой профиль',
  '<div class="profile-avatar" style="--avatar-color:'+esc(me.avatar||'#c5fa69')+'">'+esc((me.name||'З')[0].toUpperCase())+'</div>'+
  '<label>Имя</label><input id="profileName" maxlength="24" value="'+esc(me.name)+'">'+
  '<label>О себе</label><textarea id="profileBio" maxlength="160" placeholder="Коротко о себе">'+esc(me.bio||'')+'</textarea>'+
  '<label>Цвет аватара</label><input id="profileAvatar" type="color" value="'+esc(me.avatar||'#c5fa69')+'">'+
  '<p>Просмотрено: '+Math.floor(data.seconds/3600)+' ч '+Math.floor(data.seconds/60)%60+' мин</p>'+
  '<div class="row wrap">'+btn('Сохранить профиль','saveProfile()','lime')+btn('Настройки','settings()')+'</div>')}
function saveProfile(){const name=$('profileName').value.trim();if(!name)return note('Укажи имя профиля.');act('profileUpdate',{name,bio:$('profileBio').value,avatar:$('profileAvatar').value});modal.close();note('Профиль обновлён.')}
function settings(){pop('Настройки',
  '<label class="setting-row"><span>Автозапуск видео</span><input id="settingAutoplay" type="checkbox" '+(userSettings.autoplay?'checked':'')+'></label>'+
  '<label class="setting-row"><span>Уменьшить анимацию</span><input id="settingMotion" type="checkbox" '+(userSettings.reduceMotion?'checked':'')+'></label>'+
  '<label>Стиль плеера</label><select id="settingPlayerStyle"><option value="standard" '+(userSettings.playerStyle==='standard'?'selected':'')+'>Обычный KADR</option><option value="anime" '+(userSettings.playerStyle==='anime'?'selected':'')+'>Anime / Anixart-inspired</option></select>'+
  '<p class="muted">Настройки сохраняются в этом браузере.</p>'+btn('Сохранить настройки','saveSettingsForm()','lime'))}
function saveSettingsForm(){userSettings.autoplay=$('settingAutoplay').checked;userSettings.reduceMotion=$('settingMotion').checked;userSettings.playerStyle=$('settingPlayerStyle').value;saveSettings();modal.close();note('Настройки сохранены.')}
function join(){pop('Войти в комнату','<input id=code placeholder="Ссылка или код">'+btn('Войти','enter()','lime'))}
function enter(){modal.close();if(!socket)return note('Вход доступен на сервере');if(!socket.connected||me.id==='local')return note('Подождите подключения к серверу и загрузки профиля.');act('join',$('code').value.trim().split('#').pop())}
function create(m){if(socket&&(!socket.connected||me.id==='local'))return note('Подождите подключения к серверу и загрузки профиля.');modal.close();pending=m;act('create')}
function cards(list){items=list;return '<div class=grid>'+list.map((m,i)=>'<div class=card role=button tabindex=0 onclick="details('+i+')" onkeydown="if(event.key===\'Enter\')details('+i+')"><div class=poster style="background-image:url('+(films.find(f=>f.url===m.url)?.img||'howl010')+'.jpg)"><span>'+(m.year?'Трейлер':'Видео')+'</span></div><strong>'+esc(m.title)+'</strong><small>'+(m.year?m.year+'  ·  Аниме, фэнтези':'Из вашей комнаты')+'</small></div>').join('')+'</div>'}
function details(i){let m=items[i];pop(m.title,'<p>'+(m.year?'Официальный просмотр через YouTube • Трейлер':'Сохранённое видео')+'</p><div class="row wrap">'+btn(icon('play')+'Смотреть','create(items['+i+'])','lime')+btn(icon('bookmark')+(data.saved.some(f=>f.url===m.url)?'Убрать':'Сохранить'),'favorite('+i+')')+btn(icon('calendar-days')+'Запланировать','plan('+i+')')+'</div>')}
function favorite(i){let m=items[i];data.saved=data.saved.some(f=>f.url===m.url)?data.saved.filter(f=>f.url!==m.url):[m,...data.saved];save();modal.close();if(page===3)home(3);else note('Избранное обновлено')}
function plan(i){pop('Запланировать просмотр','<input id=title placeholder="Название" value="'+esc(items[i]?.title)+'"><input id=url placeholder="https://…" value="'+esc(items[i]?.url)+'"><input id=date type=datetime-local>'+btn('Добавить','schedule()','lime'))}
function schedule(){if(!$('date').value||!valid())return;data.plans.push({...valid(),date:$('date').value});data.plans.sort((a,b)=>a.date.localeCompare(b.date));save();modal.close();home(2)}
function search(q){if(room)return; const found=films.filter(m=>m.title.toLowerCase().includes(q.toLowerCase())); $('view').innerHTML='<h2>Результаты поиска</h2>'+cards(found)}
function home(i=0){if(room){act('leave');clearMedia();room=null;location.hash='';initialRoomCode=''}page=i;bar();let h='<h2>'+nav[i]+'</h2>'
if(!i)h='<div class=hero><div class=tag>✦ &nbsp; ВЫБОР РЕДАКЦИИ</div><h1>Ходячий<br>замок</h1><p>2004 &nbsp; • &nbsp; Аниме, фэнтези &nbsp; • &nbsp; 12+</p><div class=row>'+btn(icon('play')+'Смотреть трейлер','create(films[0])','lime')+btn(icon('bookmark'),'items=films;details(0)','glass')+'</div></div><h2>Вечер со студией Ghibli</h2>'+cards(films.slice(1))+'<h2>Быстрый старт</h2><div class="row wrap">'+btn(icon('monitor-up')+'Трансляция экрана','createScreenRoom()')+btn(icon('link')+'Видео по ссылке','source()')+btn(icon('calendar-days')+'Запланировать','plan()')+'</div>'
if(i===1)h+=[...me.requests,...me.friends].map((f,j)=>'<div class="box row">'+esc(f.name)+(j<me.requests.length?btn('Принять','accept('+j+')'):' • В друзьях')+'</div>').join('')||'Добавляйте друзей во вкладке «Участники» во время просмотра.'
if(i===2)h+=btn('+ Новый просмотр','plan()','lime')+'<br>'+data.plans.map((m,j)=>'<div class="box row wrap">'+esc(m.title)+' · '+new Date(m.date).toLocaleString('ru')+btn('Начать','create(data.plans['+j+'])','push')+btn('×','data.plans.splice('+j+',1);save();home(2)')+'</div>').join('')
if(i===3||i===4){let l=i===3?data.saved:data.history;h+=l.length?cards(l):'Здесь пока пусто.'}
if(i===5)h+='<div class=box><p>Опишите настроение для вечера. Подбор работает через локальную языковую модель браузера, если она установлена.</p><div class=row><input id=mood placeholder="Хочется чего-то уютного">'+btn('Подобрать','recommend()','lime')+'</div><p id=reason></p><div id=picks></div></div>'
$('view').innerHTML=h}
function accept(i){act('friend',me.requests[i].id)}
async function recommend(){let q=$('mood').value;$('reason').textContent='Подбираю…';let n
try{let model=await LanguageModel.create();let answer=await model.prompt('Выбери один фильм под настроение: '+q+' из списка '+films.map((f,i)=>i+' '+f.title).join('; ')+' Ответь только цифрой');model.destroy();n=Number(answer.match(/[0-4]/)[0]);$('reason').textContent='Выбор модели'}catch{n=/уют|добр|сем/i.test(q)?2:/битв|экш|бой/i.test(q)?3:0;$('reason').textContent='Модель недоступна. Подбор по ключевым словам:'}
$('picks').innerHTML=cards([films[n]])}
document.body.classList.toggle('reduce-motion',!!userSettings.reduceMotion)
home()
// Room links are joined from the Socket.IO connect handler, including after reconnect.
