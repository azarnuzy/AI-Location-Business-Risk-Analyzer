import { redis } from "../utils/redis.js";

interface NominatimResponse {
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
      return JSON.parse(cachedData);
    }
  } catch (error) {
    console.error("Redis get error:", error);
  }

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
      console.error(`Nominatim API error: ${response.statusText}`);
      return null;
    }

    const data = (await response.json()) as NominatimResponse[];

    if (!data || data.length === 0) {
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
    } catch (error) {
      console.error("Redis set error:", error);
    }

    return result;
  } catch (error) {
    console.error("Geocoding fetch error:", error);
    return null;
  }
}

