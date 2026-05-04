/**
 * End-to-end test: upload Mahindra PDF → poll until done → print full results.
 * Run: npx tsx scripts/test-mahindra.ts
 */
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

const API = "http://localhost:3000";
const PDF_PATH = resolve("../Mahindra Happinest Palghar 2 Booking Form _ PDF _ Taxes _ Interest.pdf");
const EMAIL = "admin@gmail.com";
const PASSWORD = "Test@123";

// ── helpers ────────────────────────────────────────────────────────────────────

function hr(char = "─", len = 70) { console.log(char.repeat(len)); }
function section(title: string) { hr("═"); console.log(`  ${title}`); hr("═"); }

// ── 1. Verify PDF exists ───────────────────────────────────────────────────────

try {
  const stat = statSync(PDF_PATH);
  console.log(`✓ PDF found: ${PDF_PATH}`);
  console.log(`  Size: ${(stat.size / 1024 / 1024).toFixed(2)} MB`);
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
  console.error(`✗ Login failed: ${loginRes.status} ${await loginRes.text()}`);
  process.exit(1);
}

const { token } = (await loginRes.json()) as { token: string };
console.log(`✓ Logged in as ${EMAIL}`);
console.log(`  Token: ${token.slice(0, 40)}…`);

const headers = { Authorization: `Bearer ${token}` };

// ── 3. Get/pick a project ──────────────────────────────────────────────────────

section("STEP 2 — Pick project");
const projRes = await fetch(`${API}/projects`, { headers });
const projData = (await projRes.json()) as { projects: { id: string; name: string; city: string }[] };
const project = projData.projects[0];
if (!project) {
  console.error("✗ No projects found — run: npm run seed");
  process.exit(1);
}
console.log(`✓ Project: ${project.name} (${project.city}) id=${project.id}`);

// ── 4. Upload PDF ──────────────────────────────────────────────────────────────

section("STEP 3 — Upload Mahindra PDF");
const form = new FormData();
form.append("projectId", project.id);
form.append("files", createReadStream(PDF_PATH), {
  filename: "Mahindra Happinest Palghar 2 Booking Form.pdf",
  contentType: "application/pdf",
});

const uploadRes = await fetch(`${API}/intake/batch`, {
  method: "POST",
  headers: { ...headers, ...form.getHeaders() },
  body: form as unknown as BodyInit,
});

if (!uploadRes.ok) {
  console.error(`✗ Upload failed: ${uploadRes.status}`);
  console.error(await uploadRes.text());
  process.exit(1);
}

const uploadData = (await uploadRes.json()) as {
  count: number;
  projectName: string;
  results: { bookingId: string; reference: string; originalName: string }[];
};

console.log(`✓ Uploaded ${uploadData.count} file(s) to project "${uploadData.projectName}"`);
const result = uploadData.results[0];
console.log(`  Booking ID : ${result.bookingId}`);
console.log(`  Reference  : ${result.reference}`);

// ── 5. Poll until extraction complete ─────────────────────────────────────────

section("STEP 4 — Polling (max 3 min)");

type Step = { key: string; status: string; messages: string[]; ruleIds: string[] };
type Doc = { type: string; processingStatus: string; extractionConfidence?: number; extractionError?: string; aiCanonical?: unknown; extractedFields?: Record<string, { value?: string; confidence?: number }> };
type BookingDetail = {
  unit: string; agreementValue: number; bookingAmountReceived: number;
  paymentMode: string; taxCode: string; towerName: string; validationOutcome: string;
  applicants: { fullName: string; pan: string; phone: string; email: string; aadhaarLast4: string }[];
  documents: Doc[];
  validationRun?: { steps: Step[]; overallOutcome: string };
  exceptions?: { ruleId: string; category: string; reason: string }[];
};

let booking: BookingDetail | null = null;
const maxPolls = 36; // 3 min at 5s intervals
for (let i = 1; i <= maxPolls; i++) {
  await new Promise((r) => setTimeout(r, 5000));

  const bRes = await fetch(`${API}/bookings/${result.bookingId}`, { headers });
  const bData = (await bRes.json()) as { booking: BookingDetail };
  booking = bData.booking;

  const docs = booking.documents ?? [];
  const done = docs.every((d) => d.processingStatus === "completed" || d.processingStatus === "failed");
  const statuses = docs.map((d) => d.processingStatus).join(", ");
  process.stdout.write(`\r  Poll ${String(i).padStart(2)}/${maxPolls}  docs=[${statuses}]  outcome=${booking.validationOutcome}   `);

  if (done) {
    console.log("\n✓ Extraction complete");
    break;
  }

  if (i === maxPolls) {
    console.log("\n⚠ Timed out — printing partial results");
  }
}

