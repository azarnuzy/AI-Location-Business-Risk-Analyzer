# Business Location Risk Report — Implementation Plan

> Project ini mengikuti pola dari `product-endpoint`. Baca project tersebut sebagai referensi utama sebelum mulai implementasi.

## Overview

User submit lokasi + jenis bisnis → sistem fetch data real dari 3 sumber eksternal → AI generate laporan 6 section → output PDF.

**Key improvements atas `product-endpoint`:**
- Data fetching dari sumber eksternal nyata (bukan pure AI estimation)
- Parallel data fetching & parallel prompt generation (ganti `for...of` → `Promise.all`)
- Proper job status lifecycle: `PENDING → PROCESSING → COMPLETED → FAILED`
- Redis caching untuk hasil geocoding & POI query
- Endpoint download PDF

---

## Why Specialist Synthesis Approach?

Berbeda dari `product-endpoint` yang generate semua section dengan satu AI call, project ini pakai **specialist synthesis** (inspired by 07-parallel-fanout-fanin di basic-llm-usecases). Keuntungan:

| Aspek | Product-Endpoint | Location-Risk (Ini) |
|-------|-----------------|-------------------|
| **AI Strategy** | 1 AI × 4 prompts (sequential) | 4 specialists × parallel + synthesis |
| **Output Type** | Text string (parse with regex) | Structured Zod schema (type-safe) |
| **Quality** | Generalist (semua di satu AI) | Specialist per domain (deeper analysis) |
| **Reliability** | Fragile (regex parsing `riskScore`) | Robust (structured output guarantee) |
| **Flexibility** | Sulit modify satu section | Mudah swap/improve satu specialist |
| **API Calls** | ~4 calls | ~4 calls (sama, tapi parallel jadi lebih cepat) |

---

## Tech Stack

Sama dengan `product-endpoint`:

| Package | Fungsi |
|---------|--------|
| `hono` | HTTP server |
| `@hono/node-server` | Node adapter |
| `@hono/zod-validator` | Request validation middleware |
| `zod` | Schema validation |
| `prisma` | ORM / database |
| `bullmq` | Job queue |
| `ioredis` | Redis client (queue + caching) |
| `md-to-pdf` | Convert markdown → PDF |
| `@anvia/core` | AI completion (sama seperti product-endpoint) |

Tools eksternal (tidak perlu install package tambahan, cukup `fetch`):

| Tools | Fungsi | API Key? |
|-------|--------|----------|
| Tavily API | Web search: UMK, berita kawasan, ekonomi | Sudah ada |
| Nominatim | Geocoding: nama lokasi → lat/lng | Tidak perlu |
| Overpass API | POI count dalam radius (kompetitor, kampus, stasiun) | Tidak perlu |

---

## Project Structure

```
location-risk-endpoint/
├── prisma/
│   └── schema.prisma
├── src/
│   ├── modules/
│   │   └── location-risk/
│   │       ├── router.ts          ← Hono routes (4 endpoints)
│   │       ├── schema.ts          ← Zod input validation + specialist output schemas
│   │       ├── services.ts        ← generateReport() + generateMarkdownReport()
│   │       └── prompts.ts         ← 4 specialist prompt functions
│   ├── utils/
│   │   ├── tavily.ts              ← Tavily search wrapper
│   │   ├── nominatim.ts           ← Geocoding + Redis cache
│   │   ├── overpass.ts            ← POI query + Redis cache
│   │   ├── context-builder.ts     ← Merge semua data → context string
│   │   ├── queue.ts               ← BullMQ Queue instance
│   │   ├── queue-config.ts        ← Queue name + Redis connection
│   │   ├── redis.ts               ← Redis client (untuk caching)
│   │   └── prisma.ts              ← Prisma client singleton
│   ├── index.ts                   ← Hono app entry
│   └── worker.ts                  ← BullMQ worker (main logic)
├── reports/                       ← Output PDF tersimpan di sini
├── .env
├── .env.example
├── package.json
├── tsconfig.json
└── docker-compose.yml             ← PostgreSQL + Redis
```

