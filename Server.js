const { WebSocketServer } = require('ws');
const wss = new WebSocketServer({ port: process.env.PORT || 8080 });

const AVATARS = ['Blue','Dream','Energy','Green','King','Nerd','Ocean','Pink','Purple','Red'];
const THEMES = ['Кот','Дерево','Дом','Солнце','Пицца','Машина','Гриб','Космос','Робот','Книга','Рыба','Цветок','Снеговик','Звезда','Самолёт','Гитара','Торт','Призрак','Корона','Глаз'];
const rooms = {};

function rand(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function send(ws, type, data = {}) { if (ws.readyState === 1) ws.send(JSON.stringify({ type, ...data })); }
function bcast(room, type, data = {}) { room.players.forEach(p => send(p.ws, type, data)); }
function pubPlayers(room) {
  return room.players.map(p => ({ id: p.id, nick: p.nick, avatar: p.avatar, ready: p.ready, score: p.score }));
}

wss.on('connection', ws => {
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }

    if (m.type === 'join') {
      const id = Math.random().toString(36).slice(2, 8);
      let room = rooms['MAIN'] || (rooms['MAIN'] = { players: [], phase: 'lobby', votes: { 1: 0, 2: 0 }, voted: [], mode: null, round: 0 });
      if (room.players.length >= 15) return send(ws, 'error', { text: 'Лобби заполнено (макс 15)' });
      const avatar = AVATARS.includes(m.avatar) ? m.avatar : rand(AVATARS);
      const p = { id, ws, nick: (m.nick || 'Игрок').slice(0, 16), avatar, ready: false, score: 0 };
      room.players.push(p);
      send(ws, 'joined', { id, avatar, phase: room.phase, mode: room.mode });
      bcast(room, 'lobby', { players: pubPlayers(room), phase: room.phase, votes: room.votes, mode: room.mode });
      return;
    }

    const p = Object.values(rooms).flatMap(r => r.players).find(x => x.ws === ws);
    const room = Object.values(rooms).find(r => r.players.includes(p));
    if (!p || !room) return;

    if (m.type === 'ready' && room.phase === 'lobby') {
      p.ready = !p.ready;
      bcast(room, 'lobby', { players: pubPlayers(room), phase: 'lobby', votes: room.votes });
      if (room.players.length >= 2 && room.players.every(x => x.ready)) startVote(room);
      return;
    }

    if (m.type === 'vote' && room.phase === 'vote') {
      if (room.voted.includes(p.id)) return;
      room.voted.push(p.id);
      if (m.mode === 1 || m.mode === 2) room.votes[m.mode]++;
      bcast(room, 'vote', { votes: room.votes, votedCount: room.voted.length, total: room.players.length });
      if (room.voted.length >= room.players.length) finishVote(room);
      return;
    }

    if (m.type === 'draw') {
      if (room.phase === 'mode1_draw') p.drawing = m.data;
      if (room.phase === 'mode2_draw' && room.drawerId === p.id) {
        room.currentDrawing = m.data;
        room.players.filter(x => x.id !== p.id).forEach(x => send(x.ws, 'mode2_draw', { data: m.data }));
      }
      return;
    }

    if (m.type === 'guess1' && room.phase === 'mode1_guess' && !p.answered) {
      p.answered = true;
      const correct = m.answer === room.currentAuthor.theme;
      if (correct) p.score++;
      room.answersCount++;
      bcast(room, 'mode1_progress', { answersCount: room.answersCount, total: room.players.length });
      if (room.answersCount >= room.players.length) revealMode1(room);
      return;
    }

    if (m.type === 'guess2' && room.phase === 'mode2_draw' && room.drawerId !== p.id) {
      bcast(room, 'mode2_chat', { nick: p.nick, avatar: p.avatar, text: m.text });
      if (m.text.trim().toLowerCase() === room.currentWord.toLowerCase()) {
        p.score++;
        endMode2Round(room, p.nick);
      }
    }
  });

  ws.on('close', () => {
    for (const key in rooms) {
      const r = rooms[key];
      const i = r.players.findIndex(x => x.ws === ws);
      if (i !== -1) {
        r.players.splice(i, 1);
        if (!r.players.length) delete rooms[key];
        else bcast(r, 'lobby', { players: pubPlayers(r), phase: r.phase, votes: r.votes, mode: r.mode });
      }
    }
  });
});

