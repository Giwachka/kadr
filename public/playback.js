let playback = null
let youtubeAPI = null
let clockSample = null

function sampleClock() {
  if (!socket?.connected) return
  const start = performance.now()
  socket.timeout(5000).emit('clock', (error, serverTime) => {
    const end = performance.now()
    if (error || !Number.isFinite(serverTime)) return
    const sample = { when: end, rtt: end - start, offset: serverTime - (start + end) / 2 }
    if (!clockSample || end - clockSample.when > 60_000 || sample.rtt < clockSample.rtt) clockSample = sample
  })
}

socket?.on('connect', () => {
  clockSample = null
  sampleClock()
  setTimeout(sampleClock, 500)
  setTimeout(sampleClock, 1500)
  if (playback) {
    playback.restore = true
    playback.align = true
    playback.attempted = false
    setTimeout(syncPlayback, 0)
  }
})
socket?.on('disconnect', () => { clockSample = null })
if (socket?.connected) sampleClock()
setInterval(sampleClock, 20_000)

function loadScript(key, src, test) {
  if (test()) return Promise.resolve()
  if (window[key + 'Promise']) return window[key + 'Promise']
  window[key + 'Promise'] = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    const timer = setTimeout(() => {
      script.remove()
      window[key + 'Promise'] = null
      reject(new Error('Не удалось загрузить API видеоплатформы. Проверьте сеть и блокировщики.'))
    }, 20_000)
    script.onload = () => {
      clearTimeout(timer)
      if (test()) resolve()
      else {
        window[key + 'Promise'] = null
        reject(new Error('Скрипт загрузился, но API плеера недоступно.'))
      }
    }
    script.onerror = () => {
      clearTimeout(timer)
      script.remove()
      window[key + 'Promise'] = null
      reject(new Error('Не удалось загрузить API видеоплатформы. Проверьте сеть и блокировщики.'))
    }
    script.src = src
    document.head.append(script)
  })
  return window[key + 'Promise']
}

function youtubeReady() {
  if (window.YT?.Player) return Promise.resolve()
  if (youtubeAPI) return youtubeAPI
  youtubeAPI = new Promise((resolve, reject) => {
    const script = document.createElement('script')
    const timer = setTimeout(() => {
      script.remove()
      youtubeAPI = null
      reject(new Error('Не удалось загрузить API YouTube. Проверьте сеть и блокировщики.'))
    }, 20_000)
    window.onYouTubeIframeAPIReady = () => {
      clearTimeout(timer)
      resolve()
    }
    script.onerror = () => {
      clearTimeout(timer)
      script.remove()
      youtubeAPI = null
      reject(new Error('Не удалось загрузить API YouTube. Проверьте сеть и блокировщики.'))
    }
    script.src = 'https://www.youtube.com/iframe_api'
    document.head.append(script)
  })
  return youtubeAPI
}

function playbackStatus(message) {
  const element = $('playbackStatus')
  if (element) element.textContent = message || ''
  else if (message) note(message)
}

function disposePlayback() {
  const old = playback
  playback = null
  if (old) {
    clearTimeout(old.timeout)
    clearTimeout(old.pauseTimer)
    if (old.messageHandler) window.removeEventListener('message', old.messageHandler)
  }
  if (player?.tagName === 'VIDEO') {
    player.pause()
    player.removeAttribute('src')
    player.load()
  } else if (old?.cleanup) {
    try { old.cleanup() } catch (error) { console.warn('Player cleanup failed:', error) }
  } else if (player?.destroy) {
    try {
      const result = player.destroy()
      result?.catch?.(error => console.warn('Player cleanup failed:', error))
    } catch (error) { console.warn('Player cleanup failed:', error) }
  }
  player = null
  playbackStatus('')
}

function position() {
  let value = 0
  try {
    if (playback?.provider === 'youtube') value = player?.getCurrentTime?.()
    else if (playback?.provider === 'native') value = player?.currentTime
    else value = player?.getCurrentTime?.()
  } catch {}
  if (!Number.isFinite(value)) value = playback?.remoteTime || 0
  return Math.max(0, value)
}

function duration() {
  let value = 0
  try {
    if (playback?.provider === 'youtube') value = player?.getDuration?.()
    else if (playback?.provider === 'native') value = player?.duration
    else value = player?.getDuration?.()
  } catch {}
  if (!Number.isFinite(value) || value <= 0) value = playback?.remoteDuration || 0
  return value
}

function playerPlay() {
  if (playback?.provider === 'youtube') return player.playVideo()
  return player?.play?.()
}

