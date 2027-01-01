"""Texts of the server in the language of the deck. German is the source language.

    t("Falsche PIN")                         → "Wrong PIN"
    t("Webhook antwortet mit HTTP {n}", n=404)
"""
from __future__ import annotations

LANGUAGES = ("de", "en")

EN: dict[str, str] = {
    # actions, PIN, pairing
    "Zu tief verschachtelte Multi-Aktion": "Multi-actions are nested too deeply",
    "Unbekannter Aktionstyp: {type}": "Unknown action type: {type}",
    "Zeitüberschreitung": "Timed out",
    "Kein PC verbunden – läuft die RaspDeck-App?": "No PC connected – is the RaspDeck app running?",
    "Dafür bitte die RaspDeck-App am PC aktualisieren": "Please update the RaspDeck app on the PC for this",
    "Fehler auf dem PC": "Error on the PC",
    "Webhook-URL muss mit http:// oder https:// beginnen": "The webhook URL must start with http:// or https://",
    "Header sind kein gültiges JSON: {error}": "Headers are not valid JSON: {error}",
    "Webhook antwortet mit HTTP {status}": "The webhook answered with HTTP {status}",
    "Unbekannte Deck-Aktion: {op}": "Unknown deck action: {op}",
    "Regler: Fehler": "Slider: error",
    "Die PIN muss aus 4 bis 8 Ziffern bestehen": "The PIN must have 4 to 8 digits",
    "Zu viele Fehlversuche – bitte {s} s warten": "Too many wrong attempts – please wait {s} s",
    "PIN erforderlich": "PIN required",
    "Falsche PIN – für {s} s gesperrt": "Wrong PIN – locked for {s} s",
    "Falsche PIN": "Wrong PIN",
    "Zu viele offene Kopplungsanfragen": "Too many open pairing requests",
    "Kopplungsanfrage abgelaufen – bitte neu starten": "The pairing request has expired – please start again",
    "Zu viele Fehlversuche – bitte neu starten": "Too many wrong attempts – please start again",
    "Falscher Code": "Wrong code",
    "Ungültiges JSON": "Invalid JSON",
    "JSON-Objekt erwartet": "JSON object expected",
    "Nicht gekoppelt": "Not paired",
    "{name} gekoppelt": "{name} paired",
    "Feld 'file' fehlt": "Field 'file' is missing",
    "Nur PNG, JPG, GIF, WEBP oder SVG": "Only PNG, JPG, GIF, WEBP or SVG",
    "RaspDeck startet neu …": "RaspDeck is restarting …",
    "Gerät nicht gefunden": "Device not found",
    "Gerät": "Device",
    # second screen
    "Für den zweiten Bildschirm bitte die RaspDeck-App am PC aktualisieren":
        "Please update the RaspDeck app on the PC to use the second screen",
    "Kein Deck verbunden": "No deck connected",
    "Der PC antwortet nicht": "The PC does not respond",
    "Verbindung zum PC getrennt": "Connection to the PC lost",
    "Aktiv": "Active",
    # states
    "An": "On", "Aus": "Off", "Offen": "Open", "Zu": "Closed", "Verriegelt": "Locked",
    "Spielt": "Playing", "Pause": "Paused", "Bereit": "Idle", "Zuhause": "Home", "Weg": "Away",
    "Stumm": "Muted", "Ton an": "Sound on", "Mikro aus": "Mic off", "Mikro an": "Mic on",
    "Nichts läuft": "Nothing playing",
    # Home Assistant
    "Verbindung getrennt": "Disconnected",
    "Unerwartete Antwort – ist das wirklich Home Assistant?": "Unexpected answer – is this really Home Assistant?",
    "Token ungültig – bitte neuen Long-Lived Access Token erstellen":
        "Token invalid – please create a new long-lived access token",
    "Verbindung zu Home Assistant getrennt": "Connection to Home Assistant lost",
    "Fehler": "Error",
    "Home Assistant ist nicht verbunden": "Home Assistant is not connected",
    "Dienst im Format domain.service angeben, z. B. light.turn_on":
        "Enter the service as domain.service, e.g. light.turn_on",
    "Service-Daten sind kein gültiges JSON: {error}": "The service data is not valid JSON: {error}",
    "Keine Entität gewählt": "No entity chosen",
    "Unbekannte Home-Assistant-Aktion: {op}": "Unknown Home Assistant action: {op}",
    "Diese Entität lässt sich nicht mit einem Regler steuern": "This entity cannot be controlled with a slider",
    "Nicht erreichbar: {error}": "Not reachable: {error}",
    # Hue
    "Bridge hat den Zugriff verweigert – bitte neu koppeln": "The bridge denied access – please pair it again",
    "Event-Stream beendet": "Event stream ended",
    "Bridge nicht erreichbar ({error})": "Bridge not reachable ({error})",
    "Unbekannte Antwort": "Unknown answer",
    "Alle Lampen": "All lights",
    "Keine Hue Bridge gekoppelt": "No Hue Bridge paired",
    "Kein Hue-Ziel gewählt": "No Hue target chosen",
    "Keine Szene gewählt": "No scene chosen",
    "Unbekannte Hue-Aktion: {op}": "Unknown Hue action: {op}",
    # weather, calendar
    "Open-Meteo antwortet mit HTTP {status}": "Open-Meteo answered with HTTP {status}",
    "Open-Meteo nicht erreichbar: {error}": "Open-Meteo not reachable: {error}",
    "Ortssuche antwortet mit HTTP {status}": "The location search answered with HTTP {status}",
    "Ortssuche nicht erreichbar: {error}": "Location search not reachable: {error}",
    "Die Kalender-Adresse muss mit https:// oder webcal:// beginnen":
        "The calendar address must start with https:// or webcal://",
    "Kalender antwortet mit HTTP {status}": "The calendar answered with HTTP {status}",
    "Kalender ist zu groß": "The calendar is too large",
    "Das ist keine iCal-Adresse (BEGIN:VCALENDAR fehlt)": "This is not an iCal address (BEGIN:VCALENDAR is missing)",
    "(ohne Titel)": "(no title)",
    "Kalender": "Calendar",
    # updates
    "Unsicherer Pfad im Archiv: {name}": "Unsafe path in the archive: {name}",
    "Unsicherer Link im Archiv: {name}": "Unsafe link in the archive: {name}",
    "GitHub antwortet mit {status}": "GitHub answered with {status}",
    "Prüfung fehlgeschlagen: {error}": "Check failed: {error}",
    "Updates sind nur in einer mit install.sh installierten Version möglich":
        "Updates only work in a version installed with install.sh",
    "Kein neueres Update verfügbar": "No newer update available",
    "Update fehlgeschlagen: {error}": "Update failed: {error}",
    "Prüfsumme stimmt nicht – Download beschädigt": "Checksum mismatch – the download is damaged",
    "Archiv enthält keinen RaspDeck-Server": "The archive contains no RaspDeck server",
    "Abhängigkeiten konnten nicht installiert werden: {error}": "Dependencies could not be installed: {error}",
    # factory layout, names
    "OLED Schwarz": "OLED Black",  # theme
    "Start": "Home",
    "Heller": "Brighter",
    "Dunkler": "Dimmer",
    "Schlafen": "Sleep",
    "Willkommen": "Welcome",
    "Mehr": "More",
    "Info": "Info",
    "Zurück": "Back",
    "Standard": "Default",
    "Seite": "Page",
    "Profil": "Profile",
    # schedules
    "Zeitplan „{name}“: {error}": "Schedule “{name}”: {error}",
    # OBS
    "Verbinde …": "Reconnecting …",
    "OBS wurde auf dem PC nicht gefunden": "OBS was not found on the PC",
    "In OBS ist der WebSocket-Server ausgeschaltet – siehe Integrationen":
        "The WebSocket server is turned off in OBS – see Integrations",
    "OBS ist nicht geöffnet": "OBS is not open",
    "OBS lehnt das Passwort ab – bitte OBS neu starten": "OBS rejects the password – please restart OBS",
    "Für OBS bitte die RaspDeck-App am PC aktualisieren": "Please update the RaspDeck app on the PC to use OBS",
}

_lang = "de"


def set_lang(lang: str | None):
    global _lang
    _lang = lang if lang in LANGUAGES else "de"


def get_lang() -> str:
    return _lang


def t(text: str, **values) -> str:
    if _lang == "en":
        text = EN.get(text, text)
    return text.format(**values) if values else text