---

## Prisma Schema

File: `prisma/schema.prisma`

```prisma
model LocationRisk {
  id                String   @id @default(cuid())
  locationName      String
  businessType      String
  targetSegment     String?
  investmentScale   String?
  additionalContext String?
  status            String   @default("PENDING")
  // Status values: PENDING | PROCESSING | COMPLETED | FAILED
  riskScore         Int?
  // Overall score 1-10, di-parse dari output Section 6
  reportPath        String?
  errorMessage      String?
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
}
```

---

## API Routes

File: `src/modules/location-risk/router.ts`

| Method | Path | Fungsi |
|--------|------|--------|
| `POST` | `/location-risk` | Submit analisis baru → simpan ke DB → masuk queue → return `{ id, message }` |
| `GET` | `/location-risk` | List semua analisis beserta statusnya |
| `GET` | `/location-risk/:id` | Cek status satu analisis + reportPath jika sudah selesai |
| `GET` | `/location-risk/:id/report` | Download/stream file PDF |

### Input & Output Schemas

File: `src/modules/location-risk/schema.ts`

**Input Schema (API request):**
```typescript
export const LocationRiskRequestSchema = z.object({
  locationName:      z.string().min(1),
  businessType:      z.string().min(1),
  targetSegment:     z.string().optional(),
  investmentScale:   z.string().optional(),
  additionalContext: z.string().optional()
});
```

**Output Schemas (dari 4 specialists):**
- `DemographicAnalysisSchema` (lihat Specialist 1)
- `CompetitiveAnalysisSchema` (lihat Specialist 2)
- `AccessibilityAnalysisSchema` (lihat Specialist 3)
- `RiskAssessmentSchema` (lihat Specialist 4)

---

## Utils

### `utils/redis.ts`
Redis client singleton, dipakai untuk caching (bukan untuk BullMQ — BullMQ punya connection sendiri di `queue-config.ts`).

```typescript
import Redis from "ioredis";

export const redis = new Redis(process.env.REDIS_URL!);
```

### `utils/tavily.ts`
Wrapper untuk Tavily search API.

```typescript
// Input: query string
// Output: hasil search dalam bentuk string yang siap di-inject ke context AI
export async function tavilySearch(query: string): Promise<string>
```

Cara kerja:
- `POST https://api.tavily.com/search`
- Body: `{ api_key, query, search_depth: "basic", max_results: 5 }`
- Extract `results[].content` → join jadi satu string

### `utils/nominatim.ts`
Geocoding dengan Redis caching.

```typescript
// Input: nama lokasi (string)
// Output: { lat: number, lng: number } | null
export async function geocode(locationName: string): Promise<{ lat: number; lng: number } | null>
```

Cara kerja:
1. Check Redis: key `geo:{locationName}` → jika ada, return langsung
2. Fetch Nominatim: `GET https://nominatim.openstreetmap.org/search?q={locationName}&format=json&limit=1`
3. Simpan ke Redis dengan TTL 24 jam
4. Return `{ lat, lng }`

> **Penting:** Nominatim meminta header `User-Agent` yang spesifik, isi dengan nama project/email.

### `utils/overpass.ts`
Query POI dari OpenStreetMap dengan Redis caching.

```typescript
// Input: koordinat + businessType
// Output: string ringkasan POI (siap di-inject ke context)
export async function queryPOI(
  lat: number,
  lng: number,
  businessType: string
): Promise<string>
```

Cara kerja:
1. Check Redis: key `poi:{lat}:{lng}:{businessType}` → jika ada, return langsung
2. Kirim query ke Overpass API: `POST https://overpass-api.de/api/interpreter`
3. Query Overpass (OverpassQL) untuk menghitung dalam radius 1000m:
   - Jumlah tempat dengan tag yang relevan dengan `businessType` (kompetitor)
   - Jumlah `amenity=university` + `amenity=school` (kampus/sekolah)
   - Jumlah `amenity=office` (perkantoran)
   - Jumlah `public_transport=station` + `amenity=bus_station` (transportasi)
