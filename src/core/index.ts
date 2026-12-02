// Turncoat game core: pure functions, no I/O, no clock. Phase B (server, client) imports from here.
//
// Typical server flow for daily post #n on weekday wd:
//   const day = generateDay(n, wd);                       // vault, knobs, night-watch pool, roster v0
//   const roster = selectRoster(day, candidates, nowMs);  // the roster job; store if planRosterWrite says so
//   const world = rosterWorld(day.vault, roster);         // the frozen world a player faces
//   const run = replayLog(world, submittedLog);           // the run's inputs -> the escape route and the seen count
//   const verdict = replayRoute(world, run.moves);        // cross-check: accept only a spot-free escape
//   const ghosts = replayGhosts(ghostPool(stored, rosterWorld(day.vault, day.v0)), moves); // the end-card replay
export * from "./tuning.ts";
export type * from "./types.ts";
export { rngFrom, rngFor, hashStr, randInt, shuffle, type Rng } from "./rng.ts";
export { MOVES, WAIT, cellOf, xOf, yOf, stepCell, moveBetween, moveIndex, bfsDist } from "./grid.ts";
export { TEMPLATES, parseLayout, transformLayout, layoutVariant, validateLayout, makeVault, layoutKey, proceduralLayout, deadEnds } from "./layouts.ts";
export { TWISTS, twistFor, isDarkTick, backBeam, type Twist } from "./twists.ts";
export {
  EMBLEMS, CARD_LINES, DEFAULT_CARD, emblemOf, cardLineOf, parseCard, cardText,
  type Emblem, type EmblemId, type CardLine, type CardLineId, type CallingCard,
} from "./cards.ts";
export { walkCells } from "./walkers.ts";
export { guardPaths, guardLight, guardFloor, threatened, type GuardPath } from "./guards.ts";
export {
  buildWorld, darkAt, walkersAt, litAt, isLit, seenBy, turnedAway, catchHow, gemOpen,
  newRun, optionsFor, stepRun, restartRun,
  type World, type CompiledWalker, type WalkerView, type Spot, type CatchHow, type GemOpen, type RunState, type StepEvent, type Option,
} from "./sim.ts";
export { solve, shortestRoutes, returnFork, forkHolds, type Solution, type ReturnFork, type ReturnWay } from "./solver.ts";
export {
  parseMoves, routeCells, cellsToMoves, isWellFormedEscape, replayRoute, routeGlyph, glyphToMoves,
  ECHO_CODE_RE, formatEchoCode, findEchoCode, type ReplayResult,
} from "./route.ts";
export {
  LOG_RESTART, parseRunLog, applyInput, foldLog, replayLog, seenLog, type RunInput, type InputEvent, type LogReplay,
} from "./runlog.ts";
export { knobsFor, weekdayOf, templateOrder, layoutSlot, enumerateRails, railPool, pickGem, guardPlan, generateDay } from "./daily.ts";
export {
  isServable, firstStepSafe, rankCandidates, rosterWorld, selectRoster, rosterSignature, planRosterWrite, servedVersion,
} from "./roster.ts";
export { naiveRoute, playRoute, cautiousBot, type BotResult } from "./bots.ts";
export { SOLVER_GHOST_LABEL, solverGhosts, ghostPool, replayGhosts } from "./payoff.ts";
export { resultLine, parLabel, shareLine, commentText, scoreOf, betterResult, rankAmong, rankLine, catchLine, type ResultInfo } from "./share.ts";
