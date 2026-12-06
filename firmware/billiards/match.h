#ifndef FORGE_POOL_MATCH_H
#define FORGE_POOL_MATCH_H
#ifndef FORGE_POOL_PHYSICS_H
#include "physics.h"
#endif

namespace forge_pool {

enum class Phase { menu, aim, power, rolling, foul, over };
enum class Group { open, solids, stripes };
enum class Foul { none, scratch, noContact, wrongBall, noCushion, softBreak };

inline Group groupOf(int id) {
  if (id >= 1 && id <= 7) return Group::solids;
  if (id >= 9 && id <= 15) return Group::stripes;
  return Group::open;
}

struct Match {
  World world;
  Phase phase = Phase::menu;
  Group groups[2] = {Group::open, Group::open};
  Foul foul = Foul::none;
  int turn = 0, winner = -1;
  bool vsCpu = false, breaking = true, onEight = false;

  void start(bool cpu) {
    *this = {};
    vsCpu = cpu;
    world.rack();
    phase = Phase::aim;
  }

  int remaining(Group group) const {
    int count = 0;
    for (int id = 1; id < ballCount; ++id) {
      if (id != 8 && world.balls[id].active && (group == Group::open || groupOf(id) == group)) ++count;
    }
    return count;
  }

  bool validTarget(int id) const {
    if (id <= 0) return false;
    if (breaking) return true;
    if (groups[turn] == Group::open) return id != 8 || remaining(Group::open) == 0;
    return remaining(groups[turn]) == 0 ? id == 8 : groupOf(id) == groups[turn];
  }

  bool shoot(Vec aim, float speed, float spin) {
    if ((phase != Phase::aim && phase != Phase::power) || !world.strike(aim, speed, spin)) return false;
    onEight = !breaking && validTarget(8);
    foul = Foul::none;
    phase = Phase::rolling;
    return true;
  }

  bool placeCue(Vec position) {
    if (phase != Phase::foul || !world.place(0, position)) return false;
    foul = Foul::none;
    phase = Phase::aim;
    return true;
  }

  void step() {
    if (phase != Phase::rolling) return;
    world.step();
    if (!world.moving()) settle();
  }

  void settle() {
    const auto &shot = world.shot;
    const bool scratch = shot.pocketed(0);
    bool objectPotted = false;
    for (int i = 0; i < shot.count; ++i) if (shot.sinks[i] != 0) objectPotted = true;
    const auto group = groups[turn];
    int rails = 0;
    for (int i = 1; i < ballCount; ++i) if (shot.rails & (1u << i)) ++rails;

    if (scratch) foul = Foul::scratch;
    else if (shot.firstContact < 0) foul = Foul::noContact;
    else if (!breaking && (onEight ? shot.firstContact != 8
                                   : shot.firstContact == 8 || (group != Group::open && groupOf(shot.firstContact) != group))) foul = Foul::wrongBall;
    else if (breaking && !objectPotted && rails < 4) foul = Foul::softBreak;
    else if (!objectPotted && !shot.cushionAfterContact) foul = Foul::noCushion;
    else foul = Foul::none;

    if (shot.pocketed(8)) {
      if (!breaking) {
        winner = onEight && foul == Foul::none ? turn : 1 - turn;
        phase = Phase::over;
        return;
      }
      world.respot(8, {156, 57});
    }

    bool keepTurn = false;
    if (foul == Foul::none) {
      for (int i = 0; i < shot.count; ++i) {
        const auto pocketed = groupOf(shot.sinks[i]);
        if (pocketed == Group::open) continue;
        if (!breaking && groups[turn] == Group::open) {
          groups[turn] = pocketed;
          groups[1-turn] = pocketed == Group::solids ? Group::stripes : Group::solids;
        }
        if (breaking || groups[turn] == pocketed) keepTurn = true;
      }
    }
    breaking = false;
    if (!keepTurn) turn = 1 - turn;
    if (foul != Foul::none) world.balls[0] = {};
    phase = foul == Foul::none ? Phase::aim : Phase::foul;
  }
};

struct Plan { Vec direction = {1, 0}; float speed = 220; };

inline bool clearLine(const World &world, Vec from, Vec to, int a, int b) {
  const Vec line = to - from;
  const float len2 = line.dot(line);
  if (len2 < .001f) return false;
  for (int i = 0; i < ballCount; ++i) {
    if (i == a || i == b || !world.balls[i].active) continue;
    const Vec offset = world.balls[i].pos - from;
    const float t = std::clamp(offset.dot(line) / len2, 0.f, 1.f);
    if ((offset - line * t).length() < 2 * radius) return false;
  }
  return true;
}

inline Plan planCpu(const Match &match) {
  const auto &world = match.world;
  const Vec cue = world.balls[0].pos;
  if (match.breaking) return {world.balls[1].pos - cue, maxShot};
  Plan plan;
  float best = 10000, nearest = 10000;
  for (int i = 1; i < ballCount; ++i) {
    if (!world.balls[i].active || !match.validTarget(i)) continue;
    const Vec object = world.balls[i].pos;
    const Vec direct = object - cue;
    const float distance = direct.length();
    if (best == 10000 && distance < nearest && clearLine(world, cue, object, 0, i)) {
      nearest = distance;
      plan = {direct, 230};
    }
    for (const auto &pocket : pockets) {
      const Vec route = pocket - object;
      const float routeLength = route.length();
      if (routeLength < .1f || !clearLine(world, object, pocket, 0, i)) continue;
      const Vec line = route * (1 / routeLength);
      const Vec ghost = object - line * (2 * radius);
      if (!world.clearSpot(ghost + line * -.5f, 0)) continue;
      const Vec shot = ghost - cue;
      const float length = shot.length();
      if (length < 1 || !clearLine(world, cue, ghost, 0, i)) continue;
      const float cut = (shot * (1 / length)).dot(line);
      if (cut < .45f) continue;
      const float cost = length + routeLength / cut;
      if (cost < best) {
        best = cost;
        plan = {shot, std::clamp(105 + cost, 165.f, maxShot)};
      }
    }
  }
  if (best == 10000 && nearest == 10000) {
    for (int i = 1; i < ballCount; ++i) {
      if (!world.balls[i].active || !match.validTarget(i)) continue;
      const Vec direct = world.balls[i].pos - cue;
      if (direct.length() < nearest) { nearest = direct.length(); plan = {direct, 260}; }
    }
  }
  return plan;
}

}
#endif
