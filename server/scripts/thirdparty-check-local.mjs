import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import { configureCloudinary, uploadBuffer } from "../dist/services/cloudinary.js";
import { extractTextFromPdfBuffer, cloudinaryPdfTileUrls } from "../dist/services/pdfText.js";
import { extractFromDocument } from "../dist/services/openrouter.js";
import { env } from "../dist/config/env.js";
import { evaluateBookingPipeline } from "../dist/services/rules.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

configureCloudinary();

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: node scripts/thirdparty-check-local.mjs <pdf-path...>");
  process.exit(2);
}

function toExtractedFields(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields ?? {})) {
    out[k] = { value: String(v?.value ?? "") };
  }
  return out;
}

async function runOne(filePath) {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(__dirname, "..", filePath);
  const base = path.basename(abs);
  const buf = fs.readFileSync(abs);

  const pdf = await extractTextFromPdfBuffer(buf);
  const { secure_url } = await uploadBuffer(buf, "local-thirdparty-check", base.replace(/[^a-zA-Z0-9._-]/g, "_"));
  const pageImageUrls = cloudinaryPdfTileUrls(
    secure_url,
    [],
    1400,
    Math.min(12, env.pdfVisionMaxPages ?? 12),
    pdf.numPages
  );

  const ex = await extractFromDocument({
    secureUrl: secure_url,
    mimeType: "application/pdf",
    originalName: base,
    pdfPlainText: pdf.text,
    pdfNumPages: pdf.numPages,
    pdfPageImageUrls: pageImageUrls,
  });

  const applicantName = ex.canonical?.applicant?.fullName || "Applicant";
  const bookingLike = {
    unit: ex.canonical?.booking?.unit || "U-1",
    agreementValue: Number(ex.canonical?.booking?.agreementValue || 1000000),
    bookingAmountReceived: Number(ex.canonical?.booking?.bookingAmountReceived || 100000),
    paymentMode: String(ex.canonical?.booking?.paymentMode || "NEFT"),
    taxCode: String(ex.canonical?.booking?.taxCode || "GST18"),
    isNri: false,
    bookingVerified: true,
    bookingStatus: "Confirm Booked",
    syncDemoSfdc: { status: "pending" },
  };

  const { steps } = evaluateBookingPipeline({
    booking: bookingLike,
    applicants: [{ fullName: applicantName }],
    documents: [
      {
        type: "Booking Pack",
        processingStatus: "completed",
        extractedFields: toExtractedFields(ex.fields),
        aiCanonical: ex.canonical,
      },
    ],
  });

  const tp = steps.find((s) => s.key === "third_party_payment_validation");
  console.log("\nFILE:", base);
  console.log("third_party_payment_validation:", tp?.status);
  for (const m of tp?.messages ?? []) console.log(" ", m);
}

for (const f of files) {
  // eslint-disable-next-line no-await-in-loop
  await runOne(f);
}

