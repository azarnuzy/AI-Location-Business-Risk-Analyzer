import "dotenv/config";
import { OpenAIClient } from "@anvia/openai";

export const openaiClient = new OpenAIClient({
  apiKey: process.env.OPENROUTER_API_KEY,
  baseUrl: "https://openrouter.ai/api/v1",
});

export const model = openaiClient.completionModel(
  "google/gemini-2.5-flash-lite",
);
