const { WebSocketServer } = require('ws');
const wss = new WebSocketServer({ port: process.env.PORT || 8080 });

const AVATARS = ['Blue','Dream','Energy','Green','King','Nerd','Ocean','Pink','Purple','Red'];
const THEMES = ['Кот','Дерево','Дом','Солнце','Пицца','Машина','Гриб','Космос','Робот','Книга','Рыба','Цветок','Снеговик','Звезда','Самолёт','Гитара','Торт','Призрак','Корона','Глаз'];

const rooms = {};

function rand(arr) { return arr[Math.floor(Math.random() * arr.length)]; }
function send(ws, type, data = {}) {
  if (ws.readyState === 1) ws.send(JSON.stringify({ type, ...data }));
}
function bcast(room, type, data = {}) {
  room.players.forEach(p => send(p.ws, type, data));
}
function pubPlayers(room) {
  return room.players.map(p => ({
    id: p.id, nick: p.nick, avatar: p.avatar, ready: p.ready, score: p.score
  }));
}
function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

console.log('Сервер запущен на ws://localhost:8080');

wss.on('connection', ws => {
  let currentRoom = null;
  let me = null;

  ws.on('message', raw => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }

    // Вход в лобби
    if (m.type === 'join') {
      const room = rooms['MAIN'] || (rooms['MAIN'] = {
        players: [],
        phase: 'lobby',
        votes: { 1: 0, 2: 0 },
        voted: [],
        mode: null
      });

      if (room.players.length >= 15) {
        return send(ws, 'error', { text: 'Лобби заполнено (макс 15)' });
      }

      const id = Math.random().toString(36).slice(2, 8);
      const avatar = AVATARS.includes(m.avatar) ? m.avatar : rand(AVATARS);
      me = {
        id,
        ws,
        nick: (m.nick || 'Игрок').slice(0, 16),
        avatar,
        ready: false,
        score: 0
      };
      currentRoom = room;
      room.players.push(me);

      send(ws, 'joined', { id, avatar, phase: room.phase, mode: room.mode });
      bcast(room, 'lobby', {
        players: pubPlayers(room),
        phase: room.phase,
        votes: room.votes,
        mode: room.mode
      });
      return;
    }

    const room = currentRoom;
    const p = me;
    if (!room || !p || !room.players.includes(p)) return;

    // Готовность в лобби
    if (m.type === 'ready' && room.phase === 'lobby') {
      p.ready = !p.ready;
      bcast(room, 'lobby', { players: pubPlayers(room), phase: 'lobby', votes: room.votes });

      if (room.players.length >= 2 && room.players.every(x => x.ready)) {
        startVote(room);
      }
      return;
    }

    // Голосование за режим
    if (m.type === 'vote' && room.phase === 'vote') {
      if (room.voted.includes(p.id)) return;
      room.voted.push(p.id);
      if (m.mode === 1 || m.mode === 2) room.votes[m.mode]++;
      bcast(room, 'vote', {
        votes: room.votes,
        votedCount: room.voted.length,
        total: room.players.length
      });
      if (room.voted.length >= room.players.length) {
        finishVote(room);
      }
      return;
    }

    // Рисование (оба режима)
    if (m.type === 'draw') {
      if (room.phase === 'mode1_draw') {
        p.drawing = m.data;
      } else if (room.phase === 'mode2_draw' && room.drawerId === p.id) {
        room.currentDrawing = m.data;
        room.players.filter(x => x.id !== p.id).forEach(x =>
          send(x.ws, 'mode2_draw', { data: m.data })
        );
      }
      return;
    }

    // Ответ в Режиме 1
    if (m.type === 'guess1' && room.phase === 'mode1_guess') {
      if (p.answered) return;
      p.answered = true;
      const correct = (m.answer === room.currentAuthor.theme);
      if (correct) p.score++;
      room.answersCount++;
      bcast(room, 'mode1_progress', {
        answersCount: room.answersCount,
        total: room.players.length
      });
      if (room.answersCount >= room.players.length) {
        revealMode1(room);
      }
      return;
    }

    // Угадывание в Режиме 2 (чат)
    if (m.type === 'guess2' && room.phase === 'mode2_draw') {
      if (room.drawerId === p.id) return;
      bcast(room, 'mode2_chat', { nick: p.nick, avatar: p.avatar, text: m.text });

      if (m.text.trim().toLowerCase() === room.currentWord.toLowerCase()) {
        p.score++;
        endMode2Round(room, p.nick);
      }
      return;
    }
  });

  ws.on('close', () => {
    if (!currentRoom || !me) return;
    const idx = currentRoom.players.indexOf(me);
    if (idx !== -1) currentRoom.players.splice(idx, 1);

    if (currentRoom.players.length === 0) {
      delete rooms['MAIN'];
    } else {
      bcast(currentRoom, 'lobby', {
        players: pubPlayers(currentRoom),
        phase: currentRoom.phase,
        votes: currentRoom.votes,
        mode: currentRoom.mode
      });
    }
  });
});

