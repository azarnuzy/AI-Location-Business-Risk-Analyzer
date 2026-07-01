import { Worker } from "bullmq";
import {
  AILOCATIONRISK_QUEUE_NAME,
  connection,
} from "../../utils/queue-config.js";
import { geocode } from "../../providers/google-geocoding.js";
import {
  searchUmkWithYearFallback,
  searchAreaNewsWithFallback,
} from "../../providers/tavily.js";
import { queryPOIGoogle } from "../../providers/google-places.js";
import { fetchBpsStatistics } from "../../providers/bps.js";
import { buildContext } from "../../utils/context-builder.js";
import { resolveRadiusMeters, formatRadiusLabel } from "../../utils/radius.js";
import { slugify } from "../../utils/slug.js";
import { formatIndonesianDate } from "../../utils/date.js";
import { generateReport, updateRiskStatus } from "./services.js";
import { mkdir } from "fs/promises";
import { mdToPdf } from "md-to-pdf";
import { createLogger } from "../../utils/logger.js";

export const locationRiskWorker = new Worker(
  AILOCATIONRISK_QUEUE_NAME,
  async (job) => {
    const {
      locationRiskId,
      locationName,
      businessType,
      targetSegment,
      investmentScale,
      additionalContext,
      radiusMeters: customRadiusMeters,
    } = job.data;

    const logger = createLogger(`Job ${job.id} | ${locationName}`);

    try {
      logger.info(`Memulai proses analisis risiko lokasi...`);

      // 2. Update DB: status → "PROCESSING"
      await updateRiskStatus(locationRiskId, "PROCESSING");

      // 3. Fetch data eksternal [secara PARALLEL dengan Promise.all]
      logger.info(`Mengambil data eksternal (Geocoding & Berita)...`);
      const currentYear = new Date().getFullYear();
      const newsQuery = `perkembangan kawasan ${locationName} bisnis properti`;

      const [geocodeResult, umkData, areaNewsData] = await Promise.all([
        geocode(locationName),
        searchUmkWithYearFallback(locationName, currentYear),
        searchAreaNewsWithFallback(locationName, newsQuery),
      ]);

      if (!geocodeResult) {
        throw new Error("Gagal mendapatkan koordinat untuk lokasi tersebut.");
      }
      logger.success(
        `Data geocoding berhasil didapat (${geocodeResult.lat}, ${geocodeResult.lng}).`,
      );

      const radiusMeters = resolveRadiusMeters(
        customRadiusMeters,
        geocodeResult.isGeneralArea,
      );
      logger.info(
        `Radius pencarian POI: ${formatRadiusLabel(radiusMeters)} ${
          customRadiusMeters
            ? "(custom dari user)"
            : geocodeResult.isGeneralArea
              ? "(area umum, mis. kecamatan/kelurahan)"
              : "(lokasi spesifik)"
        }`,
      );

      // 4. Setelah step 3 selesai [secara PARALLEL]
      logger.info(`Mengambil data POI (Google Places) dan demografi (BPS)...`);
      const [poiData, bpsData] = await Promise.all([
        queryPOIGoogle(
          geocodeResult.lat,
          geocodeResult.lng,
          businessType,
          radiusMeters,
        ),
        fetchBpsStatistics(geocodeResult.province, businessType),
      ]);
      logger.success(`Data POI dan BPS berhasil didapatkan.`);

      // 5. Bangun context string
      logger.info(`Membangun context data untuk AI...`);
      const context = buildContext({
        locationName,
        businessType,
        targetSegment,
        investmentScale,
        additionalContext,
        coordinates: { lat: geocodeResult.lat, lng: geocodeResult.lng },
        radiusMeters,
        umkData,
        areaNewsData,
        poiData: poiData.contextText,
        bpsStatistics: bpsData.contextText,
      });

      const currentDate = formatIndonesianDate(new Date());

      // 6 & 7. Run 4 SPECIALIST ANALYSTS via generateReport
      logger.info(
        `Menjalankan AI Specialist Analysts (Proses AI bisa memakan waktu)...`,
      );
      const report = await generateReport(
        context,
        currentDate,
        locationName,
        businessType,
        radiusMeters,
        {
          poiCounts: poiData.counts,
          poiNames: poiData.names,
          bpsIndicators: bpsData.indicators,
        },
      );
      logger.success(
        `Laporan AI berhasil dibuat dengan skor risiko: ${report.riskScore}`,
      );

      // 9. Convert Markdown → PDF
      logger.info(`Mengkonversi laporan ke PDF...`);
      await mkdir("reports", { recursive: true });
      const reportSlug = [slugify(locationName), slugify(businessType)]
        .filter(Boolean)
        .join("-");
      const reportPath = `reports/${locationRiskId}${reportSlug ? `-${reportSlug}` : ""}.pdf`;

      await mdToPdf({ content: report.markdown }, { dest: reportPath });
      logger.success(`File PDF berhasil disimpan: ${reportPath}`);

      // 10 & 11. Update DB: status → "COMPLETED", reportPath, riskScore
      logger.info(`Memperbarui status database ke COMPLETED...`);
      await updateRiskStatus(locationRiskId, "COMPLETED", {
        reportPath,
        riskScore: report.riskScore,
      });
      logger.success(`🎉 Job selesai sepenuhnya!`);
    } catch (error: any) {
      // 12. Jika ada error di step manapun
      logger.error(`Terjadi kesalahan selama proses: ${error.message}`, error);

      const maxAttempts = job.opts.attempts ?? 1;
      const isLastAttempt = job.attemptsMade + 1 >= maxAttempts;
      if (isLastAttempt) {
        await updateRiskStatus(locationRiskId, "FAILED", {
          errorMessage: error.message || "Unknown error occurred",
        });
      } else {
        logger.warn(
          `Percobaan ${job.attemptsMade + 1}/${maxAttempts} gagal, job akan di-retry oleh BullMQ...`,
        );
      }
      throw error;
    }
  },
  { connection },
);
