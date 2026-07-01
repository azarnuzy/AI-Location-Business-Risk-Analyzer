import { redis } from "../utils/redis.js";
import { globalLogger } from "../utils/logger.js";
import { resolveOsmTags } from "./osm-business-tags.js";
import { formatRadiusLabel } from "../utils/radius.js";

interface OverpassElement {
  type: string;
  id: number;
  tags?: Record<string, string>;
}

interface OverpassResponse {
  elements: OverpassElement[];
}

export async function queryPOI(
  lat: number,
  lng: number,
  businessType: string,
  radiusMeters: number,
): Promise<string> {
  const cacheKey = `poi:${lat}:${lng}:${businessType}:${radiusMeters}`;

  // 1. Check Redis cache
  try {
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      globalLogger.info(
        `[Overpass] Using cached POI data for: ${lat}, ${lng}, ${businessType}`,
      );
      return cachedData;
    }
  } catch (error) {
    globalLogger.error(`[Overpass] Redis get error`, error);
  }

  globalLogger.info(
    `[Overpass] Fetching POI data for: ${lat}, ${lng}, ${businessType} (radius ${radiusMeters}m)`,
  );

  const competitorTags = await resolveOsmTags(businessType);
  const competitorClauses = competitorTags
    .flatMap(({ key, values }) =>
      values.map(
        (value) =>
          `nwr["${key}"="${value}"](around:${radiusMeters},${lat},${lng});`,
      ),
    )
    .join("\n      ");

  // 2. OverpassQL query
  const query = `
    [out:json][timeout:25];
    (
      ${competitorClauses}
      nwr["amenity"="university"](around:${radiusMeters},${lat},${lng});
      nwr["amenity"="school"](around:${radiusMeters},${lat},${lng});
      nwr["office"](around:${radiusMeters},${lat},${lng});
      nwr["public_transport"="station"](around:${radiusMeters},${lat},${lng});
      nwr["amenity"="bus_station"](around:${radiusMeters},${lat},${lng});
    );
    out tags;
  `;

  try {
    // 3. Fetch from Overpass API
    const response = await fetch("https://overpass-api.de/api/interpreter", {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        "User-Agent": "location-risk-endpoint/1.0",
        Accept: "application/json",
        "Accept-Language": "en-US",
      },
      body: query,
    });

    if (!response.ok) {
      globalLogger.error(`[Overpass] API error: ${response.statusText}`);
      throw new Error(`Overpass API error: ${response.statusText}`);
    }

    const data = (await response.json()) as OverpassResponse;

    let competitorCount = 0;
    let schoolCount = 0;
    let officeCount = 0;
    let transportCount = 0;

    const isCompetitor = (tags: Record<string, string>) =>
      competitorTags.some(({ key, values }) => values.includes(tags[key]));

    // 4. Hitung jumlah tempat
    for (const el of data.elements) {
      const t = el.tags || {};

      if (isCompetitor(t)) {
        competitorCount++;
      }
      if (t.amenity === "university" || t.amenity === "school") {
        schoolCount++;
      }
      if (t.office) {
        officeCount++;
      }
      if (t.public_transport === "station" || t.amenity === "bus_station") {
        transportCount++;
      }
    }

    // 5. Format hasil
    const summary = `POI dalam radius ${formatRadiusLabel(radiusMeters)}:
- Kompetitor (${businessType}): ${competitorCount} tempat
- Universitas/sekolah: ${schoolCount} tempat
- Perkantoran: ${officeCount} tempat
- Stasiun/halte transportasi: ${transportCount} tempat`;

    // 6. Simpan ke Redis dengan TTL 6 jam (21600 detik)
    try {
      await redis.set(cacheKey, summary, "EX", 21600);
      globalLogger.success(
        `[Overpass] Found POIs: ${competitorCount} competitors, ${schoolCount} schools, ${officeCount} offices, ${transportCount} stations`,
      );
    } catch (error) {
      globalLogger.error(`[Overpass] Redis set error`, error);
    }

    return summary;
  } catch (error) {
    globalLogger.error(`[Overpass] Query error`, error);
    return "Gagal mengambil data POI untuk area ini.";
  }
}
