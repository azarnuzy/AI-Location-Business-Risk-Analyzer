import { redis } from "../utils/redis.js";
import { globalLogger } from "../utils/logger.js";

export interface BpsIndicator {
  title: string;
  value: number;
  unit: string;
  periode: string;
  data_source: string;
  source?: "provinsi" | "nasional";
}

interface BpsDomain {
  domain_id: string;
  domain_name: string;
  domain_url: string;
}

interface BpsListResponse<T> {
  status: string;
  "data-availability": string;
  data: [
    {
      page: number;
      pages: number;
      per_page?: number;
      count?: number;
      total: number;
    },
    T[],
  ];
}

interface BpsIndicatorRaw {
  var: number;
  indicator_id: number;
  subject_csa: number;
  title: string;
  name: string;
  data_source: string;
  value: number;
  unit: string;
  category: number;
  hash_id: string;
  periode: string;
}

const BPS_API_BASE = "https://webapi.bps.go.id/v1/api";
const BPS_USER_AGENT = "location-risk-endpoint/1.0";
const FALLBACK_TEXT = "Data statistik BPS tidak tersedia untuk lokasi ini.";

// Domain nasional BPS ("Indonesia"), dipakai sebagai fallback saat indikator
// tingkat provinsi tidak ditemukan atau sudah terlalu usang.
const NATIONAL_DOMAIN_ID = "0000";

// BPS API tidak menyediakan parameter tahun untuk endpoint indikator strategis
// ini (selalu mengembalikan data terbaru yang tersedia). Jadi "maksimal 2 tahun
// ke belakang" diterapkan sebagai jendela toleransi: data yang sudah lebih usang
// dari ini dianggap tidak tersedia dan akan dicoba dicarikan alternatif (domain nasional).
const MAX_INDICATOR_AGE_YEARS = 2;

const RELEVANT_INDICATOR_KEYWORDS = [
  "jumlah penduduk provinsi",
  "kepadatan penduduk",
  "pengeluaran per kapita",
  "gini ratio",
  "pertumbuhan ekonomi",
  "inflasi",
  "tingkat pengangguran terbuka",
  "persentase penduduk miskin",
  "tingkat partisipasi angkatan kerja",
];

function matchedKeyword(title: string): string | null {
  const normalized = title.toLowerCase();
  return (
    RELEVANT_INDICATOR_KEYWORDS.find((keyword) => normalized.includes(keyword)) ??
    null
  );
}

function isBusinessRelevantIndicator(title: string): boolean {
  return matchedKeyword(title) !== null;
}

function extractYear(periode: string): number | null {
  const match = periode.match(/(\d{4})/);
  return match ? parseInt(match[1], 10) : null;
}

function isWithinAcceptableAge(periode: string): boolean {
  const year = extractYear(periode);
  if (year === null) return true; // format periode tidak dikenali, jangan buang datanya
  const currentYear = new Date().getFullYear();
  return year >= currentYear - MAX_INDICATOR_AGE_YEARS;
}

const PROVINCE_ALIASES: Record<string, string> = {
  jakarta: "dki jakarta",
  yogyakarta: "di yogyakarta",
  "kepulauan riau": "kep. riau",
  "kepulauan bangka belitung": "kep. bangka belitung",
  "bangka belitung": "kep. bangka belitung",
};

function normalizeProvinceName(name: string): string {
  const stripped = name
    .toLowerCase()
    .trim()
    .replace(/^provinsi\s+/, "")
    .replace(/^daerah istimewa\s+/, "")
    .replace(/^daerah khusus ibukota\s+/, "")
    .trim();

  return PROVINCE_ALIASES[stripped] ?? stripped;
}

async function bpsFetch<T>(path: string): Promise<T | null> {
  try {
    const url = `${BPS_API_BASE}/${path}/key/${process.env.BPS_API_KEY}/`;
    const response = await fetch(url, {
      headers: {
        "User-Agent": BPS_USER_AGENT,
      },
    });

    if (!response.ok) {
      globalLogger.error(`[BPS] API error: ${response.statusText}`);
      return null;
    }

    return (await response.json()) as T;
  } catch (error) {
    globalLogger.error(`[BPS] Fetch error`, error);
    return null;
  }
}

async function getProvinceDomains(): Promise<BpsDomain[]> {
  const cacheKey = "bps:domains:prov";

  try {
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      globalLogger.info(`[BPS] Using cached province domains`);
      return JSON.parse(cachedData);
    }
  } catch (error) {
    globalLogger.error(`[BPS] Redis get error`, error);
  }

  globalLogger.info(`[BPS] Fetching province domains from API`);

  const result = await bpsFetch<BpsListResponse<BpsDomain>>("domain/type/prov");
  const domains = result?.data?.[1] ?? [];

  if (domains.length > 0) {
    try {
      await redis.set(cacheKey, JSON.stringify(domains), "EX", 604800);
      globalLogger.success(
        `[BPS] Successfully fetched and cached province domains`,
      );
    } catch (error) {
      globalLogger.error(`[BPS] Redis set error`, error);
    }
  }

  return domains;
}

