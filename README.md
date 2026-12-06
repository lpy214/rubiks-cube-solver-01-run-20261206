# Rubik's Cube solver

[![make.fun bounty](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/lpy214/rubiks-cube-solver-01-run-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/lpy214/rubiks-cube-solver-01-run-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver written from scratch for [make.fun's "Build the best Rubik's Cube solver, 6 December 2026" bounty](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206). One program answers all 10 cubes of a set in a single run, with short solutions in the half-turn metric.

How it works: a two-phase search, implemented from scratch. Phase 1 drives the cube into the subgroup where all corners and edges are oriented and the middle-slice edges sit in the middle slice, using IDA* over corner twist, edge flip and middle-slice coordinates, pruned by breadth-first tables built at start-up (twist x slice, flip x slice, twist x flip). Phase 2 solves inside that subgroup with a depth-limited DFS over corner permutation, U/D edge permutation and middle-slice permutation, pruned by two more BFS tables. The whole search runs against three axes in turn (the U/D, F/B and R/L axes, by relabelling the cube), and the shortest solution of the three wins. The search counts nodes, never the clock, so two runs write the same bytes. Only Node built-ins are used; nothing is installed and nothing is read from outside the repository.

On the kit's practice set it solves 10/10 cubes, averaging 19.6 moves (6,730 of 10,000 points); the house baseline scores 5,854 on the same set.

Run it locally on the practice set:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Optional: earn referral rewards, a second way to make money: https://make.fun/r/g0cnq9c3
