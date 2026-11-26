export const BIG_BLIND = 20;
export const STARTING_STACK = 1000;

function shuffledDeck() {
  const deck = Array.from({ length: 52 }, (_, card) => card);
  const random = new Uint32Array(1);
  for (let i = 51; i > 0; i--) {
    const range = i + 1;
    const limit = 2 ** 32 - (2 ** 32 % range);
    do crypto.getRandomValues(random); while (random[0] >= limit);
    const j = random[0] % range;
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

function rankFive(cards) {
  const ranks = cards.map(card => card % 13 + 2).sort((a, b) => b - a);
  const counts = new Map();
  for (const rank of ranks) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  const groups = [...counts].sort(([a, ac], [b, bc]) => bc - ac || b - a);
  const flush = cards.every(card => (card / 13 | 0) === (cards[0] / 13 | 0));
  const straight = counts.size === 5
    ? ranks[0] - ranks[4] === 4 ? ranks[0] : ranks.join() === '14,5,4,3,2' ? 5 : 0
    : 0;
  const [[first, count], [second, secondCount]] = groups;
  if (straight && flush) return [8, straight];
  if (count === 4) return [7, first, second];
  if (count === 3 && secondCount === 2) return [6, first, second];
  if (flush) return [5, ...ranks];
  if (straight) return [4, straight];
  if (count === 3) return [3, ...groups.map(([rank]) => rank)];
  if (count === 2 && secondCount === 2) return [2, ...groups.map(([rank]) => rank)];
  if (count === 2) return [1, ...groups.map(([rank]) => rank)];
  return [0, ...ranks];
}

function compare(a, b) {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}

export function rankSeven(cards) {
  let best = [-1];
  for (let i = 0; i < 6; i++) {
    for (let j = i + 1; j < 7; j++) {
      const rank = rankFive(cards.filter((_, index) => index !== i && index !== j));
      if (compare(rank, best) > 0) best = rank;
    }
  }
  return best;
}

function clockwise(indices, after) {
  return [...indices.filter(i => i > after), ...indices.filter(i => i <= after)];
}

function pay(player, amount) {
  player.stack -= amount;
  player.bet += amount;
  player.total += amount;
}

function finish(room, live) {
  const hand = room.hand;
  const ranks = new Map(live.map(i => [
    i, live.length === 1 ? [] : rankSeven([...room.players[i].cards, ...hand.board]),
  ]));
  const payouts = room.players.map(() => 0);
  const refunds = room.players.map(() => 0);
  const levels = [...new Set(room.players.map(player => player.total))].sort((a, b) => a - b);
  let previous = 0;
  for (const level of levels) {
    const contributors = hand.seats.filter(i => room.players[i].total >= level);
    const amount = (level - previous) * contributors.length;
    previous = level;
    if (!amount) continue;
    if (contributors.length === 1) {
      refunds[contributors[0]] += amount;
      continue;
    }
    const eligible = live.filter(i => room.players[i].total >= level);
    const best = eligible.reduce((best, i) => compare(ranks.get(i), ranks.get(best)) > 0 ? i : best);
    const winners = clockwise(eligible.filter(i => compare(ranks.get(i), ranks.get(best)) === 0), room.dealer);
    winners.forEach((i, position) => {
      payouts[i] += Math.floor(amount / winners.length) + Number(position < amount % winners.length);
    });
  }
  room.players.forEach((player, i) => { player.stack += payouts[i] + refunds[i]; });
  hand.payouts = payouts;
  hand.reveal = live.length > 1 ? live : [];
  hand.street = 'showdown';
  hand.turn = null;
  hand.deadline = null;
}

function advance(room, after, now) {
  const hand = room.hand;
  const live = hand.seats.filter(i => !room.players[i].folded);
  if (live.length === 1) return finish(room, live);

  while (true) {
    const able = live.filter(i => room.players[i].stack > 0);
    const pending = able.filter(i => {
      const player = room.players[i];
      if (able.length === 1) {
        const opponentBet = Math.max(...live.filter(seat => seat !== i).map(seat => room.players[seat].bet));
        return player.bet < opponentBet;
      }
      return player.actedAt === null || player.bet < hand.target;
    });
    if (pending.length) {
      hand.turn = clockwise(pending, after)[0];
      hand.deadline = now + 30_000;
      return;
    }
    if (hand.street === 'river') return finish(room, live);

    hand.deck.pop();
    const count = hand.street === 'preflop' ? 3 : 1;
    for (let i = 0; i < count; i++) hand.board.push(hand.deck.pop());
    hand.street = { preflop: 'flop', flop: 'turn', turn: 'river' }[hand.street];
    hand.target = 0;
    hand.minRaise = BIG_BLIND;
    for (const player of room.players) {
      player.bet = 0;
      player.actedAt = null;
    }
    after = room.dealer;
  }
}

export function startHand(room, now = Date.now(), connected) {
  if (room.hand?.turn != null) throw new Error('El zaten devam ediyor.');
  const seats = room.players.flatMap((player, i) => player.stack > 0 && (!connected || connected.has(i)) ? [i] : []);
  if (seats.length < 2) throw new Error('En az iki fişli oyuncu gerekli.');
  const deck = shuffledDeck();
  room.dealer = clockwise(seats, room.dealer)[0];
  const order = clockwise(seats, room.dealer);
  for (const player of room.players) {
    Object.assign(player, { cards: [], bet: 0, total: 0, folded: true, actedAt: null });
  }
  for (let round = 0; round < 2; round++) {
    for (const i of order) {
      room.players[i].cards.push(deck.pop());
      room.players[i].folded = false;
    }
  }
  const [small, big] = seats.length === 2 ? [room.dealer, order[0]] : order;
  pay(room.players[small], Math.min(BIG_BLIND / 2, room.players[small].stack));
  pay(room.players[big], Math.min(BIG_BLIND, room.players[big].stack));
  room.hand = {
    number: (room.hand?.number ?? 0) + 1, seats, deck, board: [], street: 'preflop',
    target: BIG_BLIND, minRaise: BIG_BLIND,
  };
  advance(room, big, now);
}

export function options(room, i) {
  const hand = room.hand;
  if (!hand || hand.turn !== i) return null;
  const player = room.players[i];
  const opponents = hand.seats.filter(seat => seat !== i && !room.players[seat].folded);
  const canRaise = opponents.some(seat => room.players[seat].stack > 0)
    && (player.actedAt === null || hand.target - player.actedAt >= hand.minRaise);
  const target = opponents.some(seat => room.players[seat].stack > 0)
    ? hand.target : Math.max(...opponents.map(seat => room.players[seat].bet));
  const max = player.bet + player.stack;
  return {
    call: Math.min(player.stack, Math.max(0, target - player.bet)),
    raise: canRaise && max > hand.target ? { min: Math.min(max, hand.target + hand.minRaise), max } : null,
  };
}

export function act(room, i, kind, amount, now = Date.now()) {
  const legal = options(room, i);
  if (!legal) throw new Error('Hamle sırası sende değil.');
  const hand = room.hand;
  const player = room.players[i];
  if (kind === 'fold') player.folded = true;
  else if (kind === 'call') pay(player, legal.call);
  else if (kind === 'raise') {
    if (!legal.raise || !Number.isSafeInteger(amount) || amount < legal.raise.min || amount > legal.raise.max) {
      throw new Error('Geçersiz yükseltme.');
    }
    const increase = amount - hand.target;
    if (increase >= hand.minRaise) hand.minRaise = increase;
    hand.target = amount;
    pay(player, amount - player.bet);
  } else throw new Error('Geçersiz hamle.');
  player.actedAt = hand.target;
  advance(room, i, now);
}