function playerPause() {
  const result = playback?.provider === 'youtube' ? player.pauseVideo() : player?.pause?.()
  result?.catch?.(error => playbackError(playback, 'Не удалось поставить видео на паузу: ' + error.name))
  return result
}

function playerSeek(time) {
  if (playback?.provider === 'youtube') return player.seekTo(time, true)
  if (playback?.provider === 'native') { player.currentTime = time; return }
  return player?.seek?.(time)
}

function expectedPlaybackTime(state = playback?.state) {
  const serverNow = clockSample ? performance.now() + clockSample.offset : Date.now()
  return KadrCore.expectedTime(state, serverNow)
}

function hostPlayback() {
  return !!room && room.host === me.id
}

function publishPlayback(kind, playing, time = position()) {
  const current = playback
  if (!current?.ready || current.error || !hostPlayback() || !socket?.connected) return
  current.sentAt = performance.now()
  current.lastSent = { time, playing }
  act('state', { mediaId: current.id, kind, playing, time })
}

function blockedPlayback(current) {
  if (current !== playback || current.error) return
  current.blocked = true
  current.attempted = false
  playbackStatus('Браузер заблокировал автозапуск. Нажмите кнопку запуска ниже, если хотите начать просмотр.')
  if (room) renderRoom(room)
}

function playbackError(current, message) {
  if (current !== playback) return
  current.error = true
  clearTimeout(current.timeout)
  playbackStatus(message)
}

function sendPlay(current) {
  if (current !== playback || current.error) return
  current.attempted = true
  try {
    const result = playerPlay()
    result?.catch?.(error => {
      if (error.name === 'NotAllowedError') blockedPlayback(current)
      else if (error.name !== 'AbortError') playbackError(current, 'Ошибка запуска видео: ' + error.name)
    })
  } catch (error) {
    playbackError(current, 'Ошибка запуска видео: ' + (error.name || 'неизвестная ошибка'))
  }
}

function setPosition(current, target) {
  const total = duration()
  const safeTarget = Math.max(0, total > 0 ? Math.min(total, target) : target)
  current.lastSeek = performance.now()
  current.sample = null
  try {
    const result = playerSeek(safeTarget)
    result?.catch?.(error => playbackError(current, 'Не удалось перемотать видео: ' + error.name))
  } catch (error) {
    playbackError(current, 'Не удалось перемотать видео: ' + (error.name || 'ошибка'))
  }
  return safeTarget
}

function syncPlayback() {
  const current = playback
  const state = current?.state
  if (!state || !current.ready || current.error || !player) return
  if (hostPlayback() && !current.restore) return
  if (current.mode === 'buffering' || (current.provider === 'native' && player.seeking)) return

  const target = expectedPlaybackTime(state)
  const drift = target - position()
  const now = performance.now()

  if (!state.playing) {
    if (current.mode === 'playing' && !current.pauseIssued) {
      current.pauseIssued = true
      playerPause()
      return
    }
    if (current.align && Math.abs(drift) > 0.2 && current.provider === 'youtube' && ['cued', 'ended'].includes(current.mode)) {
      player.cueVideoById({ videoId: current.youtubeVideoId, startSeconds: target })
      current.mode = 'cued'
    } else if (current.align && Math.abs(drift) > 0.2 && (!current.youtube || current.mode === 'paused')) {
      setPosition(current, target)
    }
    current.restore = false
    current.align = false
    return
  }

  if (current.blocked) return

  if (current.provider === 'youtube' && current.align && Math.abs(drift) > 0.45 && ['cued', 'ended'].includes(current.mode)) {
    setPosition(current, target)
    current.attempted = true
    current.align = false
    current.restore = false
    return
  }

  if (KadrCore.shouldSeek({
    drift,
    mode: current.mode,
    lastSeek: current.lastSeek,
    now,
    threshold: current.align ? 0.45 : 2.5,
    cooldown: current.align ? 0 : 12_000,
    youtube: current.provider === 'youtube'
  })) setPosition(current, target)

  current.align = false
  current.restore = false

  if (current.mode === 'ended') {
    const total = duration()
    if (total > 0 && target >= total - 1) return
    setPosition(current, target)
    current.attempted = true
    return
  }
  if (current.mode !== 'playing' && !current.attempted) sendPlay(current)
}