if (!booking) { console.error("No booking data"); process.exit(1); }

// ── 6. Print results ───────────────────────────────────────────────────────────

section("RESULTS — Applicant / KYC");
for (const a of booking.applicants ?? []) {
  console.log(`  Name        : ${a.fullName}`);
  console.log(`  PAN         : ${a.pan || "—"}`);
  console.log(`  Phone       : ${a.phone || "—"}`);
  console.log(`  Email       : ${a.email || "—"}`);
  console.log(`  Aadhaar L4  : ${a.aadhaarLast4 || "—"}`);
}

section("RESULTS — Booking fields");
console.log(`  Unit         : ${booking.unit}`);
console.log(`  Agreement    : ₹${booking.agreementValue?.toLocaleString("en-IN")}`);
console.log(`  Booked amt   : ₹${booking.bookingAmountReceived?.toLocaleString("en-IN")}`);
console.log(`  Payment mode : ${booking.paymentMode || "—"}`);
console.log(`  Tax code     : ${booking.taxCode || "—"}`);
console.log(`  Tower        : ${booking.towerName || "—"}`);

// AI Canonical
const doc0 = booking.documents?.[0];
if (doc0?.aiCanonical) {
  const c = doc0.aiCanonical as Record<string, unknown>;
  section("RESULTS — AI Canonical");

  if (c.applicant) {
    console.log("  [applicant]");
    for (const [k, v] of Object.entries(c.applicant as Record<string, unknown>)) {
      if (v != null) console.log(`    ${k.padEnd(20)}: ${v}`);
    }
  }
  if (c.financials) {
    console.log("  [financials]");
    for (const [k, v] of Object.entries(c.financials as Record<string, unknown>)) {
      if (v != null) {
        const label = k.padEnd(24);
        const val = typeof v === "number" ? `₹${(v as number).toLocaleString("en-IN")}` : String(v);
        console.log(`    ${label}: ${val}`);
      }
    }
  }
  if (Array.isArray(c.validationFlags) && c.validationFlags.length > 0) {
    console.log("\n  [AI Validation Flags]");
    for (const f of c.validationFlags as { severity: string; field: string; message: string; evidence?: string }[]) {
      const icon = f.severity === "critical" ? "🔴" : f.severity === "warning" ? "🟡" : "🔵";
      console.log(`  ${icon} [${f.severity.toUpperCase()}] ${f.field}: ${f.message}`);
      if (f.evidence) console.log(`       Evidence: ${f.evidence}`);
    }
  }
}

section("RESULTS — Validation Pipeline");
const steps = booking.validationRun?.steps ?? [];
const LABELS: Record<string, string> = {
  data_review: "Data Review",
  extraction: "AI Extraction",
  validation_ql: "QL Validation",
  sync_demo_sfdc: "SFDC Sync",
  validation_sfdc: "SFDC Validation",
  documents_check: "Documents Check",
  kyc_cross_validation: "KYC Cross-Validation",
  financial_validation: "Financial Validation",
  final_validation: "Final Validation",
};
for (const s of steps) {
  const icon = s.status === "pass" ? "✓" : s.status === "fail" ? "✗" : "○";
  console.log(`\n  ${icon} ${LABELS[s.key] ?? s.key} [${s.status.toUpperCase()}]`);
  for (const m of s.messages) {
    const prefix = m.startsWith("[CRITICAL]") ? "  🔴" : m.startsWith("[WARNING]") ? "  🟡" : m.startsWith("[PASS]") ? "  ✓" : "    •";
    console.log(`${prefix} ${m}`);
  }
  if (s.ruleIds.length) console.log(`    Rules: ${s.ruleIds.join(", ")}`);
}

const overall = booking.validationRun?.overallOutcome ?? booking.validationOutcome;
const overallIcon = overall === "pass" ? "✓" : overall === "failed" ? "✗" : "⚠";

section(`OVERALL OUTCOME: ${overallIcon} ${overall.toUpperCase()}`);

if ((booking.exceptions ?? []).length > 0) {
  console.log("  Exception cases:");
  for (const e of booking.exceptions!) {
    console.log(`  ⚠  [${e.ruleId || e.category}] ${e.reason}`);
  }
}

// Extraction errors
if (doc0?.extractionError) {
  hr("─");
  console.log(`  ✗ Extraction error: ${doc0.extractionError}`);
  hr("─");
}

console.log();
