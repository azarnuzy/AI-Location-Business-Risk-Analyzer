# AI Location Business Risk Analyzer

**DevScale Course — AI Product with TypeScript, Batch I**
**Assignment 2**

Aplikasi backend yang menerima input rencana bisnis (lokasi, jenis usaha, target segmen, skala investasi) lewat REST API, memprosesnya secara asynchronous menggunakan job queue, menjalankan serangkaian AI prompt (multi-agent) untuk menganalisis kelayakan lokasi tersebut, lalu mengembalikan hasil analisis dalam bentuk skor risiko di database **dan** laporan PDF yang bisa diunduh.

## Rincian Tugas

Assignment ini meminta alur kerja berikut, dan berikut pemetaannya ke implementasi di proyek ini:

| # | Requirement                                             | Implementasi                                                                                                                    |
| - | -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 1 | User mengirim input lewat API                             | `POST /location-risk` ([router.ts](src/modules/location-risk/router.ts))                                                          |
| 2 | Data disimpan ke database menggunakan Prisma              | Model `LocationRisk` disimpan dengan status `PENDING` saat request masuk ([services.ts](src/modules/location-risk/services.ts))    |
| 3 | Job diproses oleh worker/queue                             | Job di-*enqueue* ke BullMQ (Redis) dan dikonsumsi oleh worker terpisah ([worker.ts](src/modules/location-risk/worker.ts))          |
| 4 | AI menjalankan beberapa prompt                             | Pola *fan-out/fan-in*: 3 AI specialist berjalan paralel, disintesis oleh 1 Risk Assessor ([services.ts](src/modules/location-risk/services.ts)) |
| 5 | Hasil disimpan kembali ke database / dijadikan file        | `riskScore` & `reportPath` disimpan ke DB, laporan Markdown dikonversi jadi PDF di [`reports/`](reports/)                          |
| 6 | Ditambah evaluator untuk mengecek kualitas hasil           | Pola *evaluator-optimizer*: prompt QA Reviewer menilai draft hasil AI dan memicu revisi otomatis jika belum lolos                  |

## Alur Kerja (End-to-End)

```
1. Client → POST /location-risk
2. API   → simpan LocationRisk (status: PENDING) via Prisma
3. API   → enqueue job ke BullMQ (queue: ai-location-risk-tasks)
4. API   → respons 201 langsung ke client (locationRiskId), proses lanjut di background

--- di dalam Worker ---
5. Worker → update status: PROCESSING
6. Worker → fetch paralel: Google Geocoding, Tavily (UMK & berita kawasan)
7. Worker → fetch paralel: Google Places (POI/kompetitor sekitar), BPS (statistik provinsi)
8. Worker → susun context gabungan dari semua data di atas

--- AI Pipeline (services.ts) ---
9.  Fan-out  → 3 AI Specialist Analyst berjalan PARALEL:
               - Demographic & Economic Analyst
               - Competitive & Market Analyst
               - Accessibility & Urban Planning Analyst
10. Fan-in   → Risk Assessor mensintesis ke-3 hasil di atas menjadi skor & verdict final
11. Evaluator-Optimizer → QA Reviewer menilai draft risk assessment:
               - Jika lolos QA → dipakai langsung
               - Jika tidak lolos → Risk Assessor merevisi ulang 1x dengan catatan QA

--- kembali ke Worker ---
12. Worker → render laporan ke Markdown, convert ke PDF (md-to-pdf)
13. Worker → simpan file ke reports/{id}-{slug-lokasi}-{slug-bisnis}.pdf
14. Worker → update DB: status COMPLETED, riskScore, reportPath
            (jika gagal di step manapun → status FAILED + errorMessage,
             BullMQ otomatis retry hingga 3x dengan exponential backoff)
```

Semua AI prompt dijalankan lewat model `google/gemini-2.5-flash-lite` via OpenRouter ([openai-config.ts](src/utils/openai-config.ts)), dengan output terstruktur (structured output) memakai skema Zod ([schema.ts](src/modules/location-risk/schema.ts)) sehingga hasilnya bisa langsung dipetakan ke laporan tanpa parsing manual.

## Tech Stack

