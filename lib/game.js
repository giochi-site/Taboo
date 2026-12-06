import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { deck } from './deck.js';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const scoring = new Map([['correct', 1], ['skip', 0], ['foul', -1]]);
const legacyRounds = 6;
const countdownMs = 3_000;
const defaultSettings = { turnSeconds: 60, turnsPerPlayer: 2, maxSkips: 3 };
const settingsOptions = { turnSeconds: [30, 45, 60, 90, 120], turnsPerPlayer: [1, 2, 3], maxSkips: [0, 1, 2, 3, 4, 5] };

export function fail(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}

export function codeForRoom() {
  return Array.from({ length: 6 }, () => alphabet[randomInt(alphabet.length)]).join('');
}

export function checkCode(value) {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-HJ-NP-Z2-9]{6}$/.test(code)) fail(400, 'Inserisci un codice stanza valido di sei caratteri.');
  return code;
}

function hash(token) {
  return createHash('sha256').update(token).digest('hex');
}

export function identify(room, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) fail(401, 'Accedi alla stanza per continuare.');
  const key = hash(token);
  const player = room.players.find(candidate => candidate.key === key);
  if (!player) fail(401, 'Non fai più parte della stanza.');
  return player;
}

export function addPlayer(room, value) {
  if (room.phase !== 'lobby') fail(409, 'La partita è già iniziata.');
  if (room.players.length >= 12) fail(409, 'La stanza è piena.');
  const name = typeof value === 'string' ? value.trim().replace(/\s+/gu, ' ') : '';
  if (!name || name.length > 24 || /\p{C}/u.test(name)) fail(400, 'Inserisci un nome da 1 a 24 caratteri.');
  if (room.players.some(player => player.name.toLocaleLowerCase('it') === name.toLocaleLowerCase('it'))) {
    fail(409, 'Questo nome è già in uso nella stanza.');
  }
  const token = randomBytes(32).toString('hex');
  const counts = teamCounts(room);
  const player = { id: randomUUID(), key: hash(token), name, team: counts[0] <= counts[1] ? 0 : 1 };
  room.players.push(player);
  room.hostId ??= player.id;
  return { player, token };
}

function teamCounts(room) {
  const first = room.players.filter(player => player.team === 0).length;
  return [first, room.players.length - first];
}

function shuffledDeck() {
  const cards = deck.map((_, index) => index);
  for (let index = cards.length - 1; index > 0; index--) {
    const other = randomInt(index + 1);
    [cards[index], cards[other]] = [cards[other], cards[index]];
  }
  return cards;
}

export function newRoom() {
  return {
    code: codeForRoom(), hostId: null, players: [], version: 0,
    phase: 'lobby', round: 0, turnOrder: null, scores: [0, 0], cards: [], cursor: 0,
    settings: { ...defaultSettings }, startsAt: null, deadline: null,
    skipsUsed: 0, last: null, roundPlays: [], roundSummary: null,
  };
}

function buildTurnOrder(players, turnsPerPlayer) {
  const teams = [0, 1].map(team => players.filter(player => player.team === team));
  const teamTurns = teams.map(team => Array.from({ length: turnsPerPlayer }, () => team).flat());
  const turnOrder = [];
  for (let index = 0; index < Math.max(teamTurns[0].length, teamTurns[1].length); index++) {
    for (const turns of teamTurns) {
      const player = turns[index];
      if (player) turnOrder.push({ team: player.team, clueId: player.id });
    }
  }
  return turnOrder;
}

export function roles(room) {
  if (!['ready', 'countdown', 'play'].includes(room.phase)) return null;
  if (room.turnOrder) return room.turnOrder[room.round];
  // Le partite già preparate prima dell'aggiornamento completano la rotazione originaria.
  const team = room.round % 2;
  const rotation = Math.floor(room.round / 2);
  const active = room.players.filter(player => player.team === team);
  return { team, clueId: active[rotation % active.length].id };
}

export function advanceTime(room, now) {
  if (room.phase === 'countdown' && now >= room.startsAt) {
    room.phase = 'play';
    room.startsAt = null;
    if (now >= room.deadline) closeRound(room);
    return true;
  }
  if (room.phase !== 'play' || now < room.deadline) return false;
  closeRound(room);
  return true;
}

function closeRound(room) {
  const { team, clueId } = roles(room);
  const plays = room.roundPlays ?? [];
  room.roundSummary = {
    number: room.round + 1, team, clueName: room.players.find(player => player.id === clueId).name, plays,
    points: plays.reduce((total, { action }) => total + scoring.get(action), 0),
  };
  room.roundPlays = [];
  room.round++;
  room.deadline = null;
  room.skipsUsed = 0;
  room.phase = room.round === (room.turnOrder?.length ?? legacyRounds) ? 'finished' : 'ready';
}

function toLobby(room, last = null) {
  Object.assign(room, {
    phase: 'lobby', round: 0, turnOrder: null, scores: [0, 0], cards: [], cursor: 0,
    startsAt: null, deadline: null, skipsUsed: 0, last, roundPlays: [], roundSummary: null,
  });
}

