import { DurableObject } from 'cloudflare:workers';
import { act, options, startHand, STARTING_STACK } from './poker.mjs';

const error = (message, status = 400) => Response.json({ error: message }, { status });
const roomCode = /^[a-f0-9]{24}$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/api/socket') {
      const code = url.searchParams.get('room');
      if (typeof code !== 'string' || !roomCode.test(code)) return error('Geçersiz oda kodu.');
      if (request.headers.get('Origin') !== url.origin) return error('Geçersiz bağlantı.', 403);
      if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return error('WebSocket gerekli.', 426);
      return env.ROOMS.getByName(code).fetch(request);
    }
    if (request.method === 'POST' && url.pathname === '/api/join') {
      if (request.headers.get('Origin') !== url.origin) return error('Geçersiz istek.', 403);
      const input = await request.json().catch(() => null);
      const name = typeof input?.name === 'string' ? input.name.trim() : '';
      if (!name || name.length > 20) return error('Takma ad 1–20 karakter olmalı.');
      const creating = input.room === null;
      const code = creating ? crypto.randomUUID().replaceAll('-', '').slice(0, 24) : input.room;
      if (typeof code !== 'string' || !roomCode.test(code)) return error('Geçersiz oda kodu.');
      return env.ROOMS.getByName(code).join(code, name, creating);
    }
    return error('Sayfa bulunamadı.', 404);
  },
};

export class PokerRoom extends DurableObject {
  read() {
    this.ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS room (id INTEGER PRIMARY KEY, state TEXT NOT NULL)');
    const row = this.ctx.storage.sql.exec('SELECT state FROM room WHERE id = 1').toArray()[0];
    return row ? JSON.parse(row.state) : null;
  }

  async save(room) {
    // Issue both storage writes in the same event turn.
    const alarm = room.hand?.deadline
      ? this.ctx.storage.setAlarm(room.hand.deadline)
      : this.ctx.storage.deleteAlarm();
    this.ctx.storage.sql.exec('INSERT OR REPLACE INTO room VALUES (1, ?)', JSON.stringify(room));
    await alarm;
  }

  async join(code, name, creating) {
    let room = this.read();
    if (creating && room) return error('Oda kodu çakıştı. Tekrar dene.', 409);
    if (!room && !creating) return error('Oda bulunamadı.', 404);
    room ??= { code, dealer: -1, players: [], hand: null, revision: 0 };
    if (room.players.length >= 6) return error('Masa dolu.', 409);
    const token = crypto.randomUUID();
    room.players.push({ token, name, stack: STARTING_STACK, cards: [], total: 0, bet: 0, folded: true });
    await this.save(room);
    this.broadcast(this.read());
    return Response.json({ room: code, token });
  }

  fetch() {
    if (!this.read()) return error('Oda bulunamadı.', 404);
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    return new Response(null, { status: 101, webSocket: client });
  }

  view(room, seat, connected) {
    const { hand } = room;
    return {
      type: 'state', seat, dealer: room.dealer, revision: room.revision,
      players: room.players.map((player, i) => ({
        name: player.name, stack: player.stack, bet: player.bet, folded: player.folded,
        connected: connected.has(i), inHand: Boolean(hand?.seats.includes(i)),
        cards: i === seat || hand?.reveal?.includes(i) ? player.cards : player.cards.map(() => null),
      })),
      hand: hand && {
        number: hand.number, street: hand.street, board: hand.board,
        turn: hand.turn, deadline: hand.deadline, payouts: hand.payouts,
        pot: room.players.reduce((total, player) => total + player.total, 0),
      },
      actions: options(room, seat),
    };
  }

  send(socket, message) {
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
  }

  broadcast(room, excluded) {
    const sockets = this.ctx.getWebSockets().filter(socket => socket !== excluded && socket.readyState === WebSocket.OPEN);
    const connected = new Set(sockets.map(socket => socket.deserializeAttachment()?.seat));
    for (const socket of sockets) {
      const seat = socket.deserializeAttachment()?.seat;
      if (seat !== undefined) this.send(socket, this.view(room, seat, connected));
    }
  }

  async webSocketMessage(socket, raw) {
    try {
      if (typeof raw !== 'string' || raw.length > 512) return socket.close(1008, 'Geçersiz mesaj');
      const message = JSON.parse(raw);
      const room = this.read();
      const seat = socket.deserializeAttachment()?.seat;
      if (seat === undefined) {
        const index = message.type === 'auth' && room.players.findIndex(player => player.token === message.token);
        if (typeof index !== 'number' || index < 0) return socket.close(1008, 'Geçersiz oturum');
        socket.serializeAttachment({ seat: index });
        this.broadcast(room);
        return;
      }
      if (message.revision !== room.revision) throw new Error('Masa güncellendi. Tekrar dene.');
      const now = Date.now();
      if (message.type === 'start' && seat === 0) {
        const connected = new Set(this.ctx.getWebSockets()
          .filter(peer => peer.readyState === WebSocket.OPEN)
          .map(peer => peer.deserializeAttachment()?.seat));
        startHand(room, now, connected);
      } else if (message.type === 'act') {
        if (now >= room.hand?.deadline) throw new Error('Hamle süresi doldu.');
        act(room, seat, message.kind, message.amount, now);
      } else if (message.type === 'rebuy' && room.hand?.turn == null && room.players[seat].stack === 0) {
        room.players[seat].stack = STARTING_STACK;
      } else throw new Error('Geçersiz işlem.');
      room.revision++;
      await this.save(room);
      this.broadcast(this.read());
    } catch (cause) {
      this.send(socket, { type: 'error', error: cause instanceof SyntaxError ? 'Geçersiz mesaj.' : cause.message });
    }
  }

  webSocketClose(socket) {
    this.broadcast(this.read(), socket);
  }

  webSocketError(socket) {
    this.broadcast(this.read(), socket);
  }

  async alarm() {
    const room = this.read();
    const hand = room?.hand;
    if (hand?.turn == null) return;
    const now = Date.now();
    if (now < hand.deadline) {
      await this.ctx.storage.setAlarm(hand.deadline);
      return;
    }
    act(room, hand.turn, options(room, hand.turn).call ? 'fold' : 'call', undefined, now);
    room.revision++;
    await this.save(room);
    this.broadcast(this.read());
  }
}
