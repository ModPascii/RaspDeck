<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/raspdeck-logo-dark.svg">
    <img src="assets/logo/raspdeck-logo-light.svg" alt="RaspDeck" width="420">
  </picture>
</p>

<p align="center">
  <b>Dein eigenes Stream Deck – mit Raspberry Pi und Touch-Display.</b><br>
  Knöpfe am PC gestalten, auf dem Pi drücken: Smart Home, Medien, Programme, Tastenkürzel.
</p>

<p align="center"><a href="README.md">English</a> · <b>Deutsch</b></p>

<p align="center">
  <a href="../../releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/ModPascii/RaspDeck?label=Version&color=ff3d7f"></a>
  <a href="../../actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ModPascii/RaspDeck/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="Lizenz" src="https://img.shields.io/badge/Lizenz-MIT-blue">
  <a href="https://github.com/sponsors/ModPascii"><img alt="Unterstützen" src="https://img.shields.io/badge/Unterst%C3%BCtzen-%E2%99%A5-ff3d7f?logo=githubsponsors&logoColor=white"></a>
</p>

<p align="center">
  <img src="docs/screenshots/deck-smarthome.png" alt="RaspDeck auf dem 7-Zoll-Display" width="640">
</p>

## Was ist RaspDeck?

RaspDeck verwandelt einen Raspberry Pi mit Touch-Display in ein frei belegbares Bedienfeld.

- **Auf dem Pi** laufen der Server und die Touch-Oberfläche (Vollbild, startet automatisch).
- **Auf dem PC** richtest du mit der **RaspDeck-App für Windows** alles ein. Änderungen erscheinen sofort auf dem Display. Die App führt auch die PC-Aktionen aus (Tastenkürzel, Programme, Medientasten) und meldet Lautstärke, Wiedergabe und Auslastung ans Deck.
- **Updates** kommen über GitHub-Releases, für den Pi genauso wie für die Windows-App.

## Funktionen

| | |
|---|---|
| 🎛️ **Eigene Knöpfe** | Beschriftung, über 7 000 Symbole, Emojis, eigene Bilder, Farben pro Knopf, Ordner/Seiten, Aktion für langes Drücken |
| 🔲 **Freies Raster** | 1–12 Spalten × 1–8 Zeilen, Knöpfe über mehrere Felder, Drag & Drop, beliebig viele Seiten und Profile |
| 🎨 **Designs** | 8 mitgelieferte Designs (Midnight, Raspberry, OLED, Paper, Neon, Terminal, Sunset, Ocean) und ein Editor für eigene: Hintergrund mit Verlauf oder Bild, Knopfstil, Schrift, Rundung, Drück-Effekt |
| 💡 **Philips Hue** | Bridge wird automatisch gefunden. Räume, Zonen, Lampen und Szenen schalten oder dimmen, Farbe und Farbtemperatur setzen. Der Status ist live (Eventstream) |
| 🏠 **Home Assistant** | Beliebige Entitäten schalten, Dienste aufrufen, Sensorwerte als große Anzeige, Live-Status über die WebSocket-API |
| 🖥️ **PC-Aktionen** | Tastenkombinationen, Text tippen, Medientasten, Lautstärke und Mikrofon stummschalten, Tonausgabe wechseln (z. B. Kopfhörer und Lautsprecher), Programme oder Dateien öffnen, Webseiten, Befehle |
| 📺 **Zweiter Bildschirm** | Das Deck wird zum echten zweiten Windows-Monitor, im Vollbild oder als Feld im Raster mit Knöpfen daneben. Ideal für ein YouTube-Video nebenbei. Tippen klickt, zwei Finger scrollen |
| 🎬 **OBS Studio** | Szenen wechseln, Aufnahme und Stream starten oder pausieren. Der Knopf der aktiven Szene leuchtet, laufende Aufnahmen und Streams sind rot und zeigen die Laufzeit |
| 🎚️ **Regler** | Schieberegler für Hue-Helligkeit, Home Assistant (Dimmer, Rollläden, Lautstärke, Thermostate), PC-Lautstärke, einzelne Programme (z. B. Spiel, Discord, Spotify), Mikrofon und Display-Helligkeit. Antippen ohne Ziehen schaltet z. B. das Licht an oder aus |
| 🔁 **Zwei Zustände** | Umschalt-Knöpfe mit zweitem Symbol, zweiter Beschriftung und eigener Aktion für „aus“, z. B. Mikro an/aus oder Aufnahme starten/stoppen. Der Zustand kommt live vom PC, von Hue oder von Home Assistant |
| 📊 **Widgets** | Wiedergabe mit Cover (Spotify, Browser …), PC-Auslastung (CPU/RAM/GPU), Wetter mit Vorschau, Timer und Stoppuhr, nächste Termine aus Google-, Outlook- oder iCloud-Kalendern, Uhr, Datum, Sensorwerte |
| 🔀 **Auto-Profil** | Das Deck wechselt automatisch zum passenden Profil, sobald z. B. OBS, ein Spiel oder Photoshop am PC im Vordergrund ist, und danach wieder zurück |
| 🧩 **Vorlagen** | Fertige Profile für OBS, Photoshop, Spiele, Meetings, Musik & Video und Browser mit einem Klick übernehmen. Eigene Profile als Datei mit anderen teilen |
| 🌙 **Zeitpläne** | Das Display wird nachts von selbst dunkler, und Aktionen laufen an ausgewählten Tagen zu festen Uhrzeiten |
| 🔒 **Schutz** | Kritische Knöpfe fragen nach („Wirklich ausführen?“) oder verlangen eine PIN |
| 🔗 **Mehr** | Webhooks/HTTP, Multi-Aktionen mit Verzögerung, Bildschirmschoner (Uhr/Dimmen/Aus) |
| 🔄 **Updates** | Ein Klick im Editor (auf Wunsch automatisch). Startet eine neue Version nicht, kehrt der Pi von selbst zur vorherigen zurück |

