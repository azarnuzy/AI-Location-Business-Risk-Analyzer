import z from "zod";

export const LocationRiskRequestSchema = z.object({
  locationName: z.string().min(1),
  businessType: z.string().min(1),
  targetSegment: z.string().optional(),
  investmentScale: z.string().optional(),
  additionalContext: z.string().optional(),
  radiusMeters: z
    .number()
    .int()
    .min(200)
    .max(5000)
    .optional()
    .describe(
      "Radius pencarian kompetitor/POI dalam meter (200-5000). Jika tidak diisi, radius ditentukan otomatis: 2000m untuk lokasi umum (mis. kecamatan/kelurahan) atau 1000m untuk lokasi spesifik (mis. alamat/jalan).",
    ),
});

export const DemographicAnalysisSchema = z.object({
  estimatedPopulation: z.string().describe("Jumlah penduduk provinsi — WAJIB mengutip angka resmi BPS dari context (bagian Statistik BPS) jika tersedia, jangan estimasi sendiri"),
  umkAmount: z.string().describe("UMK/UMR kota dari data Tavily"),
  purchasingPower: z.string().describe("Daya beli dan profil konsumen lokal, rujuk ke Pengeluaran per Kapita / Gini Ratio BPS jika tersedia di context"),
  economicTrends: z.string().describe("Tren ekonomi kawasan, rujuk ke pertumbuhan PDRB / inflasi BPS jika tersedia di context"),
  economicChallenges: z.string().describe("Tantangan atau kondisi ekonomi riil yang bisa menghambat bisnis di area ini (mis. inflasi tinggi, pengangguran, daya beli lemah, ketimpangan/gini ratio tinggi) berdasarkan data BPS/Tavily di context. WAJIB diisi dengan sesuatu yang konkret — jangan menulis 'tidak ada tantangan berarti' kecuali data benar-benar mendukung"),
  summary: z.string().describe("Ringkasan analisis demografis singkat, mencakup sisi positif maupun tantangan")
});
export type DemographicAnalysisResult = z.infer<typeof DemographicAnalysisSchema>;

export const CompetitiveAnalysisSchema = z.object({
  competitorCount: z.number().describe("Jumlah kompetitor langsung dalam radius pencarian yang tercantum di context (lihat bagian Data POI)"),
  marketSaturation: z.enum(["rendah", "sedang", "tinggi"]).describe("Level saturasi pasar"),
  differentiation: z.array(z.string()).describe("Daftar diferensiasi yang bisa diambil"),
  marketPlayers: z.string().describe("Pemain dominan di area jika ada"),
  competitiveAdvantage: z.string().describe("Keunggulan kompetitif yang realistis"),
  competitiveRisks: z.string().describe("Risiko/kelemahan kompetitif riil bagi bisnis baru (mis. loyalitas pelanggan ke pemain lama, barrier to entry, perang harga, kejenuhan pasar) — WAJIB diisi konkret, bukan sekadar 'tidak ada risiko berarti'")
});
export type CompetitiveAnalysisResult = z.infer<typeof CompetitiveAnalysisSchema>;

export const AccessibilityAnalysisSchema = z.object({
  proximityToUniversities: z.string().describe("Jarak dan jumlah universitas/sekolah"),
  proximityToOffices: z.string().describe("Jarak dan jumlah perkantoran"),
  proximityToTransit: z.string().describe("Jarak dan jenis transportasi umum terdekat"),
  estimatedFootTraffic: z.string().describe("Estimasi foot traffic dan peak hours"),
  accessibilityStrengths: z.array(z.string()).describe("Kekuatan aksesibilitas lokasi"),
  accessibilityWeaknesses: z.array(z.string()).describe("Kelemahan aksesibilitas lokasi")
});
export type AccessibilityAnalysisResult = z.infer<typeof AccessibilityAnalysisSchema>;

export const RiskAssessmentSchema = z.object({
  populationDensityScore: z.number().min(1).max(10).describe("Skor 1-10"),
  purchasingPowerScore: z.number().min(1).max(10).describe("Skor 1-10"),
  competitionScore: z.number().min(1).max(10).describe("Skor 1-10 (tinggi = kompetisi rendah = baik)"),
  accessibilityScore: z.number().min(1).max(10).describe("Skor 1-10"),
  growthPotentialScore: z.number().min(1).max(10).describe("Skor 1-10"),
  overallRiskScore: z.number().min(1).max(10).describe("Rata-rata semua skor, nilai final"),
  riskLevel: z.enum(["Low", "Medium", "High", "Critical"]).describe("Overall risk level"),
  verdict: z
    .enum(["Layak Dijalankan", "Layak dengan Syarat", "Tidak Disarankan"])
    .describe(
      "Rekomendasi final dalam istilah awam: 'Layak Dijalankan' (setara Go), 'Layak dengan Syarat' (setara Conditional Go, artinya bisa jalan asal syarat/mitigasi di immediateActions dipenuhi), 'Tidak Disarankan' (setara No-Go)",
    ),
  mainOpportunity: z.string().describe("Peluang terbesar"),
  mainThreat: z.string().describe("Risiko terbesar"),
  immediateActions: z.array(z.string()).describe("3 action items jika go"),
  operationalRecommendation: z.string().describe("Rekomendasi konkret cara menjalankan bisnis ini sesuai kondisi ekonomi & pasar riil di lokasi (mis. strategi harga, efisiensi biaya operasional, jam operasional/staffing, model penjualan) — harus spesifik dan merujuk pada temuan/angka dari data, bukan saran generik seperti 'kelola bisnis dengan baik'")
});
export type RiskAssessmentResult = z.infer<typeof RiskAssessmentSchema>;

export const ReportEvaluationSchema = z.object({
  passed: z
    .boolean()
    .describe(
      "True HANYA jika laporan sudah spesifik (merujuk angka konkret), konsisten secara internal (riskLevel/verdict cocok dengan skor), dan sudah jujur soal keterbatasan data (tidak menutupi data yang kurang dengan klaim generik). False jika salah satu kriteria tidak terpenuhi.",
    ),
  score: z.number().min(1).max(5).describe("Skor kualitas laporan 1-5 (5 = sangat baik)"),
  issues: z
    .array(z.string())
    .describe(
      "Daftar masalah konkret yang ditemukan pada draft, mis. 'accessibilityScore 8 tapi accessibilityWeaknesses menyebut minim transportasi', 'purchasingPower masih generik tidak merujuk angka BPS', 'verdict Layak Dijalankan padahal 3 aspek bernilai rendah'. Kosongkan array jika tidak ada masalah.",
    ),
  feedback: z
    .string()
    .describe(
      "Instruksi perbaikan yang jelas dan actionable untuk merevisi riskAssessment, ditulis seolah memberi arahan langsung ke penulis laporan",
    ),
});
export type ReportEvaluationResult = z.infer<typeof ReportEvaluationSchema>;
