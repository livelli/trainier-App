import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AutoResume } from '../js/autoresume.js';

// Simuliert 250-ms-Schritte mit festen Werten und gibt das letzte Ergebnis zurück.
function run(ar, fromMs, toMs, values) {
  let r;
  for (let t = fromMs; t <= toMs; t += 250) r = ar.update(t, values);
  return r;
}

test('läuft nach Ruhe und 3 s Treten weiter', () => {
  const ar = new AutoResume();
  ar.reset();
  run(ar, 0, 2000, { cad: 0, power: 0 }); // 2 s Ruhe
  assert.equal(ar.armed, true);
  const mid = run(ar, 2250, 4000, { cad: 85, power: 150 });
  assert.equal(mid.resume, false);
  assert.ok(mid.waitS >= 1);
  const end = run(ar, 4250, 5250, { cad: 85, power: 150 });
  assert.equal(end.resume, true);
});

test('weitertreten direkt nach dem Pausieren startet nicht neu', () => {
  const ar = new AutoResume();
  ar.reset();
  const r = run(ar, 0, 20000, { cad: 80, power: 120 });
  assert.equal(r.resume, false);
  assert.equal(ar.armed, false);
});

test('kurzes Antreten setzt den Zähler zurück', () => {
  const ar = new AutoResume();
  ar.reset();
  run(ar, 0, 2000, { cad: 0, power: 0 });
  run(ar, 2250, 3750, { cad: 70, power: 100 }); // 1,5 s
  run(ar, 4000, 4500, { cad: 0, power: 0 }); // wieder Ruhe
  const r = run(ar, 4750, 6500, { cad: 70, power: 100 }); // nur 1,75 s
  assert.equal(r.resume, false);
});

test('ohne Kadenzsensor zählt die Leistung', () => {
  const ar = new AutoResume();
  ar.reset();
  run(ar, 0, 2000, { cad: null, power: 0 });
  const r = run(ar, 2250, 5500, { cad: null, power: 90 });
  assert.equal(r.resume, true);
});

test('ohne Messwerte geht es nie automatisch weiter', () => {
  const ar = new AutoResume();
  ar.reset();
  const r = run(ar, 0, 30000, { cad: null, power: null });
  assert.equal(r.resume, false);
});

test('langsames Rollen unter 40 U/min zählt nicht', () => {
  const ar = new AutoResume();
  ar.reset();
  run(ar, 0, 2000, { cad: 0, power: 0 });
  const r = run(ar, 2250, 10000, { cad: 30, power: 60 });
  assert.equal(r.resume, false);
});
