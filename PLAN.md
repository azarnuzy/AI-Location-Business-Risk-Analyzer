# Business Location Risk Report — Implementation Plan

> Project ini mengikuti pola dari `product-endpoint`. Baca project tersebut sebagai referensi utama sebelum mulai implementasi.

## Overview

User submit lokasi + jenis bisnis → sistem fetch data real dari 4 sumber eksternal → AI generate laporan 6 section → output PDF.

**Key improvements atas `product-endpoint`:**
- Data fetching dari sumber eksternal nyata (bukan pure AI estimation)
- Statistik resmi BPS (angka, bukan cuma narasi) diselipkan langsung ke laporan — lihat [`utils/bps.ts`](#utilsbpsts)
- Parallel data fetching & parallel prompt generation (ganti `for...of` → `Promise.all`)
- Proper job status lifecycle: `PENDING → PROCESSING → COMPLETED → FAILED`
- Redis caching untuk hasil geocoding, POI query, & statistik BPS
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
| Nominatim | Geocoding: nama lokasi → lat/lng (+ nama provinsi) | Tidak perlu |
| Overpass API | POI count dalam radius (kompetitor, kampus, stasiun) | Tidak perlu |
| BPS Web API | Statistik resmi tingkat provinsi: jumlah penduduk, TPT, kemiskinan, PDRB, IPM, Gini ratio, inflasi, dll — data **angka nyata**, bukan estimasi AI | Sudah ada (`BPS_API_KEY`) |

> **BPS Web API** dipakai untuk mengisi laporan dengan angka statistik resmi (bukan cuma narasi hasil AI). Detail lengkap di [`utils/bps.ts`](#utilsbpsts).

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
│   │   ├── bps.ts                 ← BPS statistik resmi (provinsi) + Redis cache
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
// Output: { lat: number, lng: number, province: string | null } | null
export async function geocode(
  locationName: string
): Promise<{ lat: number; lng: number; province: string | null } | null>
```

Cara kerja:
1. Check Redis: key `geo:{locationName}` → jika ada, return langsung
2. Fetch Nominatim: `GET https://nominatim.openstreetmap.org/search?q={locationName}&format=jsonv2&addressdetails=1&limit=1`
3. Ambil `lat`, `lon`, dan `address.state` (nama provinsi mentah dari OSM, contoh: `"Daerah Khusus Ibukota Jakarta"`, `"Jawa Barat"`) — `province` dipakai belakangan untuk mencocokkan domain provinsi BPS di `utils/bps.ts`
4. Simpan ke Redis dengan TTL 24 jam
5. Return `{ lat, lng, province }` (`province` bisa `null` kalau OSM tidak mengembalikan `address.state`)

> **Penting:** Nominatim meminta header `User-Agent` yang spesifik, isi dengan nama project/email. Parameter `addressdetails=1` wajib ditambahkan supaya field `address.state` (provinsi) ikut dikembalikan — tanpa ini `province` akan selalu `null`.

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

### `utils/bps.ts`

Ambil statistik resmi tingkat provinsi dari BPS Web API, dengan Redis caching. Ini yang mengisi laporan dengan **angka riil** (bukan estimasi AI) untuk populasi, tingkat pengangguran, kemiskinan, PDRB, IPM, dll.

```typescript
export interface BpsIndicator {
  title: string;       // contoh: "Tingkat Pengangguran Terbuka, Agustus 2025"
  value: number;        // contoh: 6.05
  unit: string;         // contoh: "Persen"
  periode: string;      // contoh: "Agustus 2025"
  data_source: string;  // contoh: "Badan Pusat Statistik"
}

// Input: nama provinsi mentah dari hasil geocode (Nominatim address.state)
// Output: domain_id BPS 4 digit (contoh "3100" untuk DKI Jakarta), atau null jika tidak match
export async function getProvinceDomainId(provinceName: string): Promise<string | null>

// Input: domain_id provinsi BPS
// Output: seluruh strategic indicators untuk provinsi tsb
export async function getStrategicIndicators(domainId: string): Promise<BpsIndicator[]>

// Gabungan getProvinceDomainId + getStrategicIndicators + fallback yang aman.
// Dipanggil langsung dari worker.
export async function fetchBpsStatistics(
  provinceName: string | null
): Promise<{ indicators: BpsIndicator[]; contextText: string }>
```

**Endpoint yang dipakai** (lihat `bps_docs.html`):

| Endpoint | Fungsi |
|----------|--------|
| `GET /v1/api/domain/type/prov/key/{BPS_API_KEY}/` | List semua domain provinsi (`domain_id`, `domain_name`) — dipakai untuk mapping nama provinsi → `domain_id` |
| `GET /v1/api/list/model/indicators/domain/{domain_id}/page/{page}/key/{BPS_API_KEY}/` | Strategic indicators (angka jadi, sudah dipilihkan BPS) untuk domain tsb. **Hanya berlaku untuk domain pusat (`0000`) atau provinsi** — tidak berlaku untuk domain kab/kota. |

Contoh nyata (`domain=3100`, DKI Jakarta) mengembalikan indikator seperti: `Jumlah Penduduk Provinsi DKI Jakarta, 2024 = 10684.95 Ribu Jiwa`, `Tingkat Pengangguran Terbuka, Agustus 2025 = 6.05 Persen`, `Persentase Penduduk Miskin, Maret 2025 = 4.28`, `PDRB Atas Dasar Harga Berlaku, Triwulan 3 2025 = 978127.9 Milyar Rupiah`, `Indeks Pembangunan Manusia, 2025 = 85.05`, `Gini Rasio = 0.43` — semuanya angka resmi, langsung dari BPS.

Cara kerja `getProvinceDomainId`:
1. Check Redis: key `bps:domains:prov` → jika ada, pakai daftar domain dari cache (jarang berubah, TTL panjang)
2. Kalau belum ada cache: fetch `GET /v1/api/domain/type/prov/key/{BPS_API_KEY}/`, simpan seluruh daftar `{ domain_id, domain_name }` ke Redis
3. Normalize `provinceName` (lowercase, trim, buang prefix seperti `"provinsi"`, `"daerah istimewa"`, `"daerah khusus ibukota"`) lalu cocokkan ke `domain_name`
4. Pakai alias map untuk kasus yang namanya beda antara OSM dan BPS, contoh:
   ```typescript
   const PROVINCE_ALIASES: Record<string, string> = {
     "jakarta": "dki jakarta",
     "yogyakarta": "di yogyakarta",
     "kepulauan riau": "kep. riau",
     "kepulauan bangka belitung": "kep. bangka belitung",
     "bangka belitung": "kep. bangka belitung",
   };
   ```
5. Kalau tetap tidak match (misal provinsi baru hasil DOB Papua yang belum ada di domain list BPS), return `null` — jangan throw

Cara kerja `getStrategicIndicators`:
1. Check Redis: key `bps:indicators:{domainId}` → jika ada, return langsung
2. Fetch page 1: `GET /v1/api/list/model/indicators/domain/{domainId}/page/1/key/{BPS_API_KEY}/`
3. Baca `data[0].pages` (total halaman) dari response. Kalau `pages > 1`, fetch sisa halaman **secara paralel** dengan `Promise.all`
4. Gabungkan semua `data[1]` dari tiap halaman jadi satu array `BpsIndicator[]`
5. Simpan ke Redis dengan TTL 12 jam
6. Return array

Cara kerja `fetchBpsStatistics` (dipanggil dari worker):
1. Kalau `provinceName` null/kosong → return `{ indicators: [], contextText: "Data statistik BPS tidak tersedia untuk lokasi ini." }`
2. `getProvinceDomainId` → kalau null, return fallback yang sama seperti di atas
3. `getStrategicIndicators` → format jadi `contextText` (bullet list `title: value unit (periode)`) untuk di-inject ke context AI
4. Return `{ indicators, contextText }` — `indicators` (data mentah) dipakai lagi belakangan oleh `generateMarkdownReport` untuk merender tabel statistik asli di PDF (lihat [Markdown Generation](#markdown-generation))

> **Graceful degradation:** Berbeda dari Nominatim/Tavily yang kegagalannya bikin job `FAILED`, kegagalan BPS (provinsi tidak match, API down, dsb) **tidak** boleh menggagalkan seluruh job — BPS ini data pelengkap. Selalu tangkap error di dalam `fetchBpsStatistics` dan balikan fallback text, mirip pola `overpass.ts`.

> **WAF note:** `webapi.bps.go.id` block request dengan User-Agent bergaya bot generik (misal default curl). Fetch dari Node.js (`fetch()` tanpa header khusus) sudah terbukti jalan, tapi tetap set header `User-Agent` deskriptif (contoh `location-risk-endpoint/1.0`) supaya konsisten dengan `nominatim.ts` dan lebih aman kalau aturan WAF berubah.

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
  umkData: string;          // hasil Tavily search UMK
  areaNewsData: string;     // hasil Tavily search berita kawasan
  poiData: string;          // hasil Overpass
  bpsStatistics: string;    // hasil fetchBpsStatistics(...).contextText
}): string
```

---

## Worker Flow

File: `src/worker.ts`

```
1. Ambil job dari BullMQ queue

2. Update DB: status → "PROCESSING"

3. Fetch data eksternal [secara PARALLEL dengan Promise.all]:
   a. Nominatim: geocode(locationName) → { lat, lng, province }
   b. Tavily search #1: "UMK UMR [nama kota] [tahun]"
   c. Tavily search #2: "perkembangan kawasan [locationName] bisnis properti"

4. Setelah step 3 selesai [secara PARALLEL dengan Promise.all]:
   a. Overpass: queryPOI(lat, lng, businessType)
   b. BPS: fetchBpsStatistics(province) → { indicators, contextText }
   (keduanya harus sequential dari step 3, karena butuh hasil koordinat/provinsi
   dari step 3a — tapi tidak saling bergantung satu sama lain, jadi bisa paralel.
   Kalau geocode gagal (lat/lng/province null), lempar error di sini → job FAILED,
   sama seperti sebelumnya. Kalau BPS gagal/provinsi tidak match, fetchBpsStatistics
   tidak throw — return fallback text, job tetap lanjut.)

5. Bangun context string via buildContext(...), termasuk bpsStatistics.contextText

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
  estimatedPopulation: z.string().describe("Jumlah penduduk provinsi — WAJIB mengutip angka resmi BPS dari context (bagian Statistik BPS) jika tersedia, jangan estimasi sendiri"),
  umkAmount: z.string().describe("UMK/UMR kota dari data Tavily"),
  purchasingPower: z.string().describe("Daya beli dan profil konsumen lokal, rujuk ke Pengeluaran per Kapita / Gini Ratio BPS jika tersedia di context"),
  economicTrends: z.string().describe("Tren ekonomi kawasan, rujuk ke pertumbuhan PDRB / inflasi BPS jika tersedia di context"),
  summary: z.string().describe("Ringkasan analisis demografis singkat")
});
```

**Input:** Context string yang sudah di-build dari data eksternal (termasuk blok "Statistik Resmi BPS" dari `fetchBpsStatistics`)

**Output:** Structured object sesuai schema di atas

> **Catatan angka vs narasi:** Field-field di atas tetap narasi (string) karena AI perlu meramu Tavily (UMK, berita) + BPS (statistik resmi) jadi satu paragraf yang koheren. Angka BPS yang **dijamin akurat** (tidak melalui parafrase AI) dirender terpisah sebagai tabel literal di markdown report — lihat [Markdown Generation](#markdown-generation).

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
export async function generateReport(
  context: string,
  date: string,
  bpsIndicators: BpsIndicator[] // data mentah dari fetchBpsStatistics(...).indicators
) {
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
    riskAssessment: riskAssessment.data,
    bpsIndicators // data mentah, dirender jadi tabel literal — bukan lewat AI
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
  riskAssessment: RiskAssessmentSchema,
  bpsIndicators: BpsIndicator[]   // data mentah dari BPS, dirender apa adanya (bukan lewat AI)
}): string
```

