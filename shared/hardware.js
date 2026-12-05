export function hardwareCode(board) {
  const m5 = board.driver === 'm5';
  const oled = board.driver === 'oled';
  const tft = board.tft;
  const display = m5 ? `#include <M5Unified.h>
M5Canvas screen(&M5.Display);` : oled ? `#include <Wire.h>
#include <Adafruit_SSD1306.h>
Adafruit_SSD1306 screen(128, 64, &Wire, -1);` : tft ? `#include <SPI.h>
#include <Adafruit_ST7789.h>
Adafruit_ST7789 screen(&SPI, ${tft.cs}, ${tft.dc}, ${tft.reset});` : '';
  const init = m5 ? `M5.begin();
  M5.Display.setRotation(${board.epaper ? 1 : board.id === 'm5stickc-plus' ? 1 : 0});
  ${board.epaper ? 'M5.Display.setEpdMode(m5gfx::epd_mode_t::epd_fastest);' : ''}
  screen.setColorDepth(${board.epaper ? 1 : 8});
  if (!screen.createSprite(M5.Display.width(), M5.Display.height())) {
    Serial.println("Unable to allocate display buffer");
    for (;;) delay(1000);
  }` : oled ? `Wire.begin(21, 22);
  if (!screen.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    Serial.println("OLED initialization failed");
    for (;;) delay(1000);
  }` : tft ? `${tft.power === undefined ? '' : `pinMode(${tft.power}, OUTPUT); digitalWrite(${tft.power}, HIGH);`}
  SPI.begin(${tft.sck}, -1, ${tft.mosi}, ${tft.cs});
  screen.init(${tft.width}, ${tft.height});
  screen.setRotation(1);
  screen.invertDisplay(true);
  pinMode(${tft.backlight}, OUTPUT);
  digitalWrite(${tft.backlight}, HIGH);` : '';
  const update = m5 ? 'M5.update();' : '';
  const indicators = `
bool buttonDown() {
  ${m5 ? `return M5.BtnA.isPressed();` : Number.isInteger(board.button) ? `return digitalRead(${board.button}) == LOW;` : 'return false;'}
}

bool touchDown(int &x, int &y) {
  ${board.touch ? `const auto &touch = M5.Touch.getDetail();
  if (touch.isPressed()) {
    x = touch.x;
    y = touch.y;
    return true;
  }` : ''}
  return false;
}
`;
  return `#include <Arduino.h>
${display}

constexpr bool HAS_TOUCH = ${Boolean(board.touch)};
constexpr bool E_PAPER = ${Boolean(board.epaper)};
${board.driver ? `constexpr uint16_t INK = ${oled ? '1' : board.epaper ? '0x0000' : '0xFFFF'};
constexpr uint16_t BG = ${board.epaper ? '0xFFFF' : '0'};

void refreshScreen() { ${m5 ? 'screen.pushSprite(0, 0);' : oled ? 'screen.display();' : ''} }
` : ''}
void setupBoard() {
  Serial.begin(115200);
  ${init}
  ${Number.isInteger(board.button) ? `pinMode(${board.button}, ${board.button === 35 ? 'INPUT' : 'INPUT_PULLUP'});` : ''}
  ${Number.isInteger(board.led) ? `pinMode(${board.led}, OUTPUT); digitalWrite(${board.led}, ${board.ledActiveLow ? 'HIGH' : 'LOW'});` : ''}
}

void updateBoard() { ${update} }
${indicators}`;
}
