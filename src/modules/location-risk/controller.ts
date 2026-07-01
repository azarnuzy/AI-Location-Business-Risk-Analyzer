import { Context } from "hono";
import { aiLocationRiskQueue } from "../../utils/queue.js";
import { sendError, sendSuccess } from "../../utils/response.js";
import {
  createLocationRisk,
  getLocationRiskById,
  getLocationRisks,
} from "./services.js";
import type { z } from "zod";
import type { LocationRiskRequestSchema } from "./schema.js";

export async function getLocationRiskListHandler(c: Context) {
  const page = parseInt(c.req.query("page") || "1");
  const limit = parseInt(c.req.query("limit") || "10");

  const { locationRisk, total } = await getLocationRisks(page, limit);

  return sendSuccess(
    c,
    { locationRisk },
    "Successfully retrieved location risks",
    200,
    { page, limit, total }
  );
}

export async function getLocationRiskDetailHandler(c: Context) {
  const idStr = c.req.param("id");
  if (!idStr) return sendError(c, "ID is required", null, 400);
  const id = parseInt(idStr);
  const locationRisk = await getLocationRiskById(id);

  if (!locationRisk) {
    return sendError(c, "Location risk not found", null, 404);
  }

  return sendSuccess(
    c,
    { locationRisk },
    "Successfully retrieved location risk",
    200
  );
}

export async function getLocationRiskReportHandler(c: Context) {
  const idStr = c.req.param("id");
  if (!idStr) return sendError(c, "ID is required", null, 400);
  const id = parseInt(idStr);
  const locationRisk = await getLocationRiskById(id);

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
    200
  );
}

export async function createLocationRiskHandler(c: Context) {
  const body = c.req.valid("json" as never) as z.infer<typeof LocationRiskRequestSchema>;

  const locationRisk = await createLocationRisk({
    locationName: body.locationName,
    businessType: body.businessType,
    targetSegment: body.targetSegment,
    investmentScale: body.investmentScale,
    additionalContext: body.additionalContext,
  });

  await aiLocationRiskQueue.add(
    "location-risk",
    {
      locationRiskId: locationRisk.id,
      locationName: body.locationName,
      businessType: body.businessType,
      targetSegment: body.targetSegment,
      investmentScale: body.investmentScale,
      additionalContext: body.additionalContext,
      radiusMeters: body.radiusMeters,
    },
    {
      attempts: 3,
      backoff: { type: "exponential", delay: 5000 },
    },
  );

  return sendSuccess(
    c,
    { locationRiskId: locationRisk.id },
    "Location risk is on queue",
    201
  );
}
