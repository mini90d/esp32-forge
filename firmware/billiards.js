export const billiards = String.raw`
// Table coordinates and velocities are independent of display size.
constexpr float L = 7, R = 233, T = 7, B = 107, BALL = 4.4f;
constexpr int COUNT = 11;
struct Ball { float x, y, vx, vy; bool active; };
Ball balls[COUNT];
constexpr float pockets[][2] = {{L,T},{120,T},{R,T},{L,B},{120,B},{R,B}};
bool aiming = false, wasDown = false, moving = false;
float startX, startY, aimX = 0, aimY = 0, direction = 0;
unsigned long lastStep, lastDraw, buttonStart;
bool redraw = true;
int sunk = 0;

void rack() {
  balls[0] = {62,57,0,0,true};
  int next = 1;
  for (int row = 0; row < 4; ++row) {
    for (int col = 0; col <= row; ++col) {
      balls[next++] = {158 + row * 8.2f, 57 + (col - row * .5f) * 9.5f, 0, 0, true};
    }
  }
  sunk = 0;
  redraw = true;
}

void setup() { setupBoard(); rack(); lastStep = millis(); }

void physicsStep() {
  moving = false;
  for (auto &b : balls) {
    if (!b.active) continue;
    b.x += b.vx * .008f;
    b.y += b.vy * .008f;
    b.vx *= .988f;
    b.vy *= .988f;
    if (hypotf(b.vx, b.vy) < 1.1f) b.vx = b.vy = 0;
    for (const auto &p : pockets) {
      if (hypotf(b.x - p[0], b.y - p[1]) < 8.6f) {
        b.active = false;
        b.vx = b.vy = 0;
        if (&b != &balls[0]) ++sunk;
        redraw = true;
        break;
      }
    }
    if (!b.active) continue;
    if (b.x < L + BALL) { b.x = L + BALL; b.vx = fabsf(b.vx) * .82f; }
    if (b.x > R - BALL) { b.x = R - BALL; b.vx = -fabsf(b.vx) * .82f; }
    if (b.y < T + BALL) { b.y = T + BALL; b.vy = fabsf(b.vy) * .82f; }
    if (b.y > B - BALL) { b.y = B - BALL; b.vy = -fabsf(b.vy) * .82f; }
  }
  for (int i = 0; i < COUNT; ++i) {
    auto &a = balls[i];
    if (!a.active) continue;
    for (int j = i + 1; j < COUNT; ++j) {
      auto &b = balls[j];
      if (!b.active) continue;
      const float dx = b.x - a.x, dy = b.y - a.y, d = hypotf(dx, dy);
      if (d >= 2 * BALL) continue;
      const float nx = d > .0001f ? dx / d : 1, ny = d > .0001f ? dy / d : 0;
      const float push = (2 * BALL - d) * .5f;
      a.x -= nx * push; a.y -= ny * push;
      b.x += nx * push; b.y += ny * push;
      const float normalSpeed = (a.vx - b.vx) * nx + (a.vy - b.vy) * ny;
      if (normalSpeed > 0) {
        const float impulse = normalSpeed * .96f;
        a.vx -= impulse * nx; a.vy -= impulse * ny;
        b.vx += impulse * nx; b.vy += impulse * ny;
      }
    }
  }
  for (const auto &b : balls) if (b.vx || b.vy) moving = true;
  if (!moving && !balls[0].active) {
    // Return the cue ball to the first clear spot in the left half.
    for (int x = 62; x > 20 && !balls[0].active; x -= 11) {
      for (int y = 57; y < 90 && !balls[0].active; y += 11) {
        bool free = true;
        for (int i = 1; i < COUNT; ++i) {
          if (balls[i].active && hypotf(balls[i].x - x, balls[i].y - y) < 2 * BALL) free = false;
        }
        if (free) balls[0] = {float(x),float(y),0,0,true};
      }
    }
    redraw = true;
  }
}

void poolInput(unsigned long now) {
  int tx = 0, ty = 0;
  const bool down = HAS_TOUCH ? touchDown(tx, ty) : buttonDown();
  if (down && !wasDown && !moving) {
    if (sunk == COUNT - 1) rack();
    else if (balls[0].active) {
      aiming = true;
      aimX = aimY = 0;
      startX = tx;
      startY = ty;
      buttonStart = now;
    }
  }
  if (down && aiming) {
    if (HAS_TOUCH) {
      aimX = (startX - tx) * 240 / screen.width();
      aimY = (startY - ty) * 120 / screen.height();
    } else {
      direction = (now - buttonStart) * .0025f;
      aimX = cosf(direction) * 38;
      aimY = sinf(direction) * 38;
    }
    redraw = true;
  }
  if (!down && wasDown && aiming) {
    const float pull = hypotf(aimX, aimY);
    if (pull >= 2) {
      const float speed = min(pull * 7.5f, 320.0f);
      balls[0].vx = aimX * speed / pull;
      balls[0].vy = aimY * speed / pull;
      moving = true;
      lastStep = now;
    }
    aiming = false;
    redraw = true;
  }
  wasDown = down;
}

void drawPool() {
  screen.fillScreen(BG);
  rect(L, T, R - L, B - T);
  for (const auto &p : pockets) circle(p[0], p[1], 5.2f, INK);
  if (aiming) {
    const auto &b = balls[0];
    const float power = max(1.0f, hypotf(aimX, aimY) / 46);
    const float dx = aimX / power, dy = aimY / power;
    screen.drawLine(px(b.x), py(b.y), px(b.x + dx), py(b.y + dy), INK);
  }
  for (int i = 0; i < COUNT; ++i) {
    const auto &b = balls[i];
    if (b.active) {
      circle(b.x, b.y, BALL, INK);
      if (!i) circle(b.x, b.y, BALL * .6f, BG);
    }
  }
  char label[42];
  if (sunk == COUNT - 1) snprintf(label, sizeof(label), "Cleared! %s to rack", HAS_TOUCH ? "Tap" : "Press");
  else snprintf(label, sizeof(label), "Pockets: %d/%d", sunk, COUNT - 1);
  caption(label);
  refreshScreen();
}

void loop() {
  updateBoard();
  const unsigned long now = millis();
  poolInput(now);
  if (moving) {
    if (now - lastStep > 160) lastStep = now - 160;
    while (now - lastStep >= 8) { physicsStep(); lastStep += 8; }
    redraw = true;
  }
  if (redraw && now - lastDraw >= (E_PAPER ? 130 : 25)) {
    drawPool();
    lastDraw = now;
    redraw = false;
  }
  delay(2);
}
`;
