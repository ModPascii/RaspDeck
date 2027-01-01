<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/raspdeck-logo-dark.svg">
    <img src="assets/logo/raspdeck-logo-light.svg" alt="RaspDeck" width="420">
  </picture>
</p>

<p align="center">
  <b>Your own stream deck, built with a Raspberry Pi and a touch display.</b><br>
  Design buttons on your PC, press them on the Pi: smart home, media, programs, keyboard shortcuts.
</p>

<p align="center"><b>English</b> · <a href="README.de.md">Deutsch</a></p>

<p align="center">
  <a href="../../releases/latest"><img alt="Release" src="https://img.shields.io/github/v/release/ModPascii/RaspDeck?label=Version&color=ff3d7f"></a>
  <a href="../../actions/workflows/ci.yml"><img alt="CI" src="https://github.com/ModPascii/RaspDeck/actions/workflows/ci.yml/badge.svg"></a>
  <img alt="License" src="https://img.shields.io/badge/License-MIT-blue">
  <a href="https://github.com/sponsors/ModPascii"><img alt="Sponsor" src="https://img.shields.io/badge/Sponsor-%E2%99%A5-ff3d7f?logo=githubsponsors&logoColor=white"></a>
</p>

<p align="center">
  <img src="docs/screenshots/en/deck-smarthome.png" alt="RaspDeck on the 7-inch display" width="640">
</p>

## What is RaspDeck?

RaspDeck turns a Raspberry Pi with a touch display into a control panel you can lay out freely.

- **On the Pi** run the server and the touch interface (full screen, starts automatically).
- **On the PC** you set everything up with the **RaspDeck app for Windows**. Changes appear on the display right away. The app also runs the PC actions (keyboard shortcuts, programs, media keys) and reports volume, playback and system load to the deck.
- **Updates** come from GitHub releases, for the Pi as well as for the Windows app.

The interface is available in English and German.

## Features

| | |
|---|---|
| 🎛️ **Your own buttons** | Labels, more than 7,000 icons, emojis, your own images, colors per button, folders/pages, a separate action for a long press |
| 🔲 **Flexible grid** | 1–12 columns × 1–8 rows, buttons that span several cells, drag & drop, as many pages and profiles as you like |
| 🎨 **Themes** | 8 built-in themes (Midnight, Raspberry, OLED, Paper, Neon, Terminal, Sunset, Ocean) and an editor for your own: gradient or image background, button style, font, corner radius, press effect |
| 💡 **Philips Hue** | The bridge is found automatically. Switch or dim rooms, zones, lights and scenes, set color and color temperature. The state is live (event stream) |
| 🏠 **Home Assistant** | Switch any entity, call services, show sensor values in large type, live state through the WebSocket API |
| 🖥️ **PC actions** | Keyboard shortcuts, typing text, media keys, volume and microphone mute, switching the audio output (e.g. headphones and speakers), opening programs or files, websites, commands |
| 📺 **Second screen** | The deck becomes a real second Windows monitor, full screen or as a field in the grid with buttons next to it. Great for a YouTube video on the side. Tap to click, scroll with two fingers |
| 🎬 **OBS Studio** | Switch scenes, start or pause recording and streaming. The button of the active scene lights up, running recordings and streams are red and show the elapsed time |
| 🎚️ **Sliders** | Sliders for Hue brightness, Home Assistant (dimmers, blinds, volume, thermostats), PC volume, single programs (e.g. game, Discord, Spotify), microphone and display brightness. A tap without dragging switches the light on or off, for example |
| 🔁 **Two states** | Toggle buttons with a second icon, a second label and their own “off” action, e.g. mic on/off or start/stop recording. The state comes live from the PC, Hue or Home Assistant |
| 📊 **Widgets** | Now playing with cover (Spotify, browser …), PC load (CPU/RAM/GPU), weather with forecast, timer and stopwatch, upcoming events from Google, Outlook or iCloud calendars, clock, date, sensor values |
| 🔀 **Automatic profiles** | The deck switches to the matching profile as soon as OBS, a game or Photoshop is in the foreground on the PC, and back again afterwards |
| 🧩 **Templates** | Take over ready-made profiles for OBS, Photoshop, games, meetings, music & video and the browser with one click. Share your own profiles with others as a file |
| 🌙 **Schedules** | The display dims by itself at night, and actions run at fixed times on the days you choose |
| 🔒 **Protection** | Critical buttons ask for confirmation or require a PIN |
| 🔗 **And more** | Webhooks/HTTP, multi-actions with delays, screensaver (clock/dim/off) |
| 🔄 **Updates** | One click in the editor (or automatic, if you like). If a new version does not start, the Pi goes back to the previous one by itself |

