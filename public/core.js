(function (root, factory) {
  const api = factory()
  if (typeof module !== 'undefined' && module.exports) module.exports = api
  if (root) root.KadrCore = api
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const YT_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'www.youtube-nocookie.com', 'youtu.be'])

  function youtubeId(value) {
    let url
    try { url = new URL(value) } catch { return null }
    if (url.protocol !== 'https:') return null
    const host = url.hostname.toLowerCase()
    if (!YT_HOSTS.has(host)) return null
    let id = null
    if (host === 'youtu.be') id = url.pathname.split('/').filter(Boolean)[0]
    else if (url.pathname === '/watch') id = url.searchParams.get('v')
    else {
      const parts = url.pathname.split('/').filter(Boolean)
      if (['embed', 'shorts', 'live', 'v'].includes(parts[0])) id = parts[1]
    }
    if (!/^[\w-]{11}$/.test(id || '')) throw new Error('Нужна корректная ссылка на конкретное видео YouTube.')
    return id
  }

  function expectedTime(state, serverNow) {
    if (!state || !Number.isFinite(state.time) || !Number.isFinite(state.at)) return 0
    const elapsed = state.playing ? Math.max(0, (serverNow - state.at) / 1000) : 0
    return Math.max(0, state.time + elapsed)
  }

  function validPlaybackState(state, mediaId) {
    return !!state &&
      typeof state === 'object' &&
      state.mediaId === mediaId &&
      Number.isFinite(state.time) &&
      state.time >= 0 &&
      state.time <= 86400 &&
      typeof state.playing === 'boolean' &&
      Number.isInteger(state.rev) &&
      state.rev >= 0 &&
      Number.isFinite(state.at)
  }

  function shouldSeek({ drift, mode, lastSeek = -Infinity, now = 0, threshold = 2.5, cooldown = 12000, youtube = false }) {
    if (!Number.isFinite(drift) || mode === 'buffering') return false
    if (youtube && !['playing', 'paused'].includes(mode)) return false
    return Math.abs(drift) > threshold && now - lastSeek >= cooldown
  }

  return { youtubeId, expectedTime, validPlaybackState, shouldSeek }
})
