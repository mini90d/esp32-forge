export const gameDisplay = String.raw`
int px(float x) { return lroundf(x * screen.width() / 240); }
int py(float y) { return lroundf(y * screen.height() / 120); }
void rect(float x, float y, float w, float h) {
  screen.drawRect(px(x), py(y), max(1, px(w)), max(1, py(h)), INK);
}
void fill(float x, float y, float w, float h, uint16_t color = INK) {
  screen.fillRect(px(x), py(y), max(1, px(w)), max(1, py(h)), color);
}
void circle(float x, float y, float radius, uint16_t color) {
  screen.fillCircle(px(x), py(y), max(1, min(px(radius), py(radius))), color);
}
void caption(const char *label) {
  const int size = max(1, int(screen.height()) / 138);
  screen.setTextSize(size);
  screen.setTextColor(INK);
  screen.setCursor(2, screen.height() - size * 8);
  screen.print(label);
}
bool gameInput() {
  int x, y;
  return HAS_TOUCH ? touchDown(x, y) : buttonDown();
}
`;

export const snake = String.raw`
constexpr int COLS = 20, ROWS = 10, MAX_LENGTH = COLS * ROWS;
struct Cell { int x, y; };
Cell trail[MAX_LENGTH], food;
int length, heading;
bool ended, lastInput;
unsigned long lastTick;
const int dx[] = {1,0,-1,0}, dy[] = {0,1,0,-1};

bool occupied(int x, int y, int count) {
  for (int i = 0; i < count; ++i) if (x == trail[i].x && y == trail[i].y) return true;
  return false;
}
void placeFood() {
  const int start = random(MAX_LENGTH);
  for (int i = 0; i < MAX_LENGTH; ++i) {
    const int pos = (start + i) % MAX_LENGTH;
    const Cell p = {pos % COLS, pos / COLS};
    if (!occupied(p.x, p.y, length)) { food = p; return; }
  }
  ended = true;
}
void resetSnake() {
  length = 3; heading = 0; ended = false;
  for (int i = 0; i < length; ++i) trail[i] = {7-i,5};
  placeFood();
}
void drawSnake() {
  screen.fillScreen(BG);
  for (int i = 0; i < length; ++i) fill(trail[i].x * 12, trail[i].y * 10, 11, 9);
  if (!ended) circle(food.x * 12 + 6, food.y * 10 + 5, 4, INK);
  char label[30];
  snprintf(label, sizeof(label), ended ? "Score %d | Press again" : "Snake: %d", length - 3);
  caption(label); refreshScreen();
}
void setup() { setupBoard(); randomSeed(micros()); resetSnake(); drawSnake(); }
void loop() {
  updateBoard();
  int x = 0, y = 0;
  const bool input = HAS_TOUCH ? touchDown(x, y) : buttonDown();
  static int turn = 0;
  if (input && !lastInput) {
    if (ended) { resetSnake(); drawSnake(); lastTick = millis(); }
    else if (!turn) turn = HAS_TOUCH && x < screen.width() / 2 ? -1 : 1;
  }
  lastInput = input;
  const auto now = millis();
  if (!ended && now - lastTick >= (E_PAPER ? 360ul : 200ul)) {
    lastTick = now;
    heading = (heading + turn + 4) % 4;
    turn = 0;
    const Cell next = {trail[0].x + dx[heading], trail[0].y + dy[heading]};
    const bool eat = next.x == food.x && next.y == food.y;
    if (next.x < 0 || next.x >= COLS || next.y < 0 || next.y >= ROWS || occupied(next.x, next.y, length - !eat)) ended = true;
    else {
      if (eat) ++length;
      for (int i = length - 1; i > 0; --i) trail[i] = trail[i - 1];
      trail[0] = next;
      if (eat) placeFood();
    }
    drawSnake();
  }
  delay(2);
}
`;

