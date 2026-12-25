const AVATARS = ['Blue','Dream','Energy','Green','King','Nerd','Ocean','Pink','Purple','Red'];
const WS_URL = 'ws://localhost:8080';

let ws = null;
let myId = '';
let myAvatar = AVATARS[0];
let currentPhase = 'join';

function spinAvatar() {
  myAvatar = AVATARS[Math.floor(Math.random() * AVATARS.length)];
  document.getElementById('join-avatar').src = myAvatar + '.png';
}
spinAvatar();
document.getElementById('join-avatar').onclick = spinAvatar;

function showError(msg) {
  const box = document.getElementById('net-error');
  box.textContent = msg;
  box.classList.remove('hidden');
}

function joinGame() {
  const nick = document.getElementById('join-nick').value.trim();
  if (!nick) return alert('Введи ник!');

  const btn = document.getElementById('join-btn');
  btn.disabled = true;
  btn.textContent = 'Подключение...';

  ws = new WebSocket(WS_URL);

  ws.onopen = () => {
    btn.disabled = false;
    btn.textContent = 'Войти в лобби';
    ws.send(JSON.stringify({ type: 'join', nick, avatar: myAvatar }));
  };

  ws.onerror = () => {
    btn.disabled = false;
    btn.textContent = 'Войти в лобби';
    showError('Нет связи с сервером. Запусти node server.js и открой game.html с ПК (не по github.io).');
  };

  ws.onmessage = e => {
    try { handleMsg(JSON.parse(e.data)); } catch {}
  };
}

function handleMsg(m) {
  if (m.type === 'error') return alert(m.text);

  if (m.type === 'joined') {
    myId = m.id;
    myAvatar = m.avatar;
    show('screen-lobby');
  }

  if (m.type === 'lobby') {
    currentPhase = m.phase;
    document.getElementById('players-count').innerText = m.players.length;
    if (m.phase === 'lobby') show('screen-lobby');

    document.getElementById('players-list').innerHTML = m.players.map(p => `
      <div class="player">
        <img src="${p.avatar}.png">
        <b>${p.nick}</b>
        <span class="status ${p.ready ? 'ready' : 'notready'}">${p.ready ? 'Готов' : 'Не готов'}</span>
      </div>
    `).join('');

    const me = m.players.find(p => p.id === myId);
    document.getElementById('ready-btn').innerText = (me && me.ready) ? 'Не готов' : 'Я готов';
  }

  if (m.type === 'vote_start') {
    show('screen-vote');
    document.querySelectorAll('.vote-btn').forEach(b => b.disabled = false);
    document.getElementById('vote-stats').innerText = `Проголосовало: 0/${m.players.length}`;
  }

  if (m.type === 'vote') {
    document.getElementById('vote-stats').innerText =
      `Режим 1: ${m.votes[1]} | Режим 2: ${m.votes[2]} (${m.votedCount}/${m.total})`;
  }

  if (m.type === 'your_theme') {
    document.getElementById('m1-theme').innerText = m.theme;
  }

  if (m.type === 'mode1_draw_start') {
    currentPhase = 'mode1_draw';
    show('screen-m1-draw');
    clearCanvas('m1-canvas', false);
    initDraw('m1-canvas', 'm1-color', 'm1-size', true, data => {
      ws.send(JSON.stringify({ type: 'draw', data }));
    });
    startTimer('m1-timer', m.duration);
  }

  if (m.type === 'mode1_show') {
    show('screen-m1-guess');
    document.getElementById('m1-show-img').src = m.drawing;
    document.getElementById('m1-progress').innerText = '';
    const rev = document.getElementById('m1-reveal');
    rev.classList.add('hidden');
    rev.innerHTML = '';

    const box = document.getElementById('m1-options');
    box.innerHTML = '';
    m.options.forEach(opt => {
      const b = document.createElement('button');
      b.className = 'btn';
      b.innerText = opt;
      b.onclick = () => {
        box.querySelectorAll('button').forEach(x => x.disabled = true);
        ws.send(JSON.stringify({ type: 'guess1', answer: opt }));
      };
      box.appendChild(b);
    });
  }

  if (m.type === 'mode1_progress') {
    document.getElementById('m1-progress').innerText = `Ответили: ${m.answersCount}/${m.total}`;
  }

  if (m.type === 'mode1_reveal') {
    document.getElementById('m1-progress').innerText = '';
    const r = document.getElementById('m1-reveal');
    r.classList.remove('hidden');
    r.innerHTML = `<h3>Правильный ответ: ${m.correctTheme}</h3>
      <div style="display:flex;align-items:center;gap:10px;justify-content:center">
        <img src="${m.author.avatar}.png" style="width:56px;height:56px;border-radius:50%;border:2px solid #ffcc00">
        <b>Рисовал: ${m.author.nick}</b>
      </div>`;
  }

  if (m.type === 'mode2_start') {
    currentPhase = 'mode2';
    show('screen-m2');
    document.getElementById('m2-chat-log').innerHTML = '';
    const isDrawer = (m.drawerId === myId);

    document.getElementById('m2-title').innerText = isDrawer
      ? `Ты рисуешь: ${m.word}`
      : `Рисует ${m.drawerNick}. Угадывай!`;

    document.getElementById('m2-tools').style.display = isDrawer ? 'flex' : 'none';
    document.getElementById('m2-guess').disabled = isDrawer;

    clearCanvas('m2-canvas', false);
    initDraw('m2-canvas', 'm2-color', 'm2-size', isDrawer, data => {
      ws.send(JSON.stringify({ type: 'draw', data }));
    });
    startTimer('m2-timer', m.duration);
  }

  if (m.type === 'mode2_draw') {
    const img = new Image();
    img.onload = () => {
      const c = document.getElementById('m2-canvas');
      const ctx = c.getContext('2d');
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
    };
    img.src = m.data;
  }

  if (m.type === 'mode2_chat') {
    const log = document.getElementById('m2-chat-log');
    log.innerHTML += `<div><b>${m.nick}:</b> ${m.text}</div>`;
    log.scrollTop = log.scrollHeight;
  }

  if (m.type === 'mode2_reveal') {
    const log = document.getElementById('m2-chat-log');
    log.innerHTML += `<div style="color:#ffcc00">[Итог] Слово: <b>${m.word}</b>${m.winner ? ` | Угадал: ${m.winner}` : ''}</div>`;
    log.scrollTop = log.scrollHeight;
  }

  if (m.type === 'game_over') {
    show('screen-over');
    document.getElementById('over-title').innerText = m.winner
      ? `ПОБЕДИТЕЛЬ: ${m.winner.nick} (${m.winner.score})`
      : 'Игра окончена';
    document.getElementById('over-list').innerHTML = m.players.map(p => `
      <div>
        <img src="${p.avatar}.png" style="width:36px;height:36px;border-radius:50%;vertical-align:middle;border:2px solid #ffcc00">
        <b>${p.place}. ${p.nick}</b> — ${p.score}
      </div>
    `).join('');
  }
}