Ini function yang convert structured results dari 4 specialist menjadi markdown report dengan 6 sections:
1. Location Profile (dari input + demographic)
2. Executive Risk Summary (dari riskAssessment)
3. Demographic & Economic Analysis (dari demographic **+ tabel statistik resmi BPS**, lihat di bawah)
4. Competitive Landscape (dari competitive)
5. Foot Traffic & Accessibility (dari accessibility)
6. Risk Scoring Matrix + Viability Verdict (dari riskAssessment)

**Section 3 punya dua bagian:**
- Narasi hasil AI (`demographic.summary`, `purchasingPower`, `economicTrends`, dst) — seperti biasa.
- Sub-bagian **"Statistik Resmi BPS"**: tabel markdown yang dirender **langsung dari `data.bpsIndicators`** (loop biasa, bukan lewat AI), supaya angka yang sampai ke pembaca laporan persis sama dengan yang dipublikasikan BPS — tidak melalui parafrase/rounding oleh model. Kalau `bpsIndicators` kosong (provinsi tidak match / BPS API gagal), tampilkan catatan singkat alih-alih tabel kosong, contoh:

  ```markdown
  #### Statistik Resmi BPS — Provinsi {namaProvinsi}

  | Indikator | Nilai | Satuan | Periode | Sumber |
  |-----------|------:|--------|---------|--------|
  | Jumlah Penduduk Provinsi DKI Jakarta, 2024 | 10,684.95 | Ribu Jiwa | 2024 | Badan Pusat Statistik |
  | Tingkat Pengangguran Terbuka, Agustus 2025 | 6.05 | Persen | Agustus 2025 | Badan Pusat Statistik |
  | Persentase Penduduk Miskin, Maret 2025 | 4.28 | Persen | Maret 2025 | Badan Pusat Statistik |
  | ... | | | | |

  *Sumber: BPS Web API (webapi.bps.go.id)*
  ```

