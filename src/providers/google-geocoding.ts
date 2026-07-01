import { redis } from "../utils/redis.js";
import { globalLogger } from "../utils/logger.js";

const GEOCODING_API_BASE = "https://maps.googleapis.com/maps/api/geocode/json";

// Tipe region administratif (bukan alamat/titik spesifik) di taksonomi Geocoding API:
// https://developers.google.com/maps/documentation/geocoding/requests-geocoding#Types
// Dipakai untuk menentukan radius pencarian POI (area umum butuh radius lebih luas).
const GENERAL_AREA_TYPES = new Set([
  "country",
  "administrative_area_level_1",
  "administrative_area_level_2",
  "administrative_area_level_3",
  "administrative_area_level_4",
  "administrative_area_level_5",
  "locality",
  "sublocality",
  "sublocality_level_1",
  "sublocality_level_2",
  "postal_code",
  "postal_town",
  "neighborhood",
  "colloquial_area",
]);

interface GeocodeAddressComponent {
  long_name: string;
  short_name: string;
  types: string[];
}

interface GeocodeResult {
  address_components: GeocodeAddressComponent[];
  geometry: { location: { lat: number; lng: number } };
  types: string[];
}

interface GeocodeApiResponse {
  results: GeocodeResult[];
  status: string;
}

export async function geocode(locationName: string): Promise<{
  lat: number;
  lng: number;
  province: string | null;
  isGeneralArea: boolean;
} | null> {
  if (!process.env.GOOGLE_MAPS_API_KEY) {
    throw new Error(
      "GOOGLE_MAPS_API_KEY tidak diset. Tambahkan API key Google Maps di file .env.",
    );
  }

  const cacheKey = `geo:google:${locationName}`;

  try {
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      globalLogger.info(
        `[GoogleGeocoding] Using cached geocoding data for: ${locationName}`,
      );
      return JSON.parse(cachedData);
    }
  } catch (error) {
    globalLogger.error(`[GoogleGeocoding] Redis get error`, error);
  }

  globalLogger.info(`[GoogleGeocoding] Fetching geocoding data for: ${locationName}`);
  try {
    const url = new URL(GEOCODING_API_BASE);
    url.searchParams.append("address", locationName);
    url.searchParams.append("key", process.env.GOOGLE_MAPS_API_KEY);
    url.searchParams.append("language", "id");
    url.searchParams.append("region", "id");

    const response = await fetch(url.toString());

    if (!response.ok) {
      globalLogger.error(`[GoogleGeocoding] API error: ${response.statusText}`);
      return null;
    }

    const data = (await response.json()) as GeocodeApiResponse;

    if (data.status !== "OK" || data.results.length === 0) {
      globalLogger.warn(
        `[GoogleGeocoding] No results found for: ${locationName} (status: ${data.status})`,
      );
      return null;
    }

    const top = data.results[0];
    const lat = top.geometry.location.lat;
    const lng = top.geometry.location.lng;
    const province =
      top.address_components.find((c) => c.types.includes("administrative_area_level_1"))
        ?.long_name ?? null;
    const isGeneralArea = top.types.some((t) => GENERAL_AREA_TYPES.has(t));

    const result = { lat, lng, province, isGeneralArea };

    try {
      await redis.set(cacheKey, JSON.stringify(result), "EX", 86400);
      globalLogger.success(
        `[GoogleGeocoding] Geocoding successful for: ${locationName}`,
      );
    } catch (error) {
      globalLogger.error(`[GoogleGeocoding] Redis set error`, error);
    }

    return result;
  } catch (error) {
    globalLogger.error(`[GoogleGeocoding] Geocoding fetch error`, error);
    return null;
  }
}