4. Format hasilnya jadi string ringkasan
5. Simpan ke Redis dengan TTL 6 jam

Contoh output string:
```
POI dalam radius 1km:
- Coffee shop / kafe: 23 tempat
- Universitas/sekolah: 4 tempat
- Perkantoran: 11 tempat
- Stasiun/halte transportasi: 2 tempat
```

### `utils/context-builder.ts`
Menggabungkan semua data yang sudah difetch menjadi satu context string untuk AI.

```typescript
export function buildContext(input: {
  locationName: string;
  businessType: string;
  targetSegment?: string;
  investmentScale?: string;
  additionalContext?: string;
  coordinates: { lat: number; lng: number } | null;
  umkData: string;       // hasil Tavily search UMK
  areaNewsData: string;  // hasil Tavily search berita kawasan
  poiData: string;       // hasil Overpass
}): string
```

---

## Worker Flow

File: `src/worker.ts`

```
1. Ambil job dari BullMQ queue

2. Update DB: status → "PROCESSING"

3. Fetch data eksternal [secara PARALLEL dengan Promise.all]:
   a. Nominatim: geocode(locationName) → { lat, lng }
   b. Tavily search #1: "UMK UMR [nama kota] [tahun]"
   c. Tavily search #2: "perkembangan kawasan [locationName] bisnis properti"

4. Setelah step 3 selesai:
   → Overpass: queryPOI(lat, lng, businessType)
   (harus sequential karena butuh hasil koordinat dari step 3a)

5. Bangun context string via buildContext(...)

6. Run 4 SPECIALIST ANALYSTS [secara PARALLEL dengan Promise.all]:
   a. Demographic Analyst → return DemographicAnalysisResult (Zod schema)
   b. Competitive Analyst → return CompetitiveAnalysisResult (Zod schema)
   c. Accessibility Analyst → return AccessibilityAnalysisResult (Zod schema)
   d. Risk Assessor → return RiskAssessmentResult (Zod schema)

7. Synthesize hasil keempat specialist → generate final report struktur:
   - Location Profile section
   - Executive Risk Summary section
   - Demographic & Economic Analysis section
   - Competitive Landscape section
   - Foot Traffic & Accessibility section
   - Risk Scoring Matrix + Viability Verdict section

8. Merge semua sections → satu string Markdown

9. Convert Markdown → PDF (md-to-pdf), simpan ke reports/{id}.pdf

10. Parse riskScore dari RiskAssessmentResult

11. Update DB: status → "COMPLETED", reportPath, riskScore

12. Jika ada error di step manapun:
    → Update DB: status → "FAILED", errorMessage = error.message
    → Re-throw error (BullMQ akan handle retry jika dikonfigurasi)
```

---

## Specialist Analysts & Synthesis

File: `src/modules/location-risk/prompts.ts` dan `src/modules/location-risk/services.ts`

**Pattern:** Gunakan `createParsedCompletion` untuk setiap specialist (mirip 07-parallel-fanout-fanin di basic-llm-usecases).

---

### Specialist 1 — Demographic Analyst

**Prompt:** Instruksi yang membuat AI bertindak sebagai demographic analyst

```typescript
const DemographicAnalysisSchema = z.object({
  estimatedPopulation: z.string().describe("Estimasi populasi area berdasarkan data"),
  umkAmount: z.string().describe("UMK/UMR kota dari data Tavily"),
  purchasingPower: z.string().describe("Daya beli dan profil konsumen lokal"),
  economicTrends: z.string().describe("Tren ekonomi kawasan"),
  summary: z.string().describe("Ringkasan analisis demografis singkat")
});
```

**Input:** Context string yang sudah di-build dari data eksternal

**Output:** Structured object sesuai schema di atas

---

### Specialist 2 — Competitive Analyst

**Prompt:** Instruksi yang membuat AI bertindak sebagai market/competitive analyst

