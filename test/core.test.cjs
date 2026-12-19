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

test('does not mistake ordinary HTTPS media for YouTube', () => {
  assert.equal(core.youtubeId('https://cdn.example.test/movie.webm'), null)
  assert.equal(core.youtubeId('http://youtu.be/dQw4w9WgXcQ'), null)
})

test('rejects malformed YouTube links', () => {
  assert.throws(() => core.youtubeId('https://youtube.com/watch?v=short'), /корректную ссылку/)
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
