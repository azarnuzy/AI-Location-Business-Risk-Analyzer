import { redis } from "../utils/redis.js";
import { globalLogger } from "../utils/logger.js";

export interface NominatimResponse {
  lat: string;
  lon: string;
  address?: {
    state?: string;
  };
}

export async function geocode(
  locationName: string,
): Promise<{ lat: number; lng: number; province: string | null } | null> {
  const cacheKey = `geo:${locationName}`;

  try {
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      globalLogger.info(`[Nominatim] Using cached geocoding data for: ${locationName}`);
      return JSON.parse(cachedData);
    }
  } catch (error) {
    globalLogger.error(`[Nominatim] Redis get error`, error);
  }

  globalLogger.info(`[Nominatim] Fetching geocoding data for: ${locationName}`);
  try {
    const url = new URL("https://nominatim.openstreetmap.org/search");
    url.searchParams.append("q", locationName);
    url.searchParams.append("format", "jsonv2");
    url.searchParams.append("addressdetails", "1");
    url.searchParams.append("limit", "1");

    const response = await fetch(url.toString(), {
      headers: {
        "User-Agent": "location-risk-endpoint/1.0",
      },
    });

    if (!response.ok) {
      globalLogger.error(`[Nominatim] API error: ${response.statusText}`);
      return null;
    }

    const data = (await response.json()) as NominatimResponse[];

    if (!data || data.length === 0) {
      globalLogger.warn(`[Nominatim] No results found for: ${locationName}`);
      return null;
    }

    const lat = parseFloat(data[0].lat);
    const lng = parseFloat(data[0].lon);
    const province = data[0].address?.state || null;

    if (isNaN(lat) || isNaN(lng)) {
      return null;
    }

    const result = { lat, lng, province };

    try {
      await redis.set(cacheKey, JSON.stringify(result), "EX", 86400);
      globalLogger.success(`[Nominatim] Geocoding successful for: ${locationName}`);
    } catch (error) {
      globalLogger.error(`[Nominatim] Redis set error`, error);
    }

    return result;
  } catch (error) {
    globalLogger.error(`[Nominatim] Geocoding fetch error`, error);
    return null;
  }
}