<p align="center">
  <img src="docs/screenshots/editor-buttons.png" alt="Editor" width="820">
</p>

| Start mit Wiedergabe und Lautstärkeregler | Medien: Regler, Mikro-Umschalter, Timer |
|---|---|
| ![Start](docs/screenshots/deck-start.png) | ![Medien](docs/screenshots/deck-medien.png) |

<details>
<summary><b>Weitere Bilder</b></summary>

| Regler im Editor einstellen |
|---|
| ![Editor: Regler](docs/screenshots/editor-widgets.png) |

| Designs | Integrationen |
|---|---|
| ![Designs](docs/screenshots/editor-designs.png) | ![Integrationen](docs/screenshots/editor-integrations.png) |

| PC-Seite auf dem Deck | Windows-App: Deck verbinden |
|---|---|
| ![PC-Seite](docs/screenshots/deck-pc.png) | ![Windows-App](docs/screenshots/desktop-start.png) |

</details>

## Was du brauchst

- Raspberry Pi 4 oder 5 (ein Pi 3B+ sollte auch gehen, reagiert aber träger)
- Offizielles 7"-Touch-Display (800 × 480). Andere Touch-Displays gehen ebenfalls, das Raster passt sich an
- Raspberry Pi OS **Bookworm oder neuer**, mit Desktop oder Lite
- Einen Windows-PC (10/11) im selben Netzwerk

## Installation

### 1. Raspberry Pi

Per SSH (oder im Terminal auf dem Pi) eingeben:

```bash
curl -fsSL https://raw.githubusercontent.com/ModPascii/RaspDeck/main/pi/install.sh | sudo bash
```

Das Skript:

- installiert RaspDeck nach `/opt/raspdeck` und richtet den Dienst `raspdeck` ein,
- startet die Touch-Oberfläche automatisch im Vollbild. Mit Desktop geschieht das per Autostart, bei Pi OS Lite über den schlanken Kiosk-Compositor `cage`,
- schaltet die Bildschirmabschaltung des Systems aus, denn RaspDeck hat einen eigenen Bildschirmschoner,
- gibt RaspDeck die Rechte, die Display-Helligkeit zu steuern.

Danach einmal `sudo reboot`. Optionen: `--port 8080`, `--user pi`, `--no-kiosk` (nur Server), `--version 1.2.3`, `--lang de` oder `--lang en`.

