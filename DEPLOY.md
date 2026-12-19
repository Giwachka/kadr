# Публичный запуск
PORT=3000 TRUST_PROXY=1 MAX_ROOMS=500 MAX_PEOPLE=12 \
TURN_URL=turn:turn.example.com:3478,turns:turn.example.com:5349 TURN_USER=user TURN_PASS=pass \
node server.js

Caddyfile:
kadr.example.com {
  reverse_proxy localhost:3000
}
(Caddy сам выдаёт HTTPS и проксирует WebSocket.)
TURN: coturn на отдельном порту (3478 и диапазон UDP 49152-65535).
TRUST_PROXY включайте только за прокси, иначе IP можно подделать.
