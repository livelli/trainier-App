// Gleitender Mittelwert über die letzten Sekunden, z. B. für die Watt-Anzeige.
// Powermeter melden die Leistung pro Kurbelumdrehung, die Zahl springt deshalb stark.
// Nur für die Anzeige: Aufgezeichnet werden weiter die echten Werte.

export class RollingAverage {
  constructor(windowMs = 3000) {
    this.windowMs = windowMs;
    this.samples = [];
  }

  add(value, at) {
    this.samples.push({ value, at });
    this._trim(at);
  }

  // Mittelwert der Werte aus dem Fenster, oder null, wenn keiner da ist.
  average(now) {
    this._trim(now);
    if (!this.samples.length) return null;
    return this.samples.reduce((sum, s) => sum + s.value, 0) / this.samples.length;
  }

  reset() {
    this.samples = [];
  }

  _trim(now) {
    while (this.samples.length && now - this.samples[0].at > this.windowMs) this.samples.shift();
  }
}