RaspDeck gibt es auf Deutsch und Englisch. Bei der ersten Installation richtet sich die Sprache nach deinem Pi, umstellen kannst du sie jederzeit im Editor unter **Gerät → Sprache**. Deck, Editor und Windows-App wechseln dann gemeinsam.

### 2. Windows-App

1. Lade **`RaspDeck-Setup-x.y.z.exe`** von der [Release-Seite](../../releases/latest) herunter und starte sie.
   > Das Setup-Programm ist nicht signiert. Windows SmartScreen meldet deshalb „Der Computer wurde durch Windows geschützt“. Klicke auf **Weitere Informationen → Trotzdem ausführen**.
2. Die App findet dein Deck automatisch im Netzwerk. Alternativ gibst du die Adresse ein, z. B. `raspberrypi.local` oder `192.168.1.50:8080`.
3. Klicke auf **Code auf dem Deck anzeigen** und gib den 6-stelligen Code vom Display ein. Fertig.

Die App startet mit Windows im Hintergrund (Symbol im Infobereich), damit PC-Knöpfe immer funktionieren. Das lässt sich im Tray-Menü abschalten.

> **Ohne App:** Der Editor läuft auch im Browser unter `http://<pi>:8080/editor/`. PC-Aktionen gibt es dann aber nicht.

## Einrichtung

### Fertige Belegung in einem Schritt

Wer nicht bei null anfangen will, lässt RaspDeck eine Belegung erstellen. Dazu auf dem Pi (per SSH) eingeben:

```bash
curl -fsSL https://raw.githubusercontent.com/ModPascii/RaspDeck/main/tools/auto_layout.py | python3 -
```

Das legt das Profil **„Alltag“** mit diesen Seiten an:

- **Start:** Uhr, Wetter oder Temperatur, Gute Nacht, Licht, laufende Wiedergabe und Lautstärkeregler
- **Licht:** Räume, Szenen, Helligkeitsregler und Lichtfarbe
- **Smart Home:** Home-Assistant-Geräte und Sensoren
- **PC:** Explorer, Task-Manager, Screenshot, PC-Auslastung, Fenster anordnen, virtuelle Desktops
- **Medien:** Wiedergabe mit Cover, großer Lautstärkeregler, Mikro- und Ton-Umschalter, Display-Helligkeit, Timer, YouTube und Spotify

Das Skript verwendet nur Geräte, die wirklich verbunden sind, also Philips Hue und Home Assistant am besten vorher einrichten. Deine bisherigen Profile bleiben erhalten, und eine Sicherung wird gespeichert. Mit `--dry-run` siehst du die Belegung vorher, ohne etwas zu ändern.

### Vorlagen übernehmen und Profile teilen

- **Übernehmen:** Unter **Knöpfe → Vorlagen** ein fertiges Profil ansehen und übernehmen. Es kommt als neues Profil dazu. Auf Wunsch legt RaspDeck auf deiner Startseite gleich einen Knopf zum Wechseln an. Die OBS-Vorlage braucht die Verbindung unter **Integrationen → OBS**.
- **Teilen:** Unter **Knöpfe → Profil verwalten (⋯) → Teilen** speicherst du ein Profil als Datei, samt Bildern und eigenem Design. Lampen, Home-Assistant-Entitäten, Webhooks, Texte zum Eintippen und Pfade in deinem Benutzerordner bleiben bei dir. Programme, Webseiten und Befehle stehen lesbar in der Datei, RaspDeck zeigt sie dir vorher an.
- **Datei öffnen:** Unter **Vorlagen → Datei öffnen** siehst du zuerst eine Vorschau und alles, was die Knöpfe auf deinem PC starten, öffnen oder eintippen. Übernimm nur Profile aus Quellen, denen du vertraust.

<p align="center">
  <img src="docs/screenshots/editor-vorlagen.png" alt="Vorlagen im Editor" width="820">
</p>

### Philips Hue

Öffne **Integrationen → Philips Hue → Bridge suchen** und klicke bei deiner Bridge auf **Koppeln**. Drücke dann innerhalb von 45 Sekunden den runden **Link-Knopf** auf der Bridge. Danach kannst du in jedem Knopf unter *Aktion → Philips Hue* Räume, Zonen, Lampen oder Szenen auswählen.

### Home Assistant

1. Erstelle in Home Assistant einen Token: *Profil → Sicherheit → Langlebige Zugriffstoken → Token erstellen*.
2. Trage unter **Integrationen → Home Assistant** die Adresse (z. B. `http://homeassistant.local:8123`) und den Token ein und klicke auf **Testen** und dann auf **Speichern & verbinden**.
3. Knöpfe können Entitäten umschalten oder beliebige Dienste aufrufen, z. B. `script.turn_on` oder `climate.set_temperature`. Mit einem **Sensorwert**-Knopf zeigst du Temperaturen und Ähnliches groß an.

### Knöpfe

- **Leeres Feld anklicken** legt einen neuen Knopf an. **Ziehen** verschiebt oder tauscht Knöpfe, die **Ecke** ändert die Größe.
- **Doppelklick** im Editor löst den Knopf auf dem Deck aus (zum Testen).
- `Strg+Z` macht rückgängig, `Strg+C`/`Strg+V` kopieren Knöpfe, `Strg+D` dupliziert, `Entf` löscht, die Pfeiltasten verschieben.
- Bilder kannst du direkt auf einen Knopf ziehen.
- Unter **Inhalt** wird aus einem Knopf ein Regler oder Widget (Wiedergabe, PC-Auslastung, Wetter, Timer, Termine …).
- **Zwei Zustände** macht aus einem Knopf einen Umschalter, z. B. „Mikro an“/„Mikro aus“ mit rotem Hintergrund.
- **Sicherheitsabfrage** schützt Knöpfe wie „PC herunterfahren“ mit einer Rückfrage oder einer PIN (PIN festlegen unter **Gerät**).

### Lautstärke pro Programm und Tonausgabe

- **Regler für ein Programm:** Inhalt **Regler → PC-Ton → Programm** wählen und das Programm anklicken. Programme, die gerade Ton ausgeben, stehen als Vorschlag da. Mit **Das im Vordergrund** gilt der Regler immer für das Programm, das am PC vorne ist, also zum Beispiel für jedes Spiel. Antippen schaltet das Programm stumm.
- **Tonausgabe wechseln:** Aktion **PC → Tonausgabe wechseln** wählen und die Geräte anklicken. Bei zwei oder mehr Geräten schaltet jeder Druck zum nächsten, und der Knopf zeigt das aktive Gerät. Bei nur einem Gerät leuchtet der Knopf, solange es aktiv ist.

Ist in einem Programm selbst ein festes Ausgabegerät eingestellt (z. B. in Discord), bleibt es bei diesem Gerät.

### Wetter und Kalender

