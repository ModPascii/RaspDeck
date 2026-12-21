# RaspDeck im Microsoft Store veröffentlichen

Windows zeigt beim Setup-Programm (`RaspDeck-Setup-x.y.z.exe`) die SmartScreen-Warnung
„Der Computer wurde durch Windows geschützt“, weil das Programm nicht mit einem bekannten
Zertifikat signiert ist. Apps aus dem **Microsoft Store** signiert Microsoft selbst. Dort gibt es
keine SmartScreen-Warnung, und Windows installiert Updates automatisch.

Das Store-Paket (`RaspDeck-Store-x.y.z.appx`) baut der Release-Workflow automatisch, sobald die
Store-Identität hinterlegt ist. Die einmalige Einrichtung dauert etwa 30 Minuten, dazu kommen ein
paar Tage Prüfung durch Microsoft.

## Einmalig einrichten

### 1. Entwicklerkonto anlegen

1. <https://partner.microsoft.com/dashboard> öffnen, mit deinem Microsoft-Konto anmelden.
2. Als **Einzelperson** (Individual) registrieren. Für Einzelentwickler ist das laut Microsoft
   kostenlos (<https://developer.microsoft.com/windows/publish>). Microsoft prüft dabei deine Identität,
   meist per Ausweis-Foto. Das kann ein bis zwei Tage dauern.

### 2. App-Namen reservieren

1. Im Partner Center: **Apps und Spiele** → **Neues Produkt** → **MSIX- oder PWA-App**.
2. Namen `RaspDeck` reservieren. Ist er vergeben, z. B. `RaspDeck Touchdeck` nehmen.

### 3. Identität ins GitHub-Repository eintragen

1. Im Partner Center bei der App: **Produktverwaltung** → **Produktidentität**.
2. Dort stehen drei Werte:
   - `Package/Identity/Name`, z. B. `12345ModPascii.RaspDeck`
   - `Package/Identity/Publisher`, z. B. `CN=1A2B3C4D-…`
   - `Package/Properties/PublisherDisplayName`, z. B. `ModPascii`
3. Auf GitHub: Repository → **Settings** → **Secrets and variables** → **Actions** →
   Reiter **Variables** → **New repository variable**. Drei Variablen anlegen:

   | Name | Wert |
   |---|---|
   | `APPX_IDENTITY_NAME` | Package/Identity/Name |
   | `APPX_PUBLISHER` | Package/Identity/Publisher (mit `CN=`) |
   | `APPX_PUBLISHER_NAME` | Package/Properties/PublisherDisplayName |

   Es sind normale Variablen, keine Secrets: Diese Werte stehen später ohnehin in jedem Store-Paket.

## Eine Version einreichen

1. Release wie gewohnt veröffentlichen (**Actions** → **Release** → **Run workflow**).
2. Im fertigen Workflow-Lauf unten unter **Artifacts** die Datei **microsoft-store** herunterladen und
   entpacken. Darin liegt `RaspDeck-Store-x.y.z.appx`.
3. Im Partner Center: **Einreichung starten** und die Abschnitte ausfüllen:
   - **Preise und Verfügbarkeit:** kostenlos, alle Märkte (oder nur DACH).
   - **Eigenschaften:** Kategorie *Dienstprogramme & Tools*. Als Datenschutzrichtlinie
     <https://github.com/ModPascii/RaspDeck/blob/main/PRIVACY.md> eintragen.
   - **Altersfreigaben:** Fragebogen ausfüllen. RaspDeck hat keine Inhalte und keinen Chat,
     ergibt also „ab 3 Jahren“.
   - **Pakete:** die `.appx`-Datei hochladen.
   - **Store-Einträge:** Beschreibung (z. B. aus der README) und Screenshots aus `docs/screenshots`.
   - **Einreichungsoptionen:** Microsoft fragt nach der Begründung für die Funktion **runFullTrust**.
     Vorschlag:

     > RaspDeck ist eine Desktop-App (Electron). Sie führt auf Wunsch des Nutzers Tastenkürzel,
     > Programme sowie Medien- und Lautstärkebefehle auf dem eigenen PC aus. Ausgelöst werden sie über
     > ein Touch-Display (Raspberry Pi) im lokalen Netz. Dafür braucht die App vollen Zugriff auf die
     > Desktop-Umgebung.
4. **An den Store senden.** Die Prüfung dauert meist ein bis drei Werktage.

Für jede neue Version die Schritte 1, 2 und 4 wiederholen: Unter **Pakete** das neue `.appx` hochladen.
Der Store übernimmt die Versionsnummer aus dem Paket.

## Unterschiede der Store-Version

- **Updates** kommen über den Microsoft Store. Die App sucht nicht selbst bei GitHub.
- **Autostart** verwaltet Windows: *Einstellungen → Apps → Autostart*. Im Tray-Menü führt
  „Autostart einstellen …“ direkt dorthin. Kurz nach der Anmeldung startet die App im Infobereich.
- **Einstellungen** speichert Windows für Store-Apps an einem eigenen Ort. Wer von der Setup-Version
  wechselt, deinstalliert diese zuerst und koppelt das Deck danach einmal neu.
- Das Setup-Programm auf GitHub bleibt erhalten, z. B. für PCs ohne Store-Zugang.

## Selbst bauen (zum Testen)

```bash
cd desktop
npm run dist:store     # erzeugt dist/RaspDeck-Store-x.y.z.appx (nur unter Windows)
```

Ohne eigene Identität entsteht ein Paket mit der Platzhalter-Identität `RaspDeck.Dev`. Windows
installiert es nur, wenn es mit einem eigenen Testzertifikat signiert ist. Für den Store ist das egal:
Microsoft signiert beim Einreichen. Die Kachelbilder in `desktop/build/appx` erzeugt
`tools/render_appx_assets.js` aus dem Logo.
