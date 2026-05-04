import {
  Booking,
  Applicant,
  DocumentModel,
  ValidationRun,
  ExceptionCase,
  Job,
} from "../models/index.js";
import {
  evaluateBookingPipeline,
  stepsHavePreFailure,
  stepsSfdcOutcome,
  type BookingLike,
} from "./rules.js";
import { extractFromDocument } from "./openrouter.js";
import { mergeExtractedFieldsIntoBooking } from "./mergeExtracted.js";
import { cloudinaryPdfTileUrls } from "./pdfText.js";
import { cloudinarySignedPdfPageImageUrlForPage } from "./cloudinary.js";
import { env, hasOpenRouter } from "../config/env.js";
import mongoose from "mongoose";

/** Pass full merged booking into rules — a partial object caused first-run mismatches vs DB. */
function bookingLikeFromDoc(booking: InstanceType<typeof Booking>): BookingLike {
  return {
    unit: booking.unit ?? "",
    agreementValue: booking.agreementValue ?? 0,
    bookingAmountReceived: booking.bookingAmountReceived ?? 0,
    paymentMode: booking.paymentMode ?? "",
    taxCode: booking.taxCode ?? "",
    isNri: Boolean(booking.isNri),
    bankName: booking.bankName,
    instrumentDate: booking.instrumentDate,
    instrumentNumber: booking.instrumentNumber,
    paymentPlanType: booking.paymentPlanType,
    bookingVerified: booking.bookingVerified,
    bookingStatus: booking.bookingStatus,
    rmName: booking.rmName,
    feedbackSurveyComplete: booking.feedbackSurveyComplete,
    receiptSent: booking.receiptSent,
    approvalDate: booking.approvalDate,
    bookingSource: booking.bookingSource,
    sourceName: booking.sourceName,
    sourceContact: booking.sourceContact,
    sourceReraId: booking.sourceReraId,
    possessionDate: booking.possessionDate ?? undefined,
    parkingDetails: booking.parkingDetails,
    syncDemoSfdc: booking.syncDemoSfdc
      ? {
          status: booking.syncDemoSfdc.status,
          syncedAt: booking.syncDemoSfdc.syncedAt ?? undefined,
        }
      : undefined,
  };
}