function show(id) {
  ['screen-join','screen-lobby','screen-vote','screen-m1-draw','screen-m1-guess','screen-m2','screen-over']
    .forEach(x => document.getElementById(x).classList.add('hidden'));
  document.getElementById(id).classList.remove('hidden');
}

function toggleReady() {
  if (ws) ws.send(JSON.stringify({ type: 'ready' }));
}
function vote(mode) {
  if (!ws) return;
  ws.send(JSON.stringify({ type: 'vote', mode }));
  document.querySelectorAll('.vote-btn').forEach(b => b.disabled = true);
}
function sendGuess() {
  const inp = document.getElementById('m2-guess');
  if (!inp.value.trim() || !ws) return;
  ws.send(JSON.stringify({ type: 'guess2', text: inp.value.trim() }));
  inp.value = '';
}

function initDraw(canvasId, colorId, sizeId, canDraw, onChange) {
  const c = document.getElementById(canvasId);
  const ctx = c.getContext('2d');
  let drawing = false;

  c.onmousedown = e => {
    if (!canDraw) return;
    drawing = true;
    ctx.beginPath();
    ctx.moveTo(e.offsetX, e.offsetY);
  };
  c.onmousemove = e => {
    if (!drawing || !canDraw) return;
    ctx.lineTo(e.offsetX, e.offsetY);
    ctx.strokeStyle = document.getElementById(colorId).value;
    ctx.lineWidth = document.getElementById(sizeId).value;
    ctx.lineCap = 'round';
    ctx.stroke();
    onChange(c.toDataURL('image/png'));
  };
  c.onmouseup = () => drawing = false;
  c.onmouseleave = () => drawing = false;
}

function clearCanvas(id, send = true) {
  const c = document.getElementById(id);
  c.getContext('2d').clearRect(0, 0, c.width, c.height);
  if (send && ws && ws.readyState === 1) {
    ws.send(JSON.stringify({ type: 'draw', data: c.toDataURL('image/png') }));
  }
}

function startTimer(id, sec) {
  const el = document.getElementById(id);
  let t = sec;
  el.innerText = t;
  clearInterval(el._timer);
  el._timer = setInterval(() => {
    t--;
    el.innerText = t;
    if (t <= 0) { clearInterval(el._timer); el.innerText = '0'; }
  }, 1000);
}