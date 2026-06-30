-- CreateTable
CREATE TABLE "LocationRisk" (
    "id" SERIAL NOT NULL,
    "locationName" TEXT NOT NULL,
    "businessType" TEXT NOT NULL,
    "targetSegment" TEXT,
    "investmentScale" TEXT,
    "additionalContext" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "riskScore" INTEGER,
    "reportPath" TEXT,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LocationRisk_pkey" PRIMARY KEY ("id")
);