```typescript
const CompetitiveAnalysisSchema = z.object({
  competitorCount: z.number().describe("Jumlah kompetitor langsung dalam radius 1km"),
  marketSaturation: z.enum(["rendah", "sedang", "tinggi"]).describe("Level saturasi pasar"),
  differentiation: z.array(z.string()).describe("Daftar diferensiasi yang bisa diambil"),
  marketPlayers: z.string().describe("Pemain dominan di area jika ada"),
  competitiveAdvantage: z.string().describe("Keunggulan kompetitif yang realistis")
});
```

**Input:** Context string + data Overpass (jumlah kompetitor)

**Output:** Structured object sesuai schema di atas

---

### Specialist 3 — Accessibility Analyst

**Prompt:** Instruksi yang membuat AI bertindak sebagai urban planner/accessibility analyst

```typescript
const AccessibilityAnalysisSchema = z.object({
  proximityToUniversities: z.string().describe("Jarak dan jumlah universitas/sekolah"),
  proximityToOffices: z.string().describe("Jarak dan jumlah perkantoran"),
  proximityToTransit: z.string().describe("Jarak dan jenis transportasi umum terdekat"),
  estimatedFootTraffic: z.string().describe("Estimasi foot traffic dan peak hours"),
  accessibilityStrengths: z.array(z.string()).describe("Kekuatan aksesibilitas lokasi"),
  accessibilityWeaknesses: z.array(z.string()).describe("Kelemahan aksesibilitas lokasi")
});
```

**Input:** Context string + data Overpass (POI count untuk universitas, kantor, transit)

**Output:** Structured object sesuai schema di atas

---

### Specialist 4 — Risk Assessor

**Prompt:** Instruksi yang membuat AI bertindak sebagai risk management specialist

```typescript
const RiskAssessmentSchema = z.object({
  populationDensityScore: z.number().min(1).max(10).describe("Skor 1-10"),
  purchasingPowerScore: z.number().min(1).max(10).describe("Skor 1-10"),
  competitionScore: z.number().min(1).max(10).describe("Skor 1-10 (tinggi = kompetisi rendah = baik)"),
  accessibilityScore: z.number().min(1).max(10).describe("Skor 1-10"),
  growthPotentialScore: z.number().min(1).max(10).describe("Skor 1-10"),
  overallRiskScore: z.number().min(1).max(10).describe("Rata-rata semua skor, nilai final"),
  riskLevel: z.enum(["Low", "Medium", "High", "Critical"]).describe("Overall risk level"),
  verdict: z.enum(["Go", "Conditional Go", "No-Go"]).describe("Rekomendasi final"),
  mainOpportunity: z.string().describe("Peluang terbesar"),
  mainThreat: z.string().describe("Risiko terbesar"),
  immediateActions: z.array(z.string()).describe("3 action items jika go")
});
```

**Input:** Context string + hasil dari ketiga specialist lain (bisa di-pass sebagai JSON)

**Output:** Structured object sesuai schema — ini yang di-parse untuk `riskScore` di DB

---

### Synthesis Function

File: `src/modules/location-risk/services.ts`

```typescript
export async function generateReport(context: string, date: string) {
  // Run 4 specialists in parallel
  const [demographic, competitive, accessibility, riskAssessment] = await Promise.all([
    createParsedCompletion(model, {
      instructions: getDemographicAnalystPrompt(date),
      input: context,
      schema: DemographicAnalysisSchema
    }),
    createParsedCompletion(model, {
      instructions: getCompetitiveAnalystPrompt(date),
      input: context,
      schema: CompetitiveAnalysisSchema
    }),
    createParsedCompletion(model, {
      instructions: getAccessibilityAnalystPrompt(date),
      input: context,
      schema: AccessibilityAnalysisSchema
    }),
    createParsedCompletion(model, {
      instructions: getRiskAssessorPrompt(date),
      input: context + "\n\n" + JSON.stringify({ demographic, competitive, accessibility }),
      schema: RiskAssessmentSchema
    })
  ]);

  // Generate markdown sections dari structured results
  const markdown = generateMarkdownReport({
    date,
    locationName: /* dari context */,
    businessType: /* dari context */,
    demographic: demographic.data,
    competitive: competitive.data,
    accessibility: accessibility.data,
    riskAssessment: riskAssessment.data
  });

  return {
    markdown,
    riskScore: riskAssessment.data.overallRiskScore
  };
}
```

