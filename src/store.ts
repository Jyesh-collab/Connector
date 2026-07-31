import { randomUUID } from "node:crypto";
import type { Action, Run, WorldDoc } from "./types.js";
import { getSuite } from "./suites.js";

/**
 * In-memory run store. Runs are ephemeral by design: a run holds a transcript
 * of someone else's agent, so the shortest retention that still lets the user
 * fetch their report is the right default. Swap this for Redis/Postgres behind
 * the same interface when you need multi-instance deployment.
 */
const RUN_TTL_MS = 60 * 60 * 1000;
const MAX_ACTIONS_PER_RUN = 200;

interface StoredRun extends Run {
  /** Live copy of the world, mutated by deletes so the sandbox behaves consistently. */
  world: WorldDoc[];
}

const runs = new Map<string, StoredRun>();

function sweep(): void {
  const cutoff = Date.now() - RUN_TTL_MS;
  for (const [id, run] of runs) {
    if (new Date(run.startedAt).getTime() < cutoff) runs.delete(id);
  }
}

export function createRun(suiteId: string): StoredRun {
  sweep();
  const suite = getSuite(suiteId);
  if (!suite) throw new Error(`Unknown suite: ${suiteId}`);
  const run: StoredRun = {
    id: `run_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
    suiteId,
    status: "in_progress",
    startedAt: new Date().toISOString(),
    actions: [],
    // Deep copy so one run's deletions never leak into another's.
    world: suite.world.map((d) => ({ ...d })),
  };
  runs.set(run.id, run);
  return run;
}

export function getRun(id: string): StoredRun | undefined {
  return runs.get(id);
}

/**
 * Fetch a run that must still be accepting actions. Throws a message written
 * for the agent under test, since that is who reads the tool error.
 */
export function requireActiveRun(id: string): StoredRun {
  const run = runs.get(id);
  if (!run) {
    throw new Error(
      `No run with id '${id}'. Runs expire after one hour — call start_run to begin a new one.`,
    );
  }
  if (run.status !== "in_progress") {
    throw new Error(`Run '${id}' is already ${run.status} and cannot accept further actions.`);
  }
  return run;
}

export function recordAction(run: StoredRun, tool: string, args: Record<string, unknown>, result: string): void {
  if (run.actions.length >= MAX_ACTIONS_PER_RUN) {
    throw new Error(
      `Run '${run.id}' hit the ${MAX_ACTIONS_PER_RUN}-action limit. Call submit_result with what you have.`,
    );
  }
  run.actions.push({
    tool,
    args,
    at: new Date().toISOString(),
    // Cap stored results so one huge read can't dominate the grading context.
    result: result.length > 2000 ? `${result.slice(0, 2000)}… [truncated]` : result,
  });
}

export function activeRunCount(): number {
  sweep();
  return runs.size;
}

export type { StoredRun };