function receiveState(state) {
  const current = playback
  if (!current || !state || state.mediaId !== current.id || !room?.media) return
  const wasHost = current.host
  current.host = hostPlayback()
  if (!KadrCore.validPlaybackState(state, current.id)) return
  if (current.state && state.rev <= current.state.rev && wasHost === current.host) return

  const previous = current.state
  current.state = room.state = state
  current.receivedAt = performance.now()
  current.age = Math.max(0, Date.now() - state.at)

  if (!previous || wasHost !== current.host) current.restore = true
  if (!previous || previous.playing !== state.playing || wasHost !== current.host) {
    current.attempted = false
    current.pauseIssued = false
    current.align = true
  }
  if (['seek', 'ended', 'load'].includes(state.kind)) current.align = true
  syncPlayback()
}
socket?.on('state', receiveState)

function startLocalPlayback() {
  const current = playback
  if (!current?.ready || current.error) return note('Плеер пока недоступен.')
  if (!hostPlayback() && !current.state?.playing) return note('Ведущий ещё не запустил просмотр.')
  current.blocked = false
  current.attempted = false
  current.align = true
  if (hostPlayback()) sendPlay(current)
  else syncPlayback()
}

function playbackAction(action, delta = 0) {
  const current = playback
  if (!current || !can(action === 'toggle' ? 'pause' : 'seek')) return
  if (!hostPlayback()) return act('request', { mediaId: current.id, action, delta })
  if (!current.ready || current.error) return note('Дождитесь загрузки плеера или выберите другое видео.')

  current.restore = false
  if (action === 'toggle') {
    if (current.mode === 'playing' || (current.mode === 'buffering' && current.state?.playing)) {
      playerPause()
    } else {
      current.blocked = false
      current.attempted = false
      sendPlay(current)
    }
  } else if (action === 'seek' && Number.isFinite(delta)) {
    const target = setPosition(current, position() + delta)
    publishPlayback('seek', current.mode === 'playing' || (current.mode === 'buffering' && !!current.state?.playing), target)
  }
}

function toggle() { playbackAction('toggle') }
function seek(delta) { playbackAction('seek', delta) }

socket?.on('request', request => {
  if (playback && playback.id === request?.mediaId && hostPlayback()) {
    playbackAction(request.action, request.delta)
  }
})

function modeChanged(current, mode) {
  if (current !== playback || current.error || !mode) return
  clearTimeout(current.pauseTimer)
  const previous = current.mode
  current.mode = mode
  if (mode === 'buffering' || !current.ready) return

  if (mode === 'playing') {
    current.blocked = false
    current.attempted = true
    current.pauseIssued = false
    playbackStatus('')
  }

  if (!hostPlayback() || current.restore) {
    syncPlayback()
    return
  }

  if (mode === 'playing' && previous !== 'playing') publishPlayback('play', true)
  if (mode === 'ended') publishPlayback('ended', false)
  if (mode === 'paused') {
    current.pauseTimer = setTimeout(() => {
      if (current === playback && current.mode === 'paused' && !current.blocked) publishPlayback('pause', false)
    }, 180)
  }
}

function iframeFor(provider, src) {
  $('stage').innerHTML = '<iframe id="' + provider + 'PlayerFrame" title="' + provider + ' video player" src="' +
    esc(src) + '" allow="autoplay; encrypted-media; fullscreen; picture-in-picture; screen-wake-lock" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>'
  return $(provider + 'PlayerFrame')
}

function loadVk(current, mediaInfo) {
  const frame = iframeFor('vk', mediaInfo.embedUrl)
  return loadScript('VK', 'https://vk.com/js/api/videoplayer.js', () => !!window.VK?.VideoPlayer).then(() => {
    if (current !== playback) return
    const timeout = setTimeout(() => {
      if (current === playback && !current.ready) playbackStatus('VK Видео долго загружается. Проверьте доступность ролика и его настройки приватности.')
    }, 22_000)
    const vkPlayer = window.VK.VideoPlayer(frame)
    player = vkPlayer
    const onReady = state => {
      if (current !== playback) return
      clearTimeout(timeout)
      current.remoteDuration = Number(state?.duration) || Number(vkPlayer.getDuration?.()) || 0
      current.remoteTime = Number(state?.time) || Number(vkPlayer.getCurrentTime?.()) || 0
      readyPlayback(current)
    }
    const onTime = state => {
      if (current !== playback) return
      if (Number.isFinite(state?.time)) current.remoteTime = state.time
      if (Number.isFinite(state?.duration)) current.remoteDuration = state.duration
    }
    vkPlayer.on('inited', onReady)
    vkPlayer.on('timeupdate', onTime)
    vkPlayer.on('started', () => modeChanged(current, 'playing'))
    vkPlayer.on('resumed', () => modeChanged(current, 'playing'))
    vkPlayer.on('paused', () => modeChanged(current, 'paused'))
    vkPlayer.on('ended', () => modeChanged(current, 'ended'))
    vkPlayer.on('error', () => playbackError(current, 'VK Видео не разрешило воспроизвести этот ролик. Проверьте доступ и ссылку для встраивания.'))
    current.cleanup = () => {
      clearTimeout(timeout)
      try { vkPlayer.destroy?.() } catch {}
    }
  }).catch(error => {
    if (current === playback) playbackError(current,
      'VK Видео: встроенный плеер оставлен на экране, но API синхронизации не загрузилось. Можно попробовать кнопки внутри плеера. ' + error.message)
  })
}

