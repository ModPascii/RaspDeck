// Texts of the Windows app. German is the source language, English is keyed by the German text.
// Language: the one set on the deck, before the first connection the one of Windows.
const EN = {
  // window, tray, notifications
  'Bitte eine Adresse eingeben': 'Please enter an address',
  'Ungültige Adresse': 'Invalid address',
  'Antwort {status}': 'Response {status}',
  'Das ist kein RaspDeck': 'This is not a RaspDeck',
  'RaspDeck läuft weiter': 'RaspDeck keeps running',
  'Die PC-Aktionen bleiben aktiv. Über das Symbol im Infobereich öffnest du RaspDeck wieder.': 'PC actions stay active. Use the icon in the notification area to open RaspDeck again.',
  'RaspDeck: Kopplung aufgehoben': 'RaspDeck: pairing removed',
  'Dieser PC wurde von „{name}“ entfernt. Bitte neu koppeln.': 'This PC was removed from “{name}”. Please pair it again.',
  'Kein Deck ausgewählt': 'No deck selected',
  '{name}: nicht gekoppelt': '{name}: not paired',
  'Verbunden mit {name}': 'Connected to {name}',
  'Verbinde mit {name} …': 'Connecting to {name} …',
  '{name} nicht erreichbar': '{name} not reachable',
  'Update {version} installieren': 'Install update {version}',
  'Nach Updates suchen': 'Check for updates',
  'RaspDeck öffnen': 'Open RaspDeck',
  'Deck wechseln …': 'Switch deck …',
  'Mit Windows starten': 'Start with Windows',
  'Beenden': 'Quit',
  'RaspDeck-Update bereit': 'RaspDeck update ready',
  'Version {version} wird beim Beenden installiert – oder klicke hier, um jetzt neu zu starten.': 'Version {version} will be installed when you quit – or click here to restart now.',
  'RaspDeck-Update': 'RaspDeck update',
  'Die Suche nach Updates ist fehlgeschlagen.': 'Checking for updates failed.',
  'RaspDeck ist aktuell': 'RaspDeck is up to date',
  'Du verwendest die neueste Version ({version}).': 'You are using the latest version ({version}).',
  'Programm oder Datei auswählen': 'Choose a program or file',
  'Programme & Verknüpfungen': 'Programs & shortcuts',
  'Alle Dateien': 'All files',
  'Deck nicht erreichbar. Läuft der Pi und ist er im selben Netzwerk?': 'Deck not reachable. Is the Pi running and on the same network?',

  // second screen
  'Die Einrichtung läuft schon': 'The setup is already running',
  'Bildschirm-Treiber installieren?': 'Install the screen driver?',
  'Bildschirm-Treiber entfernen?': 'Remove the screen driver?',
  'RaspDeck richtet den kostenlosen „Virtual Display Driver“ ein. Windows fragt gleich nach Administrator-Rechten und danach, ob du der Software von „SignPath Foundation“ vertraust. Der Bildschirm kann dabei kurz flackern.': 'RaspDeck sets up the free “Virtual Display Driver”. Windows will ask for administrator rights and then whether you trust software from “SignPath Foundation”. The screen may flicker briefly.',
  'Danach gibt es den zweiten Bildschirm nicht mehr. Windows fragt gleich nach Administrator-Rechten.': 'The second screen will no longer be available. Windows will ask for administrator rights.',
  'Installieren': 'Install',
  'Entfernen': 'Remove',
  'Abbrechen': 'Cancel',
  'Den Bildschirm-Treiber gibt es nur für Windows': 'The screen driver is only available for Windows',
  'Der Bildschirm-Treiber ist nur für Windows auf x64 dabei': 'The screen driver is only included for Windows on x64',
  'Abgebrochen: Windows braucht dafür deine Zustimmung als Administrator': 'Cancelled: Windows needs your approval as administrator',
  'Die Einrichtung wurde nicht abgeschlossen': 'The setup was not completed',
  'Unbekannter Fehler': 'Unknown error',
  'Windows hat den Bildschirm noch nicht entfernt. Bitte den PC neu starten.': 'Windows has not removed the screen yet. Please restart the PC.',
  'Der zweite Bildschirm wurde am PC getrennt': 'The second screen was disconnected on the PC',
  'Der zweite Bildschirm wird auf diesem System nicht unterstützt': 'The second screen is not supported on this system',
  'Der Bildschirm-Treiber fehlt noch. Du installierst ihn am PC in der RaspDeck-App unter Gerät': 'The screen driver is missing. Install it in the RaspDeck app on the PC under Device',
  'Windows meldet den zweiten Bildschirm nicht': 'Windows does not report the second screen',
  'Der zweite Bildschirm lässt sich nicht aufnehmen': 'The second screen cannot be captured',
  'Die Übertragung wurde unerwartet beendet': 'The transmission ended unexpectedly',

  // PC actions
  'PowerShell-Helfer startet nicht': 'The PowerShell helper does not start',
  'Befehl fehlgeschlagen': 'Command failed',
  'Helfer beendet {error}': 'Helper stopped {error}',
  'PowerShell-Helfer beendet {error}': 'PowerShell helper stopped {error}',
  'Zeitüberschreitung beim Windows-Helfer': 'The Windows helper timed out',
  '{cmd} ist nicht installiert': '{cmd} is not installed',
  '{cmd} beendet mit {code}': '{cmd} exited with {code}',
  'Keine Tastenkombination festgelegt': 'No keyboard shortcut set',
  'Unbekannte Taste: {key}': 'Unknown key: {key}',
  'Tastenkürzel werden auf diesem System nicht unterstützt': 'Keyboard shortcuts are not supported on this system',
  'Texteingabe wird auf diesem System nicht unterstützt': 'Typing text is not supported on this system',
  'Unbekannte Medienfunktion: {what}': 'Unknown media function: {what}',
  'Mediensteuerung wird auf diesem System nicht unterstützt': 'Media control is not supported on this system',
  'Kein Programm angegeben': 'No program given',
  'Nicht gefunden: {path}': 'Not found: {path}',
  'Keine Adresse angegeben': 'No address given',
  'Diese Adresse wird aus Sicherheitsgründen nicht geöffnet': 'This address is not opened for security reasons',
  'Kein Befehl angegeben': 'No command given',
  'Lautstärke wird auf diesem System nicht unterstützt': 'Volume is not supported on this system',
  'Stummschalten wird auf diesem System nicht unterstützt': 'Muting is not supported on this system',
  'Die Lautstärke einzelner Programme gibt es nur unter Windows': 'The volume of single programs is only available on Windows',
  '{name} gibt gerade keinen Ton aus': '{name} is not playing any sound right now',
  'Die Tonausgabe lässt sich nur unter Windows wechseln': 'The audio output can only be switched on Windows',
  '„{name}“ ist nicht angeschlossen': '“{name}” is not connected',
  'Unbekannte PC-Aktion: {op}': 'Unknown PC action: {op}',

  // OBS
  'OBS wurde auf diesem PC nicht gefunden': 'OBS was not found on this PC',
  'In OBS ist der WebSocket-Server ausgeschaltet (Werkzeuge → WebSocket-Servereinstellungen)': 'The WebSocket server is turned off in OBS (Tools → WebSocket Server Settings)',
  'OBS ist nicht geöffnet': 'OBS is not open',
  'OBS lehnt das Passwort ab – bitte OBS neu starten': 'OBS rejects the password – please restart OBS',
  'OBS-Fehler {code}': 'OBS error {code}',
  'OBS antwortet nicht': 'OBS does not respond',
  'Es läuft gerade keine Aufnahme': 'Nothing is being recorded right now',
  'Unbekannte OBS-Aktion: {op}': 'Unknown OBS action: {op}',
  'In OBS gibt es keine {n}. Szene': 'OBS has no scene number {n}',
  'Keine Szene gewählt': 'No scene selected',
  'Die Szene „{name}“ gibt es in OBS nicht': 'The scene “{name}” does not exist in OBS',

  // errors of winhelper.ps1 and displaysetup.ps1, translated by tError()
  'SendInput blockiert (Fehler {n}) - läuft das Zielprogramm als Administrator?': 'SendInput blocked (error {n}) - is the target program running as administrator?',
  'Der Bildschirm-Treiber ist nicht installiert': 'The screen driver is not installed',
  'Keine passende Auflösung gefunden': 'No suitable resolution found',
  'Windows konnte den Bildschirm nicht einschalten ({n})': 'Windows could not turn on the screen ({n})',
  'Windows hat den Bildschirm nicht eingeschaltet': 'Windows did not turn on the screen',
  'Der zweite Bildschirm ist nicht aktiv': 'The second screen is not active',
  'Windows konnte die Tonausgabe nicht umschalten ({n})': 'Windows could not switch the audio output ({n})',
  'Kein Mikrofon gefunden': 'No microphone found',
  'Kein Audiogerät gefunden': 'No audio device found',
  'Der Treiber wurde nicht von RaspDeck installiert.': 'The driver was not installed by RaspDeck.',

  // start page
  'Deck nicht erreichbar': 'Deck not reachable',
  'Die Verbindung zu deinem RaspDeck ist fehlgeschlagen.': 'The connection to your RaspDeck failed.',
  'Erneut versuchen': 'Try again',
  'Deck verbinden': 'Connect a deck',
  'RaspDeck sucht automatisch nach Decks in deinem Netzwerk.': 'RaspDeck looks for decks on your network automatically.',
  'Erneut suchen': 'Search again',
  'Kein Deck gefunden. Ist der Pi eingeschaltet und im selben Netzwerk? Du kannst die Adresse auch direkt eingeben.': 'No deck found. Is the Pi switched on and on the same network? You can also enter the address directly.',
  'Adresse manuell eingeben': 'Enter address manually',
  'z. B. raspdeck.local oder 192.168.1.50:8080': 'e.g. raspdeck.local or 192.168.1.50:8080',
  'Verbinden': 'Connect',
  'Bekannte Decks': 'Known decks',
  'RaspDeck ist kostenlos und ohne Werbung. Mit einer Spende unterstützt du die Weiterentwicklung.': 'RaspDeck is free and has no ads. A donation supports its development.',
  'Unterstützen': 'Support',
  'Gekoppelt': 'Paired',
  'Neu': 'New',
  'Deck vergessen': 'Forget deck',
  'Verbindung fehlgeschlagen': 'Connection failed',
  'Suche …': 'Searching …',
  'Entwicklungsversion': 'Development version',
  'Suche nach Updates …': 'Checking for updates …',
  'Aktuell': 'Up to date',
  'Update {version} wird geladen …': 'Downloading update {version} …',
  'Update {version} wird geladen ({p} %) …': 'Downloading update {version} ({p} %) …',
  'Update {version} bereit – wird beim Beenden installiert': 'Update {version} ready – will be installed when you quit',
  'Update-Suche fehlgeschlagen': 'Update check failed',
  '„{name}“ unter {address} antwortet nicht. RaspDeck sucht es im Netzwerk …': '“{name}” at {address} does not respond. RaspDeck is looking for it on the network …',
};

let lang = 'de';
const setLang = (l) => { lang = l === 'de' ? 'de' : 'en'; };
const getLang = () => lang;

/** t('Update {version} installieren', { version: '1.2.3' }) */
function t(text, vars = {}) {
  const s = (lang === 'en' && EN[text]) || text;
  return s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

/** Translates a finished error text of the PowerShell helpers, numbers in brackets included. */
function tError(text) {
  const n = /\((?:Fehler )?(-?\d+)\)/.exec(text)?.[1];
  return n === undefined ? t(text) : t(text.replace(n, '{n}'), { n });
}

module.exports = { t, tError, setLang, getLang, EN };