export const pong = String.raw`
float bx = 120, by = 53, vx = -85, vy = 46, player = 53, cpu = 53;
int score = 0, opponent = 0;
unsigned long lastUpdate, lastFrame;

void serve(float direction) { bx = 120; by = 53; vx = direction * 85; vy = -vy; }
void drawPong() {
  screen.fillScreen(BG);
  for (int i = 0; i < 106; i += 9) fill(119, i, 2, 4);
  fill(7,player-14,4,28); fill(229,cpu-14,4,28); circle(bx,by,3,INK);
  char label[30];
  snprintf(label, sizeof(label), "You %d | %d CPU", score, opponent);
  caption(label); refreshScreen();
}
void setup() { setupBoard(); lastUpdate = millis(); }
void loop() {
  updateBoard();
  const auto now = millis();
  if (now - lastUpdate < 10) { delay(1); return; }
  const float dt = min(now - lastUpdate, 140ul) / 1000.0f;
  lastUpdate = now;
  int x, y;
  if (HAS_TOUCH) {
    if (touchDown(x, y)) player = y * 120.0f / screen.height();
  } else player += (buttonDown() ? -105 : 105) * dt;
  player = constrain(player, 14.0f, 92.0f);
  cpu = constrain(cpu + constrain(by - cpu, -51 * dt, 51 * dt), 14.0f, 92.0f);
  const float old = bx;
  bx += vx * dt; by += vy * dt;
  if (by < 3 || by > 103) { by = constrain(by, 3.0f, 103.0f); vy = -vy; }
  if (vx < 0 && old >= 14 && bx <= 14 && fabsf(by - player) < 17) {
    bx = 14; vx = min(-vx * 1.05f, 150.0f); vy = (by - player) * 5;
  }
  if (vx > 0 && old <= 226 && bx >= 226 && fabsf(by - cpu) < 17) {
    bx = 226; vx = -min(vx * 1.05f, 150.0f); vy = (by - cpu) * 5;
  }
  if (bx < 0) { ++opponent; serve(1); }
  if (bx > 240) { ++score; serve(-1); }
  if (now - lastFrame >= (E_PAPER ? 140ul : 33ul)) { drawPong(); lastFrame = now; }
}
`;

export const flappy = String.raw`
float bird, vy, pipeX, gap;
int score;
bool playing = false, lastInput = false, passed;
unsigned long clockMs, lastFrame;

void restart() { bird = 50; vy = -48; pipeX = 220; gap = 50; score = 0; passed = false; }
void drawFlappy() {
  screen.fillScreen(BG);
  if (pipeX + 14 > 0) {
    const float left = max(0.0f, pipeX), width = pipeX + 14 - left;
    fill(left,0,width,gap-21);
    fill(left,gap+21,width,106-gap-21);
  }
  circle(43,bird,4,INK);
  char label[32];
  snprintf(label, sizeof(label), playing ? "Flappy: %d" : "Score %d | Press to flap", score);
  caption(label); refreshScreen();
}
void setup() { setupBoard(); randomSeed(micros()); restart(); drawFlappy(); clockMs = millis(); }
void loop() {
  updateBoard();
  const auto now = millis();
  const bool input = gameInput();
  if (input && !lastInput) {
    if (!playing) { restart(); playing = true; clockMs = now; }
    vy = E_PAPER ? -48 : -62;
  }
  lastInput = input;
  if (!playing || now - clockMs < 10) { delay(1); return; }
  const float dt = min(now - clockMs, 140ul) / 1000.0f;
  clockMs = now;
  vy += (E_PAPER ? 100 : 175) * dt;
  bird += vy * dt;
  pipeX -= (E_PAPER ? 35 : 55) * dt;
  if (pipeX < 25 && !passed) { ++score; passed = true; }
  if (pipeX < -14) { pipeX = 238; gap = random(29,78); passed = false; }
  if (bird < 4 || bird > 102 || (pipeX < 47 && pipeX + 14 > 39 && fabsf(bird - gap) > 17)) {
    bird = constrain(bird, 4.0f, 102.0f);
    playing = false; drawFlappy(); return;
  }
  if (now - lastFrame >= (E_PAPER ? 140ul : 33ul)) { drawFlappy(); lastFrame = now; }
}
`;
