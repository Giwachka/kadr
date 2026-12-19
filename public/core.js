(function (root, factory) {
  const api = factory()
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (root) root.KadrCore = api
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be'])
  const VK_HOSTS = new Set(['vk.com', 'www.vk.com', 'vk.ru', 'www.vk.ru', 'vkvideo.ru', 'www.vkvideo.ru'])
  const RUTUBE_HOSTS = new Set(['rutube.ru', 'www.rutube.ru'])
  const VIMEO_HOSTS = new Set(['vimeo.com', 'www.vimeo.com', 'player.vimeo.com'])

  function youtubeId(value) {
    let url
    try { url = new URL(value) } catch { return null }
    if (url.protocol !== 'https:' || !YT_HOSTS.has(url.hostname.toLowerCase())) return null
    let id = null
    if (url.hostname.toLowerCase() === 'youtu.be') id = url.pathname.split('/').filter(Boolean)[0]
    else if (url.pathname === '/watch') id = url.searchParams.get('v')
    else {
      const parts = url.pathname.split('/').filter(Boolean)
      if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) id = parts[1]
    }
    if (!/^[\w-]{11}$/.test(id || '')) throw new Error('Нужна корректная ссылка на конкретное видео YouTube.')
    return id
  }

  function parseVk(url) {
    const host = url.hostname.toLowerCase()
    if (!VK_HOSTS.has(host)) return null
    let oid = url.searchParams.get('oid')
    let id = url.searchParams.get('id') || url.searchParams.get('videoid')
    let hash = url.searchParams.get('hash') || ''
    const source = url.pathname + ' ' + (url.searchParams.get('z') || '')
    if (!oid || !id) {
      const match = source.match(/(?:video|clip)(-?\d+)_([0-9]+)/i)
      if (match) { oid = match[1]; id = match[2] }
    }
    if (!oid || !/^-?\d+$/.test(oid) || !id || !/^\d+$/.test(id)) {
      throw new Error('VK: откройте «Поделиться» → «Код для вставки» и скопируйте ссылку из src.')
    }
    const embed = new URL('https://vkvideo.ru/video_ext.php')
    embed.searchParams.set('oid', oid)
    embed.searchParams.set('id', id)
    if (hash) embed.searchParams.set('hash', hash)
    embed.searchParams.set('hd', url.searchParams.get('hd') || '2')
    embed.searchParams.set('js_api', '1')
    embed.searchParams.set('autoplay', '0')
    const start = url.searchParams.get('t')
    if (start) embed.searchParams.set('t', start)
    return { provider: 'vk', id: oid + '_' + id, embedUrl: embed.href, sync: true, label: 'VK Видео' }
  }

  function parseRutube(url) {
    if (!RUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null
    const match = url.pathname.match(/\/(?:video\/(?:private\/)?|play\/embed\/|shorts\/)([a-f0-9]{20,40})/i)
    if (!match) throw new Error('RUTUBE: не удалось определить ID видео. Нужна ссылка на конкретный ролик.')
    const id = match[1]
    const embed = new URL('https://rutube.ru/play/embed/' + id + '/')
    const access = url.searchParams.get('p')
    if (access) embed.searchParams.set('p', access)
    const time = url.searchParams.get('t')
    if (time) embed.searchParams.set('t', time)
    return { provider: 'rutube', id, embedUrl: embed.href, sync: true, label: 'RUTUBE' }
  }

  function parseVimeo(url) {
    if (!VIMEO_HOSTS.has(url.hostname.toLowerCase())) return null
    const match = url.pathname.match(/\/(?:video\/)?(\d{5,})(?:\/|$)/)
    if (!match) throw new Error('Vimeo: не удалось определить ID видео.')
    const id = match[1]
    const embed = new URL('https://player.vimeo.com/video/' + id)
    const pathParts = url.pathname.split('/').filter(Boolean)
    const hash = url.searchParams.get('h') || (pathParts.length > 1 && /^[a-zA-Z0-9]+$/.test(pathParts[1]) ? pathParts[1] : '')
    if (hash) embed.searchParams.set('h', hash)
    embed.searchParams.set('api', '1')
    embed.searchParams.set('autoplay', '0')
    embed.searchParams.set('playsinline', '1')
    embed.searchParams.set('dnt', '1')
    return { provider: 'vimeo', id, embedUrl: embed.href, sync: true, label: 'Vimeo' }
  }

  function parseMediaUrl(value) {
    let url
    try { url = new URL(value) } catch { throw new Error('Вставьте корректную ссылку на видео.') }
    if (url.protocol !== 'https:') throw new Error('Поддерживаются только HTTPS-ссылки.')
    const youtube = youtubeId(url.href)
    if (youtube) return { provider: 'youtube', id: youtube, embedUrl: null, sync: true, label: 'YouTube' }
    const vk = parseVk(url)
    if (vk) return vk
    const rutube = parseRutube(url)
    if (rutube) return rutube
    const vimeo = parseVimeo(url)
    if (vimeo) return vimeo
    if (/\.(mp4|webm|ogv|ogg)(?:$)/i.test(url.pathname)) {
      return { provider: 'native', id: url.href, embedUrl: null, sync: true, label: 'Прямое видео' }
    }
    throw new Error('Эта ссылка пока не поддерживается. Используйте YouTube, VK Видео, RUTUBE, Vimeo или прямой MP4/WebM.')
  }

  function expectedTime(state, serverNow) {
    if (!state || !Number.isFinite(state.time) || !Number.isFinite(state.at)) return 0
    const elapsed = state.playing ? Math.max(0, (serverNow - state.at) / 1000) : 0
    return Math.max(0, state.time + elapsed)
  }

  function validPlaybackState(state, mediaId) {
    return !!state && typeof state === 'object' &&
      state.mediaId === mediaId && Number.isFinite(state.time) &&
      state.time >= 0 && state.time <= 86400 &&
      typeof state.playing === 'boolean' &&
      Number.isInteger(state.rev) && state.rev >= 0 &&
      Number.isFinite(state.at)
  }

  function shouldSeek({ drift, mode, lastSeek = -Infinity, now = 0, threshold = 2.5, cooldown = 12000, youtube = false }) {
    if (!Number.isFinite(drift) || mode === 'buffering') return false
    if (youtube && !['playing', 'paused'].includes(mode)) return false
    return Math.abs(drift) > threshold && now - lastSeek >= cooldown
  }

  return { youtubeId, parseMediaUrl, expectedTime, validPlaybackState, shouldSeek }
})