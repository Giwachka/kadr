const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { chromium } = require('playwright')
const { createKadrServer } = require('../server')

function installBrowserMocks(allowCapture) {
  window.__fakePlayers = []
  class FakePlayer {
    constructor(target, options) {
      this.options = options
      this.time = 0
      this.state = 5
      this.destroyed = false
      const element = document.getElementById(target)
      if (element) element.textContent = 'Fake YouTube player'
      window.__fakePlayers.push(this)
      setTimeout(() => {
        if (!this.destroyed) this.options.events.onReady?.({ target: this })
      }, 20)
    }
    emit(state) {
      this.state = state
      this.options.events.onStateChange?.({ data: state, target: this })
    }
    playVideo() { if (!this.destroyed && this.state !== 1) this.emit(1) }
    pauseVideo() { if (!this.destroyed && this.state !== 2) this.emit(2) }
    seekTo(time) {
      this.time = time
      if ([0, 5, -1].includes(this.state)) this.emit(1)
    }
    cueVideoById(options) {
      this.time = options.startSeconds || 0
      this.emit(5)
    }
    getCurrentTime() { return this.time }
    getDuration() { return 3600 }
    getPlayerState() { return this.state }
    destroy() { this.destroyed = true }
  }
  window.YT = { Player: FakePlayer }

  if (navigator.mediaDevices) {
    Object.defineProperty(navigator.mediaDevices, 'getDisplayMedia', {
      configurable: true,
      value: allowCapture ? async () => {
        const canvas = document.createElement('canvas')
        canvas.width = 160
        canvas.height = 90
        const context = canvas.getContext('2d')
        let frame = 0
        const draw = () => {
          context.fillStyle = frame++ % 2 ? '#f00' : '#0f0'
          context.fillRect(0, 0, canvas.width, canvas.height)
        }
        draw()
        const timer = setInterval(draw, 100)
        const stream = canvas.captureStream(10)
        stream.getVideoTracks()[0].addEventListener('ended', () => clearInterval(timer))
        return stream
      } : undefined
    })
  }
}

async function makeContext(browser, base, { width, userAgent, allowCapture }) {
  const context = await browser.newContext({
    viewport: { width, height: 820 },
    userAgent
  })
  await context.addInitScript('(' + installBrowserMocks.toString() + ')(' + JSON.stringify(allowCapture) + ')')
  const page = await context.newPage()
  page.on('pageerror', error => console.error('Browser page error:', error.message))
  await page.goto(base)
  await page.waitForFunction(() => socket?.connected === true)
  await page.waitForFunction(() => me?.id !== 'local')
  return { context, page }
}

test('desktop host and Android-sized viewer sync playback, reconnect, and receive WebRTC screen', { timeout: 90_000 }, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kadr-browser-'))
  const app = createKadrServer({ dbPath: path.join(directory, 'watch.db') })
  let browser
  let host
  let viewer
  try {
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve))
    const base = 'http://127.0.0.1:' + app.server.address().port
    browser = await chromium.launch({
      headless: true,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-features=WebRtcHideLocalIpsWithMdns']
    })

    host = await makeContext(browser, base, { width: 1280, allowCapture: true })
    viewer = await makeContext(browser, base, {
      width: 390,
      userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/154.0.0.0 Mobile Safari/537.36',
      allowCapture: false
    })

    await host.page.click('#topbar button.lime')
    await host.page.waitForFunction(() => !!room?.code)
    const code = await host.page.evaluate(() => room.code)
    await viewer.page.goto(base + '/#' + code)
    try {
      await viewer.page.waitForFunction(expected => room?.code === expected, code, { timeout: 15_000 })
    } catch (error) {
      const diagnostic = await viewer.page.evaluate(() => ({
        hash: location.hash,
        connected: socket?.connected,
        profileId: me?.id,
        roomCode: room?.code,
        pendingCode: initialRoomCode,
        profileReady,
        joinAttempt: window.__kadrJoinAttempt || null,
        toast: document.getElementById('toast')?.textContent
      }))
      const serverRoom = app.rooms.get(code)
      const serverState = { exists: !!serverRoom, host: serverRoom?.host, members: Object.keys(serverRoom?.people || {}), online: app.online.size }
      throw new Error('Viewer failed to join room: ' + JSON.stringify({diagnostic,serverState}) + ' / ' + error.message)
    }

    await host.page.evaluate(() => act('media', {
      url: 'https://youtu.be/dQw4w9WgXcQ',
      title: 'KADR CI playback fixture'
    }))
    await host.page.waitForFunction(() => window.__fakePlayers.length === 1)
    await viewer.page.waitForFunction(() => window.__fakePlayers.length === 1)
    await host.page.waitForFunction(() => playback?.ready === true)
    await viewer.page.waitForFunction(() => playback?.ready === true)

    await host.page.evaluate(() => toggle())
    await viewer.page.waitForFunction(() => window.__fakePlayers[0]?.state === 1)
    await host.page.evaluate(() => seek(12))
    await viewer.page.waitForFunction(() => window.__fakePlayers[0]?.time >= 11)

    await host.page.evaluate(() => toggle())
    await host.page.waitForFunction(() => window.__fakePlayers[0]?.state === 2)
    await viewer.page.waitForFunction(() => window.__fakePlayers[0]?.state === 2)
    await host.page.evaluate(() => seek(7))
    await viewer.page.waitForFunction(() => window.__fakePlayers[0]?.time >= 18)

    const viewerId = await viewer.page.evaluate(() => me.id)
    const mediaId = await host.page.evaluate(() => room.mediaId)
    await viewer.page.evaluate(() => socket.disconnect())
    await host.page.waitForFunction(id => room.people[id]?.offline === true, viewerId)
    await viewer.page.evaluate(() => socket.connect())
    await host.page.waitForFunction(id => room.people[id]?.offline === false, viewerId)
    assert.equal(await viewer.page.evaluate(() => room.mediaId), mediaId)

    await host.page.locator('#controls button').filter({ hasText: 'Экран' }).click()
    await viewer.page.waitForFunction(() => !!document.getElementById('screenVideo'))
    await viewer.page.waitForFunction(() => {
      const video = document.getElementById('screenVideo')
      return video && video.videoWidth > 0 && video.readyState >= 2
    }, undefined, { timeout: 25_000 })

    await host.page.locator('#controls button').filter({ hasText: 'Остановить' }).click()
    await viewer.page.waitForFunction(() => room.screen === null)

    await host.page.evaluate(id => act('control', id), viewerId)
    await viewer.page.waitForFunction(() => allowed() === true)
    await viewer.page.locator('#controls button').filter({ hasText: 'Экран' }).click()
    await viewer.page.waitForFunction(() => document.getElementById('toast')?.textContent.includes('мобильный браузер'))
    assert.equal(await viewer.page.evaluate(() => room.screen), null)
    await viewer.page.evaluate(() => { document.getElementById('toast').hidden = true })

    for (const width of [320, 390, 768, 1024, 1440]) {
      await viewer.page.setViewportSize({ width, height: 820 })
      const dimensions = await viewer.page.evaluate(() => ({
        viewport: document.documentElement.clientWidth,
        content: document.documentElement.scrollWidth
      }))
      assert.ok(dimensions.content <= dimensions.viewport + 2, 'horizontal overflow at ' + width + 'px')
    }
  } finally {
    if (browser) await browser.close()
    await app.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
