# Trainer-App

Eigene Trainings-Web-App für den Van Rysel D100 (Bluetooth FTMS), einen Bluetooth-Brustgurt, einen Bluetooth-Kadenzsensor und optional einen Bluetooth-Powermeter (z. B. Quarq). Läuft in Google Chrome oder Microsoft Edge am Laptop, ohne Installation.

## Stand

**Phase 4: Workouts.** Die App verbindet Trainer, Brustgurt und Kadenzsensor, spielt Workouts im Cockpit-Design ab und stellt den Trainer dabei automatisch im ERG-Modus auf das jeweilige Ziel. Freie Fahrt mit fester Wattzahl geht auch. Fahrten werden noch nicht gespeichert; Aufzeichnung, Export und Verlauf folgen.

## Workouts

Workouts liegen als Zwift-Dateien (`.zwo`) im Ordner `workouts/` und stehen in `workouts/index.json`. Alle Werte sind Anteile der FTP (z. B. `Power="0.90"` = 90 % FTP), die FTP stellt man in der App ein. Unterstützt werden `Warmup`, `Cooldown`, `SteadyState`, `Ramp`, `IntervalsT` und `FreeRide`. Eigene `.zwo`-Dateien lassen sich in der App auch direkt öffnen.

## Fahrwelt

Hinter dem Fahrbildschirm kann eine gezeichnete Landschaft laufen (Einstellung „Fahrwelt“ im Startbildschirm, während der Fahrt Taste W oder Knopf „Welt aus/an“). Die Geschwindigkeit in der Welt wird aus Leistung, Gewicht (Fahrer + Rad) und Steigung berechnet; im Workout bleibt ERG führend, die Steigung ändert nicht den Widerstand. Drei erfundene Strecken liegen in `js/world/route.js`. Eigene Strecken als GPX-Datei werden nur im Browser gespeichert und gehören nicht ins Repository (sie verraten oft den Wohnort). Mit Fahrwelt wird die virtuelle Geschwindigkeit aufgezeichnet; Fahrten bleiben Indoor-Fahrten ohne GPS-Punkte.

## Powermeter

Ein Powermeter mit Bluetooth (Cycling Power Service, z. B. SRAM/Quarq) lässt sich als eigenes Gerät verbinden. Vorher die Kurbel drehen, damit er aufwacht, und darauf achten, dass er nicht gerade per Bluetooth mit einem Radcomputer verbunden ist. Er liefert die Kadenz, falls kein eigener Kadenzsensor verbunden ist. Woher Watt-Anzeige und Aufzeichnung kommen, wählt man beim Powermeter: Trainer (Voreinstellung) oder Powermeter. Den ERG-Modus regelt der Trainer immer mit seiner eigenen Messung, deshalb passt die Trainer-Anzeige zum Ziel; der Powermeter zeigt oft ein paar Prozent weniger. Sendet der Powermeter länger als 3 s nichts, gelten wieder die Watt vom Trainer.

Mit verbundenem Powermeter zeigt die App beide Watt nebeneinander (Startseite und Fahranzeige, je 3-s-Mittel): „Trainer 202 · Quarq 186 W (−8 %)“. Aufgezeichnet werden dann zusätzlich beide Werte pro Sekunde (`pt` = Trainer, `pq` = Powermeter in der .json-Datei); unter „Deine Fahrten“ steht der Schnitt beider Quellen.

## Verbindung verloren und Auto-Verbinden

Bricht ein Sensor ab, versucht die App es zuerst schnell (1, 2, 4, 8 s), dann gut 10 Minuten lang alle 10 s. In der Fahranzeige wird der Punkt des Sensors gelb mit „neu verbinden“: Antippen (oder Taste V) verbindet sofort neu, ohne die Fahrt zu unterbrechen.

Auto-Verbinden: Die App merkt sich pro Geräteart das zuletzt verbundene Gerät und verbindet es beim Öffnen selbst (abschaltbar). Das nutzt `navigator.bluetooth.getDevices()`; in Chrome muss man dafür einmalig unter chrome://flags „Use the new permissions backend for Web Bluetooth“ und „Experimental Web Platform features“ einschalten, Chrome neu starten und jedes Gerät noch einmal von Hand verbinden. Fehlt das, zeigt die App einen Hinweis.

## Fahren

1. MyWhoosh, Zwift und OnelapFit auf allen Geräten schließen.
2. Die App in Chrome am Laptop öffnen, Trainer und Brustgurt (und Kadenzsensor) verbinden.
3. Workout wählen, „Start“ drücken. Tastatur: Leertaste = Start/Pause/Weiter, Pfeil hoch/runter = ±10 W, Bild runter = −10 %, Esc zweimal = beenden.
4. Nach einer Pause muss man nicht „Weiter“ drücken: Kurz aufhören zu treten, dann wieder antreten. Nach 3 Sekunden Treten (ab 40 U/min, ohne Kadenzsensor ab 40 W) läuft das Workout von selbst weiter. Ausschalten mit dem Knopf „Auto-Weiter“.

## Entwicklung

Reines HTML, CSS und JavaScript ohne Build-Schritt. Tests für die Auswertung der Bluetooth-Daten:

```
npm test
```

Lokal starten: `python3 -m http.server` im Ordner und `http://localhost:8000` in Chrome öffnen (Web Bluetooth funktioniert auf `localhost` auch ohne HTTPS).
