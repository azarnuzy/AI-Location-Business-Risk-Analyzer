import { createParsedCompletion } from "@anvia/core";
import { z } from "zod";
import { redis } from "../utils/redis.js";
import { globalLogger } from "../utils/logger.js";
import { model } from "../utils/openai-config.js";

export interface OsmTagMapping {
  key: string;
  values: string[];
}

const OSM_PRIMARY_KEYS = [
  "amenity",
  "shop",
  "leisure",
  "tourism",
  "office",
  "healthcare",
  "craft",
  "sport",
] as const;

const OsmTagMappingSchema = z.object({
  tags: z
    .array(
      z.object({
        key: z
          .enum(OSM_PRIMARY_KEYS)
          .describe(
            "OSM primary tag key (kategori utama), BUKAN tag deskriptif seperti cuisine/brand/name",
          ),
        values: z
          .array(z.string())
          .min(1)
          .describe(
            "Nilai tag OSM yang valid dan benar-benar dipakai (snake_case, huruf kecil, bahasa Inggris) untuk merepresentasikan jenis bisnis ini",
          ),
      }),
    )
    .min(1)
    .describe(
      "Daftar kombinasi key/value tag OSM yang relevan untuk mencari kompetitor bisnis ini di sekitar suatu lokasi",
    ),
});

function getOsmTagMapperPrompt(): string {
  return `Anda adalah ahli taksonomi OpenStreetMap (OSM Map Features).
Tugas Anda: menerjemahkan nama jenis bisnis (bisa berbahasa Indonesia atau Inggris, bisa berupa istilah informal/sehari-hari) menjadi tag OSM primer yang VALID dan benar-benar dipakai di OpenStreetMap untuk mengkategorikan bisnis sejenis, agar bisa dipakai untuk query Overpass API mencari kompetitor sejenis di sekitar suatu lokasi.

PANDUAN PENTING:
1. Key HANYA boleh salah satu dari kategori utama OSM: amenity, shop, leisure, tourism, office, healthcare, craft, sport. JANGAN gunakan tag deskriptif/atribut tambahan seperti cuisine, brand, name, diet, dsb — tag tersebut bukan penanda kategori bisnis dan akan salah mengelompokkan POI yang tidak relevan.
2. Nilai tag (values) harus persis seperti yang dipakai di OSM: snake_case, huruf kecil, bahasa Inggris (mis. amenity=cafe, shop=bakery, leisure=fitness_centre, amenity=restaurant, shop=convenience).
3. Jika satu jenis bisnis bisa dikategorikan dengan beberapa key/value berbeda (sinonim atau variasi tagging umum di OSM), sertakan semuanya agar cakupan pencarian kompetitor lebih lengkap.
4. Jika tidak ada padanan yang benar-benar spesifik, gunakan best-guess yang paling mendekati konsep bisnisnya dari taksonomi OSM yang nyata ada — JANGAN mengarang value yang tidak pernah dipakai di OSM.
5. Jangan sertakan penjelasan naratif apa pun, hanya hasil terstruktur sesuai schema.`;
}

const CACHE_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 hari — taksonomi OSM untuk sebuah jenis bisnis jarang berubah
const TAGINFO_MIN_USAGE = 20; // ambang minimal supaya bukan tag langka/typo

function fallbackTags(businessType: string): OsmTagMapping[] {
  const slug = businessType.trim().toLowerCase().replace(/\s+/g, "_");
  return [
    { key: "amenity", values: [slug] },
    { key: "shop", values: [slug] },
  ];
}

// LLM kadang berhalusinasi tag yang terdengar masuk akal tapi tidak pernah
// dipakai di OSM (mis. amenity=clothes_processor, padahal yang benar shop=laundry).
// Taginfo adalah katalog resmi statistik pemakaian tag OSM — dipakai di sini
// sebagai ground truth untuk menyaring tag hasil AI yang sebenarnya tidak nyata.
async function isRealOsmTag(key: string, value: string): Promise<boolean> {
  try {
    const url = `https://taginfo.openstreetmap.org/api/4/tag/stats?key=${encodeURIComponent(key)}&value=${encodeURIComponent(value)}`;
    const response = await fetch(url, {
      headers: { "User-Agent": "location-risk-endpoint/1.0" },
    });
    if (!response.ok) {
      return true; // Taginfo bermasalah: jangan blokir alur utama, anggap valid
    }
    const data = (await response.json()) as {
      data: { type: string; count: number }[];
    };
    const total = data.data.find((d) => d.type === "all")?.count ?? 0;
    return total >= TAGINFO_MIN_USAGE;
  } catch (error) {
    globalLogger.error(`[OsmTagMapper] Taginfo check error untuk ${key}=${value}`, error);
    return true; // gagal cek jaringan: fail-open, jangan blokir alur utama
  }
}

async function validateTags(tags: OsmTagMapping[]): Promise<OsmTagMapping[]> {
  const validated: OsmTagMapping[] = [];

  for (const { key, values } of tags) {
    const checks = await Promise.all(
      values.map((value) => isRealOsmTag(key, value)),
    );
    const validValues = values.filter((_, i) => checks[i]);
    const invalidValues = values.filter((_, i) => !checks[i]);

    if (invalidValues.length > 0) {
      globalLogger.warn(
        `[OsmTagMapper] Tag tidak ditemukan di OSM, diabaikan: ${invalidValues.map((v) => `${key}=${v}`).join(", ")}`,
      );
    }
    if (validValues.length > 0) {
      validated.push({ key, values: validValues });
    }
  }

  return validated;
}

export async function resolveOsmTags(
  businessType: string,
): Promise<OsmTagMapping[]> {
  const normalized = businessType.trim().toLowerCase();
  const cacheKey = `osm-tag-map:${normalized}`;

  try {
    const cached = await redis.get(cacheKey);
    if (cached) {
      globalLogger.info(`[OsmTagMapper] Using cached tag mapping for: ${businessType}`);
      return JSON.parse(cached);
    }
  } catch (error) {
    globalLogger.error(`[OsmTagMapper] Redis get error`, error);
  }

  try {
    globalLogger.info(`[OsmTagMapper] Resolving OSM tags via AI for: ${businessType}`);
    const result = await createParsedCompletion(model, {
      instructions: getOsmTagMapperPrompt(),
      input: `Jenis bisnis: "${businessType}"`,
      schema: OsmTagMappingSchema,
    });

    if (!result || result.data.tags.length === 0) {
      throw new Error("AI tidak mengembalikan mapping tag OSM yang valid");
    }

    const tags = await validateTags(result.data.tags);
    if (tags.length === 0) {
      throw new Error("Semua tag hasil AI tidak ditemukan di OSM (kemungkinan halusinasi)");
    }

    globalLogger.success(`[OsmTagMapper] Resolved tags for "${businessType}": ${JSON.stringify(tags)}`);

    try {
      await redis.set(cacheKey, JSON.stringify(tags), "EX", CACHE_TTL_SECONDS);
    } catch (error) {
      globalLogger.error(`[OsmTagMapper] Redis set error`, error);
    }

    return tags;
  } catch (error) {
    globalLogger.error(`[OsmTagMapper] AI mapping error, fallback ke slug tag`, error);
    return fallbackTags(businessType);
  }
}
