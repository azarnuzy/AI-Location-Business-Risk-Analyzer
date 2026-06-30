import { Redis } from "ioredis";
// Menggunakan named import ( { Redis } ) untuk mencegah error TypeScript di mode NodeNext
export const redis = new Redis(process.env.REDIS_URL);
