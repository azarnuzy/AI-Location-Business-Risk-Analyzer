import { redis } from "../utils/redis.js";
export async function queryPOI(lat, lng, businessType) {
    const cacheKey = `poi:${lat}:${lng}:${businessType}`;
    // 1. Check Redis cache
    try {
        const cachedData = await redis.get(cacheKey);
        if (cachedData) {
            return cachedData;
        }
    }
    catch (error) {
        console.error("Redis get error:", error);
    }
    // 2. OverpassQL query
    const query = `
    [out:json][timeout:25];
    (
      nwr["amenity"="${businessType}"](around:1000,${lat},${lng});
      nwr["shop"="${businessType}"](around:1000,${lat},${lng});
      nwr["amenity"="university"](around:1000,${lat},${lng});
      nwr["amenity"="school"](around:1000,${lat},${lng});
      nwr["office"](around:1000,${lat},${lng});
      nwr["public_transport"="station"](around:1000,${lat},${lng});
      nwr["amenity"="bus_station"](around:1000,${lat},${lng});
    );
    out tags;
  `;
    try {
        // 3. Fetch from Overpass API
        const response = await fetch("https://overpass-api.de/api/interpreter", {
            method: "POST",
            body: query,
        });
        if (!response.ok) {
            throw new Error(`Overpass API error: ${response.statusText}`);
        }
        const data = (await response.json());
        let competitorCount = 0;
        let schoolCount = 0;
        let officeCount = 0;
        let transportCount = 0;
        // 4. Hitung jumlah tempat
        for (const el of data.elements) {
            const t = el.tags || {};
            if (t.amenity === businessType || t.shop === businessType) {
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
        const summary = `POI dalam radius 1km:
- Kompetitor (${businessType}): ${competitorCount} tempat
- Universitas/sekolah: ${schoolCount} tempat
- Perkantoran: ${officeCount} tempat
- Stasiun/halte transportasi: ${transportCount} tempat`;
        // 6. Simpan ke Redis dengan TTL 6 jam (21600 detik)
        try {
            await redis.set(cacheKey, summary, "EX", 21600);
        }
        catch (error) {
            console.error("Redis set error:", error);
        }
        return summary;
    }
    catch (error) {
        console.error("Overpass query error:", error);
        return "Gagal mengambil data POI untuk area ini.";
    }
}
