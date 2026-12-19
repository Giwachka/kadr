function valid() {
  const rawUrl = $('url')?.value.trim()
  if (!rawUrl) {
    $('url').placeholder = 'Вставьте HTTPS-ссылку'
    return null
  }
  try {
    const parsed = new URL(rawUrl)
    if (parsed.protocol !== 'https:') throw new Error('Нужна HTTPS-ссылка.')
    const detected = KadrCore.parseMediaUrl(parsed.href)
    const selected = $('platform')?.value || 'auto'
    if (selected !== 'auto' && selected !== detected.provider) {
      throw new Error('Выбранная платформа не совпадает с типом ссылки. Выберите «Авто» или правильный источник.')
    }
    return { url: parsed.href, title: $('title')?.value.trim() || 'Моё видео' }
  } catch (error) {
    $('url').value = ''
    $('url').placeholder = error.message || 'Проверьте ссылку'
    return null
  }
}

function source() {
  pop('Добавить видео',
    '<input id="title" maxlength="100" placeholder="Название видео">' +
    '<select id="platform" aria-label="Видеоплатформа">' +
      '<option value="auto">Автоопределение платформы</option>' +
      '<option value="youtube">YouTube</option>' +
      '<option value="vk">VK Видео</option>' +
      '<option value="rutube">RUTUBE</option>' +
      '<option value="vimeo">Vimeo</option>' +
      '<option value="native">Прямая ссылка MP4 / WebM</option>' +
    '</select>' +
    '<input id="url" type="url" placeholder="Вставьте ссылку на видео" autocomplete="url">' +
    '<p class="muted">VK: лучше использовать «Поделиться → Код для вставки» и скопировать ссылку из src. Приватные ролики могут требовать ключ доступа.</p>' +
    '<div class="row wrap">' + btn('Смотреть', 'addVideo(false)', 'lime') +
    (room ? btn('В очередь', 'addVideo(true)') : '') + '</div>')
}

let pendingScreenStart = false

function createScreenRoom() {
  pendingScreenStart = true
  create()
}

function addVideo(addToQueue) {
  const media = valid()
  if (!media) return
  modal.close()
  if (!room) create(media)
  else act(addToQueue ? 'enqueue' : 'media', media)
}

function allowed() {
  return !!room && (room.host === me.id || !!room.people?.[me.id]?.control)
}

function can(action) {
  const person = room?.people?.[me.id]
  return !!room && (room.host === me.id || !!person?.control || !!person?.permissions?.[action])
}

function clearMedia(keepStream = false) {
  current = ''
  if (typeof disposePlayback === 'function') disposePlayback()
  if (typeof clearScreenPeers === 'function') clearScreenPeers()
  if (!keepStream && stream) {
    stream.getTracks().forEach(track => track.stop())
    stream = null
  }
}

