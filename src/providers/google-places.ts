import { redis } from "../utils/redis.js";
import { globalLogger } from "../utils/logger.js";
import { formatRadiusLabel } from "../utils/radius.js";

const PLACES_API_BASE = "https://places.googleapis.com/v1/places";
const CACHE_TTL_SECONDS = 21600;
const MAX_RESULT_COUNT = 20;

const OFFICE_TYPES = ["corporate_office", "coworking_space", "business_center"];
const EDUCATION_TYPES = [
  "school",
  "university",
  "primary_school",
  "secondary_school",
  "preschool",
];
const TRANSIT_TYPES = [
  "bus_station",
  "train_station",
  "subway_station",
  "light_rail_station",
  "transit_station",
  "ferry_terminal",
];

interface PlacesApiPlace {
  id: string;
  location?: { latitude: number; longitude: number };
}

interface PlacesApiResponse {
  places?: PlacesApiPlace[];
}

function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function formatCount(count: number): string {
  return count >= MAX_RESULT_COUNT
    ? `${MAX_RESULT_COUNT}+ (mencapai batas maksimum pencarian API)`
    : `${count}`;
}

async function nearbyTypeCount(
  lat: number,
  lng: number,
  radiusMeters: number,
  includedTypes: string[],
): Promise<number> {
  const response = await fetch(`${PLACES_API_BASE}:searchNearby`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_MAPS_API_KEY!,
      "X-Goog-FieldMask": "places.id",
    },
    body: JSON.stringify({
      includedTypes,
      maxResultCount: MAX_RESULT_COUNT,
      // locationRestriction (beda dengan locationBias) benar-benar membatasi hasil
      // hanya dalam radius, jadi hitungannya akurat tanpa perlu filter manual.
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: radiusMeters,
        },
      },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Nearby Search error: ${response.status} ${await response.text()}`,
    );
  }

  const data = (await response.json()) as PlacesApiResponse;
  return data.places?.length ?? 0;
}

async function textSearchCompetitorCount(
  lat: number,
  lng: number,
  radiusMeters: number,
  businessType: string,
): Promise<number> {
  const response = await fetch(`${PLACES_API_BASE}:searchText`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_MAPS_API_KEY!,
      "X-Goog-FieldMask": "places.id,places.location",
    },
    body: JSON.stringify({
      textQuery: businessType,
      maxResultCount: MAX_RESULT_COUNT,
      locationBias: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: radiusMeters,
        },
      },
    }),
  });

  if (!response.ok) {
    throw new Error(
      `Text Search error: ${response.status} ${await response.text()}`,
    );
  }

  const data = (await response.json()) as PlacesApiResponse;
  const places = data.places ?? [];

  return places.filter((place) => {
    if (!place.location) return true;
    const distance = haversineMeters(
      lat,
      lng,
      place.location.latitude,
      place.location.longitude,
    );
    return distance <= radiusMeters;
  }).length;
}

export interface PoiCounts {
  competitorCount: number;
  schoolCount: number;
  officeCount: number;
  transitCount: number;
}

export interface PoiResult {
  contextText: string;
  counts: PoiCounts;
}

function buildPoiResult(
  radiusMeters: number,
  businessType: string,
  counts: PoiCounts,
): PoiResult {
  const { competitorCount, schoolCount, officeCount, transitCount } = counts;
  const contextText = `POI dalam radius ${formatRadiusLabel(radiusMeters)} (sumber: Google Places):
- Kompetitor (${businessType}): ${formatCount(competitorCount)} tempat
- Universitas/sekolah: ${formatCount(schoolCount)} tempat
- Perkantoran: ${formatCount(officeCount)} tempat
- Stasiun/halte transportasi: ${formatCount(transitCount)} tempat`;

  return { contextText, counts };
}

export async function queryPOIGoogle(
  lat: number,
  lng: number,
  businessType: string,
  radiusMeters: number,
): Promise<PoiResult> {
  if (!process.env.GOOGLE_MAPS_API_KEY) {
    throw new Error(
      "GOOGLE_MAPS_API_KEY tidak diset. Tambahkan API key Google Maps di file .env.",
    );
  }

  const cacheKey = `poi:google:${lat}:${lng}:${businessType}:${radiusMeters}`;

  try {
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      globalLogger.info(
        `[GooglePlaces] Using cached POI data for: ${lat}, ${lng}, ${businessType}`,
      );
      return JSON.parse(cachedData) as PoiResult;
    }
  } catch (error) {
    globalLogger.error(`[GooglePlaces] Redis get error`, error);
  }

  globalLogger.info(
    `[GooglePlaces] Fetching POI data for: ${lat}, ${lng}, ${businessType} (radius ${radiusMeters}m)`,
  );

  try {
    const [competitorCount, schoolCount, officeCount, transitCount] =
      await Promise.all([
        textSearchCompetitorCount(lat, lng, radiusMeters, businessType),
        nearbyTypeCount(lat, lng, radiusMeters, EDUCATION_TYPES),
        nearbyTypeCount(lat, lng, radiusMeters, OFFICE_TYPES),
        nearbyTypeCount(lat, lng, radiusMeters, TRANSIT_TYPES),
      ]);

    const result = buildPoiResult(radiusMeters, businessType, {
      competitorCount,
      schoolCount,
      officeCount,
      transitCount,
    });

    try {
      await redis.set(cacheKey, JSON.stringify(result), "EX", CACHE_TTL_SECONDS);
      globalLogger.success(
        `[GooglePlaces] Found POIs: ${competitorCount} competitors, ${schoolCount} schools, ${officeCount} offices, ${transitCount} stations`,
      );
    } catch (error) {
      globalLogger.error(`[GooglePlaces] Redis set error`, error);
    }

    return result;
  } catch (error) {
    globalLogger.error(`[GooglePlaces] Query error`, error);
    throw error;
  }
}
