#ifndef FORGE_POOL_PHYSICS_H
#define FORGE_POOL_PHYSICS_H

#include <algorithm>
#include <array>
#include <cmath>
#include <cstdint>

namespace forge_pool {

constexpr float left = 7, right = 233, top = 7, bottom = 107;
constexpr float radius = 3.85f, pocketRadius = 7.7f;
constexpr float tick = 1.f / 120;
constexpr float maxShot = 430;
constexpr int ballCount = 16;

struct Vec {
  float x = 0, y = 0;
  Vec operator+(Vec b) const { return {x + b.x, y + b.y}; }
  Vec operator-(Vec b) const { return {x - b.x, y - b.y}; }
  Vec operator*(float k) const { return {x * k, y * k}; }
  float dot(Vec b) const { return x * b.x + y * b.y; }
  float length() const { return std::sqrt(dot(*this)); }
};

constexpr std::array<Vec, 6> pockets = {{{left, top}, {120, top}, {right, top},
                                         {left, bottom}, {120, bottom}, {right, bottom}}};

struct Ball {
  Vec pos, vel;
  float spin = 0;
  bool active = false;
};

struct Shot {
  int firstContact = -1;
  bool cushionAfterContact = false;
  uint16_t rails = 0;
  std::array<int, ballCount> sinks{};
  int count = 0;

  bool pocketed(int id) const {
    for (int i = 0; i < count; ++i) if (sinks[i] == id) return true;
    return false;
  }
};

struct World {
  std::array<Ball, ballCount> balls{};
  Shot shot;

  void rack() {
    balls = {};
    balls[0] = {{57, 57}, {}, 0, true};
    constexpr int order[] = {1, 9, 2, 6, 8, 11, 3, 13, 4, 14, 10, 5, 12, 7, 15};
    int index = 0;
    for (int row = 0; row < 5; ++row) {
      for (int col = 0; col <= row; ++col) {
        balls[order[index++]] = {{156 + row * 7.f, 57 + (col - row * .5f) * 8.05f}, {}, 0, true};
      }
    }
    shot = {};
  }

  bool clearSpot(Vec p, int ignore) const {
    if (p.x < left + radius || p.x > right - radius || p.y < top + radius || p.y > bottom - radius) return false;
    for (const auto &pocket : pockets) if ((p - pocket).length() < pocketRadius) return false;
    for (int i = 0; i < ballCount; ++i) {
      if (i != ignore && balls[i].active && (p - balls[i].pos).length() < 2 * radius + .2f) return false;
    }
    return true;
  }

  bool place(int id, Vec position) {
    if (!clearSpot(position, id)) return false;
    balls[id] = {position, {}, 0, true};
    return true;
  }

  bool respot(int id, Vec preferred) {
    if (place(id, preferred)) return true;
    for (int x = 17; x <= 223; x += 9)
      for (int y = 17; y <= 99; y += 9)
        if (place(id, {float(x), float(y)})) return true;
    return false;
  }

  bool strike(Vec direction, float speed, float spin) {
    if (moving() || !balls[0].active || direction.length() < .01f || speed <= 0) return false;
    shot = {};
    const float speedLimit = std::min(speed, maxShot);
    balls[0].vel = direction * (speedLimit / direction.length());
    balls[0].spin = std::clamp(spin, -1.f, 1.f) * speedLimit / radius;
    return true;
  }

  bool moving() const {
    for (const auto &ball : balls) if (ball.active && ball.vel.dot(ball.vel) > 0) return true;
    return false;
  }

  void step() {
    float fastest = 0;
    for (const auto &ball : balls) if (ball.active) fastest = std::max(fastest, ball.vel.length());
    const int substeps = std::max(1, int(std::ceil(fastest * tick / (radius * .4f))));
    const float dt = tick / substeps;
    for (int sub = 0; sub < substeps; ++sub) {
      for (int i = 0; i < ballCount; ++i) advance(i, dt);
      for (int i = 0; i < ballCount; ++i)
        for (int j = i + 1; j < ballCount; ++j) collide(i, j);
    }
  }

private:
  void cushion(Ball &ball, int id, Vec normal) {
    const float approach = ball.vel.dot(normal);
    if (approach >= 0) return;
    const Vec tangent = {-normal.y, normal.x};
    const float slip = ball.vel.dot(tangent) + ball.spin * radius;
    const float drag = std::clamp(slip * .13f, approach * .2f, -approach * .2f);
    ball.vel = ball.vel - normal * (1.78f * approach) - tangent * drag;
    ball.spin -= drag * 2 / radius;
    shot.rails |= uint16_t(1u << id);
    if (shot.firstContact >= 0) shot.cushionAfterContact = true;
  }

  void advance(int id, float dt) {
    auto &ball = balls[id];
    if (!ball.active) return;
    ball.pos = ball.pos + ball.vel * dt;
    const float speed = ball.vel.length();
    ball.vel = speed > 1.4f ? ball.vel * (std::max(0.f, speed - 29 * dt) / speed) : Vec{};
    ball.spin *= 1.f - 1.9f * dt;
    for (const auto &pocket : pockets) {
      if ((ball.pos - pocket).length() < pocketRadius) {
        ball = {};
        shot.sinks[shot.count++] = id;
        return;
      }
    }
    if (ball.pos.x < left + radius) { ball.pos.x = left + radius; cushion(ball, id, {1, 0}); }
    if (ball.pos.x > right - radius) { ball.pos.x = right - radius; cushion(ball, id, {-1, 0}); }
    if (ball.pos.y < top + radius) { ball.pos.y = top + radius; cushion(ball, id, {0, 1}); }
    if (ball.pos.y > bottom - radius) { ball.pos.y = bottom - radius; cushion(ball, id, {0, -1}); }
  }

  void collide(int i, int j) {
    auto &a = balls[i], &b = balls[j];
    if (!a.active || !b.active) return;
    const Vec delta = b.pos - a.pos;
    if (delta.dot(delta) >= 4 * radius * radius) return;
    const float distance = delta.length();
    const Vec normal = distance > .0001f ? delta * (1 / distance) : Vec{1, 0};
    const Vec correction = normal * ((2 * radius - distance) * .5f);
    a.pos = a.pos - correction;
    b.pos = b.pos + correction;
    const Vec relative = b.vel - a.vel;
    const float approach = relative.dot(normal);
    if (approach >= 0) return;
    const float impulse = -approach * .97f;
    const Vec tangent = {-normal.y, normal.x};
    const float slip = relative.dot(tangent) - (a.spin + b.spin) * radius;
    const float drag = std::clamp(-slip / 7.f, -impulse * .13f, impulse * .13f);
    const Vec transfer = normal * impulse + tangent * drag;
    a.vel = a.vel - transfer;
    b.vel = b.vel + transfer;
    a.spin -= drag * 2.5f / radius;
    b.spin -= drag * 2.5f / radius;
    if (i == 0 && shot.firstContact < 0) shot.firstContact = j;
  }
};

}
#endif