<p align="center">
  <img src="docs/screenshots/en/editor-buttons.png" alt="Editor" width="820">
</p>

| Home with now playing and volume slider | Media: sliders, microphone toggle, timer |
|---|---|
| ![Home](docs/screenshots/en/deck-start.png) | ![Media](docs/screenshots/en/deck-media.png) |

<details>
<summary><b>More pictures</b></summary>

| Setting up a slider in the editor |
|---|
| ![Editor: slider](docs/screenshots/en/editor-widgets.png) |

| Themes | Integrations |
|---|---|
| ![Themes](docs/screenshots/en/editor-themes.png) | ![Integrations](docs/screenshots/en/editor-integrations.png) |

| PC page on the deck | Windows app: connecting a deck |
|---|---|
| ![PC page](docs/screenshots/en/deck-pc.png) | ![Windows app](docs/screenshots/en/desktop-start.png) |

</details>

## What you need

- Raspberry Pi 4 or 5 (a Pi 3B+ should work too, but responds more slowly)
- The official 7" touch display (800 × 480). Other touch displays work as well, the grid adapts
- Raspberry Pi OS **Bookworm or newer**, with desktop or Lite
- A Windows PC (10/11) on the same network

## Installation

### 1. Raspberry Pi

Enter this over SSH (or in a terminal on the Pi):

```bash
curl -fsSL https://raw.githubusercontent.com/ModPascii/RaspDeck/main/pi/install.sh | sudo bash
```

The script:

- installs RaspDeck to `/opt/raspdeck` and sets up the `raspdeck` service,
- starts the touch interface in full screen automatically. With a desktop this uses autostart, on Pi OS Lite the lightweight kiosk compositor `cage`,
- turns off the system's screen blanking, because RaspDeck has its own screensaver,
- gives RaspDeck permission to control the display brightness.

Then run `sudo reboot` once. Options: `--port 8080`, `--user pi`, `--no-kiosk` (server only), `--version 1.2.3`, `--lang en` or `--lang de`.

On a new installation the language follows your Pi. You can change it at any time in the editor under **Device → Language**. The deck, the editor and the Windows app switch together.

### 2. Windows app

1. Download **`RaspDeck-Setup-x.y.z.exe`** from the [release page](../../releases/latest) and run it.
   > The installer is not signed, so Windows SmartScreen shows “Windows protected your PC”. Click **More info → Run anyway**.
2. The app finds your deck on the network automatically. You can also enter the address, e.g. `raspberrypi.local` or `192.168.1.50:8080`.
3. Click **Show code on the deck** and enter the 6-digit code from the display. Done.

The app starts with Windows in the background (icon in the notification area) so that PC buttons always work. You can turn this off in the tray menu.

> **Without the app:** The editor also runs in the browser at `http://<pi>:8080/editor/`, but without PC actions.

## Setup

### A ready-made layout in one step

If you don't want to start from scratch, let RaspDeck create a layout. Enter this on the Pi (over SSH):

```bash
curl -fsSL https://raw.githubusercontent.com/ModPascii/RaspDeck/main/tools/auto_layout.py | python3 -
```

