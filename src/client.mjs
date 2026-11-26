const $ = id => document.getElementById(id);
const room = new URLSearchParams(location.search).get('room');
const storageKey = `masa:${room}`;
const streets = { preflop: 'Preflop', flop: 'Flop', turn: 'Turn', river: 'River', showdown: 'El tamamlandı' };
const number = new Intl.NumberFormat('tr-TR');
let socket;
let state;
let pending = false;
let retry = 500;

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function chipAmount(text, color, count = 1) {
  const amount = element('span', 'chip-amount');
  const chips = element('span', `chips chips-${color}${count > 1 ? ' chips-pile' : ''}`);
  chips.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i++) chips.append(element('span', 'chip'));
  amount.append(chips, element('span', '', text));
  return amount;
}

function card(value, empty = false) {
  if (empty) return element('span', 'card empty');
  if (value === null) return element('span', 'card back', '◆');
  const rank = '23456789TJQKA'[value % 13].replace('T', '10');
  const suit = '♠♥♣♦'[Math.floor(value / 13)];
  return element('span', `card ${'♥♦'.includes(suit) ? 'red' : ''}`, rank + suit);
}

function send(command) {
  if (socket?.readyState !== WebSocket.OPEN || pending) return;
  pending = true;
  $('notice').textContent = '';
  socket.send(JSON.stringify({ ...command, revision: state.revision }));
  renderControls();
}

function button(text, command, className = '') {
  const node = element('button', className, text);
  node.disabled = pending || socket?.readyState !== WebSocket.OPEN;
  node.onclick = () => send(command);
  return node;
}

function updateClock() {
  const clock = $('clock');
  if (clock) clock.textContent = `${Math.max(0, Math.ceil((state.hand.deadline - Date.now()) / 1000))} sn`;
}

function renderControls() {
  const controls = $('controls');
  const { hand, actions, seat, players } = state;
  controls.replaceChildren();
  if (hand?.turn != null) {
    const text = actions ? 'Sıra sende' : `Sıra ${players[hand.turn].name} adlı oyuncuda`;
    const status = element('div', 'turn-status', text);
    const clock = element('span', 'clock');
    clock.id = 'clock';
    status.append(clock);
    controls.append(status);
    updateClock();
    if (!actions) return;
    const buttons = element('div', 'actions');
    buttons.append(button('Pas', { type: 'act', kind: 'fold' }, 'secondary'));
    buttons.append(button(actions.call ? `Gör · ${number.format(actions.call)}` : 'Check', { type: 'act', kind: 'call' }));
    if (actions.raise) {
      const { min, max } = actions.raise;
      const form = element('form', 'raise');
      const amount = element('input', '');
      Object.assign(amount, { type: 'number', min, max, value: min, required: true });
      amount.setAttribute('aria-label', 'Toplam bahis');
      const raise = element('button', 'secondary', min === max ? 'All-in' : 'Yükselt');
      raise.disabled = pending || socket?.readyState !== WebSocket.OPEN;
      form.append(amount, raise);
      form.onsubmit = event => {
        event.preventDefault();
        send({ type: 'act', kind: 'raise', amount: amount.valueAsNumber });
      };
      buttons.append(form);
    }
    controls.append(buttons);
    return;
  }
  const ready = players.filter(player => player.stack > 0 && player.connected).length >= 2;
  controls.append(element('div', 'turn-status', ready
    ? seat === 0 ? 'Masa hazır' : 'Masa sahibinin eli başlatması bekleniyor'
    : 'En az iki bağlı ve fişli oyuncu gerekli'));
  if (players[seat].stack === 0) controls.append(button('1.000 fiş al', { type: 'rebuy' }, 'secondary'));
  if (seat === 0 && ready) controls.append(button(hand ? 'Yeni el başlat' : 'İlk eli başlat', { type: 'start' }));
}

