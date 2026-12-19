let ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }]
let ICE_HAS_TURN = false
let iceConfigReady = fetch('/ice', { cache: 'no-store' })
  .then(response => {
    if (!response.ok) throw new Error('ICE config')
    return response.json()
  })
  .then(servers => {
    if (Array.isArray(servers) && servers.length) {
      ICE_SERVERS = servers
      ICE_HAS_TURN = servers.some(server => {
        const urls = Array.isArray(server.urls) ? server.urls : [server.urls]
        return urls.some(url => typeof url === 'string' && /^turns?:/i.test(url))
      })
    }
  })
  .catch(error => console.warn('ICE configuration unavailable; using public STUN only.', error))

let screenOwner = null
const screenReadySent = new Set()
const peerRestarts = new Map()
const peerTimers = new Map()
const signalQueues = new Map()

function screenStatus(message) {
  const element = $('screenStatus')
  if (element) element.textContent = message || ''
  else if (message) note(message)
}

function sendSignal(to, data) {
  if (!socket?.connected || !room || !to) return false
  socket.emit('act', { a: 'signal', v: { to, data } })
  return true
}

function clearPeerTimer(id) {
  const timer = peerTimers.get(id)
  if (timer) clearTimeout(timer)
  peerTimers.delete(id)
  const peer = peers[id]
  if (peer?.trackTimer) clearTimeout(peer.trackTimer)
}

function closePeer(id) {
  clearPeerTimer(id)
  const peer = peers[id]
  if (peer) {
    peer.ontrack = null
    peer.onicecandidate = null
    peer.onicecandidateerror = null
    peer.onconnectionstatechange = null
    peer.oniceconnectionstatechange = null
    peer.close()
    delete peers[id]
  }
  screenReadySent.delete(id)
  peerRestarts.delete(id)
}

function clearScreenPeers() {
  Object.keys(peers).forEach(closePeer)
  for (const id of peerTimers.keys()) clearPeerTimer(id)
  screenReadySent.clear()
  peerRestarts.clear()
  screenOwner = null
}

function screenVideo() {
  let video = $('screenVideo')
  if (!video) {
    $('stage').innerHTML = '<video id="screenVideo" autoplay muted playsinline controls></video>'
    video = $('screenVideo')
  }
  video.autoplay = true
  video.playsInline = true
  video.setAttribute('playsinline', '')
  video.setAttribute('webkit-playsinline', '')
  video.controls = true
  video.muted = true
  video.style.objectFit = 'contain'
  video.style.width = '100%'
  video.style.height = '100%'
  video.style.background = '#050607'
  return video
}

