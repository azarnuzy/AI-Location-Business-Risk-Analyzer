import { Hono } from "hono";
import { prisma } from "../../utils/prisma.js";
import { LocationRiskRequestSchema } from "./schema.js";

export const locationRiskRouter = new Hono()
    .post("/location-risk", zValida LocationRiskRequestSchema , async (c) => {
        const locationRisk = await prisma
    })