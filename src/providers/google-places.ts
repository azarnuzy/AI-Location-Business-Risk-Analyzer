import { redis } from "../utils/redis.js";
import { globalLogger } from "../utils/logger.js";
import { formatRadiusLabel } from "../utils/radius.js";

const PLACES_API_BASE = "https://places.googleapis.com/v1/places";
const CACHE_TTL_SECONDS = 21600;
const MAX_RESULT_COUNT = 20;
const MAX_EXAMPLE_NAMES = 5;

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
  displayName?: { text: string; languageCode?: string };
  location?: { latitude: number; longitude: number };
}

interface PlacesApiResponse {
  places?: PlacesApiPlace[];
}

function extractNames(places: PlacesApiPlace[]): string[] {
  return places
    .slice(0, MAX_EXAMPLE_NAMES)
    .map((place) => place.displayName?.text)
    .filter((name): name is string => Boolean(name));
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

interface PoiQueryResult {
  count: number;
  names: string[];
}

async function nearbyTypeQuery(
  lat: number,
  lng: number,
  radiusMeters: number,
  includedTypes: string[],
): Promise<PoiQueryResult> {
  const response = await fetch(`${PLACES_API_BASE}:searchNearby`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_MAPS_API_KEY!,
      "X-Goog-FieldMask": "places.id,places.displayName",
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
  const places = data.places ?? [];
  return { count: places.length, names: extractNames(places) };
}

async function textSearchCompetitorQuery(
  lat: number,
  lng: number,
  radiusMeters: number,
  businessType: string,
): Promise<PoiQueryResult> {
  const response = await fetch(`${PLACES_API_BASE}:searchText`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Goog-Api-Key": process.env.GOOGLE_MAPS_API_KEY!,
      "X-Goog-FieldMask": "places.id,places.location,places.displayName",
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

  const withinRadius = places.filter((place) => {
    if (!place.location) return true;
    const distance = haversineMeters(
      lat,
      lng,
      place.location.latitude,
      place.location.longitude,
    );
    return distance <= radiusMeters;
  });

  return { count: withinRadius.length, names: extractNames(withinRadius) };
}

export interface PoiCounts {
  competitorCount: number;
  schoolCount: number;
  officeCount: number;
  transitCount: number;
}

export interface PoiNames {
  competitorNames: string[];
  schoolNames: string[];
  officeNames: string[];
  transitNames: string[];
}

export interface PoiResult {
  contextText: string;
  counts: PoiCounts;
  names: PoiNames;
}

function formatExamples(names: string[]): string {
  return names.length > 0 ? ` (contoh: ${names.join(", ")})` : "";
}

function buildPoiResult(
  radiusMeters: number,
  businessType: string,
  counts: PoiCounts,
  names: PoiNames,
): PoiResult {
  const { competitorCount, schoolCount, officeCount, transitCount } = counts;
  const contextText = `POI dalam radius ${formatRadiusLabel(radiusMeters)} (sumber: Google Places):
- Kompetitor (${businessType}): ${formatCount(competitorCount)} tempat${formatExamples(names.competitorNames)}
- Universitas/sekolah: ${formatCount(schoolCount)} tempat${formatExamples(names.schoolNames)}
- Perkantoran: ${formatCount(officeCount)} tempat${formatExamples(names.officeNames)}
- Stasiun/halte transportasi: ${formatCount(transitCount)} tempat${formatExamples(names.transitNames)}`;

  return { contextText, counts, names };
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

  // v2: cache key diberi versi karena payload sekarang menyertakan `names`,
  // agar data lama (tanpa field ini) tidak terbaca dari cache dengan shape usang.
  const cacheKey = `poi:google:v2:${lat}:${lng}:${businessType}:${radiusMeters}`;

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
    const [competitor, school, office, transit] = await Promise.all([
      textSearchCompetitorQuery(lat, lng, radiusMeters, businessType),
      nearbyTypeQuery(lat, lng, radiusMeters, EDUCATION_TYPES),
      nearbyTypeQuery(lat, lng, radiusMeters, OFFICE_TYPES),
      nearbyTypeQuery(lat, lng, radiusMeters, TRANSIT_TYPES),
    ]);

    const result = buildPoiResult(
      radiusMeters,
      businessType,
      {
        competitorCount: competitor.count,
        schoolCount: school.count,
        officeCount: office.count,
        transitCount: transit.count,
      },
      {
        competitorNames: competitor.names,
        schoolNames: school.names,
        officeNames: office.names,
        transitNames: transit.names,
      },
    );

    try {
      await redis.set(cacheKey, JSON.stringify(result), "EX", CACHE_TTL_SECONDS);
      globalLogger.success(
        `[GooglePlaces] Found POIs: ${competitor.count} competitors, ${school.count} schools, ${office.count} offices, ${transit.count} stations`,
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
