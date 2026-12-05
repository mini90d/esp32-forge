# ESP32 Forge

ESP32 Forge is a local web workbench for putting Arduino projects on an ESP32. You can build a sketch with blocks, edit Arduino C++, try a ready-made game, or flash a firmware file you already have.

## Get started

You need a computer, a **data-capable USB cable** (some cables only charge), and desktop **Chrome or Edge**. Use a cable connected to the ESP32's programming port or adapter.

1. Install [Node.js 22 LTS or newer](https://nodejs.org/) and [Arduino CLI 1.3.1 or newer](https://arduino.github.io/arduino-cli/latest/installation/). On Windows, use PowerShell; on macOS or Linux, use Terminal. Make sure `node --version` and `arduino-cli version` work before going on.
2. Open the `esp32-forge` project folder in your terminal. Install the board support and libraries. The board package is large and can take several minutes:

   ```sh
   arduino-cli core update-index --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
   arduino-cli core install esp32:esp32@3.3.5 --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
   arduino-cli lib update-index
   arduino-cli lib install "M5GFX@0.3.1" "M5Unified@0.2.11" "Adafruit SSD1306@2.5.15" "Adafruit ST7735 and ST7789 Library@1.11.0"
   ```

3. In the project folder, run each line:

   ```sh
   npm ci
   npm run build
   npm start
   ```

4. Open [http://127.0.0.1:3001](http://127.0.0.1:3001) in Chrome or Edge. Leave the terminal running while you use Forge. Press **Ctrl+C** in the terminal to stop it.

The compiler runs on your machine, accepts local requests only, and is not a sandbox. Only build sketches you trust. Do not expose its port to the internet.

## Put your first project on the board

1. Connect the board and choose its exact profile. Read the wiring and bootloader notes under the dropdown.
2. Pick a starter project and click **Load into editor**, then confirm the replacement. Or click **Build & flash starter** to flash it directly without changing your editor.
3. Click **Build & flash**. Pick the USB port that appears after plugging in the board. Wait for the build and flash to finish before unplugging the cable.
4. If the sketch doesn't start automatically, press the board's **RESET** button once. For a project that prints messages, click **Connect** in the serial monitor at **115200** baud. Close other programs that might be using the same port.

Use **Identify USB chip** if you're unsure what ESP32 family is connected. It briefly resets the board, and cannot distinguish products using the same chip; confirm the exact board model yourself.

| Profile | Project controls and notes |
| --- | --- |
| ESP32 DevKit + SSD1306 | 128×64 I²C OLED: SDA GPIO21, SCL GPIO22, 3.3 V and GND. Use BOOT during play, not during reset unless entering the bootloader. |
| LilyGO T-Display | Original ESP32 model; use the GPIO35 button. |
| LilyGO T-Embed | Original ESP32-S3 model; use the rotary knob press. If needed, hold the knob while pressing RESET, release RESET, then release the knob. |
| M5Stack Core | Original Core; use button A. |
| M5StickC Plus | Original Plus, not Plus2; use button A. |
| M5Paper | Original M5Paper; use touch. |
| ESP32-CAM | AI Thinker board; use a USB programmer. If manual boot mode is needed, hold GPIO0 low while resetting to flash, then release it and reset to run. Camera projects replace arcade games on this profile. |

For **Wi-Fi camera snapshot**, flash the board, open the serial monitor at 115200 baud, and send `?` to see the network, password, and URL. The camera generates a new password on each boot. Join its Wi-Fi and open the printed URL. This is a private local access point, not an internet stream.

## Make your own code

- **Blocks:** Open the Blocks tab and snap blocks together in the order you want. For example, on the DevKit, add **LED on**, **wait 500 ms**, **LED off**, and another **wait 500 ms**. Click **Generate C++ into editor**, accept the replacement, and build. Blocks repeat inside Arduino's `loop()`; the board profile supplies the wiring. Not all boards have an onboard LED, button, or screen.
- **Arduino C++:** Paste or type a complete sketch in the Monaco editor (syntax highlighting, find/replace, and a plain-text fallback). Click **Build & download** for a merged image, or **Build & flash** to send it directly to the board. Blocks generate C++; C++ edits and AI suggestions do not convert back into blocks.
- **Saved projects:** Save the selected board, current C++, and Blockly workspace together. Export a `.forge.json` file for backup or sharing, and open it again with **Import JSON**. Neither exported files nor saved projects include the AI helper key.
- **Arduino libraries:** Use the library panel to list what's installed or install a trusted library by its exact Library Manager name and optional version. This uses the same local Arduino CLI library directory as the compiler.
- **AI sketch helper:** Choose OpenAI or Anthropic, enter your own API key, and ask for a sketch or a fix. The key is saved only in this browser's local storage and sent directly to your selected provider along with the prompt and current sketch; it does not go to the Forge compiler. API charges may apply. Review the suggestion before using it on hardware. To remove a saved key, clear the key field and leave it, or clear browser site data.
- **Existing firmware:** Drop a non-empty `.bin` onto **Flash a .bin**, or use the file picker. Enter the publisher's flash address and click **Flash selected file**. A Forge merged binary starts at **0x0**. An application-only image often starts at **0x10000**, but check the producer's instructions; an incorrect address or board image can overwrite existing firmware. **Verify** compares every written region against flash memory.
  With **Erase all flash** off, images at **0x0** with a valid partition table at **0x8000** write the bootloader, partition table, OTA metadata, and complete app images only. NVS and filesystems are not written; keep the same partition layout to retain saved data. Malformed or truncated apps are rejected before writing. Without a valid partition table, Forge writes the file as supplied, after checking any ESP app header at **0x10000**.
- **Serial plotter:** Print up to four numbers per line, separated by spaces or commas. For named series, use `temperature:23.8 humidity:40`. Text that isn't numeric stays in the serial console.

## Play 8-ball billiards

On the **M5Paper**, choose **2 players** to take turns or **Play CPU**. Drag backward on the table to aim and set power, then release. The dashed line shows the shot direction. Start close to one side of the cue ball for a little side spin. If the other player fouls, tap a clear spot to place the cue ball before shooting. On a button board, tap to start or hold to switch opponent modes; hold the game button to rotate the aim and release to shoot. After a foul, press once to place the cue ball in a safe spot.

The table stays open through the break. After a legal break, the first legal pot establishes solids and stripes. Hit your own group first and pocket a ball or reach a cushion. A scratch or foul gives the other player ball-in-hand. Clear your group before sinking the 8-ball; an early 8-ball or a foul on the 8-ball shot loses. This version has no called pockets, and a pocketed 8-ball on the break is re-spotted.

The simulation runs at 120 fixed steps per second with extra collision substeps on faster shots. The M5Paper renderer paints only changed display regions in fast monochrome DU4 mode, and periodically uses a GC16 cleanup refresh when not shooting. Some ghosting and lower visual cadence than on an LCD are normal. Opponent mode and results are kept in the board's flash preferences.

## Troubleshooting

- **No port appears:** Try a known data cable and another USB port. Some boards need a USB-to-serial driver or an adapter. On Linux, verify your user is allowed to access serial devices (often via the `dialout` group, followed by signing out and back in). Linux system configuration varies.
- **Flash can't connect:** Close any other serial monitor. For boards with BOOT and RESET, try holding BOOT, pressing and releasing RESET, then releasing BOOT before retrying.
- **Build unavailable:** Make sure `npm start` is running and you opened the local URL above. Install the core and libraries from the setup steps if the build reports missing headers or boards.
- **Serial is blank:** Check the baud rate, click **Connect**, and press RESET. The Forge examples use 115200. On a non-USB ESP32-CAM, keep the programmer connected after resetting out of bootloader mode.

## Development and checks

Board profiles are in [`shared/boards.js`](shared/boards.js). Add exact board IDs, Arduino FQBNs, and pins there; shared initialization is in [`shared/hardware.js`](shared/hardware.js). Starters are listed in [`shared/projects.js`](shared/projects.js) with their Arduino source in [`firmware/`](firmware/).

- `npm test` checks starter eligibility, Blockly generation, firmware addresses, AI code extraction, project persistence, serial sample parsing, board detection, and library input validation.
- `npm run test:physics` requires `g++` and exercises the same pure C++ engine used by the Arduino 8-ball sketch. Physics, match rules, and Arduino presentation are separate in [`firmware/billiards/`](firmware/billiards/).
- `npm run compile:matrix` compiles every applicable board/starter pair with the same merged-binary pipeline used by the server. It can take several minutes and writes [`docs/compile-matrix.md`](docs/compile-matrix.md).
- To enable CI, move ci/verify.yml to .github/workflows/
- For hot reload, keep `npm start` running and run `npm run dev` in another terminal, then open the URL printed by Vite.
