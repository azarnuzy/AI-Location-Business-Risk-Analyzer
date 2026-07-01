import type { BpsIndicator } from "../../integrations/bps.js";
import type {
  DemographicAnalysisResult,
  CompetitiveAnalysisResult,
  AccessibilityAnalysisResult,
  RiskAssessmentResult,
} from "./schema.js";

export function generateMarkdownReport(data: {
  date: string;
  locationName: string;
  businessType: string;
  demographic: DemographicAnalysisResult;
  competitive: CompetitiveAnalysisResult;
  accessibility: AccessibilityAnalysisResult;
  riskAssessment: RiskAssessmentResult;
  bpsIndicators: BpsIndicator[];
}): string {
  const {
    locationName,
    businessType,
    demographic,
    competitive,
    accessibility,
    riskAssessment,
    bpsIndicators,
  } = data;

  let markdown = `# Business Location Risk Report\n\n`;
  markdown += `**Lokasi:** ${locationName}\n`;
  markdown += `**Jenis Bisnis:** ${businessType}\n`;
  markdown += `**Tanggal Laporan:** ${data.date}\n\n`;
  markdown += `*Disclaimer: Laporan ini dihasilkan secara otomatis oleh AI berdasarkan data eksternal dari Nominatim, Overpass, Tavily, dan BPS.*\n\n`;

  markdown += `## 1. Executive Risk Summary\n\n`;
  markdown += `- **Risk Level:** ${riskAssessment.riskLevel}\n`;
  markdown += `- **Verdict:** **${riskAssessment.verdict}**\n`;
  markdown += `- **Peluang Terbesar:** ${riskAssessment.mainOpportunity}\n`;
  markdown += `- **Risiko Terbesar:** ${riskAssessment.mainThreat}\n\n`;

  markdown += `### Rekomendasi Tindakan (Action Items)\n`;
  riskAssessment.immediateActions.forEach((item) => {
    markdown += `- ${item}\n`;
  });
  markdown += `\n`;

  markdown += `## 2. Demographic & Economic Analysis\n\n`;
  markdown += `${demographic.summary}\n\n`;
  markdown += `- **Estimasi Penduduk:** ${demographic.estimatedPopulation}\n`;
  markdown += `- **Daya Beli:** ${demographic.purchasingPower}\n`;
  markdown += `- **UMK/UMR:** ${demographic.umkAmount}\n`;
  markdown += `- **Tren Ekonomi:** ${demographic.economicTrends}\n\n`;

  if (bpsIndicators && bpsIndicators.length > 0) {
    markdown += `### Statistik Resmi BPS\n\n`;
    markdown += `| Indikator | Nilai | Satuan | Periode | Sumber |\n`;
    markdown += `|-----------|------:|--------|---------|--------|\n`;
    bpsIndicators.forEach((ind) => {
      markdown += `| ${ind.title} | ${ind.value} | ${ind.unit} | ${ind.periode} | ${ind.data_source} |\n`;
    });
    markdown += `\n*Sumber: BPS Web API (webapi.bps.go.id)*\n\n`;
  } else {
    markdown += `*Catatan: Data Statistik BPS tidak tersedia untuk lokasi ini.*\n\n`;
  }

  markdown += `## 3. Competitive Landscape\n\n`;
  markdown += `- **Tingkat Saturasi:** ${competitive.marketSaturation}\n`;
  markdown += `- **Jumlah Kompetitor (Radius 1km):** ${competitive.competitorCount}\n`;
  markdown += `- **Pemain Dominan:** ${competitive.marketPlayers}\n`;
  markdown += `- **Keunggulan Kompetitif:** ${competitive.competitiveAdvantage}\n\n`;

  markdown += `### Peluang Diferensiasi\n`;
  competitive.differentiation.forEach((item) => {
    markdown += `- ${item}\n`;
  });
  markdown += `\n`;

  markdown += `## 4. Foot Traffic & Accessibility\n\n`;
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

  markdown += `## 5. Risk Scoring Matrix\n\n`;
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
