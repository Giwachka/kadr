const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { createKadrServer } = require('../server')

test('HTTP health, ICE config, version and client assets respond', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'kadr-test-'))
  const app = createKadrServer({ dbPath: path.join(directory, 'watch.db') })
  try {
    await new Promise(resolve => app.server.listen(0, '127.0.0.1', resolve))
    const address = app.server.address()
    const base = 'http://127.0.0.1:' + address.port

    const health = await fetch(base + '/health')
    assert.equal(health.status, 200)
    assert.equal(await health.text(), 'ok')

    const ice = await fetch(base + '/ice')
    assert.equal(ice.status, 200)
    assert.ok((await ice.json()).some(server => String(server.urls).startsWith('stun:')))

    const version = await fetch(base + '/version')
    assert.equal(version.status, 200)
    assert.ok(Object.hasOwn(await version.json(), 'commit'))

    const index = await fetch(base + '/')
    const html = await index.text()
    assert.equal(index.status, 200)
    for (const file of ['core.js', 'playback.js', 'rtc.js', 'room.js']) {
      assert.ok(html.includes('src="' + file + '"'), 'index.html must load ' + file)
      const response = await fetch(base + '/' + file)
      assert.equal(response.status, 200, file + ' must be served')
    }
  } finally {
    await app.close()
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
