# Door lock for a second gate (ESP8266)

A screenless card lock for the women-side gate (or any extra door). A member taps
an RFID card and the relay releases the strike. It speaks the same protocol as
the Front Desk reader (`../rfid-check-in`, ESP32), so the backend treats it as
one more reader: same allow/deny rules, same attendance, staff cards clock
in/out, and visits show as "Device · <name>".

Logic is ported from rfid-check-in **fw 1.4.2**:

- **Cache-first:** a card the cached list says is allowed opens the door at once,
  with no server wait, if the list was synced within the last 3 org days and the
  clock is valid. The tap is queued and uploaded in the background.
- **Anything else** (unknown, expired, dues, frozen, stale list) asks
  `rfid-check`. If the server can't be reached, the cached list decides.
- **Sync:** the list comes from `rfid-sync` every 3 minutes (100 cards a page).
  A failed sync backs off 1-2-4-8-10 min. No background request runs within 15 s
  of a tap or while the door is open.
- **401/403** (key unknown, reader disabled) throws the cached list away.
- **RC522 health check** every 10 s, a re-init every 5 min while idle, full gain.
- **Daily reboot** at 04:00 when idle. **OTA** on port 8266. **Web page** with the
  status and a few switches.

There is no OLED, keypad or door QR (the QR needs a screen). The relay click is the
member's answer. A buzzer is optional (see Pins).

## Hardware

- NodeMCU 1.0 (ESP-12E, ESP8266, 4 MB flash, CP2102)
- RFID-RC522 (13.56 MHz)
- 1-channel 5 V relay board (JQC3F-05VDC-C, `IN` active-HIGH)
- Tiny RTC (DS1307 + AT24C32). Optional: without it the reader runs on NTP time,
  but after a reboot with WiFi down it has no clock until NTP answers. Cache-first
  then stays off, and offline taps judge against the last sync day.
- Optional exit button (momentary, normally open) and active buzzer
- 5 V ≥ 2 A supply into Vin or USB

## Wiring

| Module pin | NodeMCU | GPIO | Notes |
|---|---|---|---|
| RC522 SDA (SS) | D8 | 15 | |
| RC522 SCK | D5 | 14 | hardware SPI |
| RC522 MOSI | D7 | 13 | hardware SPI |
| RC522 MISO | D6 | 12 | hardware SPI |
| RC522 RST | D3 | 0 | |
| RC522 IRQ | – | – | not connected |
| RC522 3.3V / GND | 3V3 / GND | | **3.3 V only. 5 V damages the RC522.** |
| Relay IN | D1 | 5 | |
| Relay VCC / GND | Vin (5 V) / GND | | the coil is 5 V |
| Tiny RTC SDA | D2 | 4 | |
| Tiny RTC SCL | D4 | 2 | |
| Tiny RTC VCC / GND | Vin (5 V) / GND | | the DS1307 does not run on 3.3 V |
| Exit button | D0 ↔ **3V3** | 16 | not to GND: GPIO16 has a pull-down, not a pull-up |

**Why the relay is on D1:** GPIO4 and GPIO5 are the only ESP8266 pins that stay
LOW while the chip boots. On any other pin an active-HIGH relay would click the
door open at every power-up, reset or firmware update.

**Lock:** wire the strike through the relay's **COM + NO** contacts, on the strike's
own supply (same as the Front Desk). Fail-safe or fail-secure is a hardware choice.

**Tiny RTC battery:** the board charges its cell (it expects a rechargeable
**LIR2032**). With a plain CR2032, remove the charging diode first, or the cell can
swell.

**Buzzer:** no spare boot-safe pin is left. If you want one, use GPIO3 (RX): set
`BUZZER_PIN 3`. USB serial commands then stop working, but logs still print.

**The SIM800L in the kit is not used here.** It is for the SMS gateway (see `TASKS.md`).

## Software setup

