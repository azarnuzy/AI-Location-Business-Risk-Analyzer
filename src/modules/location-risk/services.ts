import { createParsedCompletion } from "@anvia/core";
import { generateMarkdownReport } from "./markdown-generator.js";
import { model } from "../../utils/openai-config.js";
import { prisma } from "../../utils/prisma.js";
import { formatRadiusLabel } from "../../utils/radius.js";
import type { PoiCounts } from "../../providers/google-places.js";
import type { BpsIndicator } from "../../providers/bps.js";
import {
  DemographicAnalysisSchema,
  CompetitiveAnalysisSchema,
  AccessibilityAnalysisSchema,
  RiskAssessmentSchema,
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

  // Generate markdown sections
  const markdown = generateMarkdownReport({
    date,
    locationName,
    businessType,
    radiusLabel,
    demographic: demographic.data,
    competitive: competitive.data,
    accessibility: accessibility.data,
    riskAssessment: riskAssessment.data,
    poiCounts: rawFindings.poiCounts,
    bpsIndicators: rawFindings.bpsIndicators,
  });

  return {
    markdown,
    riskScore: riskAssessment.data.overallRiskScore,
  };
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
