import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RollingAverage } from '../js/smooth.js';

test('Mittelwert über 3 s', () => {
  const r = new RollingAverage(3000);
  r.add(180, 0);
  r.add(220, 1000);
  r.add(200, 2000);
  assert.equal(r.average(2000), 200);
});

test('alte Werte fallen aus dem Fenster', () => {
  const r = new RollingAverage(3000);
  r.add(500, 0);
  r.add(200, 2000);
  r.add(200, 3500);
  assert.equal(r.average(3500), 200);
});

test('ohne Werte im Fenster null', () => {
  const r = new RollingAverage(3000);
  r.add(200, 0);
  assert.equal(r.average(5000), null);
});