function renderRoom(snapshot) {
  const sameRoom = !!room && room.code === snapshot.code
  if (!sameRoom) {
    clearMedia(false)
    tab = 0
    $('view').innerHTML =
      '<div class="row room-heading"><h2>Кинозал</h2><span class="online-pill"><i class="online-dot"></i><b id="roomOnlineCount">'+(snapshot.onlineCount||Object.keys(snapshot.people||{}).length)+'</b> смотрят</span>' +
      btn(icon('link') + 'Пригласить', 'invite()', 'push') +
      btn('Выйти', 'home()') + '</div>' +
      '<div class="room"><div>' +
      '<div class="stage" id="stage"></div>' +
      '<div id="controls"></div><div id="queue"></div>' +
      '</div><div class="box">' +
      '<div class="row">' + btn('Чат', 'tab=0;panel()') +
      btn('Участники', 'tab=1;panel()') + '</div>' +
      '<div id="panel"></div>' +
      '<form class="row" onsubmit="event.preventDefault();sendMsg()">' +
      '<input style="width:100%" id="msg" maxlength="500" placeholder="Сообщение…">' +
      '<button type="submit">' + icon('send') + '</button></form></div></div>'
  }

  room = snapshot
  if (room.code) location.hash = room.code
  bar()
  if (pendingScreenStart && room.host === me.id) {
    pendingScreenStart = false
    setTimeout(() => share(), 0)
  }
  panel()
  const roomOnline = $('roomOnlineCount')
  if (roomOnline) roomOnline.textContent = String(room.onlineCount ?? Object.values(room.people || {}).filter(person => !person.offline).length)

  if (pending) {
    const media = pending
    pending = null
    act('media', media)
    return
  }

  const mediaKey = room.screen
    ? 'screen:' + room.screen
    : room.mediaId || room.media?.url || 'empty'

  if (current !== mediaKey) {
    const keepStream = sameRoom && room.screen === me.id && !!stream
    clearMedia(keepStream)
    current = mediaKey

    if (room.screen) {
      $('stage').innerHTML = '<video id="screenVideo" autoplay muted playsinline controls></video>'
    } else if (room.media) {
      loadMedia(room.media)
    } else {
      $('stage').innerHTML = allowed()
        ? btn(icon('plus') + 'Выбрать видео', 'source()', 'lime')
        : '<p class="muted">Ждём ведущего…</p>'
    }
  }

  if (!room.screen && stream) {
    stream.getTracks().forEach(track => track.stop())
    stream = null
  }

  if (room.media && room.state && playback?.id === room.mediaId) receiveState(room.state)

  const title = room.media?.title || (room.screen ? 'Трансляция экрана' : 'Новый просмотр')
  const controlButtons = []
  if (room.media && can('pause')) controlButtons.push(btn('▶ / Ⅱ', 'toggle()', 'lime'))
  if (room.media && can('seek')) controlButtons.push(btn('−10 с', 'seek(-10)'), btn('+10 с', 'seek(10)'))
  if (allowed()) controlButtons.push(btn(icon('link') + 'Видео', 'source()'))
  if (room.screen === me.id) controlButtons.push(btn('Остановить', 'stopShare()'))
  else if (can('screen')) controlButtons.push(btn(icon('monitor-up') + 'Экран', 'share()'))
  const controls = controlButtons.length
    ? '<div class="row wrap">' + controlButtons.join('') + '</div>'
    : '<p class="muted">Управляет ведущий. Если хост разрешит, здесь появятся кнопки управления.</p>'

  $('controls').innerHTML =
    '<div class="player-title-row"><h2>' + esc(title) + '</h2>' + btn(userSettings.playerStyle==='anime'?'Обычный плеер':'Anime-плеер','togglePlayerStyle()') + '</div>' +
    controls +
    (room.media && (()=>{try{return KadrCore.parseMediaUrl(room.media.url).provider==='native'}catch{return false}})() ? btn(icon('download')+'Скачать видео','downloadCurrentMedia()') : '') +
    (room.screen && room.screen !== me.id
      ? btn('Включить / выключить звук трансляции', 'toggleScreenAudio()')
      : '') +
    (room.media
      ? '<p id="playbackStatus" class="muted" aria-live="polite"></p>' +
        (playback?.blocked ? btn('▶ Запустить на этом устройстве', 'startLocalPlayback()', 'lime') : '')
      : room.screen ? '<p id="screenStatus" class="muted" aria-live="polite"></p>' : '')

  if (room.screen) syncScreen(room)

  const queue = Array.isArray(room.queue) ? room.queue : []
  $('queue').innerHTML = queue.length
    ? '<h2>Очередь</h2>' +
      queue.map(item => '<p>' + esc(item.title) + '</p>').join('') +
      (allowed() ? btn('Следующее', 'actNext()') : '')
    : ''

  for (const id of Object.keys(peers)) {
    if (!room.people?.[id] || room.people[id].offline) closePeer(id)
  }
}

