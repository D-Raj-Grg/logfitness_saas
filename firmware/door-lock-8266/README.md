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
- **SMS gateway (fw 8266-1.1.0):** a SIM800L on the same board sends the gym's SMS
  from its own SIM first; the paid gateway is the fallback. See "SIM800L SMS
  gateway" below and the contract in `docs/sms-modem.md`.
- **Phone line (fw 8266-1.2.0):** inbound SMS, delivery reports and incoming calls
  are relayed to the console. Calls are forwarded by the network on no-answer, and the
  forwarding is set from the console. See "Phone" below.
- **LAN address report (fw 8266-1.3.1):** every `rfid-sync` request carries the board's
  current LAN IPv4 address in the `x-device-ip` header.

There is no OLED, keypad or door QR (the QR needs a screen). The relay click is the
member's answer. A buzzer is optional (see Pins).

## Hardware

- NodeMCU 1.0 (ESP-12E, ESP8266, 4 MB flash, CP2102)
- RFID-RC522 (13.56 MHz)
- 1-channel 5 V relay board (JQC3F-05VDC-C, `IN` active-HIGH)
- SIM800L module (optional, `SIM_ENABLED 1`) with a **2G** SIM, its own **4.0 V
  ≥ 2 A buck converter** and a **1000 µF** low-ESR capacitor at the module
- Two resistors, 1 kΩ and 2 kΩ, for the SIM RXD divider
- Optional exit button (momentary, normally open). A buzzer only without the SIM.
- 5 V ≥ 2 A supply into Vin or USB (the SIM's buck runs from the same 5 V; use 3 A
  if both share one adapter)

The DS1307 Tiny RTC is no longer used: its pins are the SIM UART now. The clock is
NTP; until NTP has answered once after a boot, the GSM network time (`AT+CLTS`,
`AT+CCLK?`), else the `server_time` of the SMS heartbeat. With WiFi down and no SIM
time there is no clock: cache-first stays off and offline taps judge against the
last sync day (same as 1.0.0 without an RTC).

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
| SIM800L TXD | D4 | 2 | ESP RX (SoftwareSerial). 2.8 V logic, read fine by the ESP |
| SIM800L RXD | D2 via divider | 4 | ESP TX → **1 kΩ** → SIM RXD, and SIM RXD → **2 kΩ** → GND (3.3 V → 2.2 V) |
| SIM800L RST | RX (GPIO3) | 3 | the USB serial port becomes log-only |
| SIM800L VCC / GND | buck **4.0 V** / GND | | **never 5 V, never the 3V3 pin.** 1000 µF across VCC-GND at the module. GND common with the NodeMCU |
| SIM800L antenna | – | – | fit it; mount it away from the RC522 |
| Exit button | D0 ↔ **3V3** | 16 | not to GND: GPIO16 has a pull-down, not a pull-up |

**Why the relay is on D1:** GPIO4 and GPIO5 are the only ESP8266 pins that stay
LOW while the chip boots. On any other pin an active-HIGH relay would click the
door open at every power-up, reset or firmware update.

