import type { ConnectionOptions } from "bullmq";

export const AILOCATIONRISK_QUEUE_NAME = "ai-location-risk-tasks";

export const connection: ConnectionOptions = {
  host: process.env.REDIS_HOST || "localhost",
  port: process.env.REDIS_PORT ? parseInt(process.env.REDIS_PORT, 10) : 6379,
  db: process.env.REDIS_DB ? parseInt(process.env.REDIS_DB, 10) : 0,
  maxRetriesPerRequest: null,
};
