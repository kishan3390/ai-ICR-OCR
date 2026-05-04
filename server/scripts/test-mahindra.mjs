// @ts-check
/**
 * End-to-end test: upload Mahindra PDF → poll → print full results.
 * Run: node scripts/test-mahindra.mjs
 */
import { readFileSync, statSync } from "fs";
import { resolve, dirname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const API = "http://localhost:3000";
const PDF_PATH = resolve(__dirname, "../../Mahindra Happinest Palghar 2 Booking Form _ PDF _ Taxes _ Interest.pdf");
const EMAIL    = "admin@gmail.com";
const PASSWORD = "Test@123";

function hr(c = "─", n = 70) { console.log(c.repeat(n)); }
function section(t) { hr("═"); console.log(`  ${t}`); hr("═"); }
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ── 1. Verify PDF ──────────────────────────────────────────────────────────────
try {
  const s = statSync(PDF_PATH);
  console.log(`✓ PDF found: ${PDF_PATH}`);
  console.log(`  Size: ${(s.size / 1024 / 1024).toFixed(2)} MB\n`);
} catch {
  console.error(`✗ PDF not found at: ${PDF_PATH}`);
  process.exit(1);
}

// ── 2. Login ───────────────────────────────────────────────────────────────────
section("STEP 1 — Login");
const loginRes = await fetch(`${API}/auth/login`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!loginRes.ok) {
  console.error(`✗ Login failed ${loginRes.status}: ${await loginRes.text()}`);
  process.exit(1);
}
const { token } = await loginRes.json();
console.log(`✓ Logged in as ${EMAIL}`);
const auth = { Authorization: `Bearer ${token}` };

// ── 3. Pick project ────────────────────────────────────────────────────────────
section("STEP 2 — Pick project");
const projData = await (await fetch(`${API}/projects`, { headers: auth })).json();
const project = projData.projects?.[0];
if (!project) { console.error("✗ No projects — run: npm run seed"); process.exit(1); }
console.log(`✓ ${project.name} (${project.city})  id=${project.id}`);

// ── 4. Upload PDF ──────────────────────────────────────────────────────────────
section("STEP 3 — Upload Mahindra PDF");
const pdfBytes = readFileSync(PDF_PATH);
const form = new FormData();
form.append("projectId", project.id);
form.append("files", new Blob([pdfBytes], { type: "application/pdf" }), "Mahindra_Booking_Form.pdf");

const uploadRes = await fetch(`${API}/intake/batch`, {
  method: "POST",
  headers: auth,          // no Content-Type header — fetch sets multipart boundary automatically
  body: form,
});
if (!uploadRes.ok) {
  console.error(`✗ Upload failed ${uploadRes.status}: ${await uploadRes.text()}`);
  process.exit(1);
}
const uploadData = await uploadRes.json();
console.log(`✓ Uploaded ${uploadData.count} file(s) to "${uploadData.projectName}"`);
const result = uploadData.results[0];
console.log(`  Booking ID : ${result.bookingId}`);
console.log(`  Reference  : ${result.reference}`);

// ── 5. Poll ────────────────────────────────────────────────────────────────────
section("STEP 4 — Polling (max 4 min, every 5 s)");
let booking = null;
for (let i = 1; i <= 48; i++) {
  await sleep(5000);
  const bData = await (await fetch(`${API}/bookings/${result.bookingId}`, { headers: auth })).json();
  booking = bData.booking;
  const docs   = booking?.documents ?? [];
  const done   = docs.length > 0 && docs.every(d => d.processingStatus === "completed" || d.processingStatus === "failed");
  const status = docs.map(d => d.processingStatus).join(", ") || "—";
  process.stdout.write(`\r  [${String(i).padStart(2)}/48]  docs=[${status}]  outcome=${booking?.validationOutcome ?? "?"}   `);
  if (done) { console.log("\n✓ Done"); break; }
  if (i === 48) console.log("\n⚠ Timed out — printing partial results");
}

if (!booking) { console.error("No booking data returned"); process.exit(1); }

// ── 6. Print results ───────────────────────────────────────────────────────────
section("RESULTS — Applicant / KYC");
for (const a of booking.applicants ?? []) {
  console.log(`  Name       : ${a.fullName}`);
  console.log(`  PAN        : ${a.pan || "—"}`);
  console.log(`  Phone      : ${a.phone || "—"}`);
  console.log(`  Aadhaar L4 : ${a.aadhaarLast4 || "—"}`);
}

section("RESULTS — Booking fields");
console.log(`  Unit         : ${booking.unit}`);
console.log(`  Agreement    : ₹${(booking.agreementValue ?? 0).toLocaleString("en-IN")}`);
console.log(`  Booked amt   : ₹${(booking.bookingAmountReceived ?? 0).toLocaleString("en-IN")}`);
console.log(`  Payment mode : ${booking.paymentMode || "—"}`);
console.log(`  Tax code     : ${booking.taxCode || "—"}`);
console.log(`  Tower        : ${booking.towerName || "—"}`);

// AI canonical
const doc0 = booking.documents?.[0];
if (doc0?.aiCanonical) {
  const c = doc0.aiCanonical;
  section("RESULTS — AI Canonical");

  if (c.applicant) {
    console.log("  [applicant]");
    for (const [k, v] of Object.entries(c.applicant)) {
      if (v != null && v !== "") console.log(`    ${k.padEnd(22)}: ${v}`);
    }
  }
  if (c.financials) {
    console.log("\n  [financials]");
    for (const [k, v] of Object.entries(c.financials)) {
      if (v != null) {
        const val = typeof v === "number" ? `₹${v.toLocaleString("en-IN")}` : String(v);
        console.log(`    ${k.padEnd(26)}: ${val}`);
      }
    }
  }
  if (Array.isArray(c.validationFlags) && c.validationFlags.length > 0) {
    console.log("\n  [AI Validation Flags]");
    for (const f of c.validationFlags) {
      const icon = f.severity === "critical" ? "🔴" : f.severity === "warning" ? "🟡" : "🔵";
      console.log(`  ${icon} [${f.severity.toUpperCase()}] ${f.field}: ${f.message}`);
      if (f.evidence) console.log(`       Evidence: ${f.evidence}`);
    }
  }
}

section("RESULTS — Validation Pipeline (9 steps)");
const LABELS = {
  data_review: "Data Review", extraction: "AI Extraction",
  validation_ql: "QL Validation", sync_demo_sfdc: "SFDC Sync",
  validation_sfdc: "SFDC Validation", documents_check: "Documents Check",
  kyc_cross_validation: "KYC Cross-Validation",
  financial_validation: "Financial Validation", final_validation: "Final Validation",
};
for (const s of booking.validationRun?.steps ?? []) {
  const icon = s.status === "pass" ? "✓" : s.status === "fail" ? "✗" : "○";
  console.log(`\n  ${icon} ${(LABELS[s.key] ?? s.key).padEnd(26)} [${s.status.toUpperCase()}]`);
  for (const m of s.messages) {
    const p = m.startsWith("[CRITICAL]") ? "    🔴" : m.startsWith("[WARNING]") ? "    🟡" : m.startsWith("[PASS]") ? "    ✓ " : "    • ";
    console.log(`${p} ${m}`);
  }
  if (s.ruleIds?.length) console.log(`       Rules: ${s.ruleIds.join(", ")}`);
}

const overall = booking.validationRun?.overallOutcome ?? booking.validationOutcome;
section(`OVERALL: ${overall === "pass" ? "✓ PASS" : overall === "failed" ? "✗ FAILED" : "⚠ " + overall.toUpperCase()}`);

for (const e of booking.exceptions ?? []) {
  console.log(`  ⚠  [${e.ruleId || e.category}] ${e.reason}`);
}

if (doc0?.extractionError) {
  hr();
  console.log(`  ✗ Extraction error: ${doc0.extractionError}`);
  hr();
}

console.log();
