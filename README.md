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
2. Pick a starter project and click **Load into editor**, then confirm the replacement.
3. Click **Build & flash**. Pick the USB port that appears after plugging in the board. Wait for the build and flash to finish before unplugging the cable.
4. If the sketch doesn't start automatically, press the board's **RESET** button once. For a project that prints messages, click **Connect** in the serial monitor at **115200** baud. Close other programs that might be using the same port.

On an **M5Paper**, try **Billiards** first: drag backward anywhere on the table, then release to shoot. Pull farther for more power. Sink all ten balls; tap after clearing the table to rack them again. The e-ink display uses M5GFX's fastest monochrome mode (DU4 on the original M5Paper); expect some ghosting and lower display cadence than on an LCD. On button-based boards, hold the game button to rotate the aim guide and release to shoot.

| Profile | Project controls and notes |
| --- | --- |
| ESP32 DevKit + SSD1306 | 128×64 I²C OLED: SDA GPIO21, SCL GPIO22, 3.3 V and GND. Use BOOT during play, not during reset unless entering the bootloader. |
| LilyGO T-Display | Original ESP32 model; use the GPIO35 button. |
| LilyGO T-Embed | Original ESP32-S3 model; use the rotary knob press. If needed, hold the knob while pressing RESET, release RESET, then release the knob. |
| M5Stack Core | Original Core; use button A. |
| M5StickC Plus | Original Plus, not Plus2; use button A. |
| M5Paper | Original M5Paper; use touch. |
| ESP32-CAM | AI Thinker board; use a USB programmer. If manual boot mode is needed, hold GPIO0 low while resetting to flash, then release it and reset to run. Camera projects replace arcade games on this profile. |

For **Wi-Fi camera snapshot**, change the example Wi-Fi password in the sketch, flash the board, connect your computer to the camera's Wi-Fi, and open the local URL printed in the serial monitor. This is a private local access point, not an internet stream.

## Make your own code

- **Blocks:** Open the Blocks tab and snap blocks together in the order you want. For example, on the DevKit, add **LED on**, **wait 500 ms**, **LED off**, and another **wait 500 ms**. Click **Generate C++ into editor**, accept the replacement, and build. Blocks repeat inside Arduino's `loop()`; the board profile supplies the wiring. Not all boards have an onboard LED, button, or screen.
- **Arduino C++:** Paste or type a complete Arduino sketch in the editor. Click **Build & download** for a merged firmware image, or **Build & flash** to send it directly to the board.
- **AI sketch helper:** Choose OpenAI or Anthropic, enter your own API key, and ask for a sketch or a fix. The key is saved only in this browser's local storage and sent directly to your selected provider along with the prompt and current sketch; it does not go to the Forge compiler. API charges may apply. Review the suggestion before using it on hardware. To remove a saved key, clear the key field and leave it, or clear browser site data.
- **Existing firmware:** Drop a non-empty `.bin` onto **Flash a .bin**, or use the file picker. Enter the publisher's flash address and click **Flash selected file**. A Forge merged binary starts at **0x0**. An application-only image often starts at **0x10000**, but check the producer's instructions; an incorrect address or board image can overwrite existing firmware.

## Troubleshooting

- **No port appears:** Try a known data cable and another USB port. Some boards need a USB-to-serial driver or an adapter. On Linux, verify your user is allowed to access serial devices (often via the `dialout` group, followed by signing out and back in). Linux system configuration varies.
- **Flash can't connect:** Close any other serial monitor. For boards with BOOT and RESET, try holding BOOT, pressing and releasing RESET, then releasing BOOT before retrying.
- **Build unavailable:** Make sure `npm start` is running and you opened the local URL above. Install the core and libraries from the setup steps if the build reports missing headers or boards.
- **Serial is blank:** Check the baud rate, click **Connect**, and press RESET. The Forge examples use 115200. On a non-USB ESP32-CAM, keep the programmer connected after resetting out of bootloader mode.

## Development and checks

Board profiles are in [`shared/boards.js`](shared/boards.js). Add exact board IDs, Arduino FQBNs, and pins there; shared initialization is in [`shared/hardware.js`](shared/hardware.js). Starters are listed in [`shared/projects.js`](shared/projects.js) with their Arduino source in [`firmware/`](firmware/).

- `npm test` checks starter eligibility, Blockly generation, firmware addresses, and AI code extraction.
- `npm run compile:matrix` compiles every applicable board/starter pair with the same merged-binary pipeline used by the server. It can take several minutes and writes [`docs/compile-matrix.md`](docs/compile-matrix.md).
- For hot reload, keep `npm start` running and run `npm run dev` in another terminal, then open the URL printed by Vite.
