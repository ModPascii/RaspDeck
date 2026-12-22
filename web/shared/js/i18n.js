// Tiny i18n: German is the source language, English translations keyed by the German text.
// Missing entries fall back to German.
const EN = {
  'Verbinde …': 'Connecting …',
  'Keine Verbindung zum RaspDeck-Dienst': 'No connection to the RaspDeck service',
  'Kopplungsanfrage': 'Pairing request',
  'möchte sich mit diesem RaspDeck verbinden. Gib diesen Code am PC ein:': 'wants to connect to this RaspDeck. Enter this code on your PC:',
  'Abbrechen': 'Cancel',
  'Schließen': 'Close',
  'Version': 'Version',
  'Adresse': 'Address',
  'Öffne die RaspDeck-App auf deinem PC und verbinde dich mit diesem Deck.': 'Open the RaspDeck app on your PC and connect to this deck.',
  'Update wird installiert …': 'Installing update …',
  'RaspDeck startet neu …': 'RaspDeck is restarting …',
  'Update wird heruntergeladen …': 'Downloading update …',
  'Tippen zum Aufwecken': 'Tap to wake',
  'Diese Seite ist noch leer': 'This page is still empty',
  'Lege Knöpfe in der RaspDeck-App auf deinem PC an.': 'Add buttons in the RaspDeck app on your PC.',
  'Wirklich ausführen?': 'Run this now?',
  'Ausführen': 'Run',
  'PIN eingeben': 'Enter PIN',
  'abgelaufen': 'time is up',
  'PC-Bildschirm': 'PC screen',
  'Antippen zum Starten': 'Tap to start',
  'PC schaltet den Bildschirm ein …': 'The PC is switching the screen on …',
  'Vollbild': 'Full screen',
  'Verkleinern': 'Shrink',
  'Zum Deck': 'Back to deck',
  'Beenden': 'Stop',
  'Menü': 'Menu',
  'Keine Bildverbindung zum PC. Sind beide im selben Netzwerk und lässt die Firewall RaspDeck zu?': 'No picture from the PC. Are both in the same network, and does the firewall allow RaspDeck?',
  // editor
  'Knöpfe': 'Buttons',
  'Designs': 'Themes',
  'Integrationen': 'Integrations',
  'Gerät': 'Device',
  'Profil': 'Profile',
  'Seite': 'Page',
  'Spalten': 'Columns',
  'Zeilen': 'Rows',
  'Abstand': 'Gap',
  'Rand': 'Padding',
  'Beschriftung': 'Label',
  'Symbol': 'Icon',
  'Aktion': 'Action',
  'Aussehen': 'Appearance',
  'Lang drücken': 'Long press',
  'Testen': 'Test',
  'Löschen': 'Delete',
  'Duplizieren': 'Duplicate',
  'Speichern': 'Save',
  'Gespeichert': 'Saved',
  'Speichert …': 'Saving …',
  'Neuer Knopf': 'New button',
  'Auf Deck zeigen': 'Show on deck',
  'Keine Aktion': 'No action',
  'Navigation': 'Navigation',
  'PC': 'PC',
  'Webhook': 'Webhook',
  'Multi-Aktion': 'Multi action',
  'Deck': 'Deck',
  'Anzeige': 'Display',
  'Sprache': 'Language',
  'Helligkeit': 'Brightness',
  'Bildschirmschoner': 'Screensaver',
  'Updates': 'Updates',
  'Gekoppelte Geräte': 'Paired devices',
  'Nach Updates suchen': 'Check for updates',
  'Jetzt installieren': 'Install now',
  'Automatisch installieren': 'Install automatically',
  'Verbunden': 'Connected',
  'Getrennt': 'Disconnected',
  'Nicht eingerichtet': 'Not set up',
  'Fehler': 'Error',
};

let lang = 'de';
export function setLang(l) {
  lang = l === 'en' ? 'en' : 'de';
  document.documentElement.lang = lang;
}
export function getLang() {
  return lang;
}
export function t(s) {
  return lang === 'en' ? EN[s] || s : s;
}
