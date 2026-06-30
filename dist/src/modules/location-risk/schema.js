import z from "zod";
export const LocationRiskRequestSchema = z.object({
    locationName: z.string().min(1),
    businessType: z.string().min(1),
    targetSegment: z.string().optional(),
    investmentScale: z.string().optional(),
    additionalContext: z.string().optional(),
});