export async function processDocumentJob(jobId: string): Promise<void> {
  const job = await Job.findById(jobId);
  if (!job || job.state !== "queued") return;

  job.state = "processing";
  await job.save();

  const doc = await DocumentModel.findById(job.documentId);
  if (!doc) {
    job.state = "failed";
    job.error = "Document not found";
    await job.save();
    return;
  }

  try {
    doc.processingStatus = "processing";
    await doc.save();

    if (!doc.secureUrl) {
      throw new Error("No secureUrl on document");
    }

    const isPdf =
      (doc.mimeType || "").toLowerCase().includes("pdf") ||
      doc.originalName.toLowerCase().endsWith(".pdf");

    let pdfPlainText: string | undefined;
    let pdfNumPages: number | undefined;
    let pdfPageImageUrls: string[] | undefined;

    const maxVision = env.pdfVisionMaxPages;
    if (isPdf) {
      // Use pre-extracted data stored at intake time (avoids Cloudinary re-download / 401)
      const cachedText = (doc as unknown as Record<string, unknown>).pdfCachedText as string | undefined;
      const cachedPages = (doc as unknown as Record<string, unknown>).pdfNumPages as number | undefined;
      const cachedBase64 = (doc as unknown as Record<string, unknown>).pdfBase64 as string | undefined;

      pdfPlainText = cachedText || undefined;
      pdfNumPages = cachedPages || undefined;

      console.log(`[document-job ${jobId}] PDF cached: pages=${pdfNumPages ?? "?"} textLen=${pdfPlainText?.length ?? 0} hasBase64=${!!cachedBase64}`);

      if (cachedBase64) {
        // Send full PDF as base64 data-URI — Gemini can process PDFs directly.
        // ALSO attach a few high-res page images so the model can "zoom" into small regions
        // (PAN signature + form signature are often tiny inside the PDF).
        const nPages = pdfNumPages ?? 1;
        const wantPages = Array.from(
          new Set([1, 2, nPages, Math.max(1, nPages - 1)].filter((p) => p >= 1 && p <= nPages))
        );
        const hiResPages =
          doc.secureUrl
            ? wantPages
                .map((p) => cloudinarySignedPdfPageImageUrlForPage(doc.secureUrl!, p))
                .filter((u): u is string => Boolean(u))
            : [];
        const tileUrls = doc.secureUrl
          ? cloudinaryPdfTileUrls(doc.secureUrl, [], 1400, Math.max(1, maxVision - 1 - hiResPages.length), nPages)
          : [];
        pdfPageImageUrls = [
          `data:application/pdf;base64,${cachedBase64}`,
          ...hiResPages,
          ...tileUrls,
        ];
      } else if (doc.secureUrl) {
        // Fallback: generate pg_N Cloudinary tile URLs (may or may not be accessible)
        const tileUrls = cloudinaryPdfTileUrls(
          doc.secureUrl,
          [],
          1400,
          maxVision,
          pdfNumPages ?? 1
        );
        pdfPageImageUrls = tileUrls;
      }
    }

    // Pipeline: upload → Cloudinary → this job. First authoritative extraction is OpenRouter (when configured).
    if (hasOpenRouter()) {
      console.log(
        `[document-job ${jobId}] OpenRouter vision extraction (model=${env.openRouterModel}, pdfPages=${pdfNumPages ?? "n/a"}, visionUrls=${pdfPageImageUrls?.length ?? 1})`
      );
    }

    const extraction = await extractFromDocument({
      secureUrl: doc.secureUrl,
      mimeType: doc.mimeType,
      originalName: doc.originalName,
      pdfPlainText,
      pdfNumPages,
      pdfPageImageUrls,
    });

    const fields: Record<string, { value: string; confidence?: number }> = {};
    for (const [k, v] of Object.entries(extraction.fields)) {
      fields[k] = { value: v.value, confidence: v.confidence };
    }
    doc.type = extraction.documentTypeGuess || doc.type;
    doc.extractedFields = fields;
    doc.aiCanonical = extraction.canonical ?? undefined;
    const confidences = Object.values(fields)
      .map((f) => f.confidence ?? 0)
      .filter((c) => c > 0);
    doc.extractionConfidence =
      confidences.length > 0
        ? confidences.reduce((a, b) => a + b, 0) / confidences.length
        : 75;
    doc.processingStatus = "completed";
    doc.extractionError = "";
    await doc.save();

    job.state = "completed";
    await job.save();

    await mergeExtractedFieldsIntoBooking(doc.bookingId as mongoose.Types.ObjectId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    doc.processingStatus = "failed";
    doc.extractionError = msg;
    await doc.save();
    job.state = "failed";
    job.error = msg;
    await job.save();
  }

  await recomputeBookingPipeline(doc.bookingId as mongoose.Types.ObjectId);
}

export async function recomputeBookingPipeline(bookingId: mongoose.Types.ObjectId): Promise<void> {
  // Ensure latest extracted fields are merged into Booking/Applicant before validation,
  // so payment instrument fields (bankName/instrumentDate/instrumentNumber) are available for strict checks.
  await mergeExtractedFieldsIntoBooking(bookingId);

  const booking = await Booking.findById(bookingId);
  if (!booking) return;

  const applicants = await Applicant.find({ bookingId });
  const documents = await DocumentModel.find({ bookingId });

  const bookingLike = bookingLikeFromDoc(booking);
  const docPayload = documents.map((d) => ({
    type: d.type,
    processingStatus: d.processingStatus,
    extractedFields: d.extractedFields as Record<string, { value?: string }>,
    aiCanonical: d.aiCanonical,
  }));
  const applicantPayload = applicants.map((a) => ({
    fullName: a.fullName,
    pan: a.pan,
    phone: a.phone,
    phoneOverseas: (a as { phoneOverseas?: string }).phoneOverseas,
    dob: a.dob,
  }));

  const first = evaluateBookingPipeline({
    booking: bookingLike,
    applicants: applicantPayload,
    documents: docPayload,
  });

  const preFailed = stepsHavePreFailure(first.steps);
  const sfdcWasSkipped = first.steps.some((s) => String(s.key).startsWith("sfdc_") && s.status === "skipped");

  let { steps, overall, exceptionRules } = first;
  // After pre-SFDC passes, run SFDC rules in the same pipeline when demo auto-sync is on
  // (first pass used DB sync=pending so SFDC steps were skipped).
  if (!preFailed && sfdcWasSkipped && env.demoAutoSync) {
    const likeSynced: BookingLike = {
      ...bookingLike,
      syncDemoSfdc: { status: "synced", syncedAt: new Date() },
    };
    const second = evaluateBookingPipeline({
      booking: likeSynced,
      applicants: applicantPayload,
      documents: docPayload,
    });
    steps = second.steps;
    overall = second.overall;
    exceptionRules = second.exceptionRules;
  }

  // Keep SFDC sync state separate from validation.
  // When pre-SFDC validations pass:
  // - Demo mode (env.demoAutoSync): mark as "synced" so SFDC detail tables can run/show without real CRM.
  // - Otherwise: mark as "ready" (but do NOT auto-sync).
  if (!booking.syncDemoSfdc) booking.syncDemoSfdc = { status: "pending" };
  if (!preFailed) {
    if (env.demoAutoSync) {
      booking.syncDemoSfdc.status = "synced";
      booking.syncDemoSfdc.syncedAt = new Date();
    } else if (booking.syncDemoSfdc.status !== "synced") {
      booking.syncDemoSfdc.status = "ready";
      booking.syncDemoSfdc.syncedAt = undefined;
    }
  } else {
    booking.syncDemoSfdc.status = "pending";
    booking.syncDemoSfdc.syncedAt = undefined;
  }
  booking.validationOutcome = overall === "pass" ? "pass" : overall === "failed" ? "failed" : "exception_review";

  (booking as unknown as Record<string, unknown>)["sfdcValidationOutcome"] = preFailed
    ? "pending"
    : stepsSfdcOutcome(steps);

  // Auto-verify when all pipeline checks pass — no manual tick needed.
  if (overall === "pass") {
    (booking as unknown as Record<string, unknown>)["bookingVerified"] = true;
    (booking as unknown as Record<string, unknown>)["bookingVerifiedAt"] = new Date();
    (booking as unknown as Record<string, unknown>)["bookingVerifiedBy"] = "system";
  }

  await booking.save();

  await ValidationRun.findOneAndUpdate(
    { bookingId },
    {
      $set: {
        bookingId,
        steps: steps.map((s) => ({
          key: s.key,
          status: s.status,
          phase: (s as unknown as { phase?: string }).phase ?? "pre_sfdc",
          messages: s.messages,
          ruleIds: s.ruleIds,
        })),
        overallOutcome: booking.validationOutcome,
      },
    },
    { upsert: true, new: true }
  );

  // Preserve already-resolved exceptions — only delete/recreate auto-generated open ones.
  // Manual exceptions (ruleId starts with "MANUAL-") must persist across recomputes.
  const resolvedExcs = await ExceptionCase.find({ bookingId, status: "resolved" }).lean();
  const resolvedRuleIds = new Set(resolvedExcs.map((e) => e.ruleId));

  await ExceptionCase.deleteMany({
    bookingId,
    status: "open",
    ruleId: { $not: /^MANUAL-/ },
  });
  for (const r of exceptionRules) {
    if (resolvedRuleIds.has(r)) continue; // already resolved by ops, don't re-open
    await ExceptionCase.create({
      bookingId,
      category: r,
      reason: `Policy exception: ${r}`,
      ruleId: r,
      status: "open",
    });
  }

  // If all remaining exceptions are resolved, promote outcome from exception_review → pass
  const openCount = await ExceptionCase.countDocuments({ bookingId, status: "open" });
  if (openCount === 0 && overall === "exception_review") {
    const b = await Booking.findById(bookingId);
    if (b) { b.validationOutcome = "pass"; await b.save(); }
    await ValidationRun.findOneAndUpdate({ bookingId }, { $set: { overallOutcome: "pass" } });
  }

  // If manual exceptions exist, ensure outcome is exception_review (unless there is a hard fail already).
  const manualOpen = await ExceptionCase.countDocuments({
    bookingId,
    status: "open",
    ruleId: /^MANUAL-/,
  });
  if (manualOpen > 0) {
    const b = await Booking.findById(bookingId);
    if (b && b.validationOutcome === "pass") {
      b.validationOutcome = "exception_review";
      await b.save();
      await ValidationRun.findOneAndUpdate({ bookingId }, { $set: { overallOutcome: "exception_review" } });
    }
  }
}

export function queueProcessDocumentJob(jobId: string): void {
  setImmediate(() => {
    processDocumentJob(jobId).catch(console.error);
  });
}