function peerFor(id) {
  if (peers[id] && peers[id].connectionState !== 'closed') return peers[id]
  const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS })
  peer.pendingIce = []
  peer.restartCount = 0
  peer.trackReceived = false
  peers[id] = peer

  peer.onicecandidate = event => {
    if (event.candidate) sendSignal(id, { ice: event.candidate })
  }

  peer.onicecandidateerror = event => {
    console.warn('WebRTC ICE candidate error:', {
      code: event.errorCode,
      text: event.errorText,
      url: event.url,
      address: event.address
    })
    if (event.errorCode === 701) {
      screenStatus('Не удалось связаться с STUN/TURN-сервером. Проверьте сеть или VPN.')
    }
  }

  peer.ontrack = event => {
    if (!room || room.screen !== id) return
    peer.trackReceived = true
    if (peer.trackTimer) clearTimeout(peer.trackTimer)
    const video = screenVideo()
    const received = event.streams?.[0] || new MediaStream([event.track])
    video.autoplay = true
    video.playsInline = true
    video.muted = true
    video.controls = true
    if (video.srcObject !== received) video.srcObject = received
    const reportFrame = () => {
      if (video.videoWidth > 0 && video.videoHeight > 0) screenStatus('Изображение получено: ' + video.videoWidth + '×' + video.videoHeight + '. Звук можно включить кнопкой ниже.')
    }
    event.track.addEventListener('unmute', () => {
      screenStatus('Видеодорожка активна. Загружаем кадры…')
      video.play().then(reportFrame).catch(error => screenStatus('Поток подключён, но браузер остановил показ: ' + error.name))
    })
    event.track.addEventListener('mute', () => screenStatus('Видеодорожка временно приостановлена источником.'))
    event.track.addEventListener('ended', () => {
      if (video.srcObject === received) screenStatus('Ведущий остановил видеодорожку трансляции.')
    }, { once: true })
    video.onloadedmetadata = () => video.play().then(reportFrame).catch(error => {
      screenStatus(error.name === 'NotAllowedError' ? 'Поток подключён. Нажмите ▶ на видео, чтобы начать просмотр.' : 'Поток получен, но видео не выводится: ' + error.name)
    })
    video.onplaying = reportFrame
    video.onerror = () => screenStatus('Браузер получил видеопоток, но не смог декодировать его. Попробуйте Chrome на обоих устройствах.')
    if (video.readyState >= 1) video.onloadedmetadata()
  }

  peer.onconnectionstatechange = () => {
    if (peers[id] !== peer) return
    if (peer.connectionState === 'connected') {
      clearPeerTimer(id)
      peerRestarts.set(id, 0)
      screenStatus('Устройства соединены. Получаем изображение…')
      if (!peer.trackReceived) {
        peer.trackTimer = setTimeout(() => {
          if (peers[id] === peer && !peer.trackReceived) {
            screenStatus('WebRTC установил связь, но видеодорожка не пришла. Перезапустите трансляцию.')
          }
        }, 10_000)
      }
    } else if (peer.connectionState === 'connecting') {
      screenStatus('Устанавливаем соединение между устройствами…')
    } else if (peer.connectionState === 'disconnected') {
      screenStatus('Связь временно потеряна. Пытаемся восстановить…')
    } else if (peer.connectionState === 'failed') {
      requestIceRestart(id, peer)
    }
  }

  peer.oniceconnectionstatechange = () => {
    if (peers[id] !== peer) return
    if (peer.iceConnectionState === 'disconnected') {
      const timer = setTimeout(() => {
        if (peers[id] === peer && peer.iceConnectionState === 'disconnected') requestIceRestart(id, peer)
      }, 4_000)
      peerTimers.set(id, timer)
    } else if (peer.iceConnectionState === 'connected' || peer.iceConnectionState === 'completed') {
      clearPeerTimer(id)
    } else if (peer.iceConnectionState === 'failed') {
      requestIceRestart(id, peer)
    }
  }

  const timeout = setTimeout(() => {
    if (peers[id] !== peer || peer.connectionState === 'connected') return
    screenStatus(ICE_HAS_TURN
      ? 'Не удалось соединить устройства. Попробуйте перезапустить трансляцию.'
      : 'Прямое соединение не установлено. Эта сеть может требовать TURN-сервер; сейчас настроен только STUN.')
  }, 18_000)
  peerTimers.set(id, timeout)
  return peer
}

async function createRestartOffer(id, peer) {
  if (peers[id] !== peer || peer.signalingState === 'closed') return
  if (peer.restartCount >= 1) {
    screenStatus(ICE_HAS_TURN
      ? 'WebRTC не восстановился. Остановите и запустите трансляцию заново.'
      : 'Сеть блокирует прямое WebRTC-соединение. Для этой сети потребуется TURN-сервер.')
    return
  }
  if (peer.signalingState !== 'stable') return
  peer.restartCount++
  peer.restartIce()
  const offer = await peer.createOffer({ iceRestart: true })
  await peer.setLocalDescription(offer)
  sendSignal(id, { sdp: peer.localDescription })
}

function requestIceRestart(id, peer) {
  if (peers[id] !== peer) return
  if (room?.screen === me.id) {
    createRestartOffer(id, peer).catch(error => {
      console.error('ICE restart failed', error)
      screenStatus('Не удалось восстановить трансляцию: ' + (error.name || 'ошибка WebRTC'))
    })
  } else {
    sendSignal(id, { restart: true })
  }
}

async function processSignal(from, data) {
  await iceConfigReady
  let peer = peers[from]

  if (data.ready) {
    if (room?.screen !== me.id || !stream) return
    if (peer) closePeer(from)
    peer = peerFor(from)
    for (const track of stream.getTracks()) peer.addTrack(track, stream)
    const offer = await peer.createOffer()
    await peer.setLocalDescription(offer)
    sendSignal(from, { sdp: peer.localDescription })
    return
  }

  if (data.restart) {
    if (room?.screen === me.id && peer) await createRestartOffer(from, peer)
    return
  }

  if (!peer && (data.sdp || data.ice)) peer = peerFor(from)
  if (!peer) return

  if (data.sdp) {
    await peer.setRemoteDescription(data.sdp)
    for (const candidate of peer.pendingIce.splice(0)) {
      try { await peer.addIceCandidate(candidate) }
      catch (error) { console.warn('Queued ICE candidate rejected:', error) }
    }
    if (data.sdp.type === 'offer') {
      const answer = await peer.createAnswer()
      await peer.setLocalDescription(answer)
      sendSignal(from, { sdp: peer.localDescription })
    }
  }

  if (data.ice) {
    if (peer.remoteDescription) {
      try { await peer.addIceCandidate(data.ice) }
      catch (error) { console.warn('ICE candidate rejected:', error) }
    } else {
      peer.pendingIce.push(data.ice)
    }
  }
}

