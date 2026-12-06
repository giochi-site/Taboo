const home = document.querySelector('#home');
const roomPanel = document.querySelector('#room');
const notice = document.querySelector('#notice');
const rules = document.querySelector('#rules');
const join = document.querySelector('#join');
const create = document.querySelector('#create');
const teamNames = ['Squadra Lilla', 'Squadra Rosa'];
const actionLabels = { correct: 'Indovinata · +1', skip: 'Carta passata · 0', foul: 'Parola vietata · −1' };
const settingsLabels = { turnSeconds: 'Durata del turno', turnsPerPlayer: 'Turni per giocatore', maxSkips: 'Passaggi per turno' };
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escape = value => String(value).replace(/[&<>"']/g, char => entities[char]);
const query = new URL(location.href).searchParams;
const inviteCode = (query.get('stanza') || '').toUpperCase();
let session;
let state;
let offset = 0;
let pollTimer;
let noticeTimer;
let busy = false;
let pollFailed = false;
let settingsDraft;

document.querySelector('[data-rules]').addEventListener('click', () => rules.showModal());
rules.addEventListener('click', event => { if (event.target === rules) rules.close(); });
document.querySelector('.brand').addEventListener('click', event => {
  if (!session || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  roomPanel.querySelector('[data-action="leave"]')?.click();
});

function message(text, persistent = false) {
  clearTimeout(noticeTimer);
  notice.textContent = text;
  notice.hidden = !text;
  if (text && !persistent) noticeTimer = setTimeout(() => { notice.hidden = true; }, 6500);
}

async function request(action, data = {}, credentials = session) {
  const headers = { 'Content-Type': 'application/json' };
  if (credentials?.token) headers.Authorization = `Bearer ${credentials.token}`;
  let response;
  try {
    response = await fetch('/api/room', {
      method: 'POST', headers, body: JSON.stringify({ action, code: credentials?.code, ...data }),
      signal: AbortSignal.timeout(6500),
    });
  } catch {
    throw new Error('Connessione al server di gioco interrotta.');
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error || 'Il server di gioco non risponde.');
    error.status = response.status;
    throw error;
  }
  return result;
}

function setUrl(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('stanza', code);
  else url.searchParams.delete('stanza');
  history.replaceState(null, '', url);
}

function enter(result, name) {
  const spectator = result.room.spectator;
  session = { code: result.room.code, token: result.token, spectator };
  sessionStorage.setItem(`pv:${session.code}`, spectator ? 'spectator' : session.token);
  if (!spectator) {
    sessionStorage.setItem('pv:name', name);
    create.elements.name.value = join.elements.name.value = name;
  }
  setUrl(session.code);
  accept(result.room);
  schedulePoll();
}

function leaveView(retainCode = '') {
  if (session) sessionStorage.removeItem(`pv:${session.code}`);
  session = state = null;
  settingsDraft = undefined;
  pollFailed = false;
  clearTimeout(pollTimer);
  roomPanel.replaceChildren();
  roomPanel.hidden = true;
  home.hidden = false;
  join.elements.code.value = retainCode;
  setUrl(retainCode);
  window.scrollTo(0, 0);
}

function accept(next) {
  if (state && next.version < state.version) return;
  if (!state || next.serverNow >= state.serverNow) offset = next.serverNow - Date.now();
  if (state?.version === next.version) return;
  const entering = !state;
  const phaseChanged = state?.phase !== next.phase;
  if (next.phase !== 'lobby' || next.me !== next.hostId) settingsDraft = undefined;
  state = next;
  home.hidden = true;
  roomPanel.hidden = false;
  renderRoom();
  if (entering || phaseChanged) {
    roomPanel.querySelector(entering ? 'h1' : '.game-panel h2')?.focus({ preventScroll: true });
    if (entering) window.scrollTo(0, 0);
  }
}

async function poll() {
  const active = session;
  if (!active) return;
  if (!busy) {
    try {
      const { room } = await request(active.spectator ? 'watch' : 'state', {}, active);
      if (session !== active) return;
      if (pollFailed) message('');
      pollFailed = false;
      accept(room);
    } catch (error) {
      if (session !== active) return;
      if (error.status === 404 || error.status === 401) leaveView();
      pollFailed = true;
      message(error.message, Boolean(session));
    }
  }
  schedulePoll();
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!session) return;
  const intervals = { ready: 500, countdown: 300, play: 1000 };
  pollTimer = setTimeout(poll, document.hidden ? 4500 : intervals[state?.phase] ?? 1600);
}

function actionButton(action, text, style = 'outline', extra = '') {
  return `<button type="button" class="${style}" data-action="${action}" ${extra}>${text}</button>`;
}

function teamPanel(team, host, me) {
  const players = state.players.filter(player => player.team === team);
  const roster = players.map(player => {
    const tags = [];
    if (player.id === state.me) tags.push('Tu');
    if (player.id === state.hostId) tags.push('Host');
    if (player.id === state.roles?.clueId) tags.push('Indizi');
    if (state.roles && team !== state.roles.team) tags.push('Giudice');
    const remove = host && player.id !== state.me && state.phase === 'lobby'
      ? actionButton('remove', '×', 'outline mini', `data-id="${player.id}" aria-label="Rimuovi ${escape(player.name)}"`) : '';
    return `<li><span>${escape(player.name)}</span><span class="member-tags"><small>${tags.join(' · ')}</small>${remove}</span></li>`;
  }).join('');
  const changeTeam = state.phase === 'lobby' && me && me.team !== team
    ? actionButton('team', 'Cambia squadra', 'outline', `data-team="${team}" aria-label="Passa alla ${teamNames[team]}"`) : '';
  return `<section class="panel team" data-team="${team}">
    <div class="team-head"><h2>${teamNames[team]}</h2>${state.phase === 'lobby' ? '' : `<strong class="score" aria-label="Punti">${state.scores[team]}</strong>`}</div>
    ${roster ? `<ul class="roster">${roster}</ul>` : '<p>Ancora nessun giocatore.</p>'}
    ${changeTeam}
  </section>`;
}

function settingsForm() {
  const values = settingsDraft ?? state.settings;
  return `<form class="settings-form">
    <h3>Impostazioni della partita</h3>
    <div class="settings-fields">${Object.entries(state.settingsOptions).map(([field, options]) => `
      <label>${settingsLabels[field]}<select name="${field}">
        ${options.map(value => `<option value="${value}" ${value === values[field] ? 'selected' : ''}>${value}${field === 'turnSeconds' ? ' s' : ''}</option>`).join('')}
      </select></label>`).join('')}</div>
    ${actionButton('settings', 'Salva impostazioni')}
  </form>`;
}

function roundSummary() {
  const summary = state.roundSummary;
  if (!summary) return '';
  const groups = { correct: [], skip: [], foul: [] };
  for (const { word, action } of summary.plays) groups[action].push(word);
  const labels = { correct: 'Indovinate', skip: 'Passate', foul: 'Penalizzate' };
  const points = summary.points > 0 ? `+${summary.points}` : String(summary.points).replace('-', '−');
  return `<section class="panel game-panel round-summary" aria-labelledby="round-summary">
    <div class="round-head">
      <div><h2 id="round-summary">Resoconto del turno ${summary.number}</h2>
      <p>${teamNames[summary.team]} · Indizi di ${escape(summary.clueName)}</p></div>
      <strong class="summary-points">${points} ${Math.abs(summary.points) === 1 ? 'punto' : 'punti'}</strong>
    </div>
    <div class="summary-groups">${Object.entries(groups).map(([action, words]) => `
      <div class="summary-group">
        <h3>${labels[action]} <span>${words.length}</span></h3>
        ${words.length ? `<ul>${words.map(word => `<li>${escape(word)}</li>`).join('')}</ul>` : '<p>Nessuna carta</p>'}
      </div>`).join('')}</div>
  </section>`;
}

function gamePanel(host, me) {
  const title = text => `<h2 tabindex="-1">${text}</h2>`;
  if (state.phase === 'lobby') {
    const enoughPlayers = [0, 1].every(team => state.players.filter(player => player.team === team).length >= 2);
    return `${title('Sala d’attesa')}<p>${enoughPlayers
      ? `${state.totalRounds} turni da ${state.settings.turnSeconds} secondi · ${state.settings.turnsPerPlayer} a testa · ${state.settings.maxSkips} passaggi per turno`
      : state.spectator ? 'La partita inizierà con almeno due giocatori per squadra.'
        : 'Invita i tuoi amici. Servono almeno due giocatori per squadra.'}</p>
      ${state.last?.text ? `<p role="status">${escape(state.last.text)}</p>` : ''}
      ${host && state.settingsOptions ? settingsForm() : ''}
      ${host ? actionButton('prepare', 'Prepara la partita', 'primary', enoughPlayers ? 'data-ready="true"' : 'disabled') : ''}`;
  }
  if (state.phase === 'finished') {
    const [lilac, pink] = state.scores;
    const winner = lilac === pink ? 'Pareggio!' : `Vince la ${teamNames[lilac > pink ? 0 : 1]}!`;
    return `${title(winner)}<p>Avete completato tutti e ${state.totalRounds} i turni.</p>
      ${host ? actionButton('lobby', 'Torna in sala d’attesa', 'primary') : ''}`;
  }
  const { team, clueId } = state.roles;
  const nameOf = id => escape(state.players.find(player => player.id === id).name);
  const round = `Turno ${state.round + 1} di ${state.totalRounds} · ${teamNames[team]}`;
  const clue = state.me === clueId;
  const judge = !state.spectator && me.team !== team;
  const instructions = state.spectator ? `${nameOf(clueId)} dà gli indizi.`
    : clue ? 'Dai gli indizi alla tua squadra.' : judge
    ? 'Ascolta gli indizi e segnala le parole vietate.' : `Prova a indovinare dagli indizi di ${nameOf(clueId)}.`;
  if (state.phase === 'ready') {
    const waiting = `Indizi: ${nameOf(clueId)} · Giudici: ${teamNames[1 - team]}`;
    return `${title(round)}<p>${waiting}</p><p>${instructions}</p>
      ${host || clue ? actionButton('start', 'Avvia il turno', 'primary') : '<p>Aspetta che parta il timer.</p>'}`;
  }
  if (state.phase === 'countdown') {
    return `${title(round)}<p>${instructions}</p>
      <div class="countdown"><p>Il turno sta per iniziare</p><span class="countdown-value" role="timer" aria-label="Secondi all’inizio"></span></div>`;
  }
  const card = state.card;
  return `<div class="round-head">${title(round)}<span class="clock" aria-label="Tempo rimanente"></span></div>
    <div class="track" aria-hidden="true"><div></div></div>
    <p>${instructions}</p>
    ${card ? `<div class="play-card"><span class="eyebrow">LA PAROLA È</span><h3>${escape(card.word)}</h3>
      <span class="eyebrow">NON PUOI DIRE</span><ul class="forbidden">${card.forbidden.map(word => `<li>${escape(word)}</li>`).join('')}</ul></div>` : ''}
    ${clue || judge ? `<div class="controls game-actions">
      ${actionButton('correct', 'Indovinata +1', 'primary')}
      ${clue ? actionButton('skip', `Passa · ${state.skipsLeft} rimast${state.skipsLeft === 1 ? 'o' : 'i'}`, 'outline') : ''}
      ${judge ? actionButton('foul', 'Parola vietata −1', 'danger') : ''}
    </div>` : ''}
    <p class="last-action" role="status">${actionLabels[state.last?.action] || ''}</p>`;
}

function renderRoom() {
  const oldFocus = document.activeElement;
  const action = roomPanel.contains(oldFocus) && oldFocus.dataset.action;
  const id = action && oldFocus.dataset.id;
  const settingsField = oldFocus.closest('.settings-form') && oldFocus.name;
  const host = state.me === state.hostId;
  const me = state.players.find(player => player.id === state.me);
  roomPanel.innerHTML = `<div class="room-title">
    <div><p class="eyebrow"><span aria-hidden="true"></span> ${state.spectator ? 'MODALITÀ SPETTATORE' : `${state.players.length} / 12 GIOCATORI`}</p>
    <h1 tabindex="-1">Stanza <span class="room-code">${state.code}</span></h1></div>
    <div class="controls">${actionButton('copy', 'Copia invito')}
      ${host && ['play', 'countdown', 'ready'].includes(state.phase) ? actionButton('lobby', 'Interrompi partita') : ''}
      ${actionButton('leave', 'Esci')}</div></div>
    <div class="teams">${teamPanel(0, host, me)}${teamPanel(1, host, me)}</div>
    <section class="panel game-panel">${gamePanel(host, me)}</section>
    ${roundSummary()}`;
  if (action) {
    const nextFocus = [...roomPanel.querySelectorAll('button')].find(button => (
      button.dataset.action === action && button.dataset.id === id && button.dataset.team === oldFocus.dataset.team
    ));
    nextFocus?.focus({ preventScroll: true });
  }
  if (settingsField) roomPanel.querySelector('.settings-form')?.elements.namedItem(settingsField)?.focus({ preventScroll: true });
  updateSettingsControls();
  updateClock();
}

function updateClock() {
  if (state?.phase === 'countdown') {
    const seconds = Math.max(0, Math.ceil((state.startsAt - (Date.now() + offset)) / 1000));
    const counter = roomPanel.querySelector('.countdown-value');
    counter.textContent = seconds || 'Via!';
    return;
  }
  if (state?.phase !== 'play') return;
  const remaining = Math.max(0, Math.min(state.duration, state.deadline - (Date.now() + offset)));
  const seconds = Math.ceil(remaining / 1000);
  const clock = roomPanel.querySelector('.clock');
  clock.textContent = `${seconds} s`;
  clock.classList.toggle('urgent', seconds <= 10);
  roomPanel.querySelector('.track div').style.width = `${100 * remaining / state.duration}%`;
  for (const button of roomPanel.querySelectorAll('.game-actions button')) {
    button.disabled = busy || seconds === 0 || (button.dataset.action === 'skip' && state.skipsLeft === 0);
  }
}

function updateSettingsControls() {
  const form = roomPanel.querySelector('.settings-form');
  if (!form) return;
  form.querySelector('[data-action="settings"]').disabled = !settingsDraft;
  const prepare = roomPanel.querySelector('[data-action="prepare"]');
  prepare.disabled = Boolean(settingsDraft) || prepare.dataset.ready !== 'true';
}

roomPanel.addEventListener('change', event => {
  const form = event.target.closest('.settings-form');
  if (!form) return;
  const values = Object.fromEntries([...new FormData(form)].map(([key, value]) => [key, Number(value)]));
  settingsDraft = Object.entries(values).some(([field, value]) => value !== state.settings[field]) ? values : undefined;
  updateSettingsControls();
});

for (const form of [create, join]) {
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    const watching = event.submitter?.hasAttribute('data-watch');
    if (watching && !form.elements.code.reportValidity()) return;
    busy = true;
    const buttons = [...home.querySelectorAll('[type="submit"]')];
    buttons.forEach(button => { button.disabled = true; });
    message('');
    const { name, code } = Object.fromEntries(new FormData(form));
    try {
      const action = watching ? 'watch' : form.id;
      enter(await request(action, { name, code }, null), name.trim());
    } catch (error) {
      message(error.message);
    } finally {
      busy = false;
      buttons.forEach(button => { button.disabled = false; });
    }
  });
}

