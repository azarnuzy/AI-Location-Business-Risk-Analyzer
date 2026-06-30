import { Redis } from "ioredis";
import { connection } from "./queue-config.js";

export const redis = new Redis(connection as any);
