// Automatisch weiterfahren nach einer Pause: Sobald wieder ein paar Sekunden getreten wird,
// geht das Workout von selbst weiter, ohne dass man „Weiter“ drücken muss.
//
// Damit es nicht gleich nach dem Pausieren wieder anläuft (man tritt ja oft noch aus),
// muss man zuerst kurz aufhören zu treten. Erst danach zählt das Treten.

export const AUTO_RESUME = {
  minCadence: 40, // U/min, ab hier gilt „wird getreten“ (Kadenzsensor)
  minPowerW: 40, // ohne Kadenzsensor: Leistung vom Trainer
  stopS: 2, // so lange muss nach dem Pausieren Ruhe sein
  pedalS: 3, // so lange muss danach getreten werden
};

export class AutoResume {
  constructor(opts = {}) {
    this.opts = { ...AUTO_RESUME, ...opts };
    this.reset();
  }

  // Beim Pausieren aufrufen.
  reset() {
    this.armed = false;
    this.stillSince = null;
    this.pedalSince = null;
  }

  // cad und power: aktuelle Werte oder null, wenn kein frischer Wert da ist.
  // Kadenz zählt vor Leistung, weil der Kadenzsensor schneller auf 0 fällt.
  isPedaling({ cad, power }) {
    if (cad !== null && cad !== undefined) return cad >= this.opts.minCadence;
    if (power !== null && power !== undefined) return power >= this.opts.minPowerW;
    return false;
  }

  // Alle paar hundert Millisekunden während der Pause aufrufen.
  // Gibt zurück: { resume, waitS } – resume = jetzt weiterfahren, waitS = Sekunden bis dahin (oder null).
  update(now, values) {
    const pedaling = this.isPedaling(values);
    if (!this.armed) {
      if (pedaling) {
        this.stillSince = null;
      } else {
        if (this.stillSince === null) this.stillSince = now;
        if (now - this.stillSince >= this.opts.stopS * 1000) this.armed = true;
      }
      return { resume: false, waitS: null };
    }
    if (!pedaling) {
      this.pedalSince = null;
      return { resume: false, waitS: null };
    }
    if (this.pedalSince === null) this.pedalSince = now;
    const leftMs = this.opts.pedalS * 1000 - (now - this.pedalSince);
    if (leftMs <= 0) return { resume: true, waitS: 0 };
    return { resume: false, waitS: Math.ceil(leftMs / 1000) };
  }
}
