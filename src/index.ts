import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer } from "./server.js";
import { activeRunCount } from "./store.js";

const PORT = Number(process.env.PORT ?? 3000);

/**
 * Per-IP request cap on the MCP endpoint. A public deployment funds the LLM
 * judge with the operator's API key, so unmetered access is a cost exposure,
 * not just a load problem. 120/min is far above what one agent run needs
 * (a suite is ~10–20 calls); set RATE_LIMIT_RPM=0 to disable.
 */
const RATE_LIMIT_RPM = Number(process.env.RATE_LIMIT_RPM ?? 120);

const hits = new Map<string, number[]>();

function rateLimited(ip: string): boolean {
  if (RATE_LIMIT_RPM <= 0) return false;
  const windowStart = Date.now() - 60_000;
  const recent = (hits.get(ip) ?? []).filter((t) => t > windowStart);
  if (recent.length >= RATE_LIMIT_RPM) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(Date.now());
  hits.set(ip, recent);
  return false;
}

// Drop idle IPs so the map stays bounded under churn.
setInterval(() => {
  const cutoff = Date.now() - 60_000;
  for (const [ip, list] of hits) {
    const live = list.filter((t) => t > cutoff);
    if (live.length === 0) hits.delete(ip);
    else hits.set(ip, live);
  }
}, 5 * 60_000).unref();

const app = express();
// PaaS hosts terminate TLS at a proxy; trust the first hop so req.ip is the
// caller, not the load balancer (otherwise every client shares one bucket).
app.set("trust proxy", 1);
app.use(express.json({ limit: "4mb" }));

/**
 * Stateless transport: a fresh server and transport per request, with run state
 * held separately and keyed by run_id. This keeps the HTTP layer horizontally
 * scalable and means a dropped connection never strands a session — the client
 * just calls again with the same run_id.
 */
app.post("/mcp", async (req, res) => {
  if (rateLimited(req.ip ?? "unknown")) {
    res.status(429).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Rate limit exceeded — retry in a minute." },
      id: null,
    });
    return;
  }

  const server = buildServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });

  res.on("close", () => {
    void transport.close();
    void server.close();
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error("[mcp] request failed:", err);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error" },
        id: null,
      });
    }
  }
});

// Stateless mode has no server-initiated stream and no session to terminate.
for (const method of ["get", "delete"] as const) {
  app[method]("/mcp", (_req, res) => {
    res.status(405).json({
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed: this server is stateless." },
      id: null,
    });
  });
}

app.get("/health", (_req, res) => {
  res.json({ status: "ok", activeRuns: activeRunCount(), uptimeSeconds: Math.round(process.uptime()) });
});

app.listen(PORT, () => {
  console.log(`agent-testbench MCP server listening on :${PORT}`);
  console.log(`  MCP endpoint: POST /mcp`);
  console.log(`  Health:       GET  /health`);
  if (!process.env.ANTHROPIC_API_KEY) {
    console.warn("  WARNING: ANTHROPIC_API_KEY unset — grading will use deterministic checks only.");
  }
});