function render() {
  const { hand, players, seat, dealer } = state;
  $('hand-label').textContent = hand
    ? `El ${hand.number} · ${streets[hand.street]}`
    : `${players.length} / 6 oyuncu · 10 / 20 blind`;
  $('pot').replaceChildren(hand
    ? chipAmount(`Pot · ${number.format(hand.pot)} fiş`, 'gold', 3)
    : 'El bekleniyor');
  $('board').replaceChildren(...Array.from({ length: 5 }, (_, i) => card(hand?.board[i], hand?.board[i] === undefined)));

  const seats = Array.from({ length: 6 }, (_, position) => {
    const i = (seat + position) % 6;
    const player = players[i];
    const node = element('div', `seat seat-${position}`);
    if (!player) {
      node.append(element('span', 'muted', 'Boş koltuk'));
      return node;
    }
    if (i === hand?.turn) node.classList.add('active');
    if (player.inHand && player.folded) node.classList.add('folded');
    const name = element('div', 'player-name', player.name);
    if (i === seat) name.append(element('span', 'you', 'Sen'));
    if (i === dealer) name.append(element('span', 'dealer', 'D'));
    const stack = element('div', 'stack');
    stack.append(chipAmount(`${number.format(player.stack)} fiş`, 'ivory'));
    if (!player.connected) stack.append(element('span', 'offline', 'Çevrimdışı'));
    node.append(name, stack);
    if (player.cards.length) {
      const cards = element('div', 'hole');
      cards.append(...player.cards.map(value => card(value)));
      node.append(cards);
    }
    if (hand?.payouts?.[i]) {
      const payout = element('div', 'payout');
      payout.append(chipAmount(`+${number.format(hand.payouts[i])} fiş`, 'gold'));
      node.append(payout);
    } else if (hand?.turn != null && player.bet) {
      const wager = element('div', 'wager');
      wager.append(chipAmount(`Bahis · ${number.format(player.bet)}`, 'coral'));
      node.append(wager);
    }
    return node;
  });
  $('seats').replaceChildren(...seats);
  renderControls();
}

function connect(token) {
  const url = new URL('/api/socket', location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  url.searchParams.set('room', room);
  socket = new WebSocket(url);
  $('connection').textContent = 'Bağlanıyor…';
  socket.onopen = () => socket.send(JSON.stringify({ type: 'auth', token }));
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    pending = false;
    if (message.type === 'error') {
      $('notice').textContent = message.error;
      if (state) renderControls();
      return;
    }
    retry = 500;
    state = message;
    $('lobby').hidden = true;
    $('game').hidden = false;
    $('connection').textContent = '● Bağlı';
    render();
  };
  socket.onclose = ({ code }) => {
    pending = false;
    if (code === 1008) {
      localStorage.removeItem(storageKey);
      $('game').hidden = true;
      $('lobby').hidden = false;
      $('join-button').disabled = false;
      $('connection').textContent = 'Oturum kapandı';
      $('notice').textContent = 'Oturum sona erdi. Tekrar katılabilirsin.';
      return;
    }
    $('connection').textContent = 'Bağlantı koptu';
    if (state) renderControls();
    setTimeout(() => connect(token), retry);
    retry = Math.min(retry * 2, 8000);
  };
}

$('invite').onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    $('notice').textContent = 'Davet linki kopyalandı.';
  } catch {
    $('notice').textContent = `Davet linki · ${location.href}`;
  }
};

if (room) {
  $('lobby-title').textContent = 'Masaya katıl';
  $('join-button').textContent = 'Koltuğa otur';
}
$('join').onsubmit = async event => {
  event.preventDefault();
  $('join-button').disabled = true;
  $('notice').textContent = '';
  try {
    const response = await fetch('/api/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ room, name: $('name').value }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    localStorage.setItem(`masa:${data.room}`, data.token);
    if (room) connect(data.token);
    else location.assign(`/?room=${data.room}`);
  } catch (cause) {
    $('notice').textContent = cause.message;
    $('join-button').disabled = false;
  }
};
const saved = room && localStorage.getItem(storageKey);
if (saved) {
  $('join-button').disabled = true;
  connect(saved);
}
setInterval(updateClock, 250);