- **Wetter:** Unter **Integrationen → Wetter** den Ort suchen. Die Daten kommen von [Open-Meteo](https://open-meteo.com), kostenlos und ohne Konto.
- **Kalender:** Unter **Integrationen → Kalender** die iCal-Adresse eintragen. Bei Google heißt sie „Privatadresse im iCal-Format“, bei Outlook „Kalender veröffentlichen → ICS“, bei iCloud „Öffentlicher Kalender“. Mehrere Kalender mit eigenen Farben sind möglich.

### OBS Studio

1. In OBS (ab Version 28) einmalig **Werkzeuge → WebSocket-Servereinstellungen → WebSocket-Server aktivieren** anhaken und mit OK bestätigen.
2. Fertig. Die Windows-App liest Port und Passwort selbst aus den OBS-Einstellungen und verbindet sich, sobald OBS läuft. Unter **Integrationen → OBS Studio** siehst du den Stand.
3. Bei einem Knopf die Aktion **OBS Studio** wählen: Szene, Aufnahme, Pause oder Stream. Szenen lassen sich nach Name oder nach ihrer Position in der Liste ansprechen.

Ist unter **Gerät** die Statusleiste eingeschaltet, zeigt sie auf jeder Seite **REC** und **LIVE** an. OBS muss auf demselben PC laufen wie die RaspDeck-App. Die portable Version von OBS wird nicht erkannt.

### Zeitpläne

Unter **Zeitpläne** im Editor:

- **Nachts dunkler:** Beginn, Ende und Helligkeit einstellen. Änderst du die Helligkeit nachts am Deck, gilt das nur bis zum Morgen.
- **Aktionen zu festen Zeiten:** Uhrzeit, Wochentage und Aktion auswählen, oder die Aktion von einem vorhandenen Knopf übernehmen.

Es gilt die Uhrzeit des Raspberry Pi. Ist der Pi zur eingestellten Zeit aus, wird die Aktion nicht nachgeholt. PC-Aktionen brauchen einen eingeschalteten PC mit laufender RaspDeck-App.

### Deck als zweiter Bildschirm

1. In der Windows-App unter **Gerät → Zweiter Bildschirm** einmalig auf **Bildschirm-Treiber installieren** klicken. Windows fragt nach Administrator-Rechten und ob du der Software von „SignPath Foundation“ vertraust. RaspDeck bringt dafür den quelloffenen [Virtual Display Driver](https://github.com/VirtualDrivers/Virtual-Display-Driver) mit (MIT-Lizenz).
2. Dann gibt es zwei Möglichkeiten, die sich auch kombinieren lassen:
   - **Feld im Raster:** Bei einem Knopf als Inhalt **PC-Bildschirm** wählen und das Feld so groß ziehen, wie du möchtest. Daneben bleiben deine Knöpfe. Der Bildschirm nimmt die passende Form an.
   - **Vollbild:** Einen Knopf mit der Aktion **PC → Zweiter Bildschirm** anlegen.
3. Starten und am PC ein Fenster nach rechts auf den neuen Bildschirm schieben. Mit `Win + Umschalt + →` springt das aktive Fenster direkt hinüber.

Tippen auf dem Deck wirkt wie ein Mausklick, Ziehen wie Ziehen mit der Maus, zwei Finger scrollen. Über die kleine Lasche am linken Rand wechselst du zwischen Feld und Vollbild oder beendest die Anzeige. Der Bildschirm ist in Windows nur da, solange das Deck ihn zeigt. Danach wandern offene Fenster zurück auf den Hauptbildschirm.

Der Ton bleibt am PC. Für Spiele ist die Verzögerung zu groß, und kopiergeschützte Videos (z. B. Netflix) bleiben schwarz. Bild und Eingaben gehen direkt vom PC zum Deck und verlassen dein Heimnetz nicht.

### Profil automatisch wechseln

Unter **Knöpfe → Profil verwalten (⋯)** trägst du ein, bei welchen Programmen ein Profil erscheinen soll, z. B. `obs64` oder `spotify`. Die zuletzt am PC benutzten Programme stehen dort als Vorschlag zum Anklicken. Verlässt du das Programm, kehrt das Deck zur vorherigen Seite zurück. Abschalten lässt sich das unter **Gerät → Deck**.

## Sicherheit

- Jedes Gerät (Windows-App oder Browser) muss einmalig mit einem Code gekoppelt werden, der nur auf dem Display erscheint. Gekoppelte Geräte verwaltest du unter **Gerät → Gekoppelte Geräte** und kannst sie dort wieder entfernen.
- **PC-Aktionen** wie „Befehl ausführen“ oder „Programm starten“ werden mit deinen Benutzerrechten ausgeführt. Koppel deshalb nur Geräte, denen du vertraust, und betreibe das Deck nur in deinem Heimnetz, nicht offen im Internet.
- Hue-Schlüssel, der Home-Assistant-Token, Kalender-Adressen und die PIN (nur als Hash) bleiben auf dem Pi und werden nie an den Editor geschickt.
- Was RaspDeck überträgt und was nicht, steht in der [Datenschutzerklärung](PRIVACY.de.md).

## Updates

- **Pi:** Unter **Gerät → Updates** im Editor, mit der Option *Updates automatisch installieren*. Vor dem Wechsel prüft RaspDeck die Prüfsumme. Startet die neue Version dreimal nicht, wird automatisch die vorherige wiederhergestellt.
- **Windows-App:** Sie aktualisiert sich selbst und installiert neue Versionen beim Beenden. Über das Tray-Menü kannst du auch sofort suchen.

## Fehlerbehebung

| Problem | Lösung |
|---|---|
| Die App findet das Deck nicht | Adresse manuell eingeben (`hostname -I` auf dem Pi zeigt die IP). PC und Pi müssen im selben Netz sein, Gast-WLANs blockieren das oft |
| Display bleibt schwarz | `journalctl -u raspdeck -f` prüfen. Mit Desktop: Ist die automatische Anmeldung aktiv? (`sudo raspi-config` → System → Boot/Auto Login) |
| Helligkeit lässt sich nicht ändern | Einmal neu starten, damit die udev-Regel greift |
| Tastenkürzel wirken nicht in einem Programm | Programme, die als Administrator laufen, nehmen keine Eingaben von normalen Programmen an. Starte RaspDeck dann ebenfalls als Administrator |
| Zweiter Bildschirm: „Keine Bildverbindung zum PC“ | PC und Pi müssen im selben Netz sein. Falls die Windows-Firewall fragt, RaspDeck für private Netzwerke zulassen |
| Bildschirm-Treiber entfernen | In der Windows-App unter **Gerät → Zweiter Bildschirm → Treiber entfernen**, am besten vor dem Deinstallieren der App |
| Deinstallieren | `sudo /opt/raspdeck/bin/raspdeck-uninstall` (mit `--purge` auch die Einstellungen löschen) |

## Entwicklung

```bash
# Server (Python ≥ 3.11)
cd server
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
python -m raspdeck --port 8080 --no-network     # Deck: http://localhost:8080/deck/ · Editor: /editor/
python -m pytest -q
node --test ../tools/test/profilefile.test.mjs      # Profildateien (Vorlagen, Teilen)

# Hue-Bridge und Home Assistant simulieren
python tests/mocks.py --hue-port 8091 --ha-port 8092

# Windows-App
cd desktop && npm install && npm start
```

Die Weboberflächen (`web/`) nutzen Preact + htm ohne Build-Schritt. Speichern und neu laden reicht.

Texte stehen auf Deutsch im Code, eingefasst in `t('…')`. Die englische Fassung kommt nach `web/shared/js/en.js` (Oberfläche), `server/raspdeck/i18n.py` (Server) oder `desktop/src/i18n.js` (Windows-App). `tests/test_i18n.py` meldet fehlende Übersetzungen.

```
server/      Python-Server (aiohttp): REST, WebSocket, Hue, Home Assistant, Updater
web/deck/    Touch-Oberfläche für den Pi (800 × 480)
web/editor/  Editor (läuft in der Windows-App und im Browser)
desktop/     Windows-App (Electron): Editor-Fenster, PC-Aktionen, Tray, Auto-Update
pi/          Installation, Launcher mit Rollback, Kiosk-Start
tools/       Logo, Paketbau, Versionsnummer
```

### Neue Version veröffentlichen

```bash
python tools/bump_version.py 0.2.0
git commit -am "Version 0.2.0" && git tag v0.2.0 && git push --follow-tags
```

Der Workflow *Release* testet, baut das Pi-Paket und den Windows-Installer und veröffentlicht beides als GitHub-Release. Decks und Apps finden das Update danach von selbst. Versionen mit Bindestrich (`0.2.0-beta.1`) erscheinen als Vorabversion.

## Unterstützen

RaspDeck ist kostenlos, quelloffen und ohne Werbung. Wenn es dir gefällt und du die Weiterentwicklung unterstützen möchtest, freue ich mich über eine Spende über [GitHub Sponsors](https://github.com/sponsors/ModPascii). Fehlermeldungen und Ideen als [Issue](../../issues) helfen genauso.

## Lizenz

[MIT](LICENSE) © 2026 ModPascii. Enthält [Material Design Icons](https://pictogrammers.com/library/mdi/) (Apache 2.0), die Schrift [Inter](https://rsms.me/inter/) (OFL 1.1), [Preact](https://preactjs.com) (MIT), [htm](https://github.com/developit/htm) (Apache 2.0) und den [Virtual Display Driver](https://github.com/VirtualDrivers/Virtual-Display-Driver) (MIT).
