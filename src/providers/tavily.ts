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

export const TAVILY_NO_RESULTS_TEXT = "Tidak ada hasil pencarian yang relevan.";

// UMK/UMR baru resmi diumumkan tiap akhir tahun untuk tahun berikutnya, jadi
// pencarian tahun berjalan sering belum terindeks. Mundur maksimal 2 tahun
// sebagai alternatif jika data tahun ini/kemarin belum ditemukan.
const MAX_UMK_YEARS_BACK = 2;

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
      return TAVILY_NO_RESULTS_TEXT;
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

// Jika UMK/UMR tahun berjalan tidak ditemukan, mundur per tahun (maks 2 tahun)
// sebagai alternatif — lebih baik memakai data UMK terdekat daripada tidak sama sekali.
export async function searchUmkWithYearFallback(
  locationName: string,
  currentYear: number,
): Promise<string> {
  for (let yearsBack = 0; yearsBack <= MAX_UMK_YEARS_BACK; yearsBack++) {
    const year = currentYear - yearsBack;
    const result = await tavilySearch(`UMK UMR ${locationName} ${year}`);

    if (result !== TAVILY_NO_RESULTS_TEXT) {
      if (yearsBack === 0) {
        return result;
      }
      globalLogger.warn(
        `[Tavily] Data UMK ${currentYear} tidak ditemukan, memakai data tahun ${year} sebagai alternatif`,
      );
      return `${result}\n\n*(Catatan: data UMK/UMR tahun ${currentYear} tidak ditemukan, ini adalah data tahun ${year} sebagai referensi terdekat.)*`;
    }
  }

  return `Data UMK/UMR tidak ditemukan untuk lokasi ini dalam ${MAX_UMK_YEARS_BACK} tahun terakhir.`;
}

// Jika berita kawasan dengan query spesifik tidak ditemukan, coba query yang
// lebih umum sebagai alternatif sebelum benar-benar menyerah.
export async function searchAreaNewsWithFallback(
  locationName: string,
  specificQuery: string,
): Promise<string> {
  const result = await tavilySearch(specificQuery);
  if (result !== TAVILY_NO_RESULTS_TEXT) {
    return result;
  }

  globalLogger.warn(
    `[Tavily] Berita kawasan spesifik tidak ditemukan, mencoba query yang lebih umum`,
  );
  return tavilySearch(`berita kawasan ${locationName}`);
}