export function act(room, player, body, now) {
  const { action } = body;
  const host = player.id === room.hostId;
  if (action === 'leave') {
    room.players = room.players.filter(candidate => candidate.id !== player.id);
    if (host) room.hostId = room.players[0]?.id ?? null;
    if (['play', 'countdown', 'ready'].includes(room.phase)) {
      toLobby(room, { text: `${player.name} ha lasciato la stanza. La partita è stata interrotta.` });
    }
    return;
  }
  if (action === 'settings') {
    if (!host) fail(403, 'Solo chi ospita può modificare le impostazioni.');
    if (room.phase !== 'lobby') fail(409, 'Puoi cambiare le impostazioni dalla sala d’attesa.');
    const settings = Object.entries(settingsOptions).map(([field, options]) => {
      const value = body.settings?.[field];
      if (!options.includes(value)) fail(400, 'Scegli una delle impostazioni disponibili.');
      return [field, value];
    });
    room.settings = Object.fromEntries(settings);
    return;
  }
  if (action === 'team') {
    if (room.phase !== 'lobby') fail(409, 'Puoi cambiare squadra dalla sala d’attesa.');
    if (body.team !== 0 && body.team !== 1) fail(400, 'Squadra non valida.');
    player.team = body.team;
    return;
  }
  if (action === 'remove') {
    if (!host) fail(403, 'Solo chi ospita può rimuovere un giocatore.');
    if (room.phase !== 'lobby') fail(409, 'Puoi rimuovere un giocatore dalla sala d’attesa.');
    if (body.playerId === player.id) fail(400, 'Usa il pulsante Esci per lasciare la stanza.');
    room.players = room.players.filter(candidate => candidate.id !== body.playerId);
    return;
  }
  if (action === 'prepare') {
    if (!host) fail(403, 'Solo chi ospita può preparare la partita.');
    if (room.phase !== 'lobby') fail(409, 'La partita è già iniziata.');
    if (teamCounts(room).some(count => count < 2)) fail(409, 'Servono almeno due giocatori per squadra.');
    room.turnOrder = buildTurnOrder(room.players, (room.settings ?? defaultSettings).turnsPerPlayer);
    room.cards = shuffledDeck();
    room.phase = 'ready';
    room.last = null;
    return;
  }
  if (action === 'lobby') {
    if (!host) fail(403, 'Solo chi ospita può riportare i giocatori in sala d’attesa.');
    toLobby(room);
    return;
  }
  const assigned = roles(room);
  if (action === 'start') {
    if (room.phase !== 'ready' || body.round !== room.round || body.version !== room.version) fail(409, 'Il turno è cambiato.');
    if (!host && player.id !== assigned.clueId) fail(403, 'Aspetta chi dà gli indizi.');
    room.phase = 'countdown';
    room.startsAt = now + countdownMs;
    room.deadline = room.startsAt + (room.settings ?? defaultSettings).turnSeconds * 1000;
    room.skipsUsed = 0;
    room.roundPlays = [];
    room.last = null;
    return;
  }
  if (!scoring.has(action)) fail(400, 'Azione non valida.');
  if (room.phase !== 'play' || body.round !== room.round || body.cursor !== room.cursor || body.version !== room.version) {
    fail(409, 'La carta o il turno è già cambiato.');
  }
  const isJudge = player.team !== assigned.team;
  const isClue = player.id === assigned.clueId;
  if ((action === 'foul' && !isJudge) || (action === 'skip' && !isClue) || (action === 'correct' && !isJudge && !isClue)) {
    fail(403, 'Questa azione spetta a un altro giocatore.');
  }
  if (action === 'skip') {
    const skipsUsed = room.skipsUsed ?? 0;
    if (skipsUsed >= (room.settings ?? defaultSettings).maxSkips) fail(409, 'Non hai altri passaggi per questo turno.');
    room.skipsUsed = skipsUsed + 1;
  }
  room.scores[assigned.team] += scoring.get(action);
  room.last = { action, team: assigned.team };
  (room.roundPlays ??= []).push({ word: deck[room.cards[room.cursor]].word, action });
  room.cursor++;
  if (room.cursor === room.cards.length) {
    const newCards = shuffledDeck();
    if (newCards[0] === room.cards.at(-1)) newCards.push(newCards.shift());
    room.cards = newCards;
    room.cursor = 0;
  }
}

export function view(room, player, now) {
  const assigned = roles(room);
  const settings = room.settings ?? defaultSettings;
  const spectator = player === null;
  const canSee = room.phase === 'play' && (spectator || player.id === assigned.clueId || player.team !== assigned.team);
  return {
    code: room.code, hostId: room.hostId, me: player?.id ?? null, spectator,
    players: room.players.map(({ id, name, team }) => ({ id, name, team })),
    phase: room.phase, version: room.version, round: room.round,
    totalRounds: room.turnOrder?.length ?? (room.phase === 'lobby' ? room.players.length * settings.turnsPerPlayer : legacyRounds),
    settings, settingsOptions: room.phase === 'lobby' && player?.id === room.hostId ? settingsOptions : undefined,
    scores: room.scores, roles: assigned, startsAt: room.startsAt ?? null, deadline: room.deadline, serverNow: now,
    duration: settings.turnSeconds * 1000, skipsLeft: settings.maxSkips - (room.skipsUsed ?? 0),
    roundSummary: ['ready', 'finished'].includes(room.phase) ? room.roundSummary ?? null : null,
    last: room.last, cursor: room.cursor, card: canSee ? deck[room.cards[room.cursor]] : null,
  };
}
