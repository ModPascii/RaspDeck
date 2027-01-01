# Privacy – RaspDeck

*As of December 2026 · [Deutsche Fassung](PRIVACY.de.md)*

RaspDeck has two parts: a server with a touch interface on your own Raspberry Pi and the “RaspDeck” desktop
app for Windows. Neither of them **collects any data for the developer**. There are no usage statistics, no
ads, no trackers and no user account.

## What the desktop app does

- It only connects to **your own RaspDeck device on your local network**. It finds the device through
  mDNS/Bonjour or the address you enter.
- So that the deck can show the state of your PC, the app sends the following to your own deck and nowhere else:
  - volume and mute state of the speakers and microphone
  - names and volume of the programs that are using sound, and the names of the connected audio outputs
  - title, artist and cover of what is currently playing
  - CPU, memory and graphics card load
  - name and title of the program in the foreground, for switching profiles automatically
  - if the OBS WebSocket server is enabled: names of the OBS scenes and whether a recording or stream is running.
    The app reads the password for this from the OBS settings. It stays on the PC
- If you use the second screen, the app sends its picture, encrypted, straight to your deck for as long as it is
  shown there. Only this additional screen is transmitted, not your main screen. Nothing is recorded.
- It runs actions that you created in the editor yourself, such as keyboard shortcuts, programs or commands.
- It asks GitHub (github.com) for updates.

## What the Raspberry Pi does

The Pi stores your settings only locally on its memory card. It only opens connections that you have set up:

- to your Philips Hue bridge and your Home Assistant on the local network
- to GitHub, to check for updates
- to Open-Meteo (open-meteo.com) with the coordinates of the chosen weather location, if you use the
  weather widget
- to the calendar addresses (iCal) that you entered yourself

These services have their own privacy policies. Credentials such as the Home Assistant token, calendar
addresses and the PIN stay on the Pi. The PIN is stored there only as a hash. None of this is sent to the
desktop app or to third parties.

## Contact

Questions are welcome as an issue at <https://github.com/ModPascii/RaspDeck/issues>.
