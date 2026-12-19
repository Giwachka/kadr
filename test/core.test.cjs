const test = require('node:test')
const assert = require('node:assert/strict')
const core = require('../public/core.js')

test('parses supported YouTube URL forms', () => {
  const id = 'dQw4w9WgXcQ'
  for (const url of [
    'https://youtu.be/' + id,
    'https://www.youtube.com/watch?v=' + id,
    'https://m.youtube.com/watch?v=' + id,
    'https://youtube.com/shorts/' + id,
    'https://youtube.com/live/' + id,
    'https://www.youtube-nocookie.com/embed/' + id
  ]) assert.equal(core.youtubeId(url), id)
})

test('parses VK Video share links and preserves embed access hash', () => {
  const parsed = core.parseMediaUrl('https://vkvideo.ru/video-123456_456789?hash=abcdef123456')
  const embed = new URL(parsed.embedUrl)
  assert.equal(parsed.provider, 'vk')
  assert.equal(embed.searchParams.get('oid'), '-123456')
  assert.equal(embed.searchParams.get('id'), '456789')
  assert.equal(embed.searchParams.get('hash'), 'abcdef123456')
  assert.equal(embed.searchParams.get('js_api'), '1')
})

test('accepts exported VK embed URL', () => {
  const parsed = core.parseMediaUrl('https://vk.com/video_ext.php?oid=-139157852&id=456239750&hash=d79c769f2d5d3f53')
  assert.equal(parsed.provider, 'vk')
  assert.match(parsed.embedUrl, /^https:\/\/vkvideo\.ru\/video_ext\.php/)
})

test('parses RUTUBE public and private links', () => {
  const id = 'caafe83ff1c6ed38d394635b83ece578'
  assert.equal(core.parseMediaUrl('https://rutube.ru/video/' + id + '/').provider, 'rutube')
  const privateVideo = core.parseMediaUrl('https://rutube.ru/video/private/' + id + '/?p=privateKey123')
  assert.equal(new URL(privateVideo.embedUrl).searchParams.get('p'), 'privateKey123')
})

test('parses Vimeo links and keeps unlisted hash', () => {
  const parsed = core.parseMediaUrl('https://vimeo.com/123456789?h=abc123')
  const embed = new URL(parsed.embedUrl)
  assert.equal(parsed.provider, 'vimeo')
  assert.equal(embed.pathname, '/video/123456789')
  assert.equal(embed.searchParams.get('h'), 'abc123')
  const pathHash = core.parseMediaUrl('https://vimeo.com/123456789/secretHash')
  assert.equal(new URL(pathHash.embedUrl).searchParams.get('h'), 'secretHash')
})

test('accepts direct MP4/WebM sources and rejects unknown hosts', () => {
  assert.equal(core.parseMediaUrl('https://cdn.example.test/movie.mp4').provider, 'native')
  assert.equal(core.parseMediaUrl('https://cdn.example.test/movie.webm').provider, 'native')
  assert.throws(() => core.parseMediaUrl('https://example.com/watch/123'), /пока не поддерживается/)
  assert.throws(() => core.parseMediaUrl('http://youtu.be/dQw4w9WgXcQ'), /HTTPS/)
})

test('computes a shared server-clock playback position', () => {
  assert.equal(core.expectedTime({time: 12, playing: true, at: 10000}, 13500), 15.5)
  assert.equal(core.expectedTime({time: 12, playing: false, at: 10000}, 13500), 12)
})

test('validates media-bound monotonic state revisions', () => {
  const state = {mediaId: 'm1', rev: 2, time: 20, playing: true, at: 1000}
  assert.equal(core.validPlaybackState(state, 'm1'), true)
  assert.equal(core.validPlaybackState({...state, mediaId: 'm2'}, 'm1'), false)
  assert.equal(core.validPlaybackState({...state, time: -1}, 'm1'), false)
  assert.equal(core.validPlaybackState({...state, playing: 1}, 'm1'), false)
})

test('avoids YouTube seeks while cued, ended, or buffering', () => {
  const base = {drift: 8, lastSeek: 0, now: 20000, youtube: true}
  assert.equal(core.shouldSeek({...base, mode: 'cued'}), false)
  assert.equal(core.shouldSeek({...base, mode: 'ended'}), false)
  assert.equal(core.shouldSeek({...base, mode: 'buffering'}), false)
  assert.equal(core.shouldSeek({...base, mode: 'paused'}), true)
  assert.equal(core.shouldSeek({...base, mode: 'paused', now: 5000}), false)
})