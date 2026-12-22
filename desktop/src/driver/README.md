# Virtual Display Driver

Diese Dateien stammen unverändert aus dem offiziellen Paket
[Virtual Display Driver 26.12.2](https://github.com/VirtualDrivers/Virtual-Display-Driver/releases/tag/26.12.2)
(`VirtualDisplayDriver-x64.Driver.Only.zip`,
SHA-256 `cbd79708437d8b431343f602e48cc80806f6d0238930adaa5e0f5ca26c2f18ce`), signiert von der SignPath Foundation.
Lizenz: MIT, siehe `LICENSE.txt`.

- `MttVDD.inf`, `MttVDD.cat`, `MttVDD.dll`: der Treiber
- `vdd_settings.xml`: von RaspDeck angepasst (ein Bildschirm, 60 Hz, passende Auflösungen)

RaspDeck installiert ihn nur, wenn du im Editor auf „Bildschirm-Treiber installieren“ klickst
(`../displaysetup.ps1`). Dort lässt er sich auch wieder entfernen.