function togglePlayerStyle(){userSettings.playerStyle=userSettings.playerStyle==='anime'?'standard':'anime';saveSettings();note(userSettings.playerStyle==='anime'?'Включён Anime-плеер.':'Включён обычный плеер.')}
function downloadCurrentMedia(){
  if(!room?.media?.url)return note('Сейчас нет выбранного видео.')
  let info;try{info=KadrCore.parseMediaUrl(room.media.url)}catch{return note('Источник не поддерживает прямое скачивание.')}
  if(info.provider!=='native')return note('Эта платформа не предоставляет KADR прямой файл для скачивания. Откройте оригинальный плеер или используйте доступную у владельца загрузку.')
  const link=document.createElement('a');link.href=room.media.url;link.download=(room.media.title||'video').replace(/[\\/:*?"<>|]/g,'_');link.rel='noopener';link.target='_blank';document.body.append(link);link.click();link.remove();note('Запрос на скачивание отправлен браузеру. Источник может ограничивать загрузку.')
}

function actNext() { act('next') }

function invite() {
  if (!room?.code) return note('В локальном просмотре приглашение недоступно.')
  pop('Пригласить друзей',
    '<input readonly id="inviteLink" value="' + esc(location.href) + '">' +
    btn('Копировать', 'copyLink()', 'lime'))
}

async function copyLink() {
  const input = $('inviteLink')
  input.select()
  try {
    await navigator.clipboard.writeText(location.href)
    modal.close()
    note('Ссылка скопирована.')
  } catch {
    input.focus()
    input.select()
    if (document.execCommand('copy')) note('Ссылка скопирована.')
    else note('Не удалось скопировать ссылку автоматически.')
  }
}

function sendMsg() {
  const input = $('msg')
  const message = input.value.trim()
  if (message) act('chat', message)
  input.value = ''
}

function panel() {
  const element = $('panel')
  if (!element || !room) return

  if (tab) {
    element.innerHTML = Object.entries(room.people || {}).map(([id, person], index) =>
      '<div class="member"><p>' + esc(person.name) +
      (id === room.host ? ' ♛' : person.control ? ' • Пульт' : '') +
      (person.offline ? ' · переподключается' : '') + '</p>' +
      '<div class="row wrap">' +
      (id === me.id ? 'Вы' :
        [['friend', '+ Друг'], ...(me.id === room.host ? [
          ['control', person.control ? 'Забрать полный пульт' : 'Дать полный пульт'],
          ['host', 'Сделать ведущим'],
          ['mute', person.mute ? 'Включить чат' : 'Отключить чат'],
          ['kick', 'Исключить']
        ] : [])].map(([action, label]) =>
          btn(label, "member('" + action + "'," + index + ")")).join('')) +
      (me.id === room.host && id !== me.id ? '<div class="permission-grid">'+[
        ['pause','Пауза'],['seek','Перемотка'],['queue','Очередь'],['screen','Экран']
      ].map(([permission,label])=>btn((person.permissions?.[permission]?'✓ ':'＋ ')+label,"member('permission',"+index+",'"+permission+"',"+(!person.permissions?.[permission])+")",person.permissions?.[permission]?'permission-on':'')).join('')+'</div>' : '') +
      '</div></div>'
    ).join('')
  } else {
    element.innerHTML =
      '<div class="chat">' +
      (room.chat || []).map(([name, message]) =>
        '<p><b>' + esc(name) + '</b> ' + esc(message) + '</p>').join('') +
      '</div><div class="row">' +
      ['🔥', '❤️', '😂', '👏'].map(emoji =>
        btn(emoji, "act('chat','" + emoji + "')")).join('') +
      '</div>'
    const chat = element.querySelector('.chat')
    if (chat) chat.scrollTop = chat.scrollHeight
  }
}

function member(action, index, permission, enabled) {
  const id = Object.keys(room.people)[index]
  if (!id) return
  if (action === 'permission') act('permission', id, { permission, enabled })
  else act(action, id)
  if (action === 'friend') note('Запрос отправлен.')
}

socket?.on('room', renderRoom)
function joinInitialRoom(){if(!socket?.connected||!profileReady)return;const code=initialRoomCode||room?.code;if(code){window.__kadrJoinAttempt={code,profileReady,connected:socket.connected};initialRoomCode='';socket.emit('act',{a:'join',v:code})}}
socket?.on('connect',joinInitialRoom)
window.addEventListener('hashchange',()=>{const code=location.hash.slice(1).trim();if(!code){initialRoomCode='';return}if(room?.code===code)return;initialRoomCode=code;joinInitialRoom()})
if(socket?.connected)joinInitialRoom()
