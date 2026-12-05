#include "../firmware/billiards/match.h"
#include <cmath>
#include <cstdlib>
#include <iostream>

using namespace forge_pool;

void check(bool condition, const char *message) {
  if (condition) return;
  std::cerr << "FAIL " << message << '\n';
  std::exit(1);
}

void collisions() {
  World world;
  check(world.place(0, {60, 57}), "place cue");
  check(world.place(1, {95, 57}), "place object");
  check(world.strike({1, 0}, maxShot, 0), "strike near maximum speed");
  for (int i = 0; i < 18; ++i) world.step();
  check(world.shot.firstContact == 1, "substeps prevent a fast shot tunneling through an object");
  check(world.balls[1].vel.x > 300 && world.balls[0].vel.x < 30, "head-on contact transfers momentum");
  check(world.balls[0].pos.x < world.balls[1].pos.x, "ball order is preserved");
}

void cushionsAndSpin() {
  World plain, english;
  plain.place(0, {185, 57});
  english.place(0, {185, 57});
  plain.strike({1, 0}, 290, 0);
  english.strike({1, 0}, 290, .75f);
  for (int i = 0; i < 24; ++i) { plain.step(); english.step(); }
  check(plain.balls[0].vel.x < 0 && (plain.shot.rails & 1), "right cushion reflects and records impact");
  check(std::abs(plain.balls[0].vel.y) < .01f && std::abs(english.balls[0].vel.y) > 2, "side spin changes cushion exit");
}

void pocketsAndFriction() {
  World world;
  world.place(0, {120, 32});
  world.strike({0, -1}, 100, 0);
  for (int i = 0; i < 30; ++i) world.step();
  check(!world.balls[0].active && world.shot.pocketed(0), "center pocket records a scratch");
  world.place(0, {60, 60});
  world.strike({1, 0}, 42, 0);
  for (int i = 0; i < 210; ++i) world.step();
  check(!world.moving(), "cloth friction stops a slow ball");
  check(world.balls[0].pos.x > 83 && world.balls[0].pos.x < 95, "fixed-tick friction gives bounded travel");
}

void rules() {
  Match match;
  match.start(false);
  match.world.shot.firstContact = 1;
  match.world.shot.rails = (1 << 1) | (1 << 2) | (1 << 3);
  match.settle();
  check(match.phase == Phase::foul && match.foul == Foul::softBreak && match.turn == 1, "illegal break hands ball to opponent");
  check(!match.placeCue({156, 57}), "can't place cue on an object ball");
  check(match.placeCue({60, 57}), "legal ball-in-hand resumes aim");

  match.world.shot = {};
  match.world.shot.firstContact = 9;
  match.world.shot.sinks[0] = 9;
  match.world.shot.count = 1;
  match.world.balls[9].active = false;
  match.settle();
  check(match.groups[1] == Group::stripes && match.groups[0] == Group::solids && match.turn == 1, "legal first pocket assigns groups and retains turn");

  match.world.shot = {};
  match.world.shot.firstContact = 1;
  match.world.shot.cushionAfterContact = true;
  match.settle();
  check(match.foul == Foul::wrongBall && match.turn == 0 && match.phase == Phase::foul, "wrong group causes foul");

  match.placeCue({60, 57});
  match.world.shot = {};
  match.world.shot.firstContact = 1;
  match.settle();
  check(match.foul == Foul::noCushion && match.turn == 1, "legal contact must be followed by a rail or pocket");

  match.placeCue({60, 57});
  match.world.shot = {};
  match.world.shot.firstContact = 9;
  match.world.shot.sinks[0] = 8;
  match.world.shot.count = 1;
  match.settle();
  check(match.winner == 0 && match.phase == Phase::over, "early 8-ball loses");

  match.start(true);
  const auto breakPlan = planCpu(match);
  check(breakPlan.direction.x > 0 && breakPlan.speed == maxShot, "CPU plans a full-speed break toward the rack");
  match.breaking = false;
  match.groups[0] = Group::solids;
  for (int i = 1; i < 8; ++i) match.world.balls[i].active = false;
  check(match.shoot({1, 0}, 100, 0) && match.onEight, "only the 8-ball is legal after clearing a group");
  match.world.shot.firstContact = 8;
  match.world.shot.sinks[0] = 8;
  match.world.shot.count = 1;
  match.settle();
  check(match.winner == 0 && match.phase == Phase::over, "legal 8-ball wins");
  match.world.shot.sinks[1] = 0;
  match.world.shot.count = 2;
  match.settle();
  check(match.winner == 1 && match.foul == Foul::scratch, "scratching on an 8-ball pocket loses");
}

int main() {
  collisions();
  std::cout << "PASS high-speed ball collisions and momentum transfer\n";
  cushionsAndSpin();
  std::cout << "PASS cushion reflection and side spin\n";
  pocketsAndFriction();
  std::cout << "PASS pockets and cloth friction\n";
  rules();
  std::cout << "PASS break, groups, fouls, ball-in-hand, 8-ball outcomes, and CPU break plan\n";
}