export async function getProvinceDomainId(
  provinceName: string,
): Promise<string | null> {
  if (!provinceName) {
    return null;
  }

  const domains = await getProvinceDomains();
  if (domains.length === 0) {
    return null;
  }

  const target = normalizeProvinceName(provinceName);
  const match = domains.find(
    (domain) => normalizeProvinceName(domain.domain_name) === target,
  );

  return match?.domain_id ?? null;
}

export async function getStrategicIndicators(
  domainId: string,
): Promise<BpsIndicator[]> {
  const cacheKey = `bps:indicators:${domainId}`;

  try {
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      globalLogger.info(
        `[BPS] Using cached indicators for domain: ${domainId}`,
      );
      return JSON.parse(cachedData);
    }
  } catch (error) {
    globalLogger.error(`[BPS] Redis get error`, error);
  }

  globalLogger.info(`[BPS] Fetching indicators for domain: ${domainId}`);

  const firstPage = await bpsFetch<BpsListResponse<BpsIndicatorRaw>>(
    `list/model/indicators/domain/${domainId}/page/1`,
  );

  if (!firstPage) {
    return [];
  }

  const [{ pages }, firstPageItems] = firstPage.data;
  let rawItems = firstPageItems;

  if (pages > 1) {
    const remainingPages = Array.from({ length: pages - 1 }, (_, i) => i + 2);
    const remainingResults = await Promise.all(
      remainingPages.map((page) =>
        bpsFetch<BpsListResponse<BpsIndicatorRaw>>(
          `list/model/indicators/domain/${domainId}/page/${page}`,
        ),
      ),
    );

    for (const result of remainingResults) {
      if (result) {
        rawItems = rawItems.concat(result.data[1]);
      }
    }
  }

  const indicators: BpsIndicator[] = rawItems
    .map((item) => ({
      title: item.title,
      value: item.value,
      unit: item.unit,
      periode: item.periode,
      data_source: item.data_source,
    }))
    .filter((indicator) => isBusinessRelevantIndicator(indicator.title));

  try {
    await redis.set(cacheKey, JSON.stringify(indicators), "EX", 43200);
    globalLogger.success(
      `[BPS] Successfully fetched and cached ${indicators.length} relevant indicators for domain: ${domainId}`,
    );
  } catch (error) {
    globalLogger.error(`[BPS] Redis set error`, error);
  }

  return indicators;
}

function formatBpsStatistics(
  indicators: BpsIndicator[],
  provinceName: string,
): string {
  if (indicators.length === 0) {
    return FALLBACK_TEXT;
  }

  const lines = indicators.map((indicator) => {
    const sourceNote =
      indicator.source === "nasional"
        ? " — *data nasional, indikator provinsi tidak tersedia/sudah usang*"
        : "";
    return `- ${indicator.title}: ${indicator.value} ${indicator.unit} (${indicator.periode})${sourceNote}`;
  });

  return `Statistik Resmi BPS - Provinsi ${provinceName}:\n${lines.join("\n")}`;
}

export async function fetchBpsStatistics(
  provinceName: string | null,
): Promise<{ indicators: BpsIndicator[]; contextText: string }> {
  if (!provinceName) {
    return { indicators: [], contextText: FALLBACK_TEXT };
  }

  try {
    const domainId = await getProvinceDomainId(provinceName);
    const provinceIndicators = domainId
      ? await getStrategicIndicators(domainId)
      : [];

    // Buang indikator provinsi yang sudah lebih usang dari toleransi (>2 tahun) —
    // dianggap "tidak ditemukan" dan akan dicarikan alternatif dari domain nasional.
    const freshProvinceIndicators: BpsIndicator[] = provinceIndicators
      .filter((indicator) => isWithinAcceptableAge(indicator.periode))
      .map((indicator) => ({ ...indicator, source: "provinsi" as const }));

    const foundKeywords = new Set(
      freshProvinceIndicators
        .map((indicator) => matchedKeyword(indicator.title))
        .filter((keyword): keyword is string => keyword !== null),
    );
    const missingKeywords = RELEVANT_INDICATOR_KEYWORDS.filter(
      (keyword) => !foundKeywords.has(keyword),
    );

    let combined = freshProvinceIndicators;

    if (missingKeywords.length > 0) {
      globalLogger.info(
        `[BPS] Indikator provinsi tidak lengkap (${missingKeywords.join(", ")}), mencoba data nasional sebagai alternatif`,
      );

      const nationalIndicators = await getStrategicIndicators(NATIONAL_DOMAIN_ID);
      const nationalFallback: BpsIndicator[] = nationalIndicators
        .filter(
          (indicator) =>
            isWithinAcceptableAge(indicator.periode) &&
            missingKeywords.some((keyword) =>
              indicator.title.toLowerCase().includes(keyword),
            ),
        )
        .map((indicator) => ({ ...indicator, source: "nasional" as const }));

      combined = combined.concat(nationalFallback);
    }

    if (combined.length === 0) {
      return { indicators: [], contextText: FALLBACK_TEXT };
    }

    return {
      indicators: combined,
      contextText: formatBpsStatistics(combined, provinceName),
    };
  } catch (error) {
    globalLogger.error(`[BPS] Statistics fetch error`, error);
    return { indicators: [], contextText: FALLBACK_TEXT };
  }
}
