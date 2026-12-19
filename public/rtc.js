let ICE_SERVERS = [{ urls: 'stun:stun.l.google.com:19302' }]
let iceConfigReady = fetch('/ice', { cache: 'no-store' })
  .then(response => {
    if (!response.ok) throw new Error('ICE config')
    return response.json()
  })
  .then(servers => {
    if (Array.isArray(servers) && servers.length) ICE_SERVERS = servers
  })
  .catch(error => console.warn('ICE configuration unavailable; using public STUN only.', error))

let screenOwner = null
const screenReadySent = new Set()
const peerRestarts = new Map()

function sendSignal(to, data) {
  if (!socket?.connected) return
  act('signal', { to, data })
}

function closePeer(id) {
  const peer = peers[id]
  if (peer) {
    peer.ontrack = null
    peer.onicecandidate = null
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
  return video
}

function peerFor(id) {
  if (peers[id] && peers[id].connectionState !== 'closed') return peers[id]
  const peer = new RTCPeerConnection({ iceServers: ICE_SERVERS })
  peer.pendingIce = []
  peer.restartCount = 0
  peers[id] = peer

  peer.onicecandidate = event => {
    if (event.candidate) sendSignal(id, { ice: event.candidate })
  }

  peer.ontrack = event => {
    if (!room || room.screen !== id) return
    const video = screenVideo()
    video.muted = true
    video.srcObject = event.streams?.[0] || new MediaStream([event.track])
    video.play().catch(error => {
      if (error.name === 'NotAllowedError') note('Трансляция подключена. Нажмите на видео, чтобы начать просмотр.')
      else note('Поток получен, но браузер не смог вывести видео: ' + error.name)
    })
  }

  peer.onconnectionstatechange = () => {
    if (peers[id] !== peer) return
    if (peer.connectionState === 'connected') {
      peerRestarts.set(id, 0)
      note('Трансляция экрана подключена.')
    } else if (peer.connectionState === 'failed') {
      requestIceRestart(id, peer)
    }
  }

  peer.oniceconnectionstatechange = () => {
    if (peers[id] !== peer || peer.iceConnectionState !== 'disconnected') return
    setTimeout(() => {
      if (peers[id] === peer && peer.iceConnectionState === 'disconnected') requestIceRestart(id, peer)
    }, 4_000)
  }

  return peer
}

async function createRestartOffer(id, peer) {
  if (peers[id] !== peer || peer.signalingState === 'closed') return
  if (peer.restartCount >= 1) {
    note('Связь WebRTC не восстановилась. Эта сеть, вероятно, требует TURN-сервер.')
    return
  }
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
      note('Не удалось восстановить трансляцию. Возможно, нужен TURN-сервер.')
    })
  } else {
    sendSignal(id, { restart: true })
  }
}

async function handleSignal(message) {
  const from = message?.from
  const data = message?.data
  if (!room || typeof from !== 'string' || !data || typeof data !== 'object') return
  if (room.screen !== me.id && room.screen !== from) return

  try {
    await iceConfigReady
    let peer = peers[from]

    if (data.ready) {
      if (room.screen !== me.id || !stream) return
      if (peer) closePeer(from)
      peer = peerFor(from)
      for (const track of stream.getTracks()) peer.addTrack(track, stream)
      const offer = await peer.createOffer()
      await peer.setLocalDescription(offer)
      sendSignal(from, { sdp: peer.localDescription })
      return
    }

    if (data.restart) {
      if (room.screen === me.id && peer) await createRestartOffer(from, peer)
      return
    }

    if (data.sdp?.type === 'offer' && !peer) peer = peerFor(from)
    if (!peer) return

    if (data.sdp) {
      await peer.setRemoteDescription(data.sdp)
      for (const candidate of peer.pendingIce.splice(0)) await peer.addIceCandidate(candidate)
      if (data.sdp.type === 'offer') {
        const answer = await peer.createAnswer()
        await peer.setLocalDescription(answer)
        sendSignal(from, { sdp: peer.localDescription })
      }
    }

    if (data.ice) {
      if (peer.remoteDescription) await peer.addIceCandidate(data.ice)
      else peer.pendingIce.push(data.ice)
    }
  } catch (error) {
    console.error('Screen share signaling failed:', error)
    note('Ошибка подключения трансляции. Проверьте соединение и настройки сети.')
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
    if (stream) {
      stream.getTracks().forEach(track => track.stop())
      stream = null
    }
    return
  }

  if (owner === me.id) {
    if (!stream) return
    const video = screenVideo()
    video.muted = true
    video.srcObject = stream
    video.play().catch(() => {})
    for (const [id, person] of Object.entries(roomState.people || {})) {
      if (id !== me.id && !person.offline && !peers[id]) {
        // The receiving peer sends "ready"; the screen owner creates its offer then.
      }
    }
    return
  }

  screenVideo()
  if (!peers[owner] && !screenReadySent.has(owner)) {
    screenReadySent.add(owner)
    sendSignal(owner, { ready: true })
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
    const captured = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 24, max: 30 } },
      audio: true
    })
    if (!room || !allowed()) {
      captured.getTracks().forEach(track => track.stop())
      return
    }
    stream = captured
    const videoTrack = stream.getVideoTracks()[0]
    if (videoTrack) videoTrack.addEventListener('ended', stopShare, { once: true })
    act('screen')
  } catch (error) {
    console.warn('Screen capture failed:', error)
    if (error.name === 'NotAllowedError') note('Захват экрана отменён или запрещён браузером.')
    else if (error.name === 'NotSupportedError' || error.name === 'TypeError') note('Этот браузер или устройство не поддерживает захват экрана.')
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