- **Runtime**: Node.js + TypeScript (ESM)
- **API Framework**: [Hono](https://hono.dev/)
- **Database & ORM**: PostgreSQL + [Prisma](https://www.prisma.io/) (`@prisma/adapter-pg`)
- **Queue & Background Job**: [BullMQ](https://docs.bullmq.io/) + Redis (`ioredis`)
- **AI**: `@anvia/core` & `@anvia/openai`, model via [OpenRouter](https://openrouter.ai/)
- **Data eksternal**:
  - Google Maps Geocoding API — resolusi koordinat & provinsi dari nama lokasi
  - Google Places API — jumlah kompetitor, sekolah, perkantoran, transit di sekitar lokasi
  - [Tavily](https://tavily.com/) — pencarian web untuk data UMK/UMR dan berita kawasan terkini
  - BPS (Badan Pusat Statistik) Web API — statistik resmi (jumlah penduduk, daya beli, inflasi, dll)
- **PDF Generation**: `md-to-pdf`
- **Validasi**: Zod + `@hono/zod-validator`

## Getting Started

### Prasyarat

- Node.js & [pnpm](https://pnpm.io/)
- Docker (untuk menjalankan Redis & PostgreSQL via `docker-compose`)
- API key: Google Maps, Tavily, BPS, dan OpenRouter

### Instalasi

```bash
pnpm install

# Jalankan Redis & PostgreSQL
docker-compose up -d

# Isi .env (lihat tabel Environment Variables di bawah)
cp .env.example .env   # jika belum ada, buat manual

# Jalankan migrasi database
pnpm db:migrate
```

### Menjalankan Aplikasi

Butuh 2 proses berjalan bersamaan (API dan worker terpisah):

```bash
# Terminal 1 — API server (http://localhost:3000)
pnpm dev

# Terminal 2 — background worker (queue consumer)
pnpm worker:dev
```

Build untuk production:

```bash
pnpm build
pnpm start          # API
node dist/worker.js # Worker
```

### Environment Variables

| Variable              | Keterangan                                                        |
| ---------------------- | ------------------------------------------------------------------ |
| `DATABASE_URL`        | Connection string PostgreSQL (dipakai Prisma)                      |
| `REDIS_URL`           | Connection string Redis (dipakai untuk caching provider eksternal) |
| `REDIS_HOST`          | Host Redis (dipakai koneksi BullMQ)                                |
| `REDIS_PORT`          | Port Redis (dipakai koneksi BullMQ)                                |
| `GOOGLE_MAPS_API_KEY` | API key Google Maps Platform (Geocoding + Places API)              |
| `TAVILY_API_KEY`      | API key Tavily Search                                              |
| `BPS_API_KEY`         | API key BPS Web API                                                |
| `OPENROUTER_API_KEY`  | API key OpenRouter (akses model AI)                                |

## API Endpoints

Semua response mengikuti format standar:

```jsonc
{ "success": true, "message": "...", "data": { /* ... */ }, "pagination": { /* hanya di list endpoint */ } }
```

### `POST /location-risk`

Membuat request analisis risiko lokasi baru. Request langsung masuk antrian job (asynchronous) — status awal adalah `PENDING`, hasil analisis baru tersedia setelah worker selesai memproses (`GET /location-risk/:id`).

**Request body:**

```json
{
  "locationName": "Kuta, Badung, Bali",
  "businessType": "Toko Oleh-Oleh & Kerajinan Lokal Premium",
  "targetSegment": "Wisatawan domestik dan mancanegara yang mencari buah tangan khas Bali bernilai seni tinggi",
  "investmentScale": "Rp 300.000.000 - Rp 500.000.000",
  "additionalContext": "Terletak di jalur utama dekat penginapan dan pantai dengan lalu lintas pejalan kaki (foot traffic) tinggi. Memerlukan lahan parkir motor yang memadai dan kemudahan transaksi digital (QRIS, Kartu Kredit Internasional).",
  "radiusMeters": 1000
}
```

| Field               | Wajib | Keterangan                                                                                                 |
| -------------------- | ----- | ------------------------------------------------------------------------------------------------------------ |
| `locationName`      | ya    | Nama lokasi (bisa berupa alamat spesifik atau area umum seperti kecamatan)                                 |
| `businessType`      | ya    | Jenis usaha yang akan dijalankan                                                                            |
| `targetSegment`     | tidak | Target segmen pelanggan                                                                                     |
| `investmentScale`   | tidak | Perkiraan skala investasi                                                                                   |
| `additionalContext` | tidak | Konteks tambahan bebas teks (mis. kebutuhan lahan parkir, akses digital)                                    |
| `radiusMeters`      | tidak | Radius pencarian kompetitor/POI (200–5000m). Jika kosong, ditentukan otomatis (2000m area umum / 1000m lokasi spesifik) |

**Response `201`:**

```json
{
  "success": true,
  "message": "Location risk is on queue",
  "data": { "locationRiskId": 18 }
}
```

### `GET /location-risk`

Mengambil daftar seluruh request analisis (paginated). Query params: `page` (default `1`), `limit` (default `10`).

**Response `200`:**

```json
{
  "success": true,
  "message": "Successfully retrieved location risks",
  "data": {
    "locationRisk": [
      {
        "id": 18,
        "locationName": "Kuta, Badung, Bali",
        "businessType": "Toko Oleh-Oleh & Kerajinan Lokal Premium",
        "targetSegment": "Wisatawan domestik dan mancanegara yang mencari buah tangan khas Bali bernilai seni tinggi",
        "investmentScale": "Rp 300.000.000 - Rp 500.000.000",
        "additionalContext": "Terletak di jalur utama dekat penginapan dan pantai dengan lalu lintas pejalan kaki (foot traffic) tinggi. Memerlukan lahan parkir motor yang memadai dan kemudahan transaksi digital (QRIS, Kartu Kredit Internasional).",
        "status": "COMPLETED",
        "riskScore": 6,
        "reportPath": "reports/18-kuta-badung-bali-toko-oleh-oleh-kerajinan-lokal-premium.pdf",
        "errorMessage": null,
        "createdAt": "2026-07-01T09:02:40.598Z",
        "updatedAt": "2026-07-01T09:02:59.645Z"
      }
    ]
  },
  "pagination": { "page": 1, "limit": 10, "total": 18 }
}
```

### `GET /location-risk/:id`

Mengambil detail satu request analisis, termasuk status terkini dan hasilnya jika sudah `COMPLETED`.

**Response `200`:**

```json
{
  "success": true,
  "message": "Successfully retrieved location risk",
  "data": {
    "locationRisk": {
      "id": 18,
      "locationName": "Kuta, Badung, Bali",
      "businessType": "Toko Oleh-Oleh & Kerajinan Lokal Premium",
      "targetSegment": "Wisatawan domestik dan mancanegara yang mencari buah tangan khas Bali bernilai seni tinggi",
      "investmentScale": "Rp 300.000.000 - Rp 500.000.000",
      "additionalContext": "Terletak di jalur utama dekat penginapan dan pantai dengan lalu lintas pejalan kaki (foot traffic) tinggi. Memerlukan lahan parkir motor yang memadai dan kemudahan transaksi digital (QRIS, Kartu Kredit Internasional).",
      "status": "COMPLETED",
      "riskScore": 6,
      "reportPath": "reports/18-kuta-badung-bali-toko-oleh-oleh-kerajinan-lokal-premium.pdf",
      "errorMessage": null,
      "createdAt": "2026-07-01T09:02:40.598Z",
      "updatedAt": "2026-07-01T09:02:59.645Z"
    }
  }
}
```

`status` bernilai salah satu dari: `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED`. Jika `FAILED`, lihat `errorMessage` untuk detail penyebabnya.

### `GET /location-risk/:id/report`

Mengambil path file PDF laporan yang sudah selesai dibuat.

**Response `200`:**

```json
{
  "success": true,
  "message": "Successfully retrieved location risk",
  "data": { "path": "reports/18-kuta-badung-bali-toko-oleh-oleh-kerajinan-lokal-premium.pdf" }
}
```

**Response `404`** (belum selesai / tidak ditemukan):

```json
{ "success": false, "message": "Report not found" }
```

## Contoh Hasil Laporan

Laporan PDF yang dihasilkan berisi 7 bagian: *Executive Risk Summary*, *Temuan Kunci (Data Lapangan)*, *Demographic & Economic Analysis*, *Competitive Landscape*, *Foot Traffic & Accessibility*, *Rekomendasi Operasional*, dan *Risk Scoring Matrix*. Contoh hasil nyata tersedia di [`reports/`](reports/):

- [`17-kawasan-industri-rungkut-surabaya-laundry-koin-self-service.pdf`](reports/17-kawasan-industri-rungkut-surabaya-laundry-koin-self-service.pdf)
- [`18-kuta-badung-bali-toko-oleh-oleh-kerajinan-lokal-premium.pdf`](reports/18-kuta-badung-bali-toko-oleh-oleh-kerajinan-lokal-premium.pdf)

## Struktur Proyek

```
src/
├── index.ts                          # Entry point API server (Hono)
├── worker.ts                         # Entry point background worker
├── modules/location-risk/
│   ├── router.ts                     # Definisi route Hono
│   ├── controller.ts                 # Handler HTTP request
│   ├── services.ts                   # AI pipeline (fan-out/fan-in + evaluator-optimizer) & akses DB
│   ├── worker.ts                     # BullMQ worker: orkestrasi seluruh alur job
│   ├── prompts.ts                    # Instruksi/system prompt tiap AI agent
│   └── schema.ts                     # Skema Zod (request body & structured output AI)
├── providers/                        # Integrasi API eksternal (Google Geocoding/Places, Tavily, BPS)
└── utils/                            # Prisma client, Redis, queue config, response helper, dll
prisma/schema.prisma                  # Model database (LocationRisk)
reports/                              # Output PDF laporan hasil analisis
```
