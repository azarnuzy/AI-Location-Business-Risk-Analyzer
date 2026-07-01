import { redis } from "../utils/redis.js";
const BPS_API_BASE = "https://webapi.bps.go.id/v1/api";
const BPS_USER_AGENT = "location-risk-endpoint/1.0";
const FALLBACK_TEXT = "Data statistik BPS tidak tersedia untuk lokasi ini.";
// Kasus di mana nama provinsi dari Nominatim (OSM) beda penulisan dengan domain_name BPS
const PROVINCE_ALIASES = {
    jakarta: "dki jakarta",
    yogyakarta: "di yogyakarta",
    "kepulauan riau": "kep. riau",
    "kepulauan bangka belitung": "kep. bangka belitung",
    "bangka belitung": "kep. bangka belitung",
};
function normalizeProvinceName(name) {
    const stripped = name
        .toLowerCase()
        .trim()
        .replace(/^provinsi\s+/, "")
        .replace(/^daerah istimewa\s+/, "")
        .replace(/^daerah khusus ibukota\s+/, "")
        .trim();
    return PROVINCE_ALIASES[stripped] ?? stripped;
}
async function bpsFetch(path) {
    try {
        const url = `${BPS_API_BASE}/${path}/key/${process.env.BPS_API_KEY}/`;
        const response = await fetch(url, {
            headers: {
                "User-Agent": BPS_USER_AGENT,
            },
        });
        if (!response.ok) {
            console.error(`BPS API error: ${response.statusText}`);
            return null;
        }
        return (await response.json());
    }
    catch (error) {
        console.error("BPS fetch error:", error);
        return null;
    }
}
async function getProvinceDomains() {
    const cacheKey = "bps:domains:prov";
    try {
        const cachedData = await redis.get(cacheKey);
        if (cachedData) {
            return JSON.parse(cachedData);
        }
    }
    catch (error) {
        console.error("Redis get error:", error);
    }
    const result = await bpsFetch("domain/type/prov");
    const domains = result?.data?.[1] ?? [];
    if (domains.length > 0) {
        try {
            await redis.set(cacheKey, JSON.stringify(domains), "EX", 604800);
        }
        catch (error) {
            console.error("Redis set error:", error);
        }
    }
    return domains;
}
export async function getProvinceDomainId(provinceName) {
    if (!provinceName) {
        return null;
    }
    const domains = await getProvinceDomains();
    if (domains.length === 0) {
        return null;
    }
    const target = normalizeProvinceName(provinceName);
    const match = domains.find((domain) => normalizeProvinceName(domain.domain_name) === target);
    return match?.domain_id ?? null;
}
export async function getStrategicIndicators(domainId) {
    const cacheKey = `bps:indicators:${domainId}`;
    try {
        const cachedData = await redis.get(cacheKey);
        if (cachedData) {
            return JSON.parse(cachedData);
        }
    }
    catch (error) {
        console.error("Redis get error:", error);
    }
    const firstPage = await bpsFetch(`list/model/indicators/domain/${domainId}/page/1`);
    if (!firstPage) {
        return [];
    }
    const [{ pages }, firstPageItems] = firstPage.data;
    let rawItems = firstPageItems;
    if (pages > 1) {
        const remainingPages = Array.from({ length: pages - 1 }, (_, i) => i + 2);
        const remainingResults = await Promise.all(remainingPages.map((page) => bpsFetch(`list/model/indicators/domain/${domainId}/page/${page}`)));
        for (const result of remainingResults) {
            if (result) {
                rawItems = rawItems.concat(result.data[1]);
            }
        }
    }
    const indicators = rawItems.map((item) => ({
        title: item.title,
        value: item.value,
        unit: item.unit,
        periode: item.periode,
        data_source: item.data_source,
    }));
    try {
        await redis.set(cacheKey, JSON.stringify(indicators), "EX", 43200);
    }
    catch (error) {
        console.error("Redis set error:", error);
    }
    return indicators;
}
function formatBpsStatistics(indicators, provinceName) {
    if (indicators.length === 0) {
        return FALLBACK_TEXT;
    }
    const lines = indicators.map((indicator) => `- ${indicator.title}: ${indicator.value} ${indicator.unit} (${indicator.periode})`);
    return `Statistik Resmi BPS - Provinsi ${provinceName}:\n${lines.join("\n")}`;
}
export async function fetchBpsStatistics(provinceName) {
    if (!provinceName) {
        return { indicators: [], contextText: FALLBACK_TEXT };
    }
    try {
        const domainId = await getProvinceDomainId(provinceName);
        if (!domainId) {
            return { indicators: [], contextText: FALLBACK_TEXT };
        }
        const indicators = await getStrategicIndicators(domainId);
        return {
            indicators,
            contextText: formatBpsStatistics(indicators, provinceName),
        };
    }
    catch (error) {
        console.error("BPS statistics fetch error:", error);
        return { indicators: [], contextText: FALLBACK_TEXT };
    }
}