// ===== ГОЛОСОВАНИЕ =====
function startVote(room) {
  room.phase = 'vote';
  room.votes = { 1: 0, 2: 0 };
  room.voted = [];
  room.players.forEach(p => { p.ready = false; p.answered = false; });
  bcast(room, 'vote_start', { players: pubPlayers(room), votes: room.votes });
}

function finishVote(room) {
  room.mode = room.votes[2] > room.votes[1] ? 2 : 1;
  if (room.mode === 1) startMode1(room);
  else startMode2(room);
}

// ===== РЕЖИМ 1 =====
function startMode1(room) {
  room.phase = 'mode1_draw';
  room.order = shuffle(room.players);
  room.drawIndex = 0;

  const shuffledThemes = shuffle(THEMES);
  room.players.forEach((p, i) => {
    p.theme = shuffledThemes[i % shuffledThemes.length];
    p.drawing = '';
    p.answered = false;
    p.score = 0;
  });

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

  const wrongPool = THEMES.filter(t => t !== author.theme);
  const wrong1 = rand(wrongPool);
  const wrong2 = rand(wrongPool.filter(t => t !== wrong1));
  const options = shuffle([author.theme, wrong1, wrong2]);

  bcast(room, 'mode1_show', {
    drawing: author.drawing || '',
    options,
    players: room.players.map(p => ({
      id: p.id,
      nick: '???',
      avatar: p.avatar,
      score: '???'
    }))
  });
}

function revealMode1(room) {
  room.phase = 'mode1_reveal';
  bcast(room, 'mode1_reveal', {
    correctTheme: room.currentAuthor.theme,
    author: {
      nick: room.currentAuthor.nick,
      avatar: room.currentAuthor.avatar
    },
    scores: pubPlayers(room)
  });

  setTimeout(() => {
    room.drawIndex++;
    nextMode1(room);
  }, 4000);
}

// ===== РЕЖИМ 2 =====
function startMode2(room) {
  room.phase = 'mode2';
  room.drawOrder = shuffle(room.players);
  room.drawIdx = 0;
  room.players.forEach(p => p.score = 0);
  startMode2Round(room);
}

function startMode2Round(room) {
  if (room.drawIdx >= room.drawOrder.length) return endGame(room);

  const drawer = room.drawOrder[room.drawIdx];
  room.drawerId = drawer.id;
  room.currentWord = rand(THEMES);
  room.currentDrawing = '';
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

// ===== КОНЕЦ ИГРЫ =====
function endGame(room) {
  room.phase = 'over';
  const sorted = [...room.players].sort((a, b) => b.score - a.score);
  const winner = sorted[0];

  bcast(room, 'game_over', {
    winner: winner ? { nick: winner.nick, avatar: winner.avatar, score: winner.score } : null,
    players: sorted.map((p, i) => ({
      place: i + 1,
      nick: p.nick,
      avatar: p.avatar,
      score: p.score
    }))
  });

  // Через 10 сек возвращаем в лобби
  setTimeout(() => {
    room.phase = 'lobby';
    room.players.forEach(p => { p.ready = false; p.score = 0; });
    bcast(room, 'lobby', {
      players: pubPlayers(room),
      phase: 'lobby',
      votes: room.votes
    });
  }, 10000);
}
