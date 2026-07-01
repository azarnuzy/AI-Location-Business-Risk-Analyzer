import { Hono } from "hono";
import { LocationRiskRequestSchema } from "./schema.js";
import { zValidator } from "@hono/zod-validator";
import {
  createLocationRiskHandler,
  getLocationRiskDetailHandler,
  getLocationRiskListHandler,
  getLocationRiskReportHandler,
} from "./controller.js";

export const locationRiskRouter = new Hono()
  .get("/location-risk", getLocationRiskListHandler)
  .get("/location-risk/:id", getLocationRiskDetailHandler)
  .get("/location-risk/:id/report", getLocationRiskReportHandler)
  .post(
    "/location-risk",
    zValidator("json", LocationRiskRequestSchema),
    createLocationRiskHandler,
  );