function loadRutube(current, mediaInfo) {
  const frame = iframeFor('rutube', mediaInfo.embedUrl)
  const origin = 'https://rutube.ru'
  const command = (type, data = {}) => {
    if (frame?.contentWindow) frame.contentWindow.postMessage(JSON.stringify({ type, data }), origin)
  }
  current.rutubeCommand = command
  current.messageHandler = event => {
    if (event.source !== frame.contentWindow || event.origin !== origin) return
    let message = event.data
    if (typeof message === 'string') {
      try { message = JSON.parse(message) } catch { return }
    }
    if (!message || typeof message.type !== 'string') return
    const data = message.data || {}
    if (message.type === 'player:ready') {
      readyPlayback(current)
    } else if (message.type === 'player:changeState') {
      if (data.state === 'playing') modeChanged(current, 'playing')
      else if (data.state === 'paused') modeChanged(current, 'paused')
      else if (data.state === 'stopped') modeChanged(current, 'ended')
    } else if (message.type === 'player:currentTime') {
      if (Number.isFinite(data.time)) current.remoteTime = data.time
      if (Number.isFinite(data.duration)) current.remoteDuration = data.duration
    } else if (message.type === 'player:playStart') {
      modeChanged(current, 'playing')
      if (Number.isFinite(data.duration)) current.remoteDuration = data.duration
    } else if (message.type === 'player:error') {
      playbackError(current, 'RUTUBE: ' + (data.text || 'ошибка встроенного плеера.'))
    }
  }
  window.addEventListener('message', current.messageHandler)
  current.cleanup = () => window.removeEventListener('message', current.messageHandler)
  current.timeout = setTimeout(() => {
    if (current === playback && !current.ready) playbackStatus('RUTUBE не ответил. Возможно, видео запрещено для встраивания или недоступно в вашем регионе.')
  }, 22_000)
  player = {
    play: () => command('player:play'),
    pause: () => command('player:pause'),
    seek: time => command('player:setCurrentTime', { time }),
    getCurrentTime: () => current.remoteTime || 0,
    getDuration: () => current.remoteDuration || 0,
    destroy: () => current.cleanup?.()
  }
}

function loadVimeo(current, mediaInfo) {
  const frame = iframeFor('vimeo', mediaInfo.embedUrl)
  return loadScript('Vimeo', 'https://player.vimeo.com/api/player.js', () => !!window.Vimeo?.Player).then(() => {
    if (current !== playback) return
    const vimeoPlayer = new window.Vimeo.Player(frame)
    player = vimeoPlayer
    vimeoPlayer.on('play', () => modeChanged(current, 'playing'))
    vimeoPlayer.on('pause', () => modeChanged(current, 'paused'))
    vimeoPlayer.on('ended', () => modeChanged(current, 'ended'))
    vimeoPlayer.on('timeupdate', state => {
      if (Number.isFinite(state?.seconds)) current.remoteTime = state.seconds
      if (Number.isFinite(state?.duration)) current.remoteDuration = state.duration
    })
    current.cleanup = () => { vimeoPlayer.destroy().catch(() => {}) }
    return vimeoPlayer.ready().then(async () => {
      if (current !== playback) return
      try {
        current.remoteTime = await vimeoPlayer.getCurrentTime()
        current.remoteDuration = await vimeoPlayer.getDuration()
      } catch {}
      readyPlayback(current)
    })
  }).catch(error => {
    if (current === playback) playbackError(current,
      'Vimeo: встроенный плеер оставлен на экране, но API синхронизации не загрузилось. Можно попробовать кнопки внутри плеера. ' + error.message)
  })
}

function readyPlayback(current) {
  if (current !== playback || current.error) return
  clearTimeout(current.timeout)
  current.ready = true
  playbackStatus('')
  if (room?.state) receiveState(room.state)
  syncPlayback()
}