function startVote(room) {
  room.phase = 'vote'; room.votes = { 1: 0, 2: 0 }; room.voted = [];
  room.players.forEach(p => p.ready = false);
  bcast(room, 'vote_start', { players: pubPlayers(room), votes: room.votes });
}

function finishVote(room) {
  room.mode = room.votes[2] > room.votes[1] ? 2 : 1;
  if (room.mode === 1) startMode1(room);
  else startMode2(room);
}

// --- РЕЖИМ 1 ---
function startMode1(room) {
  room.phase = 'mode1_draw';
  room.order = [...room.players].sort(() => Math.random() - 0.5);
  room.drawIndex = 0;
  room.players.forEach(p => { p.theme = rand(THEMES); p.drawing = null; p.answered = false; });
  bcast(room, 'mode1_draw_start', { duration: 65 });
  room.players.forEach(p => send(p.ws, 'your_theme', { theme: p.theme }));
  room.timer = setTimeout(() => nextMode1(room), 65000);
}

function nextMode1(room) {
  if (room.drawIndex >= room.order.length) return endGame(room);
  const author = room.order[room.drawIndex];
  room.currentAuthor = author;
  room.answersCount = 0;
  room.players.forEach(p => p.answered = false);
  room.phase = 'mode1_guess';

  const wrong1 = rand(THEMES.filter(t => t !== author.theme));
  const wrong2 = rand(THEMES.filter(t => t !== author.theme && t !== wrong1));
  const options = [author.theme, wrong1, wrong2].sort(() => Math.random() - 0.5);

  bcast(room, 'mode1_show', {
    drawing: author.drawing || '',
    options,
    players: room.players.map(p => ({ id: p.id, nick: '???', avatar: p.avatar, score: '???' }))
  });
}

function revealMode1(room) {
  room.phase = 'mode1_reveal';
  bcast(room, 'mode1_reveal', {
    correctTheme: room.currentAuthor.theme,
    author: { nick: room.currentAuthor.nick, avatar: room.currentAuthor.avatar }
  });
  setTimeout(() => {
    room.drawIndex++;
    nextMode1(room);
  }, 4000);
}

// --- РЕЖИМ 2 ---
function startMode2(room) {
  room.phase = 'mode2_next';
  room.drawOrder = [...room.players].sort(() => Math.random() - 0.5);
  room.drawIdx = 0;
  room.players.forEach(p => p.score = 0);
  startMode2Round(room);
}

function startMode2Round(room) {
  if (room.drawIdx >= room.drawOrder.length) return endGame(room);
  const drawer = room.drawOrder[room.drawIdx];
  room.drawerId = drawer.id;
  room.currentWord = rand(THEMES);
  room.phase = 'mode2_draw';
  room.players.forEach(p => send(p.ws, 'mode2_start', {
    drawerId: drawer.id,
    drawerNick: drawer.nick,
    word: p.id === drawer.id ? room.currentWord : null,
    scores: pubPlayers(room),
    duration: 60
  }));
  room.timer = setTimeout(() => endMode2Round(room, null), 60000);
}

function endMode2Round(room, winnerNick) {
  clearTimeout(room.timer);
  room.phase = 'mode2_reveal';
  bcast(room, 'mode2_reveal', {
    word: room.currentWord,
    winner: winnerNick,
    scores: pubPlayers(room)
  });
  setTimeout(() => {
    room.drawIdx++;
    startMode2Round(room);
  }, 3000);
}

function endGame(room) {
  room.phase = 'over';
  const sorted = [...room.players].sort((a, b) => b.score - a.score);
  bcast(room, 'game_over', { players: sorted.map((p, i) => ({ ...p, place: i + 1 })) });
  room.phase = 'lobby';
  room.players.forEach(p => p.ready = false);
}