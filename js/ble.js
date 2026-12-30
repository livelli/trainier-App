// Verbindung zu einem Bluetooth-Gerät mit automatischem Wiederverbinden.
// Jede Geräteart (Trainer, Brustgurt, Kadenzsensor) bekommt eine eigene Instanz.

// Erst schnell hintereinander, dann alle 10 s weiter versuchen (insgesamt gut 10 Minuten).
// So kommt ein Brustgurt, der kurz weg war, während der Fahrt von selbst zurück.
export const FAST_RETRY_MS = [1000, 2000, 4000, 8000];
export const SLOW_RETRY_MS = 10000;
export const MAX_RETRIES = FAST_RETRY_MS.length + 60;

export function retryDelay(index) {
  return index < FAST_RETRY_MS.length ? FAST_RETRY_MS[index] : SLOW_RETRY_MS;
}

export class BleDevice {
  // spec: { label, service, optionalServices, setup(server, bleDevice) }
  // setup() abonniert die Messwerte über bleDevice.subscribe() und wird nach jedem
  // (Wieder-)Verbinden erneut aufgerufen, weil Web Bluetooth nach einem Abbruch alle Dienste ungültig macht.
  constructor(spec, { log, onStatus }) {
    this.spec = spec;
    this.log = log;
    this.onStatus = onStatus;
    this.device = null;
    this.subscriptions = [];
    this.connecting = null; // laufender Verbindungsaufbau (Promise), damit nie zwei parallel laufen
    this.retrying = false; // eine Wiederverbindungs-Kette ist aktiv
    this.manualDisconnect = false;
    this.wasConnected = false; // war in dieser Sitzung schon verbunden (für die Warnung in der Fahranzeige)
    this.ignoreNextDisconnect = false;
    this.retryTimer = null;
    this.retryState = 'wiederverbinden'; // Status der laufenden Kette: 'wiederverbinden' oder 'suche'
    this.watchAbort = null; // wartet auf Funksignale des Geräts (Auto-Verbinden)
    this._onDisconnected = () => this._handleDisconnect();
    this._onAdvertisement = () => this._handleAdvertisement();
  }

  get connected() {
    return Boolean(this.device && this.device.gatt.connected);
  }

  // Muss direkt aus einem Klick heraus aufgerufen werden (Vorgabe von Chrome).
  async choose({ showAll = false } = {}) {
    const optionalServices = [this.spec.service, ...(this.spec.optionalServices || [])];
    const options = showAll
      ? { acceptAllDevices: true, optionalServices }
      : { filters: [{ services: [this.spec.service] }], optionalServices };

    const device = await navigator.bluetooth.requestDevice(options);
    this._stopRetrying();
    this.adopt(device);
    this.log(this.spec.label, `Gerät gewählt: ${device.name || '(ohne Namen)'} (${device.id})`);
    await this.connect();
  }

  // Ein Gerät übernehmen, ohne das Auswahlfenster zu zeigen (z. B. ein schon bekanntes aus getDevices()).
  adopt(device) {
    if (this.device === device) return;
    // Ein laufender Versuch mit dem alten Gerät zählt nicht mehr (_connect bricht ihn selbst ab).
    this.connecting = null;
    if (this.device) {
      this._stopWatching();
      this.device.removeEventListener('gattserverdisconnected', this._onDisconnected);
      // Listener ist schon entfernt, daher keine Markierung für das Trennen-Ereignis setzen.
      if (this.device.gatt.connected) this.device.gatt.disconnect();
    }
    this.device = device;
    this.device.addEventListener('gattserverdisconnected', this._onDisconnected);
  }

  // Auto-Verbinden beim Öffnen der App: im Hintergrund immer wieder versuchen, bis das Gerät da ist.
  // Kann Chrome auf Funksignale warten, wird sofort verbunden, sobald das Gerät aufwacht.
  autoConnect() {
    if (!this.device || this.connected) return;
    this.manualDisconnect = false;
    this.log(this.spec.label, `Auto-Verbinden mit ${this.device.name || 'bekanntem Gerät'}`);
    this._startWatching();
    this.retrying = true;
    this._scheduleRetry(0, 'suche');
  }

  // Sofort verbinden (Klick in der Fahranzeige oder auf „Jetzt verbinden“), ohne auf den nächsten Versuch zu warten.
  // Klappt es nicht, wird im Hintergrund weiter versucht. Gibt true zurück, wenn die Verbindung steht.
  async reconnectNow() {
    if (!this.device) throw new Error('Kein Gerät gewählt');
    if (this.connected) return true;
    const state = this.retrying ? this.retryState : (this.wasConnected ? 'wiederverbinden' : 'suche');
    this._stopRetrying();
    this.manualDisconnect = false;
    try {
      await this.connect();
      this._stopWatching();
      return true;
    } catch (err) {
      this.log(this.spec.label, `Neu verbinden fehlgeschlagen: ${err.message}`);
      if (this.manualDisconnect) return false;
      this.retrying = true;
      this._startWatching();
      this._scheduleRetry(FAST_RETRY_MS.length - 1, state);
      return false;
    }
  }

  connect() {
    if (!this.device) return Promise.reject(new Error('Kein Gerät gewählt'));
    if (!this.connecting) {
      const p = this._connect().finally(() => { if (this.connecting === p) this.connecting = null; });
      this.connecting = p;
    }
    return this.connecting;
  }

  async _connect() {
    clearTimeout(this.retryTimer);
    this.manualDisconnect = false;
    const device = this.device;
    // Wurde inzwischen ein anderes Gerät gewählt, das alte wieder trennen und abbrechen.
    const superseded = () => {
      if (this.device === device) return false;
      if (device.gatt.connected) device.gatt.disconnect(); // sein Listener ist schon entfernt
      return true;
    };
    this.onStatus('verbinde');
    try {
      const server = await device.gatt.connect();
      if (superseded()) throw new Error('Anderes Gerät gewählt');
      this.log(this.spec.label, 'Verbunden');
      this._clearSubscriptions();
      await this.spec.setup(server, this);
      if (superseded()) throw new Error('Anderes Gerät gewählt');
    } catch (err) {
      // Halb aufgebaute Verbindung schließen, damit ein neuer Versuch sauber beginnt.
      if (this.device === device && device.gatt.connected) {
        this.ignoreNextDisconnect = true;
        device.gatt.disconnect();
      }
      throw err;
    }
    if (this.manualDisconnect) {
      // Der Nutzer hat während des Verbindungsaufbaus auf „Trennen“ geklickt.
      this.disconnect();
      return;
    }
    this.wasConnected = true;
    this.onStatus('verbunden', this.device.name);
  }

  async subscribe(service, uuid, handler) {
    const ch = await service.getCharacteristic(uuid);
    const listener = (e) => handler(e.target.value);
    ch.addEventListener('characteristicvaluechanged', listener);
    this.subscriptions.push({ ch, listener });
    await ch.startNotifications();
    return ch;
  }

  _clearSubscriptions() {
    for (const { ch, listener } of this.subscriptions) {
      ch.removeEventListener('characteristicvaluechanged', listener);
    }
    this.subscriptions = [];
  }

  disconnect() {
    this.manualDisconnect = true;
    this.wasConnected = false;
    this._stopRetrying();
    this._stopWatching();
    if (this.connected) this.device.gatt.disconnect();
    this.onStatus('getrennt');
  }

  _handleDisconnect() {
    if (this.ignoreNextDisconnect) {
      this.ignoreNextDisconnect = false;
      return;
    }
    this.log(this.spec.label, 'Verbindung getrennt');
    // Während eines Verbindungsaufbaus oder einer laufenden Kette kümmert sich der Aufrufer um den nächsten Versuch.
    if (this.manualDisconnect || this.retrying || this.connecting) return;
    this.retrying = true;
    this._startWatching();
    this._scheduleRetry(0);
  }

  _stopRetrying() {
    this.retrying = false;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  // state: 'wiederverbinden' nach einem Abbruch, 'suche' beim Auto-Verbinden.
  _scheduleRetry(index, state = 'wiederverbinden') {
    if (!this.retrying || this.manualDisconnect) return;
    this.retryState = state;
    if (index >= MAX_RETRIES) {
      this.retrying = false;
      this._stopWatching();
      this.onStatus('verloren');
      return;
    }
    this.onStatus(state, `Versuch ${index + 1}`);
    clearTimeout(this.retryTimer);
    this.retryTimer = setTimeout(async () => {
      if (!this.retrying || this.manualDisconnect) return;
      try {
        await this.connect();
        this.retrying = false;
        this._stopWatching();
      } catch (err) {
        this.log(this.spec.label, `Verbinden fehlgeschlagen: ${err.message}`);
        this._scheduleRetry(index + 1, state);
      }
    }, retryDelay(index));
  }

  _startWatching() {
    if (this.watchAbort || typeof this.device.watchAdvertisements !== 'function') return;
    const abort = typeof AbortController === 'function' ? new AbortController() : null;
    this.watchAbort = abort || true;
    this.device.addEventListener('advertisementreceived', this._onAdvertisement);
    this.device.watchAdvertisements(abort ? { signal: abort.signal } : undefined).catch((err) => {
      this.log(this.spec.label, `Warten auf Funksignal nicht möglich: ${err.message}`);
      this._stopWatching();
    });
  }

  _stopWatching() {
    if (!this.watchAbort) return;
    if (this.watchAbort !== true) this.watchAbort.abort();
    this.watchAbort = null;
    if (this.device) this.device.removeEventListener('advertisementreceived', this._onAdvertisement);
  }

  // Das Gerät funkt wieder: gleich verbinden statt auf den nächsten Versuch zu warten.
  _handleAdvertisement() {
    if (this.connected || this.connecting || this.manualDisconnect) return;
    this.log(this.spec.label, 'Gerät in Reichweite');
    this._stopWatching();
    clearTimeout(this.retryTimer);
    const state = this.retrying ? this.retryState : (this.wasConnected ? 'wiederverbinden' : 'suche');
    this.connect().then(() => { this.retrying = false; }).catch((err) => {
      this.log(this.spec.label, `Verbinden fehlgeschlagen: ${err.message}`);
      if (this.manualDisconnect || this.connected) return;
      this.retrying = true;
      this._startWatching();
      this._scheduleRetry(FAST_RETRY_MS.length - 1, state);
    });
  }
}

// Liest einen Wert und gibt null zurück, wenn das Gerät ihn nicht anbietet.
export async function tryRead(service, uuid) {
  try {
    const ch = await service.getCharacteristic(uuid);
    return await ch.readValue();
  } catch {
    return null;
  }
}

// Liest Hersteller, Modell und Firmware aus dem Geräteinformationsdienst, falls vorhanden.
export async function readDeviceInfo(server) {
  try {
    const svc = await server.getPrimaryService(0x180a);
    const dec = new TextDecoder();
    const info = {};
    for (const [key, uuid] of [['hersteller', 0x2a29], ['modell', 0x2a24], ['firmware', 0x2a26], ['hardware', 0x2a27]]) {
      const v = await tryRead(svc, uuid);
      if (v) info[key] = dec.decode(v).replace(/\0/g, '').trim();
    }
    return info;
  } catch {
    return null;
  }
}
