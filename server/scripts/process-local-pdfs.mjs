import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

import { configureCloudinary, uploadBuffer } from "../dist/services/cloudinary.js";
import { extractTextFromPdfBuffer, cloudinaryPdfTileUrls } from "../dist/services/pdfText.js";
import { extractFromDocument } from "../dist/services/openrouter.js";
import { env } from "../dist/config/env.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

configureCloudinary();

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: node scripts/process-local-pdfs.mjs <pdf-path...>");
  process.exit(2);
}

async function runOne(filePath) {
  const abs = path.isAbsolute(filePath) ? filePath : path.join(__dirname, "..", filePath);
  const base = path.basename(abs);
  const buf = fs.readFileSync(abs);

  const pdf = await extractTextFromPdfBuffer(buf);
  const { secure_url } = await uploadBuffer(buf, "local-pdf-debug", base.replace(/[^a-zA-Z0-9._-]/g, "_"));

  const pageImageUrls = cloudinaryPdfTileUrls(
    secure_url,
    [], // no dimensions known; signed pg_N URLs will be used
    1400,
    Math.min(12, env.pdfVisionMaxPages ?? 12),
    pdf.numPages
  );

  const result = await extractFromDocument({
    secureUrl: secure_url,
    mimeType: "application/pdf",
    originalName: base,
    pdfPlainText: pdf.text,
    pdfNumPages: pdf.numPages,
    pdfPageImageUrls: pageImageUrls,
  });

  const fieldKeys = Object.keys(result.fields ?? {});
  const findField = (re) => fieldKeys.filter((k) => re.test(k.toLowerCase())).slice(0, 12);

  const summary = {
    file: base,
    numPages: pdf.numPages,
    pdfTextChars: (pdf.text ?? "").length,
    docTypeGuess: result.documentTypeGuess,
    consentMarkers: findField(/consent/),
    payerMarkers: findField(/payer|account holder|remitter|paid by/),
    paymentMarkers: findField(/payment/),
    applicantName: result.canonical?.applicant?.fullName ?? null,
    payerNameField:
      (result.fields?.["Payer name"]?.value ??
        result.fields?.["Payer name:"]?.value ??
        result.fields?.["Payer name (third-party)"]?.value ??
        null),
    hasConsentBlock: Boolean(result.canonical?.consentLetter),
  };

  console.log(JSON.stringify(summary, null, 2));
}

for (const f of files) {
  console.log("\n=== PROCESSING:", f, "===\n");
  // eslint-disable-next-line no-await-in-loop
  await runOne(f);
}