This creates the profile **“Everyday”** with these pages:

- **Home:** clock, weather or temperature, good night, lights, now playing and a volume slider
- **Lights:** rooms, scenes, brightness slider and light color
- **Smart Home:** Home Assistant devices and sensors
- **PC:** Explorer, Task Manager, screenshot, PC load, arranging windows, virtual desktops
- **Media:** now playing with cover, a large volume slider, microphone and sound toggles, display brightness, timer, YouTube and Spotify

The script only uses devices that are really connected, so it is best to set up Philips Hue and Home Assistant first. Your existing profiles are kept, and a backup is saved. Use `--dry-run` to see the layout without changing anything.

### Vorlagen übernehmen und Profile teilen

- **Übernehmen:** Unter **Knöpfe → Vorlagen** ein fertiges Profil ansehen und übernehmen. Es kommt als neues Profil dazu. Auf Wunsch legt RaspDeck auf deiner Startseite gleich einen Knopf zum Wechseln an. Die OBS-Vorlage braucht die Verbindung unter **Integrationen → OBS**.
- **Teilen:** Unter **Knöpfe → Profil verwalten (⋯) → Teilen** speicherst du ein Profil als Datei, samt Bildern und eigenem Design. Lampen, Home-Assistant-Entitäten, Webhooks, Texte zum Eintippen und Pfade in deinem Benutzerordner bleiben bei dir. Programme, Webseiten und Befehle stehen lesbar in der Datei, RaspDeck zeigt sie dir vorher an.
- **Datei öffnen:** Unter **Vorlagen → Datei öffnen** siehst du zuerst eine Vorschau und alles, was die Knöpfe auf deinem PC starten, öffnen oder eintippen. Übernimm nur Profile aus Quellen, denen du vertraust.

<p align="center">
  <img src="docs/screenshots/editor-vorlagen.png" alt="Vorlagen im Editor" width="820">
</p>

### Using templates and sharing profiles

- **Use a template:** look at a ready-made profile under **Buttons → Templates** and take it over. It is added as a new profile. If you like, RaspDeck also puts a button for switching to it on your home page. The OBS template needs the connection under **Integrations → OBS**.
- **Share:** under **Buttons → Manage profile (⋯) → Share** you save a profile as a file, including images and your own theme. Lights, Home Assistant entities, webhooks, texts to type and paths in your user folder stay with you. Programs, websites and commands can be read in the file, and RaspDeck shows them to you first.
- **Open a file:** under **Templates → Open file** you first see a preview and everything the buttons start, open or type on your PC. Only take over profiles from sources you trust.

<p align="center">
  <img src="docs/screenshots/en/editor-templates.png" alt="Templates in the editor" width="820">
</p>

### Philips Hue

Open **Integrations → Philips Hue → Find bridge** and click **Pair** next to your bridge. Then press the round **link button** on the bridge within 45 seconds. After that you can choose rooms, zones, lights or scenes in every button under *Action → Philips Hue*.

### Home Assistant

1. Create a token in Home Assistant: *Profile → Security → Long-lived access tokens → Create token*.
2. Enter the address (e.g. `http://homeassistant.local:8123`) and the token under **Integrations → Home Assistant**, click **Test** and then **Save & connect**.
3. Buttons can toggle entities or call any service, e.g. `script.turn_on` or `climate.set_temperature`. A **Sensor value** button shows temperatures and similar values in large type.

### Buttons

- **Click an empty cell** to create a button. **Drag** to move or swap buttons, drag the **corner** to resize.
- **Double-click** in the editor triggers the button on the deck (for testing).
- `Ctrl+Z` undoes, `Ctrl+C`/`Ctrl+V` copy buttons, `Ctrl+D` duplicates, `Del` deletes, the arrow keys move.
- You can drag images straight onto a button.
- Under **Content** a button becomes a slider or widget (now playing, PC load, weather, timer, events …).
- **Two states** turns a button into a toggle, e.g. “Mic on”/“Mic off” with a red background.
- **Confirmation** protects buttons like “Shut down PC” with a question or a PIN (set the PIN under **Device**).

