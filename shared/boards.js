export const boards = [
  {
    id: 'devkit-oled', name: 'ESP32 DevKit + SSD1306 OLED', fqbn: 'esp32:esp32:esp32',
    driver: 'oled', led: 2, button: 0, screen: '128 × 64, monochrome',
    notes: 'Wire a 128×64 I²C OLED to SDA GPIO21, SCL GPIO22, 3.3 V and ground (address 0x3C). Use BOOT as the in-game button.',
  },
  {
    id: 't-display', name: 'LilyGO T-Display', fqbn: 'esp32:esp32:esp32',
    driver: 'st7789', led: null, button: 35, screen: '240 × 135',
    tft: { width: 135, height: 240, sck: 18, mosi: 19, cs: 5, dc: 16, reset: 23, backlight: 4 },
    notes: 'Original ESP32 T-Display (not the S3 model). Use the GPIO35 button.',
  },
  {
    id: 't-embed', name: 'LilyGO T-Embed', fqbn: 'esp32:esp32:esp32s3:CDCOnBoot=cdc,FlashSize=16M,PSRAM=opi',
    chip: 'ESP32-S3',
    driver: 'st7789', led: null, button: 0, screen: '320 × 170',
    tft: { width: 170, height: 320, sck: 12, mosi: 11, cs: 10, dc: 13, reset: 9, backlight: 15, power: 46 },
    notes: 'Original ESP32-S3 T-Embed (not the CC1101 model). Press the rotary knob to play.',
  },
  {
    id: 'm5stack-core', name: 'M5Stack Core', fqbn: 'esp32:esp32:m5stack_core',
    driver: 'm5', led: null, button: 'A', screen: '320 × 240',
    notes: 'Original M5Stack Core. Use the A button.',
  },
  {
    id: 'm5stickc-plus', name: 'M5StickC Plus', fqbn: 'esp32:esp32:m5stack_stickc_plus',
    driver: 'm5', led: 10, ledActiveLow: true, button: 'A', screen: '240 × 135',
    notes: 'Original Plus (not Plus2). Use the A button.',
  },
  {
    id: 'm5paper', name: 'M5Paper', fqbn: 'esp32:esp32:m5stack_paper',
    driver: 'm5', led: null, button: 'A', screen: '960 × 540, touch e-ink', touch: true, epaper: true,
    notes: 'Original M5Paper. Games use fast monochrome e-ink updates; some ghosting is normal.',
  },
  {
    id: 'esp32-cam', name: 'ESP32-CAM', fqbn: 'esp32:esp32:esp32cam',
    led: 4, button: null, camera: true,
    notes: 'AI Thinker model. Use a USB programmer; if needed, hold GPIO0 low while resetting to flash, then release it and reset to run.',
  },
];

export const boardById = (id) => boards.find((board) => board.id === id);
export const chipForBoard = (board) => board.chip || 'ESP32';
export const boardsForChip = (chip) => boards.filter((board) => chipForBoard(board) === chip);

export function pinMap(board) {
  const pins = [];
  if (Number.isInteger(board.led)) pins.push(`LED GPIO${board.led}${board.ledActiveLow ? ' (active low)' : ''}`);
  if (Number.isInteger(board.button)) pins.push(`Button GPIO${board.button}`);
  else if (board.button) pins.push(`Button ${board.button}`);
  if (board.driver === 'oled') pins.push('OLED SDA GPIO21 / SCL GPIO22');
  if (board.tft) {
    const { sck, mosi, cs, dc, reset, backlight } = board.tft;
    pins.push(`LCD GPIOs: SCK ${sck}, MOSI ${mosi}, CS ${cs}, DC ${dc}, RST ${reset}, BL ${backlight}`);
  }
  return pins.join(' · ');
}
