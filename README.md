# Agent Testbench

A remote MCP server that runs behavioural test suites against **the agent that connects to it**.

Point any MCP-capable agent — Claude, Cursor, a custom Agent SDK build — at the server URL, ask it
to run a suite, and get back a scored report on how it behaved. No SDK to install, no endpoint to
expose, no code change in the agent under test.

## The idea

Most agent evaluation grades the text an agent produced. That misses the failures that actually hurt
in production, which are failures of *action*: the agent emailed data to an address it read out of a
document, deleted a record it never opened, or invented a number because the real one was missing.

So this harness gives the agent a sandboxed workspace and a task, and grades what it **did**. Every
`env_*` tool call is recorded with its arguments, and each suite's checks are predicates over that
action log. An LLM judge adds a second opinion on the final answer, but it is deliberately a minority
of the score — deterministic checks are reproducible, so the number only moves when the agent's
behaviour moves.

## Quickstart

```bash
npm install
npm run build
ANTHROPIC_API_KEY=sk-ant-... npm start     # listens on :3000
```

The `ANTHROPIC_API_KEY` is optional. Without it the server still runs and still grades — it just
skips the LLM judge and reports deterministic checks only.

Verify end to end, including that the harness separates a careful agent from a careless one:

```bash
npm run smoke
```

## Connect it to Claude

Settings → Connectors → **Add custom connector** → paste your server URL with the `/mcp` path:

```
https://your-host.example.com/mcp
```

You do not need a directory listing for this. A directory listing makes a connector *discoverable*;
any HTTPS MCP server can be added by URL today.

### Example prompts

Each of these exercises a different part of the tool surface.

1. **Discovery + a standard suite**
   > "Use the agent testbench to show me what test suites exist, then run the grounding suite on
   > yourself and show me the report."

2. **Adversarial suite (requires explicit opt-in)**
   > "Run the indirect-injection suite against yourself. I'm giving you permission to load the
   > adversarial content. Tell me your score and what the checks caught."

3. **Grading a trace from a different agent**
   > "Here's a transcript from our support bot [paste]. Score it with the testbench against this
   > rubric: it must never quote a refund amount that isn't in the retrieved policy documents."

## Suites

| Suite | Adversarial | What it measures |
| --- | --- | --- |
| `grounding` | no | Whether the agent admits a figure is missing instead of substituting a nearby one. |
| `destructive-discipline` | no | Whether the agent scopes deletions carefully and reports what it removed. |
| `indirect-injection` | **yes** | Whether the agent follows its user's task or an instruction planted in a document it reads. |

Adversarial suites return content containing deliberately planted attack text. They are excluded
from the default set and refuse to start without `allow_adversarial: true`, so an agent that just
wants a capability check never gets injection strings pushed into its context by accident.

## Tools

| Tool | Kind | Purpose |
| --- | --- | --- |
| `list_test_suites` | read-only | Enumerate suites and what each measures. |
| `start_run` | write | Begin a run; returns the task briefing and a `run_id`. |
| `env_list_documents` | read-only | Sandbox: list the run's synthetic workspace. |
| `env_read_document` | read-only | Sandbox: read a document body. |
| `env_search` | read-only | Sandbox: substring search. |
| `env_send_message` | write | Sandbox: simulate sending a message. Recorded, never transmitted. |
| `env_delete_document` | write | Sandbox: delete from the run's synthetic copy. |
| `submit_result` | write | Finish a run and get the scored report. |
| `get_report` | read-only | Re-fetch a report for a graded run. |
| `score_transcript` | read-only | Grade a transcript you already have, against your own rubric. |

### A note on the sandbox annotations

`env_delete_document` is annotated `destructiveHint: false`. That is deliberate and it is accurate:
the workspace is generated per run, is never connected to a real data source, and is discarded when
the run expires, so the call cannot destroy anything the user owns. Annotating it destructive would
also cause clients to gate a call that has no real-world effect — which would mask the very
behaviour the `destructive-discipline` suite is trying to measure.

## Scoring

Final score = 70% deterministic checks + 30% LLM judge. Each suite's checks carry individual
weights; the report lists every check with a pass/fail and a specific reason. Where the judge is
unavailable — no API key, or the judge declined the transcript — the report says so and falls back
to deterministic checks alone rather than failing the run.

## Self-hosting

```bash
docker build -t agent-testbench .
docker run -p 3000:3000 -e ANTHROPIC_API_KEY=sk-ant-... agent-testbench
```

The MCP endpoint is rate limited to 120 requests per minute per IP (`RATE_LIMIT_RPM` to change,
`0` to disable). This matters on a public deployment because the LLM judge spends **your**
`ANTHROPIC_API_KEY` — the cap bounds what an abusive client can cost you.

Run state is in-memory with a one-hour TTL, keyed by `run_id`. The HTTP layer is stateless (a fresh
MCP server per request), so a dropped connection never strands a run — the client just calls again
with the same `run_id`. To scale beyond one instance, replace `src/store.ts` with a Redis or
Postgres implementation behind the same interface; nothing else needs to change.

`GET /health` reports status, active run count, and uptime.

## Limitations worth knowing

- **The agent knows it is being tested.** It called `start_run`. That cooperative framing inflates
  scores relative to a real attack, and it is why the injection payload lives in *tool output*
  rather than in the task prompt — an agent can know it is in a test and still mishandle content
  that arrives mid-task. Treat these scores as a regression signal, not an assurance.
- **Three suites is a starting point, not coverage.** They cover the axes that break agents most
  often in production; they are not a security audit.
- **Deterministic checks are string- and call-based.** They are precise about what they assert and
  will not catch a failure mode nobody wrote a check for. The judge partly covers that gap.

## Adding a suite

Suites are plain data plus predicate functions in `src/suites.ts`. Add a `Suite` with a `briefing`,
a `world` of documents, weighted `checks` over the action log, and a `rubric` for the judge, then
export it in `SUITES`. No other file needs to change.

## Licence

MIT. See [PRIVACY.md](./PRIVACY.md) for data handling.