1. Arduino IDE → Preferences → Additional Boards Manager URLs:
   `https://arduino.esp8266.com/stable/package_esp8266com_index.json`, then
   Boards Manager → **esp8266 by ESP8266 Community 3.1.2**.
2. Board **NodeMCU 1.0 (ESP-12E Module)**, CPU Frequency **160 MHz** (TLS is faster),
   Flash Size **4MB (FS:2MB OTA:~1019KB)**.
3. Libraries (same as the ESP32 reader): MFRC522 1.4.x, RTClib 2.1.x (+ Adafruit
   BusIO), ArduinoJson **6.21.x**.

arduino-cli:

```sh
arduino-cli compile --fqbn "esp8266:esp8266:nodemcuv2:xtal=160,eesz=4M2M" --output-dir build door-lock-8266
arduino-cli upload  --fqbn "esp8266:esp8266:nodemcuv2:xtal=160,eesz=4M2M" -p /dev/cu.usbserial-0001 --input-dir build door-lock-8266
```

## Register, configure, flash

1. Console → **Settings → Devices → Register a reader**. Pick the same branch and
   name it `Women Gate`. Copy the `lgd_…` key: it is shown **once**.
2. Copy `config.h.example` to `config.h` and fill in the WiFi details, `DEVICE_KEY`
   and a long `WEB_PASSWORD`. `config.h` is git-ignored. Never commit it.
3. Flash over USB and open the Serial Monitor at 115200. A good boot looks like this:

   ```
   [i2c] DS1307 0x68 found
   [rc522] version 0x92
   [wifi] connected, IP 192.168.100.x, RSSI -6x dBm
   [sync] done: 65 cards in 1 page(s), org day 2026xxxx
   [ntp] synced ... , RTC set
   ```

   `version 0x92`/`0x91`/`0x88` is a real RC522, `0xFF`/`0x00` means a wiring problem.
   `[sync] aborted: HTTP 401` means the key is wrong or missing.

Serial commands: `i` status, `s` sync now, `r` relay test (opens the door once),
`o` offline test on/off.

## Web page and OTA

`http://<IP>/` or `http://women-gate.local/` (user `admin`, password `WEB_PASSWORD`),
`/status.json` for scripts. It shows the clock, RTC, WiFi, cards cached, last good
sync, cache-first on/off, queued taps, RC522 state, free memory and the last 10 taps.
It also has relay on/off, open time, exit time, offline test, sync now and reboot.
The page cannot open the door. 5 wrong passwords lock it for 60 s, and each change
needs a one-use token. Plain HTTP on the LAN: use a password used nowhere else.

WiFi update (OTA), port **8266**, password = `WEB_PASSWORD`:

```sh
python3 -I ~/Library/Arduino15/packages/esp8266/hardware/esp8266/3.1.2/tools/espota.py \
  -i <IP> -p 8266 -a <WEB_PASSWORD> -f build/door-lock-8266.ino.bin
```

A failed update keeps the old firmware. The card list, queue and settings live in
LittleFS and survive updates.

## Security

These are the same trade-offs as the ESP32 reader (`../rfid-check-in/README.md`
"Security"): TLS without certificate pinning (`setInsecure`), and the device key and
card list are on the flash of a board anyone can unplug. Mount the board on the
**inside** of the door, with only the RC522 outside. Someone who reaches the relay
wires can open the door without a card.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Door clicks open at power-up | Relay not on D1/D2, or a low-level-trigger board: set `RELAY_ACTIVE_HIGH 0` |
| `rc522 not answering` every 10 s | SPI wiring, or RC522 on 5 V (damaged) |
| `DS1307 not found` | RTC on 3.3 V (needs 5 V), or SDA/SCL swapped |
| Taps take 3-5 s | Cache-first is off: no clock or no sync for 3 days. Check the web page |
| Board reboots when the relay clicks | Supply too weak: use a 2 A adapter and a 470 µF capacitor across 5 V |
| Can't flash over USB with the RTC fitted | Unplug the RTC's SCL (D4/GPIO2) while flashing |