### Volume per program and audio output

- **Slider for a program:** choose the content **Slider → PC audio → Program** and click the program. Programs that are using sound right now are suggested. With **The one in front** the slider always controls the program in front on the PC, so it works for every game. A tap mutes the program.
- **Switching the audio output:** choose the action **PC → Switch audio output** and click the devices. With two or more devices, each press moves on to the next one and the button shows the device in use. With a single device, the button lights up while it is in use.

If a program has its own fixed output device in its settings (e.g. Discord), it stays on that device.

### Weather and calendar

- **Weather:** search for your location under **Integrations → Weather**. The data comes from [Open-Meteo](https://open-meteo.com), free and without an account.
- **Calendar:** enter the iCal address under **Integrations → Calendar**. Google calls it “Secret address in iCal format”, Outlook “Publish a calendar → ICS”, iCloud “Public Calendar”. You can add several calendars, each with its own color.

### OBS Studio

1. In OBS (version 28 or newer), tick **Tools → WebSocket Server Settings → Enable WebSocket server** once and confirm with OK.
2. That's it. The Windows app reads the port and password from the OBS settings itself and connects as soon as OBS is running. You can see the status under **Integrations → OBS Studio**.
3. Choose the action **OBS Studio** for a button: scene, recording, pause or stream. Scenes can be addressed by name or by their position in the list.

If the status bar is turned on under **Device**, it shows **REC** and **LIVE** on every page. OBS has to run on the same PC as the RaspDeck app. The portable version of OBS is not detected.

### Schedules

Under **Schedules** in the editor:

- **Darker at night:** set the start, end and brightness. If you change the brightness on the deck at night, that only lasts until the morning.
- **Actions at fixed times:** choose the time, weekdays and action, or copy the action from an existing button.

The clock of the Raspberry Pi applies. If the Pi is off at the set time, the action is not made up for. PC actions need a PC that is switched on with the RaspDeck app running.

### The deck as a second screen

1. In the Windows app, click **Install screen driver** once under **Device → Second screen**. Windows asks for administrator rights and whether you trust software from “SignPath Foundation”. RaspDeck includes the open-source [Virtual Display Driver](https://github.com/VirtualDrivers/Virtual-Display-Driver) for this (MIT license).
2. Then there are two ways, which you can also combine:
   - **Field in the grid:** choose **PC screen** as the content of a button and make the field as large as you like. Your buttons stay next to it. The screen takes on the matching shape.
   - **Full screen:** create a button with the action **PC → Second screen**.
3. Start it and move a window to the right onto the new screen on your PC. `Win + Shift + →` sends the active window straight over.

A tap on the deck works like a mouse click, dragging like dragging with the mouse, and two fingers scroll. The small tab on the left edge switches between field and full screen or ends the display. The screen only exists in Windows while the deck is showing it. Afterwards, open windows move back to the main screen.

The sound stays on the PC. The delay is too long for games, and copy-protected videos (e.g. Netflix) stay black. Picture and input go straight from the PC to the deck and never leave your home network.

### Switching profiles automatically

Under **Buttons → Manage profile (⋯)** you enter the programs for which a profile should appear, e.g. `obs64` or `spotify`. The programs used last on the PC are listed there as suggestions to click. When you leave the program, the deck returns to the previous page. You can turn this off under **Device → Deck**.

## Security

- Every device (Windows app or browser) has to be paired once with a code that only appears on the display. You manage paired devices under **Device → Paired devices** and can remove them there.
- **PC actions** such as “Run command” or “Open program” run with your user rights. So only pair devices you trust, and use the deck only on your home network, not openly on the internet.
- Hue keys, the Home Assistant token, calendar addresses and the PIN (only as a hash) stay on the Pi and are never sent to the editor.
- The [privacy policy](PRIVACY.md) explains what RaspDeck transmits and what it doesn't.

## Updates

- **Pi:** under **Device → Updates** in the editor, with the option *Install updates automatically*. RaspDeck verifies the checksum before switching. If the new version fails to start three times, the previous one is restored automatically.
- **Windows app:** it updates itself and installs new versions when you quit. You can also check right away from the tray menu.

## Troubleshooting

| Problem | Solution |
|---|---|
| The app does not find the deck | Enter the address manually (`hostname -I` on the Pi shows the IP). PC and Pi must be on the same network, guest Wi-Fi often blocks this |
| The display stays black | Check `journalctl -u raspdeck -f`. With a desktop: is automatic login enabled? (`sudo raspi-config` → System → Boot/Auto Login) |
| The brightness cannot be changed | Restart once so that the udev rule takes effect |
| Keyboard shortcuts don't work in a program | Programs running as administrator don't accept input from normal programs. Run RaspDeck as administrator as well |
| Second screen: “No picture from the PC” | PC and Pi must be on the same network. If the Windows firewall asks, allow RaspDeck on private networks |
| Removing the screen driver | In the Windows app under **Device → Second screen → Remove driver**, preferably before uninstalling the app |
| Uninstalling | `sudo /opt/raspdeck/bin/raspdeck-uninstall` (add `--purge` to delete the settings too) |

## Development

```bash
# Server (Python ≥ 3.11)
cd server
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
python -m raspdeck --port 8080 --no-network     # Deck: http://localhost:8080/deck/ · Editor: /editor/
python -m pytest -q
node --test ../tools/test/profilefile.test.mjs      # Profile files (templates, sharing)
node --test ../tools/test/profilefile.test.mjs      # Profildateien (Vorlagen, Teilen)

# Simulate a Hue bridge and Home Assistant
python tests/mocks.py --hue-port 8091 --ha-port 8092 --lang en

# Windows app
cd desktop && npm install && npm start
```

The web interfaces (`web/`) use Preact + htm without a build step. Save and reload is enough.

Texts are written in German in the code, wrapped in `t('…')`. The English version goes into `web/shared/js/en.js` (interface), `server/raspdeck/i18n.py` (server) or `desktop/src/i18n.js` (Windows app). `tests/test_i18n.py` reports missing translations. Issues and pull requests in English or German are both welcome.

```
server/      Python server (aiohttp): REST, WebSocket, Hue, Home Assistant, updater
web/deck/    Touch interface for the Pi (800 × 480)
web/editor/  Editor (runs in the Windows app and in the browser)
desktop/     Windows app (Electron): editor window, PC actions, tray, auto-update
pi/          Installation, launcher with rollback, kiosk start
tools/       Logo, packaging, version number
```

### Publishing a new version

```bash
python tools/bump_version.py 0.2.0
git commit -am "Version 0.2.0" && git tag v0.2.0 && git push --follow-tags
```

The *Release* workflow runs the tests, builds the Pi package and the Windows installer and publishes both as a GitHub release. Decks and apps then find the update by themselves. Versions with a hyphen (`0.2.0-beta.1`) are published as pre-releases.

## Support

RaspDeck is free, open source and has no ads. If you like it and want to support its development, I'd be happy about a donation through [GitHub Sponsors](https://github.com/sponsors/ModPascii). Bug reports and ideas as an [issue](../../issues) help just as much.

## License

[MIT](LICENSE) © 2026 ModPascii. Includes [Material Design Icons](https://pictogrammers.com/library/mdi/) (Apache 2.0), the font [Inter](https://rsms.me/inter/) (OFL 1.1), [Preact](https://preactjs.com) (MIT), [htm](https://github.com/developit/htm) (Apache 2.0) and the [Virtual Display Driver](https://github.com/VirtualDrivers/Virtual-Display-Driver) (MIT).