roomPanel.addEventListener('click', async event => {
  const button = event.target.closest('button[data-action]');
  if (!button || !session) return;
  const { action, team, id: playerId } = button.dataset;
  if (action === 'copy') {
    try {
      await navigator.clipboard.writeText(location.href);
      message('Link d’invito copiato.');
    } catch {
      message(`Link d’invito: ${location.href}`, true);
    }
    return;
  }
  if (busy) return;
  if (action === 'leave' && session.spectator) {
    leaveView(session.code);
    return;
  }
  const isPlaying = ['ready', 'countdown', 'play'].includes(state.phase);
  if (action === 'leave' && isPlaying && !confirm('Se esci adesso, la partita si interrompe. Vuoi uscire?')) return;
  if (action === 'lobby' && isPlaying && !confirm('Vuoi interrompere la partita e azzerare i punti?')) return;
  if (action === 'remove' && !confirm('Vuoi rimuovere questa persona dalla stanza?')) return;
  busy = true;
  button.disabled = true;
  const selects = [...(button.closest('.settings-form')?.querySelectorAll('select') ?? [])];
  for (const select of selects) select.disabled = true;
  updateClock();
  try {
    const { round, version, cursor } = state;
    const result = await request(action, { round, version, cursor, team: Number(team), playerId, settings: settingsDraft });
    if (action === 'settings') {
      settingsDraft = undefined;
      message('Impostazioni salvate.');
    }
    if (action === 'leave') leaveView();
    else accept(result.room);
  } catch (error) {
    if (error.status === 404 || error.status === 401) leaveView();
    message(error.message);
  } finally {
    busy = false;
    button.disabled = false;
    for (const select of selects) select.disabled = false;
    updateSettingsControls();
    updateClock();
    schedulePoll();
  }
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden && session) {
    clearTimeout(pollTimer);
    poll();
  }
});
setInterval(updateClock, 250);
create.elements.name.value = join.elements.name.value = sessionStorage.getItem('pv:name') || '';
if (/^[A-HJ-NP-Z2-9]{6}$/.test(inviteCode)) {
  join.elements.code.value = inviteCode;
  const savedSession = sessionStorage.getItem(`pv:${inviteCode}`);
  if (savedSession) {
    const spectator = savedSession === 'spectator';
    session = { code: inviteCode, token: spectator ? undefined : savedSession, spectator };
    poll();
  } else {
    requestAnimationFrame(() => join.elements.name.focus({ preventScroll: true }));
  }
}
