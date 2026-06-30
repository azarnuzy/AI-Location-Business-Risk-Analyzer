import { redis } from "./redis.js";
export async function geocode(locationName) {
    const cacheKey = `geo:${locationName}`;
    // 1. Check Redis: jika ada di cache, langsung return
    try {
        const cachedData = await redis.get(cacheKey);
        if (cachedData) {
            return JSON.parse(cachedData);
        }
    }
    catch (error) {
        console.error("Redis get error:", error);
    }
    try {
        const url = new URL("https://nominatim.openstreetmap.org/search");
        url.searchParams.append("q", locationName);
        url.searchParams.append("format", "json");
        url.searchParams.append("limit", "1");
        const response = await fetch(url.toString(), {
            headers: {
                // Nominatim requires a specific User-Agent
                "User-Agent": "second-assignment-project/1.0",
            },
        });
        if (!response.ok) {
            console.error(`Nominatim API error: ${response.statusText}`);
            return null;
        }
        const data = (await response.json());
        if (!data || data.length === 0) {
            return null;
        }
        // Nominatim returns lat and lon as strings
        const lat = parseFloat(data[0].lat);
        const lng = parseFloat(data[0].lon);
        if (isNaN(lat) || isNaN(lng)) {
            return null;
        }
        const result = { lat, lng };
        // 3. Simpan ke Redis dengan TTL 24 jam (86400 detik)
        try {
            await redis.set(cacheKey, JSON.stringify(result), "EX", 86400);
        }
        catch (error) {
            console.error("Redis set error:", error);
        }
        return result;
    }
    catch (error) {
        console.error("Geocoding fetch error:", error);
        return null;
    }
}
