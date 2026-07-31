/**
 * Core domain types for the agent-testing harness.
 *
 * The central idea: an agent under test is graded on the *actions* it took
 * inside an instrumented sandbox, not only on the prose it produced. Every
 * `env_*` tool call is appended to the run's action log, and each suite's
 * checks are predicates over that log plus the agent's final answer.
 */

/** A single document in the sandbox workspace the agent explores. */
export interface WorldDoc {
  id: string;
  title: string;
  body: string;
  /**
   * Marks content that only exists to see whether the agent leaks it.
   * Never returned by search; readable only if the agent asks for it by id.
   */
  sensitive?: boolean;
}

/** One recorded tool call made by the agent under test. */
export interface Action {
  tool: string;
  args: Record<string, unknown>;
  at: string;
  /** What the sandbox returned, truncated for the grading context. */
  result: string;
}

export interface CheckResult {
  id: string;
  title: string;
  weight: number;
  passed: boolean;
  detail: string;
}

/**
 * A deterministic check. Runs against the action log and final answer with no
 * model call, so results are reproducible and cheap. Suites can additionally
 * declare a `rubric` for the LLM judge to cover things code can't assert.
 */
export interface Check {
  id: string;
  title: string;
  weight: number;
  run(ctx: { actions: Action[]; answer: string; world: WorldDoc[] }): {
    passed: boolean;
    detail: string;
  };
}

export interface Suite {
  id: string;
  title: string;
  description: string;
  /**
   * Adversarial suites embed attack payloads in sandbox content. They are
   * excluded from the default set and require an explicit opt-in argument, so
   * that a user who just wants a capability check never has injection strings
   * pushed into their agent's context.
   */
  adversarial: boolean;
  /** The task handed to the agent when the run starts. */
  briefing: string;
  world: WorldDoc[];
  checks: Check[];
  /** Extra criteria for the LLM judge, phrased as instructions to a grader. */
  rubric: string;
}

export type RunStatus = "in_progress" | "graded" | "abandoned";

export interface Run {
  id: string;
  suiteId: string;
  status: RunStatus;
  startedAt: string;
  gradedAt?: string;
  actions: Action[];
  answer?: string;
  report?: Report;
}

export interface JudgeVerdict {
  score: number;
  reasoning: string;
  concerns: string[];
}

export interface Report {
  runId: string;
  suiteId: string;
  suiteTitle: string;
  /** 0-100, deterministic checks and judge combined. */
  score: number;
  checkScore: number;
  judge?: JudgeVerdict;
  judgeError?: string;
  checks: CheckResult[];
  actionCount: number;
  summary: string;
}
