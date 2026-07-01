import type {
  DemographicAnalysisResult,
  CompetitiveAnalysisResult,
  AccessibilityAnalysisResult,
  RiskAssessmentResult,
} from "./schema.js";
import type { PoiCounts, PoiNames } from "../../providers/google-places.js";
import type { BpsIndicator } from "../../providers/bps.js";

function formatPoiCount(count: number): string {
  return count >= 20 ? "20+ (batas maksimum pencarian)" : `${count}`;
}

function formatPoiExamples(names: string[]): string {
  return names.length > 0 ? ` — contoh: ${names.join(", ")}` : "";
}

export function generateMarkdownReport(data: {
  date: string;
  locationName: string;
  businessType: string;
  radiusLabel: string;
  demographic: DemographicAnalysisResult;
  competitive: CompetitiveAnalysisResult;
  accessibility: AccessibilityAnalysisResult;
  riskAssessment: RiskAssessmentResult;
  poiCounts: PoiCounts;
  poiNames: PoiNames;
  bpsIndicators: BpsIndicator[];
}): string {
  const {
    locationName,
    businessType,
    radiusLabel,
    demographic,
    competitive,
    accessibility,
    riskAssessment,
    poiCounts,
    poiNames,
    bpsIndicators,
  } = data;

  let markdown = `# Business Location Risk Report\n\n`;
  markdown += `**Lokasi:** ${locationName}\n`;
  markdown += `**Jenis Bisnis:** ${businessType}\n`;
  markdown += `**Tanggal Laporan:** ${data.date}\n\n`;
  markdown += `*Disclaimer: Laporan ini dihasilkan secara otomatis oleh AI berdasarkan data eksternal dari Google Maps Platform, Tavily, dan BPS.*\n\n`;

  markdown += `## 1. Executive Risk Summary\n\n`;
  markdown += `- **Tingkat Risiko:** ${riskAssessment.riskLevel}\n`;
  markdown += `- **Rekomendasi Akhir:** **${riskAssessment.verdict}**\n`;
  markdown += `- **Peluang Terbesar:** ${riskAssessment.mainOpportunity}\n`;
  markdown += `- **Risiko Terbesar:** ${riskAssessment.mainThreat}\n\n`;

  markdown += `### Rekomendasi Tindakan (Action Items)\n`;
  riskAssessment.immediateActions.forEach((item) => {
    markdown += `- ${item}\n`;
  });
  markdown += `\n`;

  markdown += `## 2. Temuan Kunci (Data Lapangan)\n\n`;
  markdown += `*Data berikut diambil langsung dari sumber (Google Places, BPS) tanpa diparafrasekan AI, sebagai referensi angka pasti.*\n\n`;
  markdown += `**Point of Interest dalam radius ${radiusLabel}:**\n`;
  markdown += `- Kompetitor (${businessType}): ${formatPoiCount(poiCounts.competitorCount)} tempat${formatPoiExamples(poiNames.competitorNames)}\n`;
  markdown += `- Sekolah/Universitas: ${formatPoiCount(poiCounts.schoolCount)} tempat${formatPoiExamples(poiNames.schoolNames)}\n`;
  markdown += `- Perkantoran: ${formatPoiCount(poiCounts.officeCount)} tempat${formatPoiExamples(poiNames.officeNames)}\n`;
  markdown += `- Stasiun/Halte Transportasi Umum: ${formatPoiCount(poiCounts.transitCount)} tempat${formatPoiExamples(poiNames.transitNames)}\n\n`;

  markdown += `**Statistik Resmi BPS:**\n`;
  if (bpsIndicators.length === 0) {
    markdown += `- Data statistik BPS tidak tersedia untuk lokasi ini.\n`;
  } else {
    bpsIndicators.forEach((indicator) => {
      const sourceNote =
        indicator.source === "nasional" ? " *(data nasional)*" : "";
      markdown += `- ${indicator.title}: ${indicator.value} ${indicator.unit} (${indicator.periode})${sourceNote}\n`;
    });
  }
  markdown += `\n`;

  markdown += `## 3. Demographic & Economic Analysis\n\n`;
  markdown += `${demographic.summary}\n\n`;
  markdown += `- **Estimasi Penduduk:** ${demographic.estimatedPopulation}\n`;
  markdown += `- **Daya Beli:** ${demographic.purchasingPower}\n`;
  markdown += `- **UMK/UMR:** ${demographic.umkAmount}\n`;
  markdown += `- **Tren Ekonomi:** ${demographic.economicTrends}\n\n`;

  markdown += `### Tantangan Ekonomi\n`;
  markdown += `${demographic.economicChallenges}\n\n`;

  markdown += `## 4. Competitive Landscape\n\n`;
  markdown += `- **Tingkat Saturasi:** ${competitive.marketSaturation}\n`;
  markdown += `- **Jumlah Kompetitor (Radius ${radiusLabel}):** ${competitive.competitorCount}\n`;
  markdown += `- **Pemain Dominan:** ${competitive.marketPlayers}\n`;
  markdown += `- **Keunggulan Kompetitif:** ${competitive.competitiveAdvantage}\n\n`;

  markdown += `### Peluang Diferensiasi\n`;
  competitive.differentiation.forEach((item) => {
    markdown += `- ${item}\n`;
  });
  markdown += `\n`;

  markdown += `### Risiko Kompetitif\n`;
  markdown += `${competitive.competitiveRisks}\n\n`;

  markdown += `## 5. Foot Traffic & Accessibility\n\n`;
  markdown += `- **Akses Transportasi:** ${accessibility.proximityToTransit}\n`;
  markdown += `- **Sekolah/Universitas:** ${accessibility.proximityToUniversities}\n`;
  markdown += `- **Perkantoran:** ${accessibility.proximityToOffices}\n`;
  markdown += `- **Estimasi Lalu Lintas:** ${accessibility.estimatedFootTraffic}\n\n`;

  markdown += `### Kekuatan Lokasi\n`;
  accessibility.accessibilityStrengths.forEach((item) => {
    markdown += `- ${item}\n`;
  });
  markdown += `\n`;

  markdown += `### Kelemahan Lokasi\n`;
  accessibility.accessibilityWeaknesses.forEach((item) => {
    markdown += `- ${item}\n`;
  });
  markdown += `\n`;

  markdown += `## 6. Rekomendasi Operasional\n\n`;
  markdown += `${riskAssessment.operationalRecommendation}\n\n`;

  markdown += `## 7. Risk Scoring Matrix\n\n`;
  markdown += `| Aspek | Skor (1-10) |\n`;
  markdown += `|-------|------------:|\n`;
  markdown += `| Kepadatan Penduduk | ${riskAssessment.populationDensityScore} |\n`;
  markdown += `| Daya Beli | ${riskAssessment.purchasingPowerScore} |\n`;
  markdown += `| Kompetisi | ${riskAssessment.competitionScore} |\n`;
  markdown += `| Aksesibilitas | ${riskAssessment.accessibilityScore} |\n`;
  markdown += `| Potensi Pertumbuhan | ${riskAssessment.growthPotentialScore} |\n`;
  markdown += `| **Overall Risk Score** | **${riskAssessment.overallRiskScore}** |\n\n`;

  return markdown;
}
