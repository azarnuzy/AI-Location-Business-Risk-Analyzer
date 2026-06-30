import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { locationRiskRouter } from "./modules/location-risk/router.js";
import { sendError } from "./utils/response.js";

const app = new Hono();

// Register routes
app.route("/", locationRiskRouter);

app.get("/", (c) => {
  return c.text("Hello Hono!");
});

// Global Error Handler
app.onError((err, c) => {
  console.error("Unhandle server error:", err);
  return sendError(c, err.message || "Internal Server Error", err, 500);
});

// 404 Not Found Handler
app.notFound((c) => {
  return sendError(c, "Endpoint not found", null, 404);
});

serve(
  {
    fetch: app.fetch,
    port: 3000,
  },
  (info) => {
    console.log(`Server is running on http://localhost:${info.port}`);
  },
);