**Relay trigger level:** `RELAY_ACTIVE_HIGH` in `config.h`. The women gate's board is
**low-level trigger** (its LED is lit while IN is LOW), so it is `0`. On a 5 V low-trigger
board, 3.3 V on IN does not release the relay, so from fw 8266-1.2.1 "off" lets go of the
pin (input, the board's pull-up releases it) and "on" pulls IN to GND. Symptom of the wrong
setting: relay LED always on, no click on a tap. Test: IN to GND clicks = low trigger.

**Lock:** wire the strike through the relay's **COM + NO** contacts, on the strike's
own supply (same as the Front Desk). Fail-safe or fail-secure is a hardware choice.

**SIM800L power:** it draws 2 A bursts when it transmits. Set the buck to **4.0 V**
with a meter *before* connecting the module (3.4-4.4 V is its range; 5 V kills it,
the NodeMCU's 3V3 regulator cannot feed it). Keep the leads short and thick, and put
the 1000 µF capacitor right at the module's VCC/GND. `UNDER-VOLTAGE` in the log or a
"modem restarted by itself" on the web page means the supply sags.

**Boot check (GPIO2):** D4/GPIO2 must be HIGH while the ESP8266 boots, and the SIM's
TXD now sits on it. With everything wired, power-cycle the board 3 times: it must boot
every time (`[boot] ... fw 8266-1.2.0` in the log). If it hangs with a blank log, the
SIM is pulling D4 low at power-up (usually: SIM unpowered while the ESP is powered).
Power both from the same switch, or add a 10 kΩ pull-up from D4 to 3V3.

**2G check:** SIM800L is 2G only. Put the SIM in a phone first, set it to 2G only and
check it gets service and can send an SMS (NTC 2G is broad; Ncell 2G is being
switched off in places). Disable the SIM's PIN in the phone: the firmware does not
enter PINs.

**Buzzer:** with the SIM fitted no boot-safe pin is left (GPIO3 is the SIM reset).
Without the SIM (`SIM_ENABLED 0`) you can use GPIO3: `BUZZER_PIN 3` (USB serial
commands then stop working, logs still print).

## Software setup

1. Arduino IDE → Preferences → Additional Boards Manager URLs:
   `https://arduino.esp8266.com/stable/package_esp8266com_index.json`, then
   Boards Manager → **esp8266 by ESP8266 Community 3.1.2**.
2. Board **NodeMCU 1.0 (ESP-12E Module)**, CPU Frequency **160 MHz** (TLS is faster),
   Flash Size **4MB (FS:2MB OTA:~1019KB)**.
3. Libraries: MFRC522 1.4.x, ArduinoJson **6.21.x**. SoftwareSerial (EspSoftwareSerial
   8.0.1) comes with the esp8266 core. RTClib is no longer needed.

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
   [boot] Lord of Gyms door lock fw 8266-1.2.0, label "Women Gate"
   [sim] SIM800L on RX GPIO2 / TX GPIO4 / RST GPIO3, 9600 baud
   [rc522] version 0x92
   [wifi] connected, IP 192.168.100.x, RSSI -6x dBm
   [sync] done: 65 cards in 1 page(s), org day 2026xxxx
   [ntp] synced ...
   [sim] modem answers, initialising
   [sim] ready: SIM READY, home, operator NTC, csq 18
   [sms] heartbeat -> HTTP 200 in 1400 ms, heap 3xxxx
   ```

   `version 0x92`/`0x91`/`0x88` is a real RC522, `0xFF`/`0x00` means a wiring problem.
   `[sync] aborted: HTTP 401` means the key is wrong or missing.

With the SIM fitted the USB port only prints logs (GPIO3 is the SIM reset), and a
`[status]` line comes every 5 min. With `SIM_ENABLED 0` the serial commands work:
`i` status, `s` sync now, `r` relay test (opens the door once), `o` offline test on/off.

## Web page and OTA

`http://<IP>/` (the women gate is `192.168.100.167`; reserve it in the router's DHCP so it
never moves). **No `women-gate.local` from fw 8266-1.2.2:** mDNS is off (`USE_MDNS 0`)
because its background packet parsing ran the heap out during TLS calls and rebooted the
board every few minutes. User `admin`, password `WEB_PASSWORD`,
`/status.json` for scripts (with a `sim` object). It shows the clock and its source,
WiFi, cards cached, last good sync, cache-first on/off, queued taps, RC522 state, free
memory and the last 10 taps. It also has relay on/off, open time, exit time, offline
test, sync now and reboot, and the **SIM card** section (below).
The page cannot open the door. 5 wrong passwords lock it for 60 s, and each change
needs a one-use token. Plain HTTP on the LAN: use a password used nowhere else.

WiFi update (OTA), port **8266**, password = `WEB_PASSWORD`:

```sh
python3 -I ~/Library/Arduino15/packages/esp8266/hardware/esp8266/3.1.2/tools/espota.py \
  -i <IP> -p 8266 -a <WEB_PASSWORD> -f build/door-lock-8266.ino.bin
```

A failed update keeps the old firmware. The card list, queue and settings live in
LittleFS and survive updates.

## SIM800L SMS gateway

The backend leaves an SMS for the SIM when this device's modem is online, under its
daily limit and the SMS is fresh; otherwise the paid gateway sends it (contract:
`docs/sms-modem.md`). Setup:

1. Console → **Settings → Devices** (owner only): turn on **SIM modem** for this reader.
   This **rotates the device key**: put the new `lgd_…` key in `config.h` and re-flash,
   or every request (door included) gets 401 until you do.
2. Console → **Settings → Notifications → SMS routing**: enable the SIM route, set the
   daily limit and the balance code (e.g. `*400#` on NTC). Within a minute the card
   shows the device online with operator and signal.

What the firmware does:

- **Door first.** The AT engine never blocks the loop. No SIM or gateway HTTPS runs
  while the door is open or within 15 s of a tap, and the card sync waits while an
  SMS or a balance reply is in flight (a TLS stall would overflow the SIM's
  software serial buffer). One TLS session at a time.
- **Every 60 s** a heartbeat (`fw`, signal, operator, SIM and registration state,
  paused, last error) goes to `sms-modem`; it also runs while paused or with the SIM
  down, so the console sees why. Commands from the console (Restart SIM, Restart
  device, Check balance, Test SMS) run next, each reported with its result.
- Then, if the SIM is ready, registered and not paused, it **claims up to 5** SMS and
  sends them one by one, ~4 s apart, PDU mode (GSM-7, or UCS2 for Nepali; up to 6
  parts). Each result is reported right after it is sent. A claimed SMS that could
  not start within 8 min (busy door, SIM trouble) is reported failed so the server
  re-routes it, rather than sent late twice.
- **Modem watchdog:** 3 AT timeouts in a row, or 5 min without registration, restarts
  the SIM (RST low 200 ms, re-init). A missing modem is retried after 5, 10, 20, then
  every 30 min so it stays quiet.
- 401/403/404 from `sms-modem` (key unknown, reader disabled, not a modem, function
  not deployed) pauses the gateway for 5 min. The door keeps working regardless.

The web page's **SIM card** section shows modem state, SIM, operator and registration,
signal (bars and dBm = -113 + 2 × csq), balance and when, sent today / limit, server
status, paused, last error, restarts and the last 10 SMS (number masked, parts,
ok/error). Buttons: **Restart SIM**, **Check balance**, **Pause / Resume SMS**
(saved; the paid gateway takes everything while paused). **Test SMS** sends from the
SIM at once; it is only logged on the page, not reported to the server.

### Phone: inbox, calls, forwarding, delivery reports (fw 8266-1.2.0)

The SIM is also the gym's phone line (contract: `docs/sms-modem.md`, "Phone"). The owner
and managers read and reply on the console **Phone** page.

- **Setup after every SIM (re)start:** `AT+CLIP=1` (caller id), `AT+CNMI=2,1,0,1,0`
  (new SMS → `+CMTI` index, delivery reports → `+CDS`), `AT+CPMS="SM","SM","SM"`,
  then `AT+CMGL=4` sweeps what is already stored. The sweep runs again every 10 min.
- **Inbound SMS:** each stored message is read with `AT+CMGR=<n>`. The raw PDU hex is
  saved to the inbox and only then deleted from the SIM (`AT+CMGD=<n>`). The device never
  decodes the text, because the server does. The PDU length is checked against the
  `+CMGR` header, so a read damaged on the UART stays on the SIM for the next sweep.
  Door sync and gateway HTTPS wait while a read is in flight.
- **Delivery reports:** while the heartbeat's `delivery_reports` is true (the default),
  every SMS sent asks for a report (TP-SRR). A `+CDS` report PDU goes to the inbox as
  `dlr`. `report` now carries every part's reference (`"12,13,14"`).
- **Calls:** a call is never answered, and there is no `ATH` any more, so the network
  can forward it on no-answer. `RING` / `+CLIP` start a call. It ends at `NO CARRIER`, or
  8 s after the last `RING`. It then goes to the inbox as `call` with the number
  (empty if withheld) and the ring count.
- **Call forwarding** from the console: `set_call_forward` → `AT+CCFC=2,3,"+977…",145,1,<s>`,
  `clear_call_forward` → `AT+CCFC=2,4`, `check_call_forward` → `AT+CCFC=2,2`. The result
  is `on +97798…/15` or `off`, or the modem's error. These commands need the SIM ready
  and registered, and allow 30 s for the network.
- **SMS centre (fw 8266-1.3.1)** from the console: `check_smsc` → `AT+CSCA?`, result is
  the number exactly as the SIM holds it (e.g. `+9779800009000`). `set_smsc`
  `{"number":"977…"}` → `AT+CSCA="+977…",145`, then `AT+CSCA?`; it is ok only if the same
  number reads back. The number must be 12 or 13 digits starting 977, else the SIM is not
  touched. The write is non-volatile, so it survives a modem restart. Both need the SIM
  ready (not registration). A wrong number stops all SMS.
- **Inbox** `/inbox.q` in LittleFS: one JSON item a line, at most 100 (the oldest is
  dropped). It survives reboots and updates. The gateway sends it after reports and
  before the heartbeat, `op:"inbound"`, up to 10 items or ~1.6 KB a request. An item is
  removed only after HTTP 200. If the server returns HTTP 400 three times in a row, the
  oldest item is dropped so that one bad record cannot block the rest.

The web page adds **Inbound waiting** (and "ringing" during a call), **Delivery reports**,
and a **Recent inbound** list of the last 10. Each row has the time, the number masked
(`98xxxxx123`, or `name` for an alphanumeric sender) and one of: `SMS (n chars hex)`,
`call, n rings`, or `report #ref delivered / pending / failed`. `/status.json` adds
`sim.inbound`, `sim.inbox_queued`, `sim.inbox_dropped`, `sim.call_active` and
`sim.delivery_reports`.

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
| Taps take 3-5 s | Cache-first is off: no clock or no sync for 3 days. Check the web page |
| Board reboots when the relay clicks | Supply too weak: use a 2 A adapter and a 470 µF capacitor across 5 V |
| Can't flash over USB, or no boot, with the SIM fitted | SIM TXD holds D4/GPIO2 low: power the SIM too, or unplug its TXD while flashing |
| `[sim] restart: modem not answering` | No power (check 4.0 V at the module), TXD/RXD swapped, divider wrong, or RST held low |
| Modem `restarting` again and again, `UNDER-VOLTAGE` | Supply sags in TX bursts: buck ≥ 2 A, 1000 µF at the module, short thick wires |
| SIM `NOT INSERTED` / `SIM PIN` | Reseat the SIM (contacts down, notch as printed); remove the PIN in a phone |
| Registration `searching` / `denied` for minutes | No 2G for that operator here, or the SIM is barred: test it in a phone set to 2G only; move the antenna |
| Signal under ~ -95 dBm (csq < 9) | Antenna not fitted or inside a metal box |
| SMS fail `+CMS ERROR: 500` / `no +CMGS reply` | Network refused it: no credit, or the SIM has no or a wrong SMSC; run `check_smsc`, check the balance and try a Test SMS |
| SMS fail `+CMS ERROR: 304` / `PDU encoding failed` | A firmware bug: note the text and report it |
| `[inbox] SMS PDU damaged on the UART` | Bytes were lost on the SIM serial line (noise, or a long stall). The message stays on the SIM and is read again within 10 min |
| `check_call_forward` fails with `+CME ERROR` | The operator does not offer forwarding on no-answer for this SIM, or there is no credit |
| Balance `USSD not supported` / `no USSD reply` | Wrong code for the operator (NTC `*400#`, Ncell `*101#`), or the network is busy: try again |
| Web page: gateway `HTTP 403 ... retry in 5 min` | The device is not marked **SIM modem** in the console, or the reader is disabled |
| Web page: gateway `HTTP 404` | The `sms-modem` Edge Function is not deployed yet |
