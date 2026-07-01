import { createParsedCompletion } from "@anvia/core";
import { generateMarkdownReport } from "./markdown-generator.js";
import { model } from "../../utils/openai-config.js";
import { prisma } from "../../utils/prisma.js";
import { formatRadiusLabel } from "../../utils/radius.js";
import { globalLogger } from "../../utils/logger.js";
import type { PoiCounts } from "../../providers/google-places.js";
import type { BpsIndicator } from "../../providers/bps.js";
import {
  DemographicAnalysisSchema,
  CompetitiveAnalysisSchema,
  AccessibilityAnalysisSchema,
  RiskAssessmentSchema,
  ReportEvaluationSchema,
  type RiskAssessmentResult,
} from "./schema.js";
import {
  getDemographicAnalystPrompt,
  getCompetitiveAnalystPrompt,
  getAccessibilityAnalystPrompt,
  getRiskAssessorPrompt,
  getReportEvaluatorPrompt,
  getRiskAssessorRevisionNote,
} from "./prompts.js";

export async function generateReport(
  context: string,
  date: string,
  locationName: string,
  businessType: string,
  radiusMeters: number,
  rawFindings: {
    poiCounts: PoiCounts;
    bpsIndicators: BpsIndicator[];
  },
) {
  const radiusLabel = formatRadiusLabel(radiusMeters);

  // Fan-out: Run the 3 domain specialists in parallel
  const [demographic, competitive, accessibility] = await Promise.all([
    createParsedCompletion(model, {
      instructions: getDemographicAnalystPrompt(date),
      input: context,
      schema: DemographicAnalysisSchema,
    }),
    createParsedCompletion(model, {
      instructions: getCompetitiveAnalystPrompt(date, radiusLabel),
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
  const finalRiskAssessment = await evaluateAndOptimize(
    context,
    date,
    demographic.data,
    competitive.data,
    accessibility.data,
    riskAssessment.data,
  );

  // Generate markdown sections
  const markdown = generateMarkdownReport({
    date,
    locationName,
    businessType,
    radiusLabel,
    demographic: demographic.data,
    competitive: competitive.data,
    accessibility: accessibility.data,
    riskAssessment: finalRiskAssessment,
    poiCounts: rawFindings.poiCounts,
    bpsIndicators: rawFindings.bpsIndicators,
  });

  return {
    markdown,
    riskScore: finalRiskAssessment.overallRiskScore,
  };
}

// Evaluator-Optimizer pattern: evaluate hasil sintesis akhir, dan jika
// dinilai kurang (data kurang/generik/tidak konsisten), revisi sekali
// dengan feedback evaluator sebagai tambahan context.
async function evaluateAndOptimize(
  context: string,
  date: string,
  demographic: unknown,
  competitive: unknown,
  accessibility: unknown,
  draftRiskAssessment: RiskAssessmentResult,
): Promise<RiskAssessmentResult> {
  const specialistData = { demographic, competitive, accessibility };

  try {
    const evaluation = await createParsedCompletion(model, {
      instructions: getReportEvaluatorPrompt(date),
      input:
        context +
        "\n\n" +
        JSON.stringify({
          ...specialistData,
          riskAssessment: draftRiskAssessment,
        }),
      schema: ReportEvaluationSchema,
    });

    if (evaluation.data.passed) {
      globalLogger.success(
        `[Evaluator] Laporan lolos QA (score: ${evaluation.data.score}/5)`,
      );
      return draftRiskAssessment;
    }

    globalLogger.warn(
      `[Evaluator] Laporan dinilai kurang (score: ${evaluation.data.score}/5), melakukan revisi. Issues: ${evaluation.data.issues.join(" | ")}`,
    );

    const revised = await createParsedCompletion(model, {
      instructions:
        getRiskAssessorPrompt(date) +
        getRiskAssessorRevisionNote(
          evaluation.data.issues,
          evaluation.data.feedback,
        ),
      input:
        context +
        "\n\n" +
        JSON.stringify({
          ...specialistData,
          previousAssessment: draftRiskAssessment,
        }),
      schema: RiskAssessmentSchema,
    });

    globalLogger.success(
      `[Evaluator] Revisi selesai, menggunakan hasil revisi.`,
    );
    return revised.data;
  } catch (error: any) {
    // Jika evaluator/revisi gagal (mis. error API), tetap gunakan draft awal
    // agar job tidak gagal total hanya karena QA step tambahan ini.
    globalLogger.error(
      `[Evaluator] Gagal menjalankan QA/revisi, memakai draft awal`,
      error,
    );
    return draftRiskAssessment;
  }
}

export async function updateRiskStatus(
  id: number,
  status: string,
  additionalData: any = {},
) {
  return await prisma.locationRisk.update({
    where: { id },
    data: { status, ...additionalData },
  });
}

export async function getLocationRisks(page: number, limit: number) {
  const skip = (page - 1) * limit;
  const locationRisk = await prisma.locationRisk.findMany({
    take: limit,
    skip,
  });
  const total = await prisma.locationRisk.count();
  return { locationRisk, total };
}

export async function getLocationRiskById(id: number) {
  return await prisma.locationRisk.findUnique({
    where: { id },
  });
}

export async function createLocationRisk(data: {
  locationName: string;
  businessType: string;
  targetSegment?: string;
  investmentScale?: string;
  additionalContext?: string;
}) {
  return await prisma.locationRisk.create({
    data: {
      locationName: data.locationName,
      businessType: data.businessType,
      targetSegment: data.targetSegment,
      investmentScale: data.investmentScale,
      additionalContext: data.additionalContext,
    },
  });
}