Output: One markdown string siap untuk md-to-pdf

---

## Redis Caching Strategy

| Cache Key | TTL | Data |
|-----------|-----|------|
| `geo:{locationName}` | 24 jam | Hasil Nominatim (koordinat + provinsi) |
| `poi:{lat}:{lng}:{businessType}` | 6 jam | Hasil Overpass (POI count) |
| `bps:domains:prov` | 7 hari | Daftar domain provinsi BPS (`domain_id` ↔ `domain_name`), jarang berubah |
| `bps:indicators:{domainId}` | 12 jam | Strategic indicators per provinsi dari BPS |

Tavily **tidak di-cache** — fresh data adalah value utamanya.

---

## Environment Variables

File: `.env`

```env
DATABASE_URL="postgresql://..."
REDIS_URL="redis://localhost:6379"
TAVILY_API_KEY="tvly-..."
OPENAI_API_KEY="..."   # atau sesuai yang dipakai @anvia/core
BPS_API_KEY="..."      # key dari webapi.bps.go.id, JANGAN pernah di-hardcode di kode/dokumen
```

> Key BPS didapat dari akun API-Portal `webapi.bps.go.id` milik user. Simpan hanya di `.env` (sudah ada di `.gitignore`) — jangan pernah commit atau taruh di dokumentasi/PR.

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
  - [x] Demographic & Economic Analysis (UMK tercantum, populasi tercantum, **+ tabel Statistik Resmi BPS**)
  - [x] Competitive Landscape (jumlah kompetitor dari Overpass tercantum)
  - [x] Foot Traffic & Accessibility (proximity data tercantum)
  - [x] Risk Scoring Matrix (tabel skor, overall score, verdict)
