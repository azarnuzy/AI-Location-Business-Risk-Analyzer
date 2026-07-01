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

// Indikator inti yang relevan untuk penilaian kelayakan bisnis apapun
// (demografi, daya beli, kondisi ekonomi makro).
const CORE_INDICATOR_KEYWORDS = [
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

// Indikator tambahan yang hanya relevan untuk sektor bisnis tertentu — dipakai
// supaya bisnis di luar sektor ini tidak dibanjiri data yang tidak nyambung
// (mis. statistik hotel untuk bisnis warung makan).
const SECTOR_INDICATOR_KEYWORDS: { businessKeywords: string[]; indicatorKeywords: string[] }[] = [
  {
    businessKeywords: ["hotel", "penginapan", "villa", "resort", "guest house", "homestay", "wisata", "pariwisata"],
    indicatorKeywords: ["tpk hotel", "rlmt hotel", "tingkat penghunian kamar"],
  },
  {
    businessKeywords: ["tani", "pertanian", "agro", "perkebunan", "peternakan", "perikanan", "nelayan"],
    indicatorKeywords: ["nilai tukar petani", "indeks harga yang dibayar petani", "indeks harga yang diterima petani"],
  },
  {
    businessKeywords: ["ekspor", "impor", "trading", "perdagangan", "logistik", "distributor", "gudang"],
    indicatorKeywords: ["nilai ekspor", "nilai impor"],
  },
  {
    businessKeywords: ["pendidikan", "kursus", "bimbel", "les privat", "sekolah", "kampus", "training"],
    indicatorKeywords: ["rata-rata lama sekolah", "harapan lama sekolah", "indeks pembangunan manusia"],
  },
];

function getRelevantKeywords(businessType?: string): string[] {
  if (!businessType) return CORE_INDICATOR_KEYWORDS;

  const normalizedBusinessType = businessType.toLowerCase();
  const sectorKeywords = SECTOR_INDICATOR_KEYWORDS.filter((entry) =>
    entry.businessKeywords.some((keyword) => normalizedBusinessType.includes(keyword)),
  ).flatMap((entry) => entry.indicatorKeywords);

  return [...CORE_INDICATOR_KEYWORDS, ...sectorKeywords];
}

function matchedKeyword(title: string, businessType?: string): string | null {
  const normalized = title.toLowerCase();
  return (
    getRelevantKeywords(businessType).find((keyword) => normalized.includes(keyword)) ??
    null
  );
}

function isBusinessRelevantIndicator(title: string, businessType?: string): boolean {
  return matchedKeyword(title, businessType) !== null;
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

// Mengambil SEMUA indikator strategis milik domain, tanpa filter relevansi.
// Filter relevansi (yang bergantung pada businessType) diterapkan setelah cache
// ini dibaca — bukan sebelum di-cache — supaya perubahan aturan relevansi
// langsung berlaku tanpa perlu menunggu cache lama kedaluwarsa.
async function getDomainIndicatorsRaw(domainId: string): Promise<BpsIndicator[]> {
  const cacheKey = `bps:indicators:raw:${domainId}`;

  try {
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      globalLogger.info(
        `[BPS] Using cached raw indicators for domain: ${domainId}`,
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

  const indicators: BpsIndicator[] = rawItems.map((item) => ({
    title: item.title,
    value: item.value,
    unit: item.unit,
    periode: item.periode,
    data_source: item.data_source,
  }));

  try {
    await redis.set(cacheKey, JSON.stringify(indicators), "EX", 43200);
    globalLogger.success(
      `[BPS] Successfully fetched and cached ${indicators.length} indicators for domain: ${domainId}`,
    );
  } catch (error) {
    globalLogger.error(`[BPS] Redis set error`, error);
  }

  return indicators;
}

async function getRelevantIndicators(
  domainId: string,
  businessType?: string,
): Promise<BpsIndicator[]> {
  const allIndicators = await getDomainIndicatorsRaw(domainId);
  return allIndicators.filter((indicator) =>
    isBusinessRelevantIndicator(indicator.title, businessType),
  );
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
  businessType?: string,
): Promise<{ indicators: BpsIndicator[]; contextText: string }> {
  if (!provinceName) {
    return { indicators: [], contextText: FALLBACK_TEXT };
  }

  try {
    const domainId = await getProvinceDomainId(provinceName);
    const provinceIndicators = domainId
      ? await getRelevantIndicators(domainId, businessType)
      : [];

    // Buang indikator provinsi yang sudah lebih usang dari toleransi (>2 tahun) —
    // dianggap "tidak ditemukan" dan akan dicarikan alternatif dari domain nasional.
    const freshProvinceIndicators: BpsIndicator[] = provinceIndicators
      .filter((indicator) => isWithinAcceptableAge(indicator.periode))
      .map((indicator) => ({ ...indicator, source: "provinsi" as const }));

    const relevantKeywords = getRelevantKeywords(businessType);
    const foundKeywords = new Set(
      freshProvinceIndicators
        .map((indicator) => matchedKeyword(indicator.title, businessType))
        .filter((keyword): keyword is string => keyword !== null),
    );
    const missingKeywords = relevantKeywords.filter(
      (keyword) => !foundKeywords.has(keyword),
    );

    let combined = freshProvinceIndicators;

    if (missingKeywords.length > 0) {
      globalLogger.info(
        `[BPS] Indikator provinsi tidak lengkap (${missingKeywords.join(", ")}), mencoba data nasional sebagai alternatif`,
      );

      const nationalIndicators = await getRelevantIndicators(
        NATIONAL_DOMAIN_ID,
        businessType,
      );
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
