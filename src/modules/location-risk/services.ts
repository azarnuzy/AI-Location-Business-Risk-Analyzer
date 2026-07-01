import { createParsedCompletion } from "@anvia/core";
import { model } from "../../utils/openai-config.js";
import { prisma } from "../../utils/prisma.js";
import type { BpsIndicator } from "../../utils/bps.js";
import {
  DemographicAnalysisSchema,
  CompetitiveAnalysisSchema,
  AccessibilityAnalysisSchema,
  RiskAssessmentSchema,
} from "./schema.js";
import type {
  DemographicAnalysisResult,
  CompetitiveAnalysisResult,
  AccessibilityAnalysisResult,
  RiskAssessmentResult,
} from "./schema.js";
import {
  getDemographicAnalystPrompt,
  getCompetitiveAnalystPrompt,
  getAccessibilityAnalystPrompt,
  getRiskAssessorPrompt,
} from "./prompts.js";

export async function generateReport(
  context: string,
  date: string,
  locationName: string,
  businessType: string,
  bpsIndicators: BpsIndicator[],
) {
  // Fan-out: Run the 3 domain specialists in parallel
  const [demographic, competitive, accessibility] = await Promise.all([
    createParsedCompletion(model, {
      instructions: getDemographicAnalystPrompt(date),
      input: context,
      schema: DemographicAnalysisSchema,
    }),
    createParsedCompletion(model, {
      instructions: getCompetitiveAnalystPrompt(date),
      input: context,
      schema: CompetitiveAnalysisSchema,
    }),
    createParsedCompletion(model, {
      instructions: getAccessibilityAnalystPrompt(date),
      input: context,
      schema: AccessibilityAnalysisSchema,
    }),
  ]);

  if (!demographic || !competitive || !accessibility) {
    throw new Error("Gagal mendapatkan respons dari specialist");
  }

  // Fan-in: Risk Assessor synthesizes the results
  const riskAssessment = await createParsedCompletion(model, {
    instructions: getRiskAssessorPrompt(date),
    input:
      context +
      "\n\n" +
      JSON.stringify({
        demographic: demographic.data,
        competitive: competitive.data,
        accessibility: accessibility.data,
      }),
    schema: RiskAssessmentSchema,
  });

  if (!riskAssessment) {
    throw new Error("Gagal mendapatkan respons dari Risk Assessor");
  }

  // Generate markdown sections
  const markdown = generateMarkdownReport({
    date,
    locationName,
    businessType,
    demographic: demographic.data,
    competitive: competitive.data,
    accessibility: accessibility.data,
    riskAssessment: riskAssessment.data,
    bpsIndicators,
  });

  return {
    markdown,
    riskScore: riskAssessment.data.overallRiskScore,
  };
}

function generateMarkdownReport(data: {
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

export async function updateRiskStatus(
  id: number,
  status: string,
  additionalData: any = {}
) {
  return await prisma.locationRisk.update({
    where: { id },
    data: { status, ...additionalData },
  });
}