- [ ] `riskScore` di DB sesuai dengan overall score di PDF

### Caching
- [ ] Submit lokasi yang **sama** dua kali → request kedua lebih cepat (log menunjukkan Redis cache hit untuk geo, poi, `bps:domains:prov`, dan `bps:indicators:{domainId}`)

### Error Handling
- [ ] Jika Nominatim gagal → status `FAILED` + `errorMessage` terisi
- [ ] Jika Tavily gagal → status `FAILED` + `errorMessage` terisi
- [ ] Jika salah satu specialist AI gagal → status `FAILED` + `errorMessage` terisi
- [ ] Jika BPS gagal (provinsi tidak match ke domain BPS, atau API BPS down) → job **tetap lanjut** (bukan `FAILED`), PDF tampil dengan catatan "Statistik BPS tidak tersedia" di section 3

### Specialist Output Quality
- [ ] Tiap specialist output structured sesuai Zod schema (bukan text bebas)
- [ ] Risk Assessor mendapat input dari 3 specialist lain (dalam JSON)
- [ ] Final markdown report consistent format di semua section

### BPS Data Quality
- [ ] Tabel "Statistik Resmi BPS" di section 3 berisi angka yang **sama persis** (tidak dibulatkan/diparafrase AI) dengan response `GET /v1/api/list/model/indicators/domain/{domainId}/.../key/{BPS_API_KEY}/`
- [ ] Field `estimatedPopulation` dari Demographic Analyst mengutip angka BPS yang sama dengan tabel (bukan angka karangan AI yang berbeda)
- [ ] Lokasi dengan provinsi yang tidak match ke domain BPS (misal provinsi hasil DOB Papua yang belum ada di daftar domain BPS) tetap menghasilkan laporan lengkap, hanya tanpa tabel BPS
