import { Queue } from "bullmq";
import { Redis } from "ioredis";

const connection = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", {
  maxRetriesPerRequest: null,
});

export const ingestionQueue = new Queue("ingestion", { connection });
export const backtestQueue = new Queue("backtest", { connection });
export const executionQueue = new Queue("execution", { connection });
export const signalQueue = new Queue("signal", { connection });
export const reconcileQueue = new Queue("reconcile", { connection });
export const schedulerQueue = new Queue("scheduler", { connection });

export { connection, connection as redisConnection };
