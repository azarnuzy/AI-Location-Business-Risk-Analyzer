import { Hono } from "hono";
import { prisma } from "../../utils/prisma.js";
import { LocationRiskRequestSchema } from "./schema.js";
import { zValidator } from "@hono/zod-validator";
import { aiLocationRiskQueue } from "../../utils/queue.js";
import { sendError, sendSuccess } from "../../utils/response.js";

export const locationRiskRouter = new Hono()
  .get("/location-risk", async (c) => {
    const page = parseInt(c.req.query("page") || "1");
    const limit = parseInt(c.req.query("limit") || "10");
    const skip = (page - 1) * limit;

    const locationRisk = await prisma.locationRisk.findMany({
      take: limit,
      skip,
    });

    const total = await prisma.locationRisk.count();

    return sendSuccess(
      c,
      { locationRisk },
      "Successfully retrieved location risks",
      200,
      {
        page,
        limit,
        total,
      },
    );
  })
  .get("/location-risk/:id", async (c) => {
    const id = parseInt(c.req.param("id"));
    const locationRisk = await prisma.locationRisk.findUnique({
      where: {
        id,
      },
    });

    if (!locationRisk) {
      return sendError(c, "Location risk not found", null, 404);
    }

    return sendSuccess(
      c,
      { locationRisk },
      "Successfully retrieved location risk",
      200,
    );
  })
  .get("/location-risk/:id/report", async (c) => {
    const id = parseInt(c.req.param("id"));
    const locationRisk = await prisma.locationRisk.findUnique({
      where: {
        id,
      },
    });

    if (!locationRisk) {
      return sendError(c, "Location risk not found", null, 404);
    }

    if (!locationRisk.reportPath) {
      return sendError(c, "Report not found", null, 404);
    }

    return sendSuccess(
      c,
      { path: locationRisk.reportPath },
      "Successfully retrieved location risk",
      200,
    );
  })
  .post(
    "/location-risk",
    zValidator("json", LocationRiskRequestSchema),
    async (c) => {
      const body = c.req.valid("json");

      const locationRisk = await prisma.locationRisk.create({
        data: {
          locationName: body.locationName,
          businessType: body.businessType,
          targetSegment: body.targetSegment,
          investmentScale: body.investmentScale,
          additionalContext: body.additionalContext,
        },
      });

      await aiLocationRiskQueue.add("location-risk", {
        locationRiskId: locationRisk.id,
        locationName: body.locationName,
        businessType: body.businessType,
        targetSegment: body.targetSegment,
        investmentScale: body.investmentScale,
        additionalContext: body.additionalContext,
      });

      return sendSuccess(
        c,
        { locationRiskId: locationRisk.id },
        "Location risk is on queue",
        201,
      );
    },
  );
