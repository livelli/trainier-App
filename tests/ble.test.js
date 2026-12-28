import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BleDevice, retryDelay, FAST_RETRY_MS, SLOW_RETRY_MS, MAX_RETRIES } from '../js/ble.js';

// Nachgebautes Bluetooth-Gerät: connect() klappt, sobald reachable = true ist.
function fakeDevice({ reachable = true, ads = false } = {}) {
  const listeners = {};
  const dev = {
    id: 'abc',
    name: 'HR50',
    reachable,
    connectCalls: 0,
    gatt: {
      connected: false,
      async connect() {
        dev.connectCalls++;
        if (!dev.reachable) throw new Error('nicht erreichbar');
        dev.gatt.connected = true;
        return {};
      },
      disconnect() {
        if (!dev.gatt.connected) return;
        dev.gatt.connected = false;
        dev.emit('gattserverdisconnected');
      },
    },
    addEventListener(t, f) { (listeners[t] ||= new Set()).add(f); },
    removeEventListener(t, f) { listeners[t]?.delete(f); },
    emit(t) { for (const f of listeners[t] || []) f(); },
    listenerCount(t) { return listeners[t]?.size || 0; },
    // Verbindung bricht von außen ab (z. B. Gurt verrutscht).
    drop() { dev.gatt.connected = false; dev.emit('gattserverdisconnected'); },
  };
  if (ads) {
    dev.watching = false;
    dev.watchAdvertisements = async ({ signal } = {}) => {
      dev.watching = true;
      signal?.addEventListener('abort', () => { dev.watching = false; });
    };
  }
  return dev;
}

function makeBle() {
  const states = [];
  const ble = new BleDevice(
    { label: 'Brustgurt', service: 0x180d, async setup() {} },
    { log: () => {}, onStatus: (s, d) => states.push(d ? `${s} ${d}` : s) },
  );
  return { ble, states };
}

const flush = () => new Promise((r) => setImmediate(r));

test('Wartezeiten: erst schnell, dann alle 10 s, insgesamt gut 10 Minuten', () => {
  assert.deepEqual(FAST_RETRY_MS.map((_, i) => retryDelay(i)), FAST_RETRY_MS);
  assert.equal(retryDelay(FAST_RETRY_MS.length), SLOW_RETRY_MS);
  let total = 0;
  for (let i = 0; i < MAX_RETRIES; i++) total += retryDelay(i);
  assert.ok(total >= 10 * 60 * 1000, `nur ${total} ms`);
});

test('nach einem Abbruch wird weiter versucht, bis der Gurt wieder da ist', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ble, states } = makeBle();
  const dev = fakeDevice();
  ble.adopt(dev);
  await ble.connect();
  assert.equal(ble.connected, true);
  dev.reachable = false;
  dev.drop();
  // 4 schnelle Versuche (15 s) und 3 langsame (30 s) scheitern ...
  for (const ms of [...FAST_RETRY_MS, SLOW_RETRY_MS, SLOW_RETRY_MS, SLOW_RETRY_MS]) {
    t.mock.timers.tick(ms);
    await flush();
  }
  assert.equal(ble.connected, false);
  assert.equal(ble.retrying, true);
  assert.ok(!states.includes('verloren'));
  // ... dann ist der Gurt zurück.
  dev.reachable = true;
  t.mock.timers.tick(SLOW_RETRY_MS);
  await flush();
  assert.equal(ble.connected, true);
  assert.equal(ble.retrying, false);
  assert.equal(states.at(-1), 'verbunden HR50');
});

test('gibt nach dem letzten Versuch auf und meldet „verloren“', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ble, states } = makeBle();
  const dev = fakeDevice();
  ble.adopt(dev);
  await ble.connect();
  dev.reachable = false;
  dev.drop();
  for (let i = 0; i < MAX_RETRIES; i++) {
    t.mock.timers.tick(retryDelay(i));
    await flush();
  }
  assert.equal(states.at(-1), 'verloren');
  assert.equal(ble.retrying, false);
});

