let ICE=[{urls:'stun:stun.l.google.com:19302'}];const iceConfigReady=fetch('ice').then(r=>{if(!r.ok)throw Error('ICE config');return r.json()}).then(j=>{if(Array.isArray(j)&&j.length)ICE=j}).catch(()=>{})
function valid(){let url=$('url').value.trim();if(!/^https:\/\//.test(url)){$('url').placeholder='Нужна HTTPS-ссылка';$('url').value='';return}return {url,title:$('title').value.trim()||'Моё видео'}}
function source(){pop('Добавить видео','<input id=title placeholder="Название"><input id=url placeholder="YouTube или прямая ссылка MP4 / WebM"><div class=row>'+btn('Смотреть','addVideo(false)','lime')+(room?btn('В очередь','addVideo(true)'):'')+'</div>')}
function addVideo(q){let m=valid();if(!m)return;modal.close();if(!room)create(m);else act(q?'enqueue':'media',m)}
function allowed(){return room.host===me.id||room.people[me.id]?.control}
function renderRoom(r){
if(!room||r.code!==room.code){clearMedia();tab=0;$('view').innerHTML='<div class=row><h2>Кинозал</h2>'+btn(icon('link')+'Пригласить','invite()','push')+btn('Выйти','home()')+'</div><div class=room><div><div class=stage id=stage></div><div id=controls></div><div id=queue></div></div><div class=box><div class=row>'+btn('Чат','tab=0;panel()')+btn('Участники','tab=1;panel()')+'</div><div id=panel></div><form class=row onsubmit="event.preventDefault();sendMsg()"><input style="width:100%" id=msg maxlength=500 placeholder="Сообщение…"><button>'+icon('send')+'</button></form></div></div>'
if(r.code)location.hash=r.code}
room=r;if(room.state&&room._stateAt!==room.state.at){room._stateAt=room.state.at;room._stateReceivedAt=performance.now()}bar();panel()
if(pending){let m=pending;pending=null;return act('media',m)}
let key=r.screen||r.media?.url||'empty'
if(current!==key){clearMedia(r.screen===me.id);current=key
if(r.screen){$('stage').innerHTML='<video autoplay muted playsinline controls></video>';player=$('stage').firstChild;player.muted=true;if(r.screen===me.id){player.srcObject=stream}else act('signal',{to:r.screen,data:{ready:true}})}
else if(r.media)loadMedia(r.media)
else $('stage').innerHTML=allowed()?btn(icon('plus')+'Выбрать видео','source()','lime'):'Ждём ведущего'}
$('controls').innerHTML='<h2>'+esc(r.media?.title||(r.screen?'Трансляция экрана':'Новый просмотр'))+'</h2>'+(allowed()?'<div class="row wrap">'+(r.media?btn('▶ / Ⅱ','toggle()','lime')+btn('−10 с','seek(-10)')+btn('+10 с','seek(10)'):'')+btn(icon('link')+'Видео','source()')+(r.screen===me.id?btn('Остановить','stopShare()'):btn(icon('monitor-up')+'Экран','share()'))+'</div>':'Управляет ведущий')+(r.screen&&r.screen!==me.id?btn('Включить звук трансляции','toggleScreenAudio()'):'')+(r.media?'<p class=muted>Для синхронизации используйте кнопки под видео. Если автозапуск заблокирован, нажмите на плеер.</p>':'')+(r.media&&!allowed()?btn('▶ Запустить на этом устройстве','startLocalPlayback()'):'')
$('queue').innerHTML=r.queue.length?'<h2>Очередь</h2>'+r.queue.map(m=>'<p>'+esc(m.title)+'</p>').join('')+(allowed()?btn('Следующее','actNext()'):''):''
for(let id in peers)if(!r.people[id]){peers[id].close();delete peers[id]}}
function actNext(){act('next')}
function invite(){if(!room.code)return note('В превью доступен только локальный просмотр');pop('Пригласить друзей','<input readonly id=inviteLink value="'+esc(location.href)+'">'+btn('Копировать','copyLink()','lime'))}
async function copyLink(){$('inviteLink').select();try{await navigator.clipboard.writeText(location.href);modal.close();note('Ссылка скопирована')}catch{document.execCommand('copy')}}
function sendMsg(){let m=$('msg').value.trim();if(m)act('chat',m);$('msg').value=''}
function panel(){let p=$('panel');p.innerHTML=tab?Object.entries(room.people).map(([id,u],i)=>'<p>'+esc(u.name)+(id===room.host?' ♛':u.control?' • Пульт':'')+'</p><div class="row wrap">'+(id===me.id?'Вы':[['friend','+ Друг'],...(me.id===room.host?[['control',u.control?'Забрать пульт':'Дать пульт'],['host','Сделать ведущим'],['mute',u.mute?'Включить чат':'Отключить чат'],['kick','Исключить']]:[])].map(([a,l])=>btn(l,"member('"+a+"',"+i+")")).join(''))+'</div>').join(''):'<div class=chat>'+room.chat.map(([n,m])=>'<p><b>'+esc(n)+'</b> '+esc(m)+'</p>').join('')+'</div><div class=row>'+['🔥','❤️','😂','👏'].map(e=>btn(e,"act('chat','"+e+"')")).join('')+'</div>';if(!tab)p.firstChild.scrollTop=p.firstChild.scrollHeight}
function member(a,i){act(a,Object.keys(room.people)[i]);if(a==='friend')note('Запрос отправлен')}
function clearMedia(keep=false){current='';player?.destroy?.();player=null;if(!keep){stream?.getTracks().forEach(t=>t.stop());stream=null}Object.values(peers).forEach(p=>p.close());peers={}}
function loadMedia(m){if(room)room._playerError=0;let id=m.url.match(/^https:\/\/(?:(?:www\.|m\.)?youtube\.com\/(?:watch\?.*?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/)?.[1]
$('stage').innerHTML=id?'<div id=yt></div>':'<video controls playsinline></video>'
if(!id){player=$('stage').firstChild;player.src=m.url;player.onloadedmetadata=sync;player.onerror=()=>note('Не удалось открыть видео. Нужна прямая ссылка.');return}
let init=()=>{if($('yt'))player=new YT.Player('yt',{videoId:id,width:'100%',height:'100%',playerVars:{enablejsapi:1,origin:location.origin,playsinline:1,rel:0},events:{onReady:()=>{if(!allowed())sync();else note('Видео загружено. Нажмите ▶ в плеере для запуска.')},onError:e=>{if(room)room._playerError=e.data;console.error('YouTube IFrame error',e.data);note('YouTube не смог воспроизвести это видео (ошибка '+e.data+'). Автоматические повторы остановлены. Откройте видео напрямую на YouTube для проверки.')},onAutoplayBlocked:()=>note('Браузер заблокировал автозапуск. Нажмите ▶ внутри самого видео.'),onStateChange:e=>{if(room&&allowed()&&[0,1,2].includes(e.data)){let s={time:pos(),playing:e.data===1,at:Date.now()};room.state=s;room._stateReceivedAt=performance.now();act('state',s)}}}})}
if(window.YT?.Player)init();else{window.onYouTubeIframeAPIReady=init;let s=document.createElement('script');s.src='https://www.youtube.com/iframe_api';document.head.append(s)}}
function pos(){return player?.getCurrentTime?.()||player?.currentTime||0}
function playing(){let state=player?.getPlayerState?.();return state===1||state===3||player?.paused===false}
function command(time,playing){let s={time:Math.max(0,time),playing,at:Date.now()};room.state=s;room._stateReceivedAt=performance.now();act('state',s);sync(true)}
function toggle(){command(pos(),!playing())}
function seek(d){command(pos()+d,playing())}
function expectedTime(){let s=room?.state;if(!s)return 0;let elapsed=s.playing?Math.max(0,(performance.now()-(room._stateReceivedAt??performance.now()))/1000):0;return Math.max(0,s.time+elapsed)}
function sync(force=false){let s=room?.state;if(!s||!player||room.screen||room._playerError||(!force&&allowed()))return
let state=player?.getPlayerState?.();if(state===3)return
let target=expectedTime(),currentTime=pos(),drift=target-currentTime,now=performance.now()
if(force||(Math.abs(drift)>4.5&&now-(room._lastHardSeek||0)>12000)){room._lastHardSeek=now;if(player.seekTo)player.seekTo(target,true);else if(player.tagName)player.currentTime=target}
if(s.playing){if(!playing()&&[ -1,2,5].includes(state)&&room._playAttemptForStateAt!==s.at){room._playAttemptForStateAt=s.at;if(player.playVideo)player.playVideo();else player.play?.().catch(e=>{if(e.name==='NotAllowedError')note('Нажмите «Запустить на этом устройстве»: браузер заблокировал автозапуск.')})}}
else if(playing()){if(player.pauseVideo)player.pauseVideo();else player.pause()}}
function startLocalPlayback(){if(!player)return;if(room?._playerError)return note('Плеер сообщил ошибку '+room._playerError+'. Нажатие Play не устранит ошибку самого YouTube.');if(player.playVideo){player.playVideo();return}player.play?.().catch(e=>note(e.name==='NotAllowedError'?'Браузер заблокировал запуск. Нажмите ▶ на самом видео.':'Не удалось запустить видео: '+e.name))}
function toggleScreenAudio(){if(!player||!room?.screen||room.screen===me.id)return;player.muted=!player.muted;if(!player.muted)player.play?.().catch(()=>{});note(player.muted?'Звук трансляции выключен':'Звук трансляции включён')}
setInterval(()=>{if(!room||!player)return
if(playing()){data.seconds+=2;if(room.media)data.history=[room.media,...data.history.filter(m=>m.url!==room.media.url)].slice(0,50);save()}
if(!socket||!room.media)return
if(me.id===room.host&&performance.now()-(room._lastHostSync||0)>4000){let s={time:pos(),playing:playing(),at:Date.now()};room._lastHostSync=performance.now();room.state=s;act('state',s)}
else if(!allowed()&&room.state&&Math.abs(pos()-expectedTime())>4.5)sync()
},2000)
async function share(){if(!window.isSecureContext)return note('Для трансляции нужен защищённый адрес HTTPS. Откройте Kadr по адресу https://kadr-vih9.onrender.com/.');if(!navigator.mediaDevices?.getDisplayMedia){let mobile=/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);return note(mobile?'Этот мобильный браузер не поддерживает трансляцию экрана. На Android в браузере Kadr может принимать трансляцию, но начать её с телефона нельзя.':'Браузер не поддерживает захват экрана. Обновите браузер или используйте Chrome, Edge либо Firefox на компьютере.')}try{let st=await navigator.mediaDevices.getDisplayMedia({video:true,audio:true});if(!room||!allowed()){st.getTracks().forEach(t=>t.stop());return}stream=st;st.getVideoTracks()[0].onended=stopShare;act('screen')}catch(e){console.warn('Screen capture failed:',e);if(/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)&&['NotAllowedError','NotSupportedError','TypeError'].includes(e.name))note('Браузер телефона не разрешил захват экрана. HTTPS здесь уже работает; мобильный браузер не предоставляет эту функцию.');else if(e.name==='NotAllowedError')note('Захват экрана отменён или запрещён браузером. Нажмите «Экран» и разрешите показ.');else note('Не удалось начать трансляцию: '+(e.name||'ошибка браузера')+'. Проверьте разрешения браузера.')}}
function stopShare(){act('stop')}
socket?.on('signal',async({from,data})=>{
try{
await iceConfigReady;
let send=data=>act('signal',{to:from,data})
let p=peers[from]
if(!p||data.ready){
p?.close();
p=peers[from]=new RTCPeerConnection({iceServers:ICE});
p.pendingIce=[];
p.onicecandidate=e=>{if(e.candidate)send({ice:e.candidate})};
p.onconnectionstatechange=()=>{
if(p.connectionState==='failed')note('Не удалось передать экран на это устройство. Нужен TURN-сервер: STUN не проходит через некоторые сети и мобильных операторов.');
};
p.ontrack=e=>{
if(room?.screen===from&&player){
player.muted=true;player.playsInline=true;player.autoplay=true;
player.srcObject=e.streams?.[0]||new MediaStream([e.track]);
player.play?.().catch(err=>note(err.name==='NotAllowedError'?'Изображение подключено без звука. Нажмите «Включить звук трансляции» если нужен звук.':'Поток получен, но браузер не смог вывести видео: '+err.name));
}
};
}
if(data.ready&&stream){
stream.getTracks().forEach(t=>p.addTrack(t,stream));
await p.setLocalDescription(await p.createOffer());
send({sdp:p.localDescription});
}
if(data.sdp){
await p.setRemoteDescription(data.sdp);
for(const candidate of p.pendingIce.splice(0))await p.addIceCandidate(candidate);
if(data.sdp.type==='offer'){
await p.setLocalDescription(await p.createAnswer());
send({sdp:p.localDescription});
}
}
if(data.ice){
if(p.remoteDescription)await p.addIceCandidate(data.ice);
else p.pendingIce.push(data.ice);
}
}catch(e){console.error('Screen share signaling failed',e);note('Ошибка подключения трансляции. Проверьте соединение или настройки TURN.')}
})

socket?.on('room',renderRoom);