---

### Prompt Functions

File: `src/modules/location-risk/prompts.ts`

Setiap fungsi return string prompt dengan role-specific instructions:

- `getDemographicAnalystPrompt(date)` — instruksi demographic analyst
- `getCompetitiveAnalystPrompt(date)` — instruksi competitive analyst
- `getAccessibilityAnalystPrompt(date)` — instruksi accessibility analyst
- `getRiskAssessorPrompt(date)` — instruksi risk assessor + synthesis dari 3 analyst lain

---

### Markdown Generation

File: `src/modules/location-risk/services.ts` (atau util baru: `src/utils/markdown-generator.ts`)

```typescript
function generateMarkdownReport(data: {
  date: string,
  locationName: string,
  businessType: string,
  demographic: DemographicAnalysisSchema,
  competitive: CompetitiveAnalysisSchema,
  accessibility: AccessibilityAnalysisSchema,
  riskAssessment: RiskAssessmentSchema
}): string
```

Ini function yang convert structured results dari 4 specialist menjadi markdown report dengan 6 sections:
1. Location Profile (dari input + demographic)
2. Executive Risk Summary (dari riskAssessment)
3. Demographic & Economic Analysis (dari demographic)
4. Competitive Landscape (dari competitive)
5. Foot Traffic & Accessibility (dari accessibility)
6. Risk Scoring Matrix + Viability Verdict (dari riskAssessment)

Output: One markdown string siap untuk md-to-pdf

---

## Redis Caching Strategy

| Cache Key | TTL | Data |
|-----------|-----|------|
| `geo:{locationName}` | 24 jam | Hasil Nominatim (koordinat) |
| `poi:{lat}:{lng}:{businessType}` | 6 jam | Hasil Overpass (POI count) |

Tavily **tidak di-cache** — fresh data adalah value utamanya.

---

## Environment Variables

File: `.env`

```env
DATABASE_URL="postgresql://..."
REDIS_URL="redis://localhost:6379"
TAVILY_API_KEY="tvly-..."
OPENAI_API_KEY="..."   # atau sesuai yang dipakai @anvia/core
```

---

## Verification Checklist

Setelah implementasi selesai, pastikan:

### Happy Path
- [ ] `POST /location-risk` dengan body valid → response `{ id, message: "on queue" }`
- [ ] `GET /location-risk/:id` → status berubah: `PENDING` → `PROCESSING` → `COMPLETED`
- [ ] `GET /location-risk/:id/report` → file PDF berhasil didownload
- [ ] PDF berisi 6 sections:
  - [x] Location Profile (ada disclaimer & data sources)
  - [x] Executive Risk Summary (risk level + opportunity + threat)
  - [x] Demographic & Economic Analysis (UMK tercantum, populasi tercantum)
  - [x] Competitive Landscape (jumlah kompetitor dari Overpass tercantum)
  - [x] Foot Traffic & Accessibility (proximity data tercantum)
  - [x] Risk Scoring Matrix (tabel skor, overall score, verdict)
- [ ] `riskScore` di DB sesuai dengan overall score di PDF

### Caching
- [ ] Submit lokasi yang **sama** dua kali → request kedua lebih cepat (log menunjukkan Redis cache hit untuk geo & poi)

### Error Handling
- [ ] Jika Nominatim gagal → status `FAILED` + `errorMessage` terisi
- [ ] Jika Tavily gagal → status `FAILED` + `errorMessage` terisi
- [ ] Jika salah satu specialist AI gagal → status `FAILED` + `errorMessage` terisi

### Specialist Output Quality
- [ ] Tiap specialist output structured sesuai Zod schema (bukan text bebas)
- [ ] Risk Assessor mendapat input dari 3 specialist lain (dalam JSON)
- [ ] Final markdown report consistent format di semua section