async function handleSignal(message) {
  const from = message?.from
  const data = message?.data
  if (!room || typeof from !== 'string' || !data || typeof data !== 'object') return
  if (room.screen !== me.id && room.screen !== from) return
  const previous = signalQueues.get(from) || Promise.resolve()
  const next = previous.then(() => processSignal(from, data))
  signalQueues.set(from, next)
  try {
    await next
  } catch (error) {
    console.error('Screen share signaling failed:', error)
    screenStatus('Ошибка WebRTC: ' + (error.name || 'не удалось согласовать соединение.'))
  } finally {
    if (signalQueues.get(from) === next) signalQueues.delete(from)
  }
}
socket?.on('signal', handleSignal)
socket?.on('connect', () => {
  clearScreenPeers()
  if (room?.screen) syncScreen(room)
})

function syncScreen(roomState) {
  const owner = roomState?.screen || null
  for (const id of Object.keys(peers)) {
    if (id !== owner && (!roomState?.people?.[id] || roomState.people[id].offline)) closePeer(id)
  }
  if (owner !== screenOwner) {
    clearScreenPeers()
    screenOwner = owner
  }

  if (!owner) {
    screenStatus('')
    if (stream) {
      stream.getTracks().forEach(track => track.stop())
      stream = null
    }
    return
  }

  if (owner === me.id) {
    if (!stream) {
      screenStatus('Ожидаем видеопоток захвата экрана…')
      return
    }
    const video = screenVideo()
    video.muted = true
    video.srcObject = stream
    video.play().catch(() => {})
    screenStatus('Экран захвачен. Ожидаем подключения зрителей…')
    return
  }

  screenVideo()
  if (!peers[owner] && !screenReadySent.has(owner) && socket?.connected) {
    if (sendSignal(owner, { ready: true })) {
      screenReadySent.add(owner)
      screenStatus('Запрашиваем подключение к трансляции…')
    }
  }
}

async function share() {
  if (!window.isSecureContext) {
    note('Для трансляции экрана нужен защищённый адрес HTTPS.')
    return
  }
  if (!navigator.mediaDevices?.getDisplayMedia) {
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)
    note(mobile
      ? 'Этот мобильный браузер не предоставляет захват экрана. Телефон может принимать трансляцию, но начать её здесь нельзя.'
      : 'Браузер не поддерживает захват экрана. Используйте актуальный Chrome, Edge или Firefox на компьютере.')
    return
  }

  try {
    let captured
    try {
      captured = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 20, max: 30 } },
        audio: true
      })
    } catch (error) {
      if (['NotAllowedError', 'AbortError', 'InvalidStateError'].includes(error.name)) throw error
      console.warn('Screen capture with audio failed; retrying video-only:', error)
      captured = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 20, max: 30 } },
        audio: false
      })
      note('Трансляция запущена без системного звука. Браузер не предоставил аудиодорожку.')
    }

    if (!room || !can('screen') || !socket?.connected) {
      captured.getTracks().forEach(track => track.stop())
      note('Комната или соединение изменились. Запустите трансляцию ещё раз.')
      return
    }

    stream = captured
    const videoTrack = stream.getVideoTracks()[0]
    if (!videoTrack) {
      stream.getTracks().forEach(track => track.stop())
      stream = null
      return note('Браузер не вернул видеодорожку захвата экрана.')
    }
    videoTrack.addEventListener('ended', stopShare, { once: true })
    screenStatus('Экран захвачен. Публикуем трансляцию в комнате…')
    act('screen')
  } catch (error) {
    console.warn('Screen capture failed:', error)
    if (error.name === 'NotAllowedError' || error.name === 'AbortError') note('Захват экрана отменён или запрещён браузером.')
    else if (error.name === 'NotSupportedError' || error.name === 'TypeError') note('Этот браузер или устройство не поддерживает выбранный режим захвата.')
    else if (error.name === 'NotReadableError') note('Не удалось получить доступ к экрану. Закройте другую программу захвата и попробуйте снова.')
    else note('Не удалось начать трансляцию: ' + (error.name || 'ошибка браузера') + '.')
  }
}

function stopShare() {
  if (stream) {
    stream.getTracks().forEach(track => track.stop())
    stream = null
  }
  act('stop')
  clearScreenPeers()
}

function toggleScreenAudio() {
  const video = $('screenVideo')
  if (!video || room?.screen === me.id) return
  video.muted = !video.muted
  if (!video.muted) video.play().catch(() => {})
  note(video.muted ? 'Звук трансляции выключен.' : 'Звук трансляции включён.')
}