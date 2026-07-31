import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer } from "./server.js";
import { activeRunCount } from "./store.js";

const PORT = Number(process.env.PORT ?? 3000);

const app = express();
app.use(express.json({ limit: "4mb" }));

/**
 * Stateless transport: a fresh server and transport per request, with run state
 * held separately and keyed by run_id. This keeps the HTTP layer horizontally
 * scalable and means a dropped connection never strands a session — the client
 * just calls again with the same run_id.
 */
app.post("/mcp", async (req, res) => {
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
