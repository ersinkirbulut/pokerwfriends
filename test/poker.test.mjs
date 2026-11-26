import assert from 'node:assert/strict';
import test from 'node:test';
import { act, options, rankSeven, startHand } from '../src/poker.mjs';

function table(...stacks) {
  return { dealer: -1, players: stacks.map(stack => ({ stack })) };
}

test('heads-up dealer posts small blind and acts last after the flop', () => {
  const room = table(1000, 1000);
  startHand(room, 100);
  assert.equal(room.hand.turn, 0);
  assert.equal(room.hand.deadline, 30100);
  assert.deepEqual(room.players.map(player => player.bet), [10, 20]);
  assert.throws(() => act(room, 1, 'fold'));
  assert.throws(() => act(room, 0, 'raise', 39));
  act(room, 0, 'call');
  act(room, 1, 'call');
  assert.equal(room.hand.street, 'flop');
  assert.equal(room.hand.turn, 1);
  assert.equal(room.hand.board.length, 3);
});

test('short all-in does not reopen betting for players who already acted', () => {
  const room = table(100, 200, 25);
  startHand(room);
  act(room, 0, 'call');
  act(room, 1, 'call');
  act(room, 2, 'raise', 25);
  assert.deepEqual(options(room, 0), { call: 5, raise: null });
  act(room, 0, 'call');
  assert.deepEqual(options(room, 1), { call: 5, raise: null });
});

test('three all-ins award main and side pots and refund the uncalled amount', () => {
  const room = table(100, 200, 300);
  startHand(room);
  room.players[0].cards = [12, 25]; // Aces
  room.players[1].cards = [11, 24]; // Kings
  room.players[2].cards = [10, 23]; // Queens
  const runout = [51, 0, 16, 31, 50, 34, 49, 46];
  room.hand.deck = runout.reverse();
  act(room, 0, 'raise', 100);
  act(room, 1, 'raise', 200);
  act(room, 2, 'call');
  assert.equal(room.hand.street, 'showdown');
  assert.deepEqual(room.hand.payouts, [300, 200, 0]);
  assert.deepEqual(room.players.map(player => player.stack), [300, 200, 100]);
});

test('aces can play low and a board straight flush ties', () => {
  assert.deepEqual(rankSeven([12, 0, 14, 28, 42, 21, 37]), [4, 5]);
  const room = table(100, 100);
  startHand(room);
  room.players[0].cards = [12, 25];
  room.players[1].cards = [11, 24];
  room.hand.deck = [51, 0, 1, 2, 50, 3, 49, 4].reverse();
  act(room, 0, 'raise', 100);
  act(room, 1, 'call');
  assert.deepEqual(room.hand.payouts, [100, 100]);
});
