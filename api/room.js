import { act, addPlayer, checkCode, fail, finishExpired, identify, newRoom, view } from '../lib/game.js';
import { getStore } from '../lib/store.js';

async function requestBody(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    fail(415, 'Invia i dati in formato JSON.');
  }
  const limit = 2048;
  if (Number(req.headers['content-length']) > limit) fail(413, 'Richiesta troppo grande.');
  try {
    let value = req.body;
    if (value === undefined) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += Buffer.byteLength(chunk);
        if (size > limit) fail(413, 'Richiesta troppo grande.');
        chunks.push(chunk);
      }
      value = Buffer.concat(chunks).toString('utf8');
    }
    if (Buffer.isBuffer(value)) value = value.toString('utf8');
    if (typeof value === 'string') value = JSON.parse(value);
    if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error();
    return value;
  } catch (error) {
    if (error.status) throw error;
    fail(400, 'Richiesta non valida.');
  }
}

async function handle(store, body, token) {
  if (body.action === 'create') {
    for (let retry = 0; retry < 6; retry++) {
      const room = newRoom();
      const member = addPlayer(room, body.name);
      if (await store.create(room.code, JSON.stringify(room))) {
        return { room: view(room, member.player, Date.now()), token: member.token };
      }
    }
    fail(503, 'Non riesco a creare una stanza. Riprova tra poco.');
  }

  const code = checkCode(body.code);
  const watching = body.action === 'watch';
  const reading = watching || body.action === 'state';
  for (let retry = 0; retry < 8; retry++) {
    const raw = await store.read(code);
    if (!raw) fail(404, 'Stanza non trovata o scaduta.');
    const room = JSON.parse(raw);
    const now = Date.now();
    const member = watching ? { player: null }
      : body.action === 'join' ? addPlayer(room, body.name) : { player: identify(room, token) };
    const expired = finishExpired(room, now);
    if (expired) {
      room.version++;
      if (!await store.write(code, raw, JSON.stringify(room))) continue;
      if (reading) return { room: view(room, member.player, now) };
      continue;
    }
    if (reading) return { room: view(room, member.player, now) };
    if (body.action !== 'join') act(room, member.player, body, now);
    room.version++;
    const next = room.players.length ? JSON.stringify(room) : null;
    if (await store.write(code, raw, next)) {
      if (body.action === 'leave') return {};
      return { room: view(room, member.player, now), token: member.token };
    }
  }
  fail(409, 'La stanza si è aggiornata. Riprova.');
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  try {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      fail(405, 'Metodo non supportato.');
    }
    const body = await requestBody(req);
    const auth = req.headers.authorization ?? '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    const result = await handle(getStore(), body, token);
    res.end(JSON.stringify(result));
  } catch (error) {
    res.statusCode = error.status || 503;
    if (!error.status) console.error('Archivio stanze:', error.message);
    res.end(JSON.stringify({ error: error.status ? error.message : 'Il server di gioco non risponde. Riprova tra poco.' }));
  }
}