async function loadMedia(media) {
  disposePlayback()
  let info
  try { info = KadrCore.parseMediaUrl(media.url) }
  catch (error) { playbackStatus(error.message || 'Ссылка на видео не поддерживается.'); return }
  const current = playback = {
    id: room.mediaId,
    provider: info.provider,
    youtube: info.provider === 'youtube',
    youtubeVideoId: info.provider === 'youtube' ? info.id : null,
    host: hostPlayback(),
    ready: false,
    mode: 'cued',
    lastSeek: -Infinity,
    sentAt: -Infinity,
    state: null,
    align: true,
    attempted: false,
    blocked: false,
    restore: false,
    error: false,
    remoteTime: 0,
    remoteDuration: 0
  }
  playbackStatus('Загружаем ' + info.label + '…')
  current.timeout = setTimeout(() => {
    if (current === playback && !current.ready) playbackStatus(info.label + ' долго загружается. Проверьте доступ к источнику.')
  }, 22_000)

  try {
    if (info.provider === 'native') {
      $('stage').innerHTML = '<video id="mediaVideo" controls playsinline preload="metadata"></video>'
      player = $('mediaVideo')
      player.onloadedmetadata = () => readyPlayback(current)
      player.onplaying = () => modeChanged(current, 'playing')
      player.onwaiting = () => modeChanged(current, 'buffering')
      player.onpause = () => modeChanged(current, 'paused')
      player.onended = () => modeChanged(current, 'ended')
      player.onseeked = () => {
        if (current !== playback) return
        if (player.paused && !player.ended) current.mode = 'paused'
        if (hostPlayback() && !current.restore && performance.now() - current.lastSeek > 700) {
          publishPlayback('seek', !player.paused, position())
        } else syncPlayback()
      }
      player.onerror = () => playbackError(current, 'Не удалось открыть прямое видео. Проверьте ссылку, доступ и формат MP4/WebM.')
      player.src = media.url
      return
    }

    if (info.provider === 'youtube') {
      $('stage').innerHTML = '<div id="yt"></div>'
      await youtubeReady()
      if (current !== playback) return
      player = new YT.Player('yt', {
        videoId: info.id,
        width: '100%',
        height: '100%',
        playerVars: { enablejsapi: 1, origin: location.origin, playsinline: 1, rel: 0 },
        events: {
          onReady: () => readyPlayback(current),
          onStateChange: event => {
            const modes = { '-1': 'cued', '0': 'ended', '1': 'playing', '2': 'paused', '3': 'buffering', '5': 'cued' }
            modeChanged(current, modes[event.data])
          },
          onAutoplayBlocked: () => blockedPlayback(current),
          onError: event => {
            const reasons = {
              2: 'Некорректный идентификатор видео.',
              5: 'Ошибка HTML5-плеера. Проверьте видео на YouTube и попробуйте другой браузер.',
              100: 'Видео удалено или доступ ограничен.',
              101: 'Автор запретил встраивание этого видео.',
              150: 'Автор запретил встраивание этого видео.',
              153: 'YouTube не получил HTTP Referer или идентификацию клиента. Проверьте настройки приватности и блокировщики.'
            }
            playbackError(current, 'YouTube ' + event.data + ': ' + (reasons[event.data] || 'Не удалось воспроизвести видео.'))
          }
        }
      })
      return
    }

    if (info.provider === 'vk') return await loadVk(current, info)
    if (info.provider === 'rutube') return loadRutube(current, info)
    if (info.provider === 'vimeo') return await loadVimeo(current, info)
  } catch (error) {
    playbackError(current, error.message || 'Не удалось загрузить плеер.')
  }
}

// Detect manual seeks and publish low-frequency anchors to the room.
setInterval(() => {
  const current = playback
  if (!current?.ready || current.error || !room?.media || !player) return
  if (!hostPlayback() || current.restore) return syncPlayback()
  if (!['playing', 'paused'].includes(current.mode) || current.blocked || (current.provider === 'native' && player.seeking)) return
  const now = performance.now()
  const time = position()
  const running = current.mode === 'playing'
  if (current.provider !== 'native' && current.sample && now - current.lastSeek > 800) {
    const unexpectedJump = time - current.sample.time - (running ? (now - current.sample.at) / 1000 : 0)
    if (Math.abs(unexpectedJump) > 1.2) publishPlayback('seek', running, time)
  }
  current.sample = { time, at: now }
  if (running && now - current.sentAt > 8_000) publishPlayback('anchor', true, time)
}, 500)

setInterval(() => {
  const current = playback
  if (!room || !player || (current ? current.mode !== 'playing' || current.error : player.paused || player.readyState < 2)) return
  data.seconds += 2
  if (room.media) data.history = [room.media, ...data.history.filter(item => item.url !== room.media.url)].slice(0, 50)
  save()
}, 2_000)