test('reconnectNow verbindet sofort, ohne auf den nächsten Versuch zu warten', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ble } = makeBle();
  const dev = fakeDevice();
  ble.adopt(dev);
  await ble.connect();
  dev.reachable = false;
  dev.drop();
  assert.equal(ble.retrying, true);
  dev.reachable = true;
  await ble.reconnectNow();
  assert.equal(ble.connected, true);
  assert.equal(ble.retrying, false);
  // Der alte Timer darf nichts mehr tun.
  const calls = dev.connectCalls;
  t.mock.timers.tick(60000);
  await flush();
  assert.equal(dev.connectCalls, calls);
});

test('reconnectNow scheitert: Hintergrund-Versuche laufen weiter', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ble } = makeBle();
  const dev = fakeDevice({ reachable: false });
  ble.adopt(dev);
  assert.equal(await ble.reconnectNow(), false);
  assert.equal(ble.retrying, true);
  dev.reachable = true;
  t.mock.timers.tick(FAST_RETRY_MS.at(-1));
  await flush();
  assert.equal(ble.connected, true);
});

test('Auto-Verbinden: sucht im Hintergrund und verbindet, sobald das Gerät aufwacht', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ble, states } = makeBle();
  const dev = fakeDevice({ reachable: false, ads: true });
  ble.adopt(dev);
  ble.autoConnect();
  assert.equal(states[0], 'suche Versuch 1');
  assert.equal(dev.watching, true);
  // Das Gerät funkt: sofort verbinden, nicht auf den Timer warten.
  dev.reachable = true;
  dev.emit('advertisementreceived');
  await flush();
  assert.equal(ble.connected, true);
  assert.equal(ble.retrying, false);
  assert.equal(dev.watching, false);
  assert.equal(dev.listenerCount('advertisementreceived'), 0);
});

test('Auto-Verbinden ohne Funksignal-Warten: Timer-Versuche reichen', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ble } = makeBle();
  const dev = fakeDevice({ reachable: false });
  ble.adopt(dev);
  ble.autoConnect();
  t.mock.timers.tick(FAST_RETRY_MS[0]);
  await flush();
  assert.equal(ble.connected, false);
  dev.reachable = true;
  t.mock.timers.tick(FAST_RETRY_MS[1]);
  await flush();
  assert.equal(ble.connected, true);
});

test('Trennen von Hand stoppt alle Versuche', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ble, states } = makeBle();
  const dev = fakeDevice({ reachable: false, ads: true });
  ble.adopt(dev);
  ble.autoConnect();
  ble.disconnect();
  assert.equal(states.at(-1), 'getrennt');
  assert.equal(dev.watching, false);
  dev.reachable = true;
  const calls = dev.connectCalls;
  t.mock.timers.tick(60000);
  dev.emit('advertisementreceived');
  await flush();
  assert.equal(dev.connectCalls, calls);
  assert.equal(ble.connected, false);
});

test('anderes Gerät wählen, während das alte noch verbindet: das neue gilt', async () => {
  const { ble, states } = makeBle();
  const oldDev = fakeDevice();
  let release;
  oldDev.gatt.connect = () => new Promise((r) => { release = () => { oldDev.gatt.connected = true; r({}); }; });
  ble.adopt(oldDev);
  const first = ble.connect();
  const newDev = fakeDevice();
  newDev.name = 'Neuer Gurt';
  ble.adopt(newDev);
  const second = ble.connect();
  assert.notEqual(first, second);
  release();
  await assert.rejects(first, /Anderes Gerät/);
  await second;
  assert.equal(oldDev.gatt.connected, false);
  assert.equal(ble.connected, true);
  assert.equal(states.at(-1), 'verbunden Neuer Gurt');
});

test('Funksignal, aber Verbinden scheitert: es wird trotzdem weiter versucht', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ble, states } = makeBle();
  const dev = fakeDevice({ reachable: false, ads: true });
  ble.adopt(dev);
  ble.autoConnect();
  dev.emit('advertisementreceived');
  await flush();
  assert.equal(ble.retrying, true);
  assert.match(states.at(-1), /^suche/);
  dev.reachable = true;
  t.mock.timers.tick(FAST_RETRY_MS.at(-1));
  await flush();
  assert.equal(ble.connected, true);
});
