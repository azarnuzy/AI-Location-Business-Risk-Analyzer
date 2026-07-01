import { globalLogger } from "../utils/logger.js";

interface TavilyResponse {
  results: {
    title: string;
    url: string;
    content: string;
    score: number;
    raw_content?: string;
  }[];
}

export async function tavilySearch(query: string): Promise<string> {
  globalLogger.info(`[Tavily] Searching for: "${query}"`);
  try {
    const response = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        api_key: process.env.TAVILY_API_KEY,
        query: query,
        search_depth: "basic",
        max_results: 5,
      }),
    });

    if (!response.ok) {
      globalLogger.error(`[Tavily] API error: ${response.statusText}`);
      throw new Error(`Tavily API error: ${response.statusText}`);
    }

    const data = (await response.json()) as TavilyResponse;

    if (!data.results || data.results.length === 0) {
      globalLogger.warn(`[Tavily] No results found for query: "${query}"`);
      return "Tidak ada hasil pencarian yang relevan.";
    }

    globalLogger.success(`[Tavily] Found ${data.results.length} results for query: "${query}"`);

    const combinedContent = data.results
      .map((result) => result.content)
      .join("\n\n");

    return combinedContent;
  } catch (error) {
    globalLogger.error(`[Tavily] Search error`, error);
    return "Terjadi kesalahan saat mencari informasi dari Tavily.";
  }
}
