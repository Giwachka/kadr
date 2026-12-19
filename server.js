const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const { DatabaseSync } = require('node:sqlite')
const { randomUUID, createHash } = require('node:crypto')
const { Server } = require('socket.io')

const DISCONNECT_GRACE_MS = 90_000
const MAX_SIGNAL_BYTES = 16_000

function createKadrServer(options = {}) {
  const dbPath = options.dbPath || process.env.DB_PATH || path.join(__dirname, 'watch.db')
  const db = new DatabaseSync(dbPath)
  db.exec('CREATE TABLE IF NOT EXISTS data(k TEXT PRIMARY KEY, v TEXT NOT NULL)')
  const read = db.prepare('SELECT v FROM data WHERE k=?')
  const write = db.prepare('INSERT OR REPLACE INTO data(k,v) VALUES(?,?)')

  function get(key, fallback = null) {
    const row = read.get(key)
    if (!row) return fallback
    try { return JSON.parse(row.v) } catch { return fallback }
  }
  function put(key, value) { write.run(key, JSON.stringify(value)) }

  const online = new Map()
  const rooms = new Map()
  const reservations = new Map()
  const ipHits = new Map()
  const ipConnections = new Map()
  const trustProxy = process.env.TRUST_PROXY === 'true'
  const iceServers = [{ urls: 'stun:stun.l.google.com:19302' }]
  if (process.env.TURN_URL && process.env.TURN_USER && process.env.TURN_PASS) {
    iceServers.push({
      urls: process.env.TURN_URL.split(',').map(value => value.trim()).filter(Boolean),
      username: process.env.TURN_USER,
      credential: process.env.TURN_PASS
    })
  }

  function clientIp(request) {
    if (trustProxy) {
      const forwarded = String(request.headers['x-forwarded-for'] || '').split(',')[0].trim()
      if (forwarded) return forwarded
    }
    return request.socket.remoteAddress || 'unknown'
  }

  function publicRoom(room) {
    return {
      code: room.code,
      host: room.host,
      people: Object.fromEntries(Object.entries(room.people).map(([id, person]) => [id, {
        name: person.name,
        control: !!person.control,
        permissions: { pause: !!person.permissions?.pause, seek: !!person.permissions?.seek, queue: !!person.permissions?.queue, screen: !!person.permissions?.screen },
        mute: !!person.mute,
        offline: !!person.offline
      }])),
      chat: room.chat.slice(-80),
      queue: room.queue.slice(0, 30),
      media: room.media || null,
      mediaId: room.mediaId || null,
      screen: room.screen || null,
      state: room.state || null,
      onlineCount: activeIds(room).length,
      globalOnlineCount: online.size
    }
  }

  function emitRoom(room, recipient = null) {
    if (!room || !rooms.has(room.code)) return
    const snapshot = publicRoom(room)
    if (recipient) {
      recipient.emit('room', snapshot)
      recipient.to(room.code).emit('room', snapshot)
    } else {
      io.to(room.code).emit('room', snapshot)
    }
  }

  function activeIds(room) {
    return Object.keys(room.people).filter(id => !room.people[id].offline)
  }

  function electHost(room) {
    if (room.people[room.host] && !room.people[room.host].offline) return
    room.host = activeIds(room)[0] || Object.keys(room.people)[0] || null
  }

  function clearReservation(code, id) {
    const key = code + ':' + id
    const timer = reservations.get(key)
    if (timer) clearTimeout(timer)
    reservations.delete(key)
  }

  function removeMember(room, id) {
    if (!room || !room.people[id]) return
    clearReservation(room.code, id)
    delete room.people[id]
    if (room.screen === id) {
      room.screen = null
      room.mediaId = null
      room.state = null
    }
    if (room.host === id) electHost(room)
    if (Object.keys(room.people).length === 0) rooms.delete(room.code)
    else emitRoom(room)
  }

  function profile(id) {
    const person = get(id, { name: 'Зритель ' + id.slice(0, 4), friends: [], requests: [] })
    const friends = Array.isArray(person.friends) ? person.friends : []
    const requests = Array.isArray(person.requests) ? person.requests : []
    online.get(id)?.emit('profile', {
      ...person,
      name: person.name || 'Зритель',
      id,
      friends: friends.map(friendId => ({ id: friendId, name: get(friendId, {})?.name || 'Зритель' })),
      requests: requests.map(requestId => ({ id: requestId, name: get(requestId, {})?.name || 'Зритель' }))
    })
  }

  const server = http.createServer((request, response) => {
    if (request.url.startsWith('/socket.io/')) return
    response.setHeader('X-Content-Type-Options', 'nosniff')
    response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    response.setHeader('X-Frame-Options', 'DENY')
    response.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate')
    response.setHeader('Pragma', 'no-cache')
    response.setHeader('Expires', '0')

    const pathname = new URL(request.url, 'http://localhost').pathname
    if (pathname === '/health') {
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      return response.end('ok')
    }
    if (pathname === '/version') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      return response.end(JSON.stringify({ commit: process.env.RENDER_GIT_COMMIT || null }))
    }
    if (pathname === '/ice') {
      response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
      return response.end(JSON.stringify(iceServers))
    }

    const file = pathname === '/' ? 'index.html' : pathname.slice(1)
    if (file.includes('/') || !/^[\w-]+\.(html|js|jpg|svg|css)$/.test(file)) {
      response.writeHead(404)
      return response.end()
    }
    const fullPath = path.join(__dirname, 'public', file)
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      response.writeHead(404)
      return response.end()
    }
    const contentType = ({
      html: 'text/html; charset=utf-8',
      js: 'text/javascript; charset=utf-8',
      jpg: 'image/jpeg',
      svg: 'image/svg+xml',
      css: 'text/css; charset=utf-8'
    })[path.extname(file).slice(1)]
    response.setHeader('Content-Type', contentType || 'application/octet-stream')
    fs.createReadStream(fullPath).pipe(response)
  })

  const io = new Server(server, {
    maxHttpBufferSize: 800_000,
    pingTimeout: 25_000,
    pingInterval: 20_000
  })

  const connectLimit = Number(process.env.MAX_CONNECTS_PER_MINUTE) || 120
  const connectionLimit = Number(process.env.MAX_CONNECTIONS_PER_IP) || 50
  const maxRooms = Number(process.env.MAX_ROOMS) || 500
  const maxPeople = Number(process.env.MAX_PEOPLE) || 12

  const hitCleanup = setInterval(() => ipHits.clear(), 60_000)
  hitCleanup.unref?.()

  io.use((socket, next) => {
    const ip = clientIp(socket.request)
    socket.clientIp = ip
    const hits = (ipHits.get(ip) || 0) + 1
    ipHits.set(ip, hits)
    if (hits > connectLimit || (ipConnections.get(ip) || 0) >= connectionLimit) {
      return next(new Error('Слишком много подключений с этой сети. Попробуйте позже.'))
    }
    next()
  })

  io.on('connection', socket => {
    const ip = socket.clientIp
    const key = socket.handshake.auth?.key
    if (typeof key !== 'string' || key.length < 30 || key.length > 256) {
      socket.disconnect(true)
      return
    }

    ipConnections.set(ip, (ipConnections.get(ip) || 0) + 1)
    const id = createHash('sha256').update(key).digest('hex')
    const previous = online.get(id)
    if (previous && previous !== socket) previous.disconnect(true)
    online.set(id, socket)

    let person = get(id, null)
    if (!person || typeof person !== 'object') {
      person = { name: 'Зритель ' + id.slice(0, 4), friends: [], requests: [] }
      put(id, person)
    }
    if (!person.name) person.name = 'Зритель ' + id.slice(0, 4)
    if (!Array.isArray(person.friends)) person.friends = []
    if (!Array.isArray(person.requests)) person.requests = []
    profile(id)
    io.emit('onlineCount', online.size)
    socket.on('profileRequest', () => profile(id))

    let currentRoom = null

    function leave() {
      if (!currentRoom) return
      const oldRoom = currentRoom
      currentRoom = null
      socket.leave(oldRoom.code)
      removeMember(oldRoom, id)
    }

    socket.on('clock', acknowledge => {
      if (typeof acknowledge === 'function') acknowledge(Date.now())
    })

    socket.on('disconnect', () => {
      const isCurrentSocket = online.get(id) === socket
      if (isCurrentSocket) online.delete(id)
      const count = Math.max(0, (ipConnections.get(ip) || 1) - 1)
      if (count) ipConnections.set(ip, count)
      else ipConnections.delete(ip)

      // A superseded tab must not mark the replacement session offline.
      io.emit('onlineCount', online.size)
      if (!isCurrentSocket || !currentRoom) return
      const room = currentRoom
      currentRoom = null
      const member = room.people[id]
      if (!member) return
      member.offline = true

      // Screen capture belongs to the browser process and cannot survive its disconnect.
      if (room.screen === id) {
        room.screen = null
        room.mediaId = null
        room.state = null
      }

      const reservationKey = room.code + ':' + id
      clearReservation(room.code, id)
      const timer = setTimeout(() => {
        reservations.delete(reservationKey)
        if (room.people[id]?.offline) removeMember(room, id)
      }, DISCONNECT_GRACE_MS)
      timer.unref?.()
      reservations.set(reservationKey, timer)
      emitRoom(room)
    })

    socket.on('act', (payload = {}) => {
      if (!payload || typeof payload !== 'object') return
      const { a, v } = payload
      if (typeof a !== 'string') return

      if (a === 'join' || a === 'create') {
        if (a === 'join' && (typeof v !== 'string' || v.length < 1 || v.length > 64)) {
          socket.emit('errorMsg', 'Некорректная ссылка на комнату.')
          return
        }
        if (a === 'create' && rooms.size >= maxRooms) {
          socket.emit('errorMsg', 'Сервер занят, попробуйте позже.')
          return
        }

        const code = a === 'create' ? randomUUID() : v.trim()
        if (a === 'create') {
          rooms.set(code, {
            code, host: id, people: {}, chat: [], ban: [], queue: [],
            media: null, mediaId: null, screen: null, state: null
          })
        }
        const target = rooms.get(code)
        if (!target || target.ban.includes(id)) {
          socket.emit('errorMsg', 'Комната закрыта или доступ ограничен.')
          return
        }
        if (target === currentRoom) {
          emitRoom(target, socket)
          return
        }

        leave()
        if (target.people[id]) {
          clearReservation(code, id)
          target.people[id].offline = false
          target.people[id].permissions ||= { pause: false, seek: false, queue: false, screen: false }
          currentRoom = target
          socket.join(code)
          emitRoom(target, socket)
          return
        }

        if (Object.keys(target.people).length >= maxPeople) {
          socket.emit('errorMsg', 'Комната заполнена.')
          return
        }
        currentRoom = target
        socket.join(code)
        target.people[id] = { name: person.name, control: false, permissions: { pause: false, seek: false, queue: false, screen: false }, mute: false, offline: false }
        emitRoom(target, socket)
        return
      }

      if (a === 'name' && typeof v === 'string') {
        person.name = v.trim().slice(0, 24) || person.name
        put(id, person)
        profile(id)
        if (currentRoom?.people[id]) {
          currentRoom.people[id].name = person.name
          emitRoom(currentRoom)
        }
        return
      }

      if (a === 'profileUpdate' && v && typeof v === 'object') {
        const name = typeof v.name === 'string' ? v.name.trim().slice(0, 24) : person.name
        const bio = typeof v.bio === 'string' ? v.bio.trim().slice(0, 160) : String(person.bio || '')
        const avatar = typeof v.avatar === 'string' && /^#[0-9a-f]{6}$/i.test(v.avatar) ? v.avatar : (person.avatar || '#c5fa69')
        person.name = name || person.name
        person.bio = bio
        person.avatar = avatar
        put(id, person)
        profile(id)
        if (currentRoom?.people[id]) {
          currentRoom.people[id].name = person.name
          emitRoom(currentRoom)
        }
        return
      }

      if (a === 'friend' && typeof v === 'string' && v !== id) {
        const own = get(id, { name: person.name, friends: [], requests: [] })
        const other = get(v, null)
        own.friends = Array.isArray(own.friends) ? own.friends : []
        own.requests = Array.isArray(own.requests) ? own.requests : []
        if (!other || (!currentRoom?.people[v] && !own.requests.includes(v))) return
        other.friends = Array.isArray(other.friends) ? other.friends : []
        other.requests = Array.isArray(other.requests) ? other.requests : []
        if (!own.friends.includes(v) && own.friends.length < 200 && other.friends.length < 200) {
          if (own.requests.includes(v)) {
            own.requests = own.requests.filter(value => value !== v)
            own.friends.push(v)
            other.friends.push(id)
          } else if (!other.requests.includes(id) && other.requests.length < 100) {
            other.requests.push(id)
          }
          put(id, own)
          put(v, other)
          profile(id)
          profile(v)
        }
        return
      }

      if (!currentRoom) return
      const room = currentRoom
      const member = room.people[id]
      if (!member || member.offline) return
      const host = room.host === id
      member.permissions ||= { pause: false, seek: false, queue: false, screen: false }
      const can = action => host || !!member.control || !!member.permissions[action]
      const control = host || !!member.control

      if (a === 'leave') return leave()

      if (a === 'chat' && typeof v === 'string' && !member.mute) {
        room.chat.push([member.name, v.slice(0, 500)])
        room.chat = room.chat.slice(-80)
        emitRoom(room)
        return
      }

      if (a === 'voice' && !member.mute && v && typeof v === 'object') {
        const mime = typeof v.mime === 'string' ? v.mime.toLowerCase() : ''
        const data = typeof v.data === 'string' ? v.data : ''
        const duration = Number(v.duration)
        if (!['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpeg'].includes(mime) ||
            !data.startsWith('data:' + mime + ';base64,') || data.length > 700_000 ||
            !Number.isFinite(duration) || duration < 1 || duration > 60) return
        const encoded = data.slice(data.indexOf(',') + 1)
        if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return
        const bytes = Buffer.from(encoded, 'base64')
        if (!bytes.length || bytes.length > 512_000) return
        room.chat.push({ type: 'voice', name: member.name, data, mime, duration: Math.round(duration) })
        room.chat = room.chat.slice(-80)
        emitRoom(room)
        return
      }

      if (host && typeof v === 'string' && v !== id && room.people[v]) {
        if (a === 'host' && !room.people[v].offline) room.host = v
        else if (a === 'control' || a === 'mute') {
          room.people[v][a] = !room.people[v][a]
          if (a === 'control') room.people[v].permissions = { pause: room.people[v].control, seek: room.people[v].control, queue: room.people[v].control, screen: room.people[v].control }
        } else if (a === 'permission' && ['pause', 'seek', 'queue', 'screen'].includes(payload.permission) && typeof payload.enabled === 'boolean') {
          room.people[v].permissions ||= { pause: false, seek: false, queue: false, screen: false }
          room.people[v].permissions[payload.permission] = payload.enabled
        } else if (a === 'kick') {
          room.ban.push(v)
          online.get(v)?.emit('kicked')
          online.get(v)?.disconnect(true)
          if (room.screen === v) {
            room.screen = null
            room.mediaId = null
            room.state = null
          }
          delete room.people[v]
          if (room.host === v) electHost(room)
        } else return
        emitRoom(room)
        return
      }

      if (a === 'signal') {
        const targetId = v?.to
        if (typeof targetId !== 'string' || targetId === id || !room.people[targetId] || room.people[targetId].offline) return
        if (room.screen !== id && room.screen !== targetId) return
        if (!v.data || typeof v.data !== 'object') return
        let size
        try { size = Buffer.byteLength(JSON.stringify(v.data)) } catch { return }
        if (size > MAX_SIGNAL_BYTES) return
        online.get(targetId)?.emit('signal', { from: id, data: v.data })
        return
      }

      if (a === 'media' || a === 'enqueue') {
        if (!(host || member.control || (a === 'enqueue' && can('queue'))) || !v || typeof v.url !== 'string' || typeof v.title !== 'string') return
        if (v.url.length > 2048 || v.title.length > 100) return
        let parsed
        try { parsed = new URL(v.url) } catch { return }
        if (parsed.protocol !== 'https:' || !parsed.hostname) return
        const media = { url: parsed.href, title: v.title.trim().slice(0, 100) || 'Видео' }
        if (a === 'enqueue') {
          if (room.queue.length < 30) room.queue.push(media)
        } else {
          room.screen = null
          room.media = media
          room.mediaId = randomUUID()
          room.state = { mediaId: room.mediaId, rev: 0, time: 0, playing: false, at: Date.now(), kind: 'load' }
        }
        emitRoom(room)
        return
      }

      if (a === 'next' && control && room.queue.length) {
        room.screen = null
        room.media = room.queue.shift()
        room.mediaId = randomUUID()
        room.state = { mediaId: room.mediaId, rev: 0, time: 0, playing: false, at: Date.now(), kind: 'load' }
        emitRoom(room)
        return
      }

      if (a === 'request' && !host && room.media && v?.mediaId === room.mediaId) {
        if (!['toggle', 'seek'].includes(v.action) || !can(v.action === 'toggle' ? 'pause' : 'seek')) return
        const delta = Number.isFinite(v.delta) ? Math.max(-600, Math.min(600, v.delta)) : 0
        online.get(room.host)?.emit('request', { mediaId: room.mediaId, action: v.action, delta })
        return
      }

      if (a === 'state') {
        if (!host || !room.media || v?.mediaId !== room.mediaId ||
          !Number.isFinite(v.time) || v.time < 0 || v.time > 86400 || typeof v.playing !== 'boolean') return
        const currentRevision = room.state?.rev || 0
        room.state = {
          mediaId: room.mediaId,
          rev: currentRevision + 1,
          time: v.time,
          playing: v.playing,
          at: Date.now(),
          kind: typeof v.kind === 'string' ? v.kind.slice(0, 24) : 'update'
        }
        io.to(room.code).emit('state', room.state)
        return
      }

      if (a === 'screen' && can('screen')) {
        room.screen = id
        room.media = null
        room.mediaId = null
        room.state = null
        emitRoom(room)
        return
      }

      if (a === 'stop' && (host || room.screen === id)) {
        room.screen = null
        room.mediaId = null
        room.state = null
        emitRoom(room)
      }
    })
  })

  return {
    server, io, db, rooms, online,
    close: () => new Promise(resolve => {
      clearInterval(hitCleanup)
      for (const timer of reservations.values()) clearTimeout(timer)
      reservations.clear()
      io.close(() => {
        db.close()
        resolve()
      })
    })
  }
}

if (require.main === module) {
  const app = createKadrServer()
  app.server.listen(Number(process.env.PORT) || 3000, process.env.HOST || '0.0.0.0')
  process.on('SIGTERM', () => app.close())
  process.on('SIGINT', () => app.close())
}

module.exports = { createKadrServer }
