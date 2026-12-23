# Datenschutz – RaspDeck

*Stand: Dezember 2026 · English summary below*

RaspDeck besteht aus zwei Teilen: einem Server mit Touch-Oberfläche auf deinem eigenen Raspberry Pi
und der Desktop-App „RaspDeck“ für Windows. Beide sammeln **keine Daten für den Entwickler**. Es gibt
keine Nutzungsstatistik, keine Werbung, keine Tracker und kein Benutzerkonto.

## Was die Desktop-App tut

- Sie verbindet sich nur mit **deinem eigenen RaspDeck-Gerät im lokalen Netzwerk**. Das Gerät findet sie
  per mDNS/Bonjour oder über die eingegebene Adresse.
- Damit das Deck den Zustand deines PCs anzeigen kann, schickt sie diese Angaben ausschließlich an dein
  eigenes Deck:
  - Lautstärke und Stummschaltung von Lautsprecher und Mikrofon
  - Titel, Interpret und Cover der gerade laufenden Wiedergabe
  - CPU-, Arbeitsspeicher- und Grafikkarten-Auslastung
  - Name und Titel des Programms im Vordergrund, für den automatischen Profilwechsel
  - bei aktiviertem OBS-WebSocket-Server: Namen der OBS-Szenen und ob Aufnahme oder Stream läuft. Das Passwort dafür
    liest die App aus den OBS-Einstellungen. Es bleibt auf dem PC
- Nutzt du den zweiten Bildschirm, überträgt sie dessen Bild verschlüsselt direkt an dein Deck, solange er dort
  angezeigt wird. Übertragen wird nur dieser zusätzliche Bildschirm, nicht dein Hauptbildschirm. Nichts davon
  wird aufgezeichnet.
- Sie führt Aktionen aus, die du selbst im Editor angelegt hast, z. B. Tastenkürzel, Programme oder Befehle.
- Sie fragt bei GitHub (github.com) nach Updates.

## Was der Raspberry Pi tut

Der Pi speichert deine Einstellungen nur lokal auf seiner Speicherkarte. Er nimmt nur Verbindungen auf,
die du eingerichtet hast:

- zu deiner Philips-Hue-Bridge und deinem Home Assistant im lokalen Netz
- zu GitHub, um nach Updates zu suchen
- zu Open-Meteo (open-meteo.com) mit den Koordinaten des gewählten Wetter-Orts, wenn du das
  Wetter-Widget nutzt
- zu den Kalender-Adressen (iCal), die du selbst eingetragen hast

Für diese Dienste gelten deren eigene Datenschutzbestimmungen. Zugangsdaten wie der
Home-Assistant-Token, Kalender-Adressen und die PIN bleiben auf dem Pi. Die PIN liegt dort nur als
Hash. Nichts davon wird an die Desktop-App oder an Dritte übertragen.

## Kontakt

Fragen gerne als Issue auf <https://github.com/ModPascii/RaspDeck/issues>.

---

### English summary

RaspDeck does not collect, sell or share any personal data, and contains no analytics, ads or tracking.
The Windows app only talks to your own RaspDeck device on your local network. It sends volume, media,
load, foreground-app and OBS (scene names, recording, stream) information there to show it on the deck, and the picture of the additional
screen while you use the second-screen feature. The setup version also checks
GitHub for updates. The Raspberry Pi connects only to services you set up yourself: your Hue bridge and
Home Assistant, GitHub for updates, Open-Meteo for weather, and your iCal calendar URLs.
