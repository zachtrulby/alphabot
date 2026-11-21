#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { PrismaClient } from "@alphabot/db";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { strategyProfileSchema } from "@alphabot/core-domain";

const prisma = new PrismaClient();
const workspaceId = process.env.ALPHABOT_WORKSPACE_ID ?? "";
const mcpToken = process.env.ALPHABOT_MCP_TOKEN ?? "";

const redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", {
  maxRetriesPerRequest: null,
});
const backtestQueue = new Queue("backtest", { connection: redis });
const executionQueue = new Queue("execution", { connection: redis });

function assertWorkspace(token: string | undefined) {
  if (!workspaceId) throw new Error("ALPHABOT_WORKSPACE_ID is required");
  if (mcpToken && token !== mcpToken) throw new Error("Invalid MCP token");
}

const server = new McpServer({ name: "alphabot", version: "0.0.1" });

server.tool(
  "list_venues",
  { token: z.string().optional() },
  async ({ token }) => {
    assertWorkspace(token);
    const rows = await prisma.venueConnection.findMany({
      where: { workspaceId },
      orderBy: { createdAt: "desc" },
      select: { id: true, venueKind: true, label: true, lastValidatedAt: true },
    });
    return { content: [{ type: "text" as const, text: JSON.stringify({ venues: rows }, null, 2) }] };
  },
);

server.tool(
  "get_portfolio_state",
  { token: z.string().optional() },
  async ({ token }) => {
    assertWorkspace(token);
    const paper = await prisma.paperPortfolio.findUnique({ where: { workspaceId } });
    const active = await prisma.strategyProfile.findFirst({
      where: { workspaceId, isActive: true },
    });
    const profile = active ? strategyProfileSchema.safeParse(active.configJson) : null;
    const payload = {
      cashUsd: paper ? Number(paper.cashUsd) : null,
      positions: paper?.positions ?? [],
      activeProfile: profile?.success ? profile.data.name : null,
    };
    return { content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }] };
  },
);

server.tool(
  "run_backtest",
  {
    token: z.string().optional(),
    strategyProfileId: z.string(),
    seed: z.number().int().optional(),
  },
  async ({ token, strategyProfileId, seed }) => {
    assertWorkspace(token);
    const sp = await prisma.strategyProfile.findFirst({
      where: { id: strategyProfileId, workspaceId },
    });
    if (!sp) throw new Error("Strategy profile not found");
    const job = await backtestQueue.add("run", { workspaceId, strategyProfileId: sp.id, seed });
    return { content: [{ type: "text" as const, text: JSON.stringify({ jobId: job.id, status: "queued" }) }] };
  },
);

server.tool(
  "propose_order_intent",
  {
    token: z.string().optional(),
    symbol: z.string(),
    side: z.enum(["buy", "sell"]),
    notionalUsd: z.number().positive(),
  },
  async ({ token, symbol, side, notionalUsd }) => {
    assertWorkspace(token);
    const intent = await prisma.orderIntent.create({
      data: { workspaceId, symbol, side, notionalUsd, status: "pending" },
    });
    await executionQueue.add("execute", { orderIntentId: intent.id });
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify({
            id: intent.id,
            status: "pending",
            note: "Executor applies policy",
          }),
        },
      ],
    };
  },
);

server.tool(
  "fetch_sentiment_snapshot",
  { token: z.string().optional(), symbol: z.string().optional() },
  async ({ token, symbol }) => {
    assertWorkspace(token);
    const rows = await prisma.sentimentSnapshot.findMany({
      where: { workspaceId, ...(symbol ? { symbol } : {}) },
      orderBy: { ts: "desc" },
      take: 25,
    });
    return { content: [{ type: "text" as const, text: JSON.stringify({ snapshots: rows }, null, 2) }] };
  },
);

server.tool(
  "explain_last_decision",
  { token: z.string().optional(), limit: z.number().int().min(1).max(50).optional() },
  async ({ token, limit }) => {
    assertWorkspace(token);
    const ws = await prisma.workspace.findUnique({ where: { id: workspaceId } });
    if (!ws) throw new Error("Workspace not found");
    const events = await prisma.auditEvent.findMany({
      where: { userId: ws.userId },
      orderBy: { createdAt: "desc" },
      take: limit ?? 10,
    });
    return { content: [{ type: "text" as const, text: JSON.stringify({ events }, null, 2) }] };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
