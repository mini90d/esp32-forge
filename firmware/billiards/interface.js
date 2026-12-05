const physics = new URL('./physics.h', import.meta.url);
const rules = new URL('./match.h', import.meta.url);

export async function poolEngine(loadText) {
  const modules = await Promise.all([loadText(physics), loadText(rules)]);
  return modules.join('\n');
}

export function poolPresenter(board) {
  return board.epaper ? `
void presentPool(int x, int y, int w, int h, bool cleanup) {
  M5.Display.setAutoDisplay(false);
  M5.Display.setEpdMode(cleanup ? m5gfx::epd_mode_t::epd_quality : m5gfx::epd_mode_t::epd_fastest);
  M5.Display.setClipRect(x, y, w, h);
  screen.pushSprite(0, 0);
  M5.Display.clearClipRect();
  M5.Display.display();
  if (cleanup) M5.Display.waitDisplay();
}
` : `
void presentPool(int, int, int, int, bool) { refreshScreen(); }
`;
}

export const poolInterface = String.raw`
#include <Preferences.h>
using namespace forge_pool;

class PoolGame {
  struct Area {
    int x1 = 32767, y1 = 32767, x2 = -1, y2 = -1;
    bool empty() const { return x1 > x2 || y1 > y2; }
    void add(int x, int y, int w, int h) {
      x1 = min(x1, x); y1 = min(y1, y);
      x2 = max(x2, x + w - 1); y2 = max(y2, y + h - 1);
    }
    void add(const Area &other) {
      if (!other.empty()) add(other.x1, other.y1, other.x2 - other.x1 + 1, other.y2 - other.y1 + 1);
    }
  };

  Match match;
  Preferences prefs;
  Vec anchor, aim;
  std::array<Ball, ballCount> rendered{};
  Area renderedGuide;
  float power = 0, side = 0, remainder = 0;
  bool lastDown = false, dirty = true, full = true, menuCpu = false, nvReady = false;
  unsigned long clock = 0, lastFrame = 0, phaseClock = 0, pressedAt = 0;
  int partialFrames = 0;
  unsigned wins = 0, matches = 0;
  Phase renderedPhase = Phase::menu;
  int renderedTurn = -1, renderedSunk = -1;

public:
  void begin() {
    setupBoard();
    nvReady = prefs.begin("forge-pool");
    if (nvReady) {
      menuCpu = prefs.getBool("cpu");
      wins = prefs.getUInt("wins");
      matches = prefs.getUInt("matches");
    }
    clock = millis();
    paint();
  }

  void update() {
    updateBoard();
    const unsigned long now = millis();
    const unsigned long elapsed = min(now - clock, 180ul);
    clock = now;
    const auto phase = match.phase;
    control(now);
    if (match.phase == Phase::rolling) {
      remainder += elapsed * .001f;
      while (remainder >= tick && match.phase == Phase::rolling) {
        match.step();
        remainder -= tick;
      }
      dirty = true;
    } else remainder = 0;
    if (match.phase != phase) {
      phaseClock = now;
      dirty = true;
      if (match.phase == Phase::over) {
        ++matches;
        if (match.winner == 0) ++wins;
        if (nvReady) { prefs.putUInt("wins", wins); prefs.putUInt("matches", matches); }
      }
    }
    if (dirty && now - lastFrame >= (E_PAPER ? 126ul : 26ul)) {
      paint();
      lastFrame = now;
    }
    delay(2);
  }

private:
  void start(bool cpu) {
    match.start(cpu);
    menuCpu = cpu;
    if (nvReady) prefs.putBool("cpu", cpu);
    full = true;
  }

  bool isCpu() const { return match.vsCpu && match.turn == 1; }
  const char *player() const {
    if (!match.turn) return "P1";
    return match.vsCpu ? "CPU" : "P2";
  }

  void control(unsigned long now) {
    int sx = 0, sy = 0;
    const bool down = HAS_TOUCH ? touchDown(sx, sy) : buttonDown();
    const bool pressed = down && !lastDown, released = !down && lastDown;
    lastDown = down;
    const Vec point = {sx * 240.f / screen.width(), sy * 120.f / screen.height()};
    if (isCpu() && (match.phase == Phase::aim || match.phase == Phase::foul) && now - phaseClock > 560) {
      if (match.phase == Phase::foul) {
        if (match.world.respot(0, {57, 57})) match.placeCue(match.world.balls[0].pos);
      } else {
        const auto plan = planCpu(match);
        match.shoot(plan.direction, plan.speed, 0);
      }
      return;
    }
    if (isCpu() && (match.phase == Phase::aim || match.phase == Phase::foul)) return;

    switch (match.phase) {
      case Phase::menu:
        if (HAS_TOUCH && pressed) start(point.x >= 120);
        else if (!HAS_TOUCH && pressed) pressedAt = now;
        else if (!HAS_TOUCH && released) start(now - pressedAt > 650 ? !menuCpu : menuCpu);
        break;
      case Phase::aim:
        if (pressed && (!HAS_TOUCH || point.y < 108)) {
          anchor = point; pressedAt = now; aim = {}; power = 0; side = 0;
          const Vec fromCue = point - match.world.balls[0].pos;
          if (HAS_TOUCH && fromCue.length() < 2 * radius) side = std::clamp(fromCue.y / (2 * radius), -.7f, .7f);
          match.phase = Phase::power;
        }
        break;
      case Phase::power:
        if (down) {
          if (HAS_TOUCH) {
            aim = anchor - point;
            power = std::clamp(aim.length() / 47, 0.f, 1.f);
          } else {
            const float angle = (now - pressedAt) * .0027f;
            aim = {cosf(angle), sinf(angle)};
            power = match.breaking ? 1.f : .64f;
          }
          dirty = true;
        } else if (released) {
          if (power < .06f || !match.shoot(aim, 32 + (maxShot - 32) * power, side)) match.phase = Phase::aim;
        }
        break;
      case Phase::rolling:
        break;
      case Phase::foul:
        if (pressed) {
          if (HAS_TOUCH) match.placeCue(point);
          else if (match.world.respot(0, {57, 57})) match.placeCue(match.world.balls[0].pos);
        }
        break;
      case Phase::over:
        if (pressed) { match.phase = Phase::menu; full = true; }
        break;
    }
  }

  Area ballArea(Vec p) const {
    Area area;
    area.add(px(p.x - radius) - 2, py(p.y - radius) - 2, px(2 * radius) + 6, py(2 * radius) + 6);
    return area;
  }

  Area drawGuide() {
    Area area;
    if (match.phase != Phase::power || aim.length() < .02f) return area;
    const Vec cue = match.world.balls[0].pos;
    const Vec direction = aim * (1 / aim.length());
    const Vec end = cue + direction * (25 + power * 30);
    const int x1 = px(cue.x), y1 = py(cue.y), x2 = px(end.x), y2 = py(end.y);
    area.add(min(x1, x2) - 2, min(y1, y2) - 2, abs(x1 - x2) + 5, abs(y1 - y2) + 5);
    for (float d = 6; d < 25 + power * 30; d += 7) {
      const Vec p = cue + direction * d;
      const Vec q = p + direction * 3;
      if (p.x < left || p.x > right || p.y < top || p.y > bottom) break;
      screen.drawLine(px(p.x), py(p.y), px(q.x), py(q.y), INK);
    }
    return area;
  }

  void paintMenu() {
    rect(7, 7, 226, 98);
    screen.setTextColor(INK);
    screen.setTextSize(max(1, py(8) / 5));
    screen.setCursor(px(14), py(17));
    screen.print("8-BALL BILLIARDS");
    screen.setTextSize(max(1, py(6) / 5));
    screen.setCursor(px(14), py(47));
    if (HAS_TOUCH) {
      rect(14, 38, 99, 27); rect(126, 38, 100, 27);
      screen.setCursor(px(20), py(47)); screen.print("2 players");
      screen.setCursor(px(133), py(47)); screen.print("Play CPU");
    } else {
      screen.print(menuCpu ? "Tap: CPU" : "Tap: 2 players");
      screen.setCursor(px(14), py(65));
      screen.print(menuCpu ? "Hold: 2 players" : "Hold: CPU");
    }
    char record[28];
    snprintf(record, sizeof(record), "P1 wins: %u/%u", wins, matches);
    caption(record);
  }

  void paintStatus(int sunk) {
    char label[38];
    const auto group = match.groups[match.turn];
    const char *kind = group == Group::solids ? "Solid" : group == Group::stripes ? "Stripe" : "Open";
    switch (match.phase) {
      case Phase::menu: return;
      case Phase::power:
        snprintf(label, sizeof(label), "%s Power %u%%", player(), unsigned(power * 100));
        rect(161, 109, 69, 8);
        if (power > .02f) fill(163, 111, 65 * power, 4);
        break;
      case Phase::rolling: snprintf(label, sizeof(label), "%s | %d sunk", player(), sunk); break;
      case Phase::foul:
        snprintf(label, sizeof(label), "%s %s: place cue", player(), match.foul == Foul::scratch ? "scratch" : "foul");
        break;
      case Phase::over:
        snprintf(label, sizeof(label), "%s wins | Play again", match.winner == 0 ? "P1" : match.vsCpu ? "CPU" : "P2");
        break;
      case Phase::aim:
        snprintf(label, sizeof(label), "%s | %s", player(), match.breaking ? "Break" : match.validTarget(8) ? "8-ball" : kind);
        break;
    }
    caption(label);
  }

  void paint() {
    screen.fillScreen(BG);
    Area dirtyArea;
    const bool clean = E_PAPER && (partialFrames >= 36 && match.phase != Phase::rolling && match.phase != Phase::power);
    if (full || clean) dirtyArea.add(0, 0, screen.width(), screen.height());
    int sunk = 0;
    if (match.phase == Phase::menu) paintMenu();
    else {
      rect(left, top, right-left, bottom-top);
      rect(left-3, top-3, right-left+6, bottom-top+6);
      for (const auto &p : pockets) circle(p.x, p.y, 4.9f, INK);
      const auto guide = drawGuide();
      dirtyArea.add(renderedGuide); dirtyArea.add(guide);
      renderedGuide = guide;
      for (int i = 0; i < ballCount; ++i) {
        const auto &b = match.world.balls[i], &old = rendered[i];
        if (i && !b.active) ++sunk;
        if (b.active != old.active || px(b.pos.x) != px(old.pos.x) || py(b.pos.y) != py(old.pos.y)) {
          if (old.active) dirtyArea.add(ballArea(old.pos));
          if (b.active) dirtyArea.add(ballArea(b.pos));
        }
        if (!b.active) continue;
        circle(b.pos.x, b.pos.y, radius, INK);
        if (!i) circle(b.pos.x, b.pos.y, radius * .55f, BG);
        else if (i == 8) circle(b.pos.x, b.pos.y, radius * .28f, BG);
        else if (groupOf(i) == Group::stripes) fill(b.pos.x - radius * .66f, b.pos.y - .6f, 1.32f * radius, 1.2f, BG);
      }
      if (match.phase != renderedPhase || match.turn != renderedTurn || sunk != renderedSunk || match.phase == Phase::power)
        dirtyArea.add(0, py(108), screen.width(), screen.height() - py(108));
      paintStatus(sunk);
    }
    if (!dirtyArea.empty()) {
      const int x = max(0, dirtyArea.x1), y = max(0, dirtyArea.y1);
      presentPool(x, y, min(int(screen.width()) - x, dirtyArea.x2 - x + 1),
        min(int(screen.height()) - y, dirtyArea.y2 - y + 1), clean || full);
      partialFrames = clean || full ? 0 : partialFrames + 1;
    }
    rendered = match.world.balls;
    renderedPhase = match.phase;
    renderedTurn = match.turn;
    renderedSunk = sunk;
    full = dirty = false;
  }
};

PoolGame poolGame;
void setup() { poolGame.begin(); }
void loop() { poolGame.update(); }
`;
