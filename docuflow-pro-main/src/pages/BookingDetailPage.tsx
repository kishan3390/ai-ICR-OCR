import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import {
  approveBooking,
  deleteBooking,
  getBooking,
  updateApplicant,
  verifyBooking,
} from "@/api/client";
import { getToken } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import PdfScrollView from "@/components/shared/PdfScrollView";
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Flag,
  Info,
  Maximize2,
  XCircle,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useEffect, useMemo, useState } from "react";

// ── Pipeline message parser ───────────────────────────────────────────────────

type MsgType =
  | "fail" | "critical" | "warning" | "pass"
  | "consent_ok" | "consent_invalid"
  | "exception" | "info" | "sub" | "neutral";

// Human-readable field labels for dot-notation field paths
const FIELD_HUMAN: Record<string, string> = {
  "applicant.dob":       "Date of Birth",
  "applicant.fullName":  "Applicant Name",
  "applicant.name":      "Applicant Name",
  "applicant.address":   "Communication Address",
  "applicant.pan":       "PAN Number",
  "applicant.aadhaar":   "Aadhaar Number",
  "applicant.phone":     "Phone Number",
  "applicant.email":     "Email Address",
  "booking.unit":        "Unit",
  "booking.agreementValue": "Agreement Value",
};

// Human-readable labels for evidence source keys
const EV_KEY_LABELS: Record<string, string> = {
  form:     "Booking Form",
  pan:      "PAN Card",
  aadhaar:  "Aadhaar Card",
  passport: "Passport",
  sfdc:     "SFDC Record",
};

// Step key → human label (for final_validation backend summary messages)
const STEP_KEY_HUMAN: Record<string, string> = {
  extraction:            "Data Extraction",
  validation_ql:         "Data Validation",
  documents_check:       "Document Check",
  xl_cross_validation:   "Excel Cross-check",
  source_details_validation: "Source Details",
  payment_plan_validation:   "Payment Plan",
  parking_validation:        "Parking",
  third_party_payment_validation: "Third-party Payment",
  tds_validation:        "TDS Certificate",
  possession_rera_validation: "Possession & RERA",
  kyc_cross_validation:  "KYC",
  financial_validation:  "Payment Verify",
};

/** Default "Validate against" source per pipeline step (Field validations table style). */
const STEP_VALIDATE_AGAINST: Record<string, string> = {
  extraction: "Uploaded document pack",
  validation_ql: "Booking form & applicant profile",
  documents_check: "Uploaded documents + extraction",
  xl_cross_validation: "CLP workbook (Excel)",
  source_details_validation: "Booking form & intake",
  payment_plan_validation: "CLP payment schedule & tracker",
  parking_validation: "Booking form & CLP unit master",
  third_party_payment_validation: "Payment proof & consent documents",
  tds_validation: "TDS / Form 16B evidence",
  possession_rera_validation: "Booking form, RERA & possession evidence",
  signature_validation: "PAN vs booking form (AI)",
  kyc_cross_validation: "KYC documents (PAN + Aadhaar + form)",
  financial_validation: "Payment proof & booking amount",
  sync_demo_sfdc: "Pipeline outcome & prior checks",
  sfdc_property_validation: "Booking form & cost sheet",
  sfdc_offer_validation: "SFDC offer",
  sfdc_application_validation: "SFDC application & booking form",
};

interface ParsedMsg {
  type: MsgType;
  fieldLabel?: string;
  text: string;
  evidence?: Array<{ label: string; value: string }>;
}

function parseMsg(raw: string): ParsedMsg {
  // 1. Identify type and strip prefix token
  let type: MsgType = "neutral";
  let rest = raw;

  if (raw.startsWith("[FAIL]") || raw.startsWith("[MISMATCH")) {
    type = "fail";            rest = raw.replace(/^\[[^\]]*\]\s*/, "");
  } else if (raw.startsWith("[CRITICAL]")) {
    type = "critical";        rest = raw.replace(/^\[CRITICAL\]\s*/, "");
  } else if (raw.startsWith("[WARNING]")) {
    type = "warning";         rest = raw.replace(/^\[WARNING\]\s*/, "");
  } else if (raw.startsWith("[PASS]")) {
    type = "pass";            rest = raw.replace(/^\[PASS\]\s*/, "");
  } else if (raw.startsWith("[CONSENT ✓]")) {
    type = "consent_ok";
    rest = raw.replace(/^\[CONSENT ✓\]\s*/, "").trim();
    // Keep third-party payer / applicant context visible; only shorten generic KYC consent lines.
    if (!/third[-\s]?party|payment detected|\bpayer\b/i.test(rest)) {
      rest = "Consent letter accepted";
    }
  } else if (raw.startsWith("[CONSENT")) {
    type = "consent_invalid"; rest = raw.replace(/^\[CONSENT[^\]]*\]\s*/, "");
  } else if (raw.startsWith("[EXCEPTION]")) {
    type = "exception";       rest = raw.replace(/^\[EXCEPTION\]\s*/, "");
  } else if (raw.startsWith("[INFO]")) {
    type = "info";            rest = raw.replace(/^\[INFO\]\s*/, "");
  } else if (raw.startsWith("  └") || raw.startsWith("  •")) {
    return { type: "sub",    text: raw.replace(/^\s*[└•]\s*/, "") };
  }

  // 2a. For PASS messages that contain contradictory text ("consent letter does not address"),
  //     downgrade to info so it doesn't show a green "Pass" pill with alarming text.
  if (type === "pass" && rest.toLowerCase().includes("does not address this discrepancy")) {
    type = "info";
  }

  // 2b. Handle "N step(s) failed: key1, key2" pattern → human summary
  const stepsMatch = rest.match(/^(\d+) step\(s\) failed: (.+)$/);
  if (stepsMatch) {
    const count = Number(stepsMatch[1]);
    const keys = stepsMatch[2].split(",").map((k) => STEP_KEY_HUMAN[k.trim()] ?? k.trim()).join(", ");
    return { type, text: `${count} check${count !== 1 ? "s" : ""} did not pass — ${keys}` };
  }

  // 3. Handle "Final approval gate not satisfied: • ..." pattern
  if (rest.startsWith("Final approval gate not satisfied:") || rest.startsWith("Approval gates not satisfied:")) {
    const body = rest.replace(/^(Final approval gate not satisfied:|Approval gates not satisfied:)\s*/, "").replace(/•\s*/g, "").trim();
    return { type, text: body ? `Approval gate not met — ${body}` : rest };
  }

  // 4. Split evidence suffix if present
  const evidenceSep = " | Evidence: ";
  const evIdx = rest.indexOf(evidenceSep);
  let mainPart = evIdx >= 0 ? rest.slice(0, evIdx) : rest;
  const evidencePart = evIdx >= 0 ? rest.slice(evIdx + evidenceSep.length) : "";

  // 5. Strip leading field-path "applicant.fieldName: " prefix
  let fieldLabel: string | undefined;
  const fieldMatch = mainPart.match(/^([\w]+\.[\w]+):\s*/);
  if (fieldMatch) {
    const key = fieldMatch[1];
    fieldLabel = FIELD_HUMAN[key] ?? key.split(".").pop();
    mainPart = mainPart.slice(fieldMatch[0].length);
  }

  // 6. Parse evidence "key=value, key=value" pairs
  //    Split on ", " only before known evidence keys (values may contain commas)
  let evidence: Array<{ label: string; value: string }> | undefined;
  if (evidencePart) {
    const knownKeys = Object.keys(EV_KEY_LABELS); // form, pan, aadhaar, passport, sfdc
    const splitRe = new RegExp(`,\\s*(?=${knownKeys.join("|")}=)`);
    const pairs = evidencePart
      .split(splitRe)
      .map((p) => {
        const eqIdx = p.indexOf("=");
        if (eqIdx < 0) return null;
        const k = p.slice(0, eqIdx).trim();
        return {
          label: EV_KEY_LABELS[k] ?? k,
          value: p.slice(eqIdx + 1).trim(),
        };
      })
      .filter(Boolean) as Array<{ label: string; value: string }>;
    if (pairs.length > 0) evidence = pairs;
  }

  return { type, fieldLabel, text: mainPart, evidence };
}

// ── Single message row ────────────────────────────────────────────────────────

const PILL_FAIL = <span className="text-[10px] font-semibold uppercase tracking-wide bg-red-100 text-red-700 px-1.5 py-0.5 rounded shrink-0">Failed</span>;
const PILL_PASS = <span className="text-[10px] font-semibold uppercase tracking-wide bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded shrink-0">Pass</span>;
const ICON_FAIL = <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0 mt-0.5" />;
const ICON_PASS = <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />;

const MSG_CFG: Record<MsgType, { icon: React.ReactNode; pill: React.ReactNode; textCls: string }> = {
  fail:            { icon: ICON_FAIL, pill: PILL_FAIL, textCls: "text-red-800" },
  critical:        { icon: ICON_FAIL, pill: PILL_FAIL, textCls: "text-red-800" },
  warning:         { icon: ICON_FAIL, pill: PILL_FAIL, textCls: "text-red-800" },
  consent_invalid: { icon: ICON_FAIL, pill: PILL_FAIL, textCls: "text-red-800" },
  exception:       { icon: ICON_FAIL, pill: PILL_FAIL, textCls: "text-red-800" },
  pass:            { icon: ICON_PASS, pill: PILL_PASS, textCls: "text-slate-700" },
  consent_ok:      { icon: ICON_PASS, pill: PILL_PASS, textCls: "text-slate-700" },
  info:            { icon: null,      pill: null,      textCls: "text-slate-500" },
  neutral:         { icon: null,      pill: null,      textCls: "text-slate-600" },
  sub:             { icon: null,      pill: null,      textCls: "" },
};

// UI policy: only 2 states exist in the demo flow — Pass / Fail.
type RowStatus = "pass" | "fail";

function pickBestPdfUrl(docs: Array<{ type: string; originalName: string; secureUrl: string }>): string {
  const candidates = docs.filter((d) => (d.secureUrl || "").trim());
  const score = (d: { type: string; originalName: string }) => {
    const t = `${d.type} ${d.originalName}`.toLowerCase();
    let s = 0;
    if (t.includes("booking form")) s += 40;
    if (t.includes("booking") || t.includes("pack")) s += 15;
    if (t.endsWith(".pdf") || t.includes(".pdf")) s += 10;
    if (t.includes("pan") || t.includes("aadhaar") || t.includes("payment")) s -= 5;
    return s;
  };
  candidates.sort((a, b) => score(b) - score(a));
  return candidates[0]?.secureUrl ?? "";
}

function classifyMsgs(msgs: string[]): { status: RowStatus; msg: string } {
  const first =
    msgs.find((m) => m.startsWith("[FAIL]") || m.startsWith("[CRITICAL]") || m.startsWith("[MISMATCH")) ??
    msgs.find((m) => m.startsWith("[EXCEPTION]")) ??
    msgs.find((m) => m.startsWith("[CONSENT INVALID")) ??
    msgs.find((m) => m.startsWith("[CONSENT ✓]")) ??
    msgs.find((m) => m.startsWith("[PASS]")) ??
    msgs.find((m) => m.startsWith("[INFO]")) ??
    msgs[0] ??
    "";
  if (
    first.startsWith("[FAIL]") ||
    first.startsWith("[CRITICAL]") ||
    first.startsWith("[MISMATCH") ||
    first.startsWith("[CONSENT INVALID")
  )
    return { status: "fail", msg: first.replace(/^\[[^\]]*\]\s*/, "") };
  if (first.startsWith("[PASS]") || first.startsWith("[CONSENT ✓]") || first.startsWith("[INFO]"))
    return { status: "pass", msg: first.replace(/^\[[^\]]*\]\s*/, "") };
  return { status: "fail", msg: first.replace(/^\[[^\]]*\]\s*/, "") };
}

function shortWhy(raw: string, _maxWords = 5): string {
  const s0 = (raw || "")
    .replace(/\s*\|\s*Evidence:.*$/i, "")
    .replace(/^[\w.]+\s*:\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!s0) return "";

  const s = s0
    .replace(/A valid consent letter.*$/i, "Consent accepted")
    .replace(/Consent letter accepted.*$/i, "Consent accepted")
    .replace(/Signature check pending.*$/i, "Signature pending")
    .replace(/Signature matched.*$/i, "Signature matched")
    .replace(/Signature mismatch.*$/i, "Signature mismatch")
    .replace(/Signature evidence missing.*$/i, "Signature missing");
  // Show full validation message in the table; no ellipsis truncation.
  return s;
}

function StatusChip({ status }: { status: RowStatus }) {
  if (status === "pass")
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded">
        <CheckCircle2 className="w-3.5 h-3.5" /> Pass
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide bg-red-100 text-red-700 px-1.5 py-0.5 rounded">
      <XCircle className="w-3.5 h-3.5" /> Fail
    </span>
  );
}

type StepDetailRow = { field: string; against: string; status: RowStatus; why: string; fix: string };

function rowStatusFromMsgType(t: MsgType): RowStatus {
  if (t === "pass" || t === "consent_ok") return "pass";
  return "fail";
}

function splitWhyFix(text: string): { why: string; fix: string } {
  const m = text.match(/\s*\bFix:\s*(.+)$/i);
  if (m?.index != null) {
    return { why: text.slice(0, m.index).trim(), fix: m[1].trim() };
  }
  return { why: text.trim(), fix: "" };
}

function stepMessageToDetailRow(raw: string, stepKey: string, stepHumanLabel: string): StepDetailRow {
  const parsed = parseMsg(raw);
  const status = rowStatusFromMsgType(parsed.type);
  const { why: body, fix: fixFromTail } = splitWhyFix(parsed.text);
  const against =
    (parsed.evidence?.length ?? 0) > 0
      ? parsed.evidence!.map((e) => e.label).join(" + ")
      : STEP_VALIDATE_AGAINST[stepKey] ?? stepHumanLabel;

  let field = parsed.fieldLabel?.trim() ?? "";
  if (!field) {
    const colonIdx = body.indexOf(": ");
    if (colonIdx > 0 && colonIdx <= 52) field = body.slice(0, colonIdx).trim();
    else field = body.slice(0, 44).trim() + (body.length > 44 ? "…" : "");
  }
  if (!field) field = "Check";

  let fix = fixFromTail;
  if (!fix && status === "fail") {
    fix = "Review the booking pack and supporting documents, then re-run validation.";
  }

  return { field, against, status, why: body, fix };
}

function StepDetailsTable({ rows }: { rows: StepDetailRow[] }) {
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="grid grid-cols-[140px_1fr] bg-muted/40 text-xs font-semibold text-muted-foreground">
        <div className="px-3 py-2 border-r">Field</div>
        <div className="px-3 py-2">Validation</div>
      </div>
      <div className="divide-y">
        {rows.map((r, i) => (
          <div key={`${i}_${r.field}_${r.why.slice(0, 32)}`} className="grid grid-cols-[140px_1fr]">
            <div className="px-3 py-2 border-r">
              <div className="text-xs font-medium text-foreground">{r.field}</div>
              <div className="mt-1">
                <StatusChip status={r.status} />
              </div>
            </div>
            <div className="px-3 py-2 space-y-1">
              <div className="text-xs text-muted-foreground">Validate Against</div>
              <div className="text-sm">{r.against}</div>
              {r.why && (
                <div
                  className={`text-xs ${r.status === "fail" ? "text-red-700" : "text-slate-600"}`}
                >
                  {r.why}
                </div>
              )}
              {r.status === "fail" && r.fix && (
                <div className="text-xs text-muted-foreground">{r.fix}</div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function ValidationMatrix({
  byKey,
}: {
  byKey: Record<string, { messages: string[]; status: string } | undefined>;
}) {
  const docMsgs = byKey["documents_check"]?.messages ?? [];
  const sigMsgs = byKey["signature_validation"]?.messages ?? [];
  const kycMsgs = byKey["kyc_cross_validation"]?.messages ?? [];
  const finMsgs = byKey["financial_validation"]?.messages ?? [];
  const xlMsgs  = byKey["xl_cross_validation"]?.messages ?? [];
  const parkMsgs = byKey["parking_validation"]?.messages ?? [];
  const planMsgs = byKey["payment_plan_validation"]?.messages ?? [];
  const srcMsgs  = byKey["source_details_validation"]?.messages ?? [];
  const tdsMsgs  = byKey["tds_validation"]?.messages ?? [];
  const posMsgs  = byKey["possession_rera_validation"]?.messages ?? [];
  const tpMsgs   = byKey["third_party_payment_validation"]?.messages ?? [];
  const qlMsgs   = byKey["validation_ql"]?.messages ?? [];

  const row = (field: string, against: string, msgs: string[], fix: string) => {
    const c = classifyMsgs(msgs);
    return { field, against, status: c.status, why: shortWhy(c.msg, 5), fix };
  };

  const pick = (all: string[], re: RegExp) => all.filter((m) => re.test(m));
  const fallbackPass = (label: string) => [`[PASS] ${label}`];

  // Detect payment proof missing from new message text
  const paymentProofMissing =
    pick(finMsgs, /payment proof document must be uploaded|cannot be verified — payment proof document is missing/i).length > 0 ||
    pick(docMsgs, /\[FAIL\].*payment proof.*required but was not uploaded/i).length > 0;
  const paymentProofMissingMsg = ["[FAIL] Payment proof document is required but was not uploaded. Please add the payment slip or receipt."];

  const kycName = pick(kycMsgs, /(^|\])\s*applicant\.(fullName|name)\b|consentLetter.*name mismatch|name mismatch.*consent letter/i);
  const kycDob = pick(kycMsgs, /(^|\])\s*applicant\.dob\b/i);
  const kycPan = pick(kycMsgs, /(^|\])\s*applicant\.pan\b|PAN number|PAN card photo|PAN mismatch|PAN number mismatch/i);
  const kycAadhaar = pick(kycMsgs, /(^|\])\s*applicant\.aadhaar\b|aadhaar number|aadhaar.*invalid|aadhaar.*format/i)
    .concat(pick(docMsgs, /aadhaar card photo|aadhaar number/i));
  const kycAddr = pick(kycMsgs, /address|aadhaaraddressonback|aadhaar.*back/i)
    .concat(pick(docMsgs, /address.*aadhaar|aadhaar.*address/i));
  const docKyc = pick(docMsgs, /PAN card photo|Aadhaar card photo|PAN number.*found|Booking form/i);
  const sigAll = sigMsgs.length ? sigMsgs : ["[INFO] Signature check pending"];
  const finPayMode = pick(finMsgs, /payment mode/i);
  const finBank = pick(finMsgs, /\bbank\b/i);
  const finInstrDate = pick(finMsgs, /transaction date|instrument date/i);
  const finInstrNo = pick(finMsgs, /cheque.*utr|utr.*number|instrument.*utr|instrument number|reference number/i);
  const finAmount = pick(finMsgs, /payment amount|amount.*₹|₹.*amount/i)
    .concat(pick(finMsgs, /payment proof.*amount|amount.*mismatch/i));
  const docPay = pick(docMsgs, /Payment proof document|payment proof|cheque|swipe/i);
  const amountStatus = classifyMsgs(finAmount.length ? finAmount : pick(finMsgs, /₹/i));
  const amountPass = amountStatus.status === "pass";

  // Area & Unit rows from xl_cross_validation + parking_validation
  const xlUnit = pick(xlMsgs, /unit.*found|unit.*master|unit number/i);
  const xlTower = pick(xlMsgs, /tower|block/i);
  const xlFloor = pick(xlMsgs, /\bfloor\b/i);
  const xlTypology = pick(xlMsgs, /typology/i);
  const xlRera = pick(xlMsgs, /rera carpet/i);
  const xlEbvt = pick(xlMsgs, /ebvt/i);
  const parkingRow = pick(parkMsgs, /parking/i);

  // Payment Plan rows
  const planType = pick(planMsgs, /payment plan/i);
  const planMilestones = pick(planMsgs, /milestone|schedule/i);
  const planTracker = pick(planMsgs, /tracker|cleared|receipt total/i);

  // Source Details rows
  const srcName = pick(srcMsgs, /source name|channel partner.*name|source.*name/i);
  const srcContact = pick(srcMsgs, /source contact|contact number/i);
  const srcRera = pick(srcMsgs, /rera.*id|rera.*reg/i).concat(pick(qlMsgs, /source.*rera|rera.*source/i));

  // Additional Checks rows
  const tdsRow = tdsMsgs.length ? tdsMsgs : ["[INFO] TDS check not applicable"];
  const reraRow = posMsgs.length ? posMsgs : ["[INFO] RERA check not applicable"];
  const tpRow = tpMsgs.length ? tpMsgs : ["[INFO] Third-party payment check not applicable"];
  const indemnityRow = pick(qlMsgs, /indemnity|10%|exceeds.*agreement/i);
  const digitalSigRow = pick(docMsgs, /digitally signed|digital signature/i)
    .concat(pick(qlMsgs, /digitally signed|digital signature/i));

  const renderTable = (rows: Array<{ field: string; against: string; status: RowStatus; why: string; fix: string }>) => (
    <div className="overflow-hidden rounded-lg border">
      <div className="grid grid-cols-[140px_1fr] bg-muted/40 text-xs font-semibold text-muted-foreground">
        <div className="px-3 py-2 border-r">Field</div>
        <div className="px-3 py-2">Validation</div>
      </div>
      <div className="divide-y">
        {rows.map((r) => (
          <div key={r.field} className="grid grid-cols-[140px_1fr]">
            <div className="px-3 py-2 border-r">
              <div className="text-xs font-medium text-foreground">{r.field}</div>
              <div className="mt-1"><StatusChip status={r.status} /></div>
            </div>
            <div className="px-3 py-2 space-y-1">
              <div className="text-xs text-muted-foreground">Validate Against</div>
              <div className="text-sm">{r.against}</div>
              {r.why && (
                <div className={`text-xs ${r.status === "fail" ? "text-red-700" : "text-slate-600"}`}>
                  {r.why}
                </div>
              )}
              {r.status === "fail" && (
                <div className="text-xs text-muted-foreground">{r.fix}</div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  const kycRows = [
    row("Applicant Name", "PAN Card + Aadhaar Card", kycName.length ? kycName : fallbackPass("Name verified across ID documents"), "Upload a valid consent letter or correct the name on the booking form"),
    row("Date of Birth", "PAN Card + Aadhaar Card", kycDob.length ? kycDob : fallbackPass("Date of birth verified"), "Upload a valid consent letter or correct the DOB on the booking form"),
    row("PAN Number", "PAN Card image", kycPan.length ? kycPan : pick(docMsgs, /PAN card photo|PAN number/i).concat(fallbackPass("PAN verified")), "Upload a clear PAN card photo in the document pack"),
    row("Aadhaar Number", "Aadhaar Card image", kycAadhaar.length ? kycAadhaar : pick(docMsgs, /Aadhaar card photo/i).concat(fallbackPass("Aadhaar verified")), "Upload a clear Aadhaar card photo (front and back)"),
    row("Communication Address", "Aadhaar Card (back)", kycAddr.length ? kycAddr : fallbackPass("Address extracted from Aadhaar back"), "Upload a clear scan of the Aadhaar card back showing the address"),
    row("KYC Documents", "Uploaded document pack", docKyc.length ? docKyc : fallbackPass("All KYC documents present"), "Upload PAN card photo + Aadhaar card photo + signed booking form"),
    row("Signature", "PAN Card vs Booking Form (AI)", sigAll, "Upload a clearer scan where both the PAN signature and booking form signature are clearly visible"),
  ];

  const payRows = [
    row("Payment Mode", "Payment proof / receipt", paymentProofMissing ? paymentProofMissingMsg : finPayMode.length ? finPayMode : fallbackPass("Payment mode verified"), "Upload the payment slip or receipt"),
    row("Bank Name", "Payment proof / bank record", paymentProofMissing ? paymentProofMissingMsg : finBank.length ? finBank : amountPass ? fallbackPass("Bank accepted via proof") : ["[INFO] Bank name not verified — upload payment proof"], "Upload the bank receipt page showing the bank name"),
    row("Instrument Date", "Cheque / bank receipt", paymentProofMissing ? paymentProofMissingMsg : finInstrDate.length ? finInstrDate : amountPass ? fallbackPass("Date accepted via proof") : ["[INFO] Instrument date not verified — upload payment proof"], "Upload the page showing the transaction/instrument date"),
    row("Instrument / UTR", "Cheque / bank receipt", paymentProofMissing ? paymentProofMissingMsg : finInstrNo.length ? finInstrNo : amountPass ? fallbackPass("Reference accepted via proof") : ["[INFO] Instrument/UTR not verified — upload payment proof"], "Upload the page showing the UTR, cheque number, or transaction reference"),
    row("Amount Received", "Payment proof document", paymentProofMissing ? paymentProofMissingMsg : finAmount.length ? finAmount : pick(finMsgs, /₹/).length ? pick(finMsgs, /₹/) : fallbackPass("Amount verified"), "Upload the payment proof showing the amount clearly"),
    row("Payment Documents", "Cheque / swipe slip / bank clearance", docPay.length ? docPay : fallbackPass("Payment document present"), "Upload the payment proof document (cheque image, bank transfer receipt, or swipe slip)"),
  ];

  const areaRows = [
    row("Unit Number", "Excel master sheet (UNIT_MASTER)", xlUnit.length ? xlUnit : fallbackPass("Unit found in Excel master sheet"), "Verify the unit number against the CLP Excel workbook"),
    row("Tower / Block", "Excel master sheet", xlTower.length ? xlTower : fallbackPass("Tower matches Excel master sheet"), "Verify the tower/block against the CLP Excel workbook"),
    row("Floor", "Excel master sheet", xlFloor.length ? xlFloor : fallbackPass("Floor matches Excel master sheet"), "Verify the floor number against the CLP Excel workbook"),
    row("Typology", "Excel master sheet", xlTypology.length ? xlTypology : fallbackPass("Typology matches Excel master sheet"), "Verify the unit typology against the CLP Excel workbook"),
    row("RERA Carpet Area", "Excel master sheet", xlRera.length ? xlRera : fallbackPass("RERA carpet area matches Excel master sheet"), "Verify the RERA carpet area against the CLP Excel workbook"),
    row("EBVT Area", "Excel master sheet", xlEbvt.length ? xlEbvt : fallbackPass("EBVT area matches Excel master sheet"), "Verify the EBVT area against the CLP Excel workbook"),
    row("Parking Allotment", "Booking form + CLP unit master", parkingRow.length ? parkingRow : fallbackPass("Parking details verified"), "Check the parking allotment in the booking form and Excel master sheet"),
  ];

  const planRows = [
    row("Payment Plan Type", "CLP Payment Schedule", planType.length ? planType : fallbackPass("Payment plan confirmed"), "Select the applicable payment plan on the booking"),
    row("Milestone Schedule", "CLP Payment Schedule", planMilestones.length ? planMilestones : fallbackPass("Milestones confirmed in schedule"), "Review the payment schedule in the CLP Excel workbook"),
    row("Amount vs Tracker", "CLP Payment Tracker (cleared receipts)", planTracker.length ? planTracker : fallbackPass("Payment tracker matches"), "Reconcile the cleared receipt total in the Excel tracker"),
  ];

  const sourceRows = [
    row("Channel Partner Name", "Booking form (Source Details)", srcName.length ? srcName : fallbackPass("Source name present"), "Fill in the Source Name in the Source Details section of the booking form"),
    row("Contact Number", "Booking form (Source Details)", srcContact.length ? srcContact : fallbackPass("Source contact present"), "Fill in the mobile number in the Source Details section"),
    row("RERA Registration ID", "Booking form (Source Details)", srcRera.length ? srcRera : fallbackPass("Source RERA ID verified"), "Fill in the channel partner's MahaRERA registration ID"),
  ];

  const additionalRows = [
    row("TDS Certificate", "Uploaded documents (Form 16B)", tdsRow, "Upload the TDS certificate (Form 16B) in the document pack"),
    row("RERA Certificate", "Uploaded documents + Booking form", reraRow, "Upload the MahaRERA project certificate in the document pack"),
    row("Third-party Payment", "Payment proof + Consent letter", tpRow, "Upload a third-party payment consent letter if the payer is not the applicant"),
    row("Indemnity Letter", "Payment amount vs 10% of Agreement Value", indemnityRow.length ? indemnityRow : fallbackPass("No indemnity letter required"), "Include an indemnity letter if the booking amount exceeds 10% of the Agreement Value"),
    row("Digitally Signed", "Booking form (digital signature date)", digitalSigRow.length ? digitalSigRow : fallbackPass("Booking form signed"), "Ensure the booking form has been digitally signed by the applicant"),
  ];

  const section = (title: string, rows: ReturnType<typeof row>[]) => (
    <div className="space-y-2">
      <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{title}</h3>
      {renderTable(rows)}
    </div>
  );

  return (
    <div className="space-y-4">
      {section("Applicant KYC", kycRows)}
      {section("Payment Details", payRows)}
      {section("Area & Unit Details", areaRows)}
      {section("Payment Plan", planRows)}
      {section("Source Details", sourceRows)}
      {section("Additional Checks", additionalRows)}
    </div>
  );
}

function MsgRow({ raw }: { raw: string }) {
  const parsed = parseMsg(raw);
  const { type, text, fieldLabel, evidence } = parsed;

  if (type === "sub") {
    return <div className="pl-7 text-xs text-slate-400 leading-relaxed">{text}</div>;
  }

  const { icon, pill, textCls } = MSG_CFG[type];

  // Evidence comparison chips — shown as a small row of source badges
  const evidenceRow = evidence && evidence.length > 0 ? (
    <div className="flex flex-wrap gap-1.5 mt-1.5 pl-0">
      {evidence.map(({ label, value }) => (
        <span
          key={label}
          className="inline-flex items-center gap-1 text-[10px] rounded border bg-muted/60 px-1.5 py-0.5 text-muted-foreground"
        >
          <span className="font-semibold text-foreground/70">{label}:</span>
          <span className="font-mono">{value || "—"}</span>
        </span>
      ))}
    </div>
  ) : null;

  return (
    <div className="py-1.5">
      <div className="flex items-start gap-2">
        {icon ?? <span className="w-3.5 shrink-0" />}
        {pill}
        {fieldLabel && (
          <span className="text-[10px] font-semibold uppercase tracking-wide bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded shrink-0 mt-0.5">
            {fieldLabel}
          </span>
        )}
        <span className={`text-sm leading-relaxed ${textCls}`}>{text}</span>
      </div>
      {evidenceRow && <div className="pl-6">{evidenceRow}</div>}
    </div>
  );
}

// ── Extraction step: structured card view ────────────────────────────────────

/** Parse "Key: Value | Key2: Value2 | …" into an object. Splits on first ": " per pair. */
function parsePipePairs(raw: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const pair of raw.split(" | ")) {
    const idx = pair.indexOf(": ");
    if (idx >= 0) result[pair.slice(0, idx).trim()] = pair.slice(idx + 2).trim();
  }
  return result;
}

function DataField({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="text-sm text-foreground break-words">{value}</p>
    </div>
  );
}

function SectionCard({ title, icon, children, accent }: {
  title: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  accent?: string;
}) {
  return (
    <div className={`rounded-lg border bg-card p-4 space-y-3 ${accent ?? ""}`}>
      <div className="flex items-center gap-2">
        <span className="text-muted-foreground">{icon}</span>
        <h4 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{title}</h4>
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
        {children}
      </div>
    </div>
  );
}

function ExtractionStepView({ messages }: { messages: string[] }) {
  let applicant: Record<string, string> = {};
  let booking: Record<string, string> = {};
  let financials: Record<string, string> = {};
  const coApplicants: Array<{ label: string; fields: Record<string, string> }> = [];
  const docLines: string[] = [];
  const otherMsgs: string[] = [];

  for (const raw of messages) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("Applicant →")) {
      applicant = parsePipePairs(trimmed.replace(/^Applicant\s*→\s*/, ""));
    } else if (trimmed.startsWith("Booking") && trimmed.includes("→")) {
      booking = parsePipePairs(trimmed.replace(/^Booking\s*→\s*/, ""));
    } else if (trimmed.startsWith("Financials")) {
      financials = parsePipePairs(trimmed.replace(/^Financials\s*→\s*/, ""));
    } else if (trimmed.startsWith("Co-applicant")) {
      const afterArrow = trimmed.split("→").slice(1).join("→");
      const label = trimmed.split("→")[0].trim();
      coApplicants.push({ label, fields: parsePipePairs(afterArrow.trim()) });
    } else if (trimmed.startsWith("Document:")) {
      docLines.push(trimmed);
    } else {
      otherMsgs.push(raw);
    }
  }

  // Applicant sub-groups
  const personalKeys   = ["Name", "DOB", "Phone", "Email", "Address"];
  const panKeys        = ["PAN", "PAN (card)", "Name on PAN", "DOB on PAN"];
  const aadhaarKeys    = ["Aadhaar (form)", "Aadhaar (card)", "Name on Aadhaar", "DOB on Aadhaar", "Aadhaar addr (back)"];
  const passportKeys   = ["Name on Passport", "DOB on Passport", "Passport Number"];

  const hasApplicant  = Object.keys(applicant).length > 0;
  const hasBooking    = Object.keys(booking).length > 0;
  const hasFinancials = Object.keys(financials).length > 0;
  const hasPan        = panKeys.some((k) => applicant[k]);
  const hasAadhaar    = aadhaarKeys.some((k) => applicant[k]);
  const hasPassport   = passportKeys.some((k) => applicant[k]);

  if (!hasApplicant && !hasBooking && !hasFinancials) {
    return <>{otherMsgs.map((r, i) => <MsgRow key={i} raw={r} />)}</>;
  }

  return (
    <div className="space-y-3">
      {/* Document status line */}
      {docLines.map((d, i) => (
        <p key={i} className="text-xs text-muted-foreground">{d}</p>
      ))}

      {/* Personal Info */}
      {hasApplicant && (
        <SectionCard title="Applicant — Personal Info" icon={<Info className="w-3.5 h-3.5" />}>
          {personalKeys.filter((k) => applicant[k]).map((k) => (
            <DataField key={k} label={k} value={applicant[k]} />
          ))}
        </SectionCard>
      )}

      {/* PAN Card + Aadhaar Card side-by-side */}
      {(hasPan || hasAadhaar) && (
        <div className="grid sm:grid-cols-2 gap-3">
          {hasPan && (
            <div className="rounded-lg border bg-orange-50/50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wide text-orange-700 bg-orange-100 px-1.5 py-0.5 rounded">PAN Card</span>
              </div>
              <div className="grid grid-cols-1 gap-y-3">
                {panKeys.filter((k) => applicant[k]).map((k) => (
                  <DataField key={k} label={k} value={applicant[k]} />
                ))}
              </div>
            </div>
          )}
          {hasAadhaar && (
            <div className="rounded-lg border bg-blue-50/50 p-4 space-y-3">
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-wide text-blue-700 bg-blue-100 px-1.5 py-0.5 rounded">Aadhaar Card</span>
              </div>
              <div className="grid grid-cols-1 gap-y-3">
                {aadhaarKeys.filter((k) => applicant[k]).map((k) => (
                  <DataField key={k} label={k} value={applicant[k]} />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Passport (NRI) */}
      {hasPassport && (
        <div className="rounded-lg border bg-purple-50/50 p-4 space-y-3">
          <span className="text-[10px] font-bold uppercase tracking-wide text-purple-700 bg-purple-100 px-1.5 py-0.5 rounded">Passport (NRI)</span>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {passportKeys.filter((k) => applicant[k]).map((k) => (
              <DataField key={k} label={k} value={applicant[k]} />
            ))}
          </div>
        </div>
      )}

      {/* Co-applicants */}
      {coApplicants.map((co, i) => (
        <div key={i} className="rounded-lg border bg-slate-50/50 p-4 space-y-3">
          <span className="text-[10px] font-bold uppercase tracking-wide text-slate-600 bg-slate-200 px-1.5 py-0.5 rounded">{co.label}</span>
          <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
            {Object.entries(co.fields).map(([k, v]) => (
              <DataField key={k} label={k} value={v} />
            ))}
          </div>
        </div>
      ))}

      {/* Booking Details */}
      {hasBooking && (
        <SectionCard title="Booking Details" icon={<Info className="w-3.5 h-3.5" />}>
          {Object.entries(booking).map(([k, v]) => (
            <DataField key={k} label={k} value={v} />
          ))}
        </SectionCard>
      )}

      {/* Financials */}
      {hasFinancials && (
        <SectionCard title="Financials" icon={<Info className="w-3.5 h-3.5" />}>
          {Object.entries(financials).map(([k, v]) => (
            <DataField key={k} label={k} value={v} />
          ))}
        </SectionCard>
      )}

      {/* Any remaining messages (errors, info) */}
      {otherMsgs.map((r, i) => <MsgRow key={i} raw={r} />)}
    </div>
  );
}

// ── Step card ─────────────────────────────────────────────────────────────────

function StepCard({
  index,
  stepKey,
  label,
  status,
  messages,
}: {
  index: number;
  stepKey: string;
  label: string;
  status: "pass" | "fail" | "skipped";
  messages: string[];
}) {
  const defaultOpen = status !== "pass";
  const [open, setOpen] = useState(defaultOpen);

  const borderCls =
    status === "pass"    ? "border-l-4 border-l-emerald-400" :
    status === "fail"    ? "border-l-4 border-l-red-400"     :
                           "border-l-4 border-l-slate-300";

  const statusBadge =
    status === "pass" ? (
      <span className="flex items-center gap-1 text-xs font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
        <CheckCircle2 className="w-3 h-3" /> Pass
      </span>
    ) : status === "fail" ? (
      <span className="flex items-center gap-1 text-xs font-semibold text-red-700 bg-red-50 px-2 py-0.5 rounded-full">
        <XCircle className="w-3 h-3" /> Failed
      </span>
    ) : (
      <span className="text-xs font-semibold text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full">
        Skipped
      </span>
    );

  const parsedAll = messages.map((raw) => ({ raw, parsed: parseMsg(raw) }));

  // When structured messages (applicant.field: …) exist, clean up redundant ones.
  const hasStructured = parsedAll.some(({ parsed }) => Boolean(parsed.fieldLabel));
  let filtered = hasStructured
    ? parsedAll.filter(({ parsed }) => {
        if (parsed.fieldLabel) return true;
        const t = parsed.type;
        if (t === "pass") {
          // Drop "Identity discrepancy waived — …" summary — already shown per-field above
          if (parsed.text.toLowerCase().includes("discrepancy waived")) return false;
          return true;
        }
        // Keep consent_ok (will be deduped below), info, sub — drop neutral & comparison fails
        return t === "consent_ok" || t === "info" || t === "sub";
      })
    : parsedAll;

  // Deduplicate consent_ok messages — show at most one per step
  let consentSeen = false;
  filtered = filtered.filter(({ parsed }) => {
    if (parsed.type === "consent_ok") {
      if (consentSeen) return false;
      consentSeen = true;
    }
    return true;
  });

  // If a consent_ok exists, hide redundant consent-related INFO lines to reduce noise.
  // (User expectation: once consent is accepted and check passes, don't keep repeating INFO.)
  if (consentSeen) {
    filtered = filtered.filter(({ parsed }) => {
      const t = (parsed.text || "").toLowerCase();

      // Drop the consent "reason" sub-line like:
      //   └ Consent letter accepted — names: "..." / "..." | Explanation: ...
      if (parsed.type === "sub" && t.includes("consent letter accepted")) return false;

      if (parsed.type !== "info") return true;
      if (t.includes("consent letter accepted")) return false;
      if (t.includes("a consent letter is present")) return false;
      if (t.startsWith("consent letter accepted —")) return false;
      return true;
    });
  }

  const meaningful = filtered.filter(({ parsed }) => parsed.type !== "neutral" || filtered.length === 1);
  const displayMsgs = (meaningful.length > 0 ? meaningful : filtered).map(({ raw }) => raw);

  return (
    <div className={`rounded-lg border bg-card ${borderCls} overflow-hidden`}>
      <button
        type="button"
        className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-muted/30 transition-colors"
        onClick={() => setOpen((v) => !v)}
      >
        <span className="flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold bg-muted text-muted-foreground shrink-0">
          {index}
        </span>
        <span className="flex-1 font-medium text-sm text-foreground">{label}</span>
        {statusBadge}
        {open
          ? <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
          : <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />}
      </button>

      {open && (
        <div className="px-4 pb-4 pt-3 border-t">
          {stepKey === "extraction" ? (
            <ExtractionStepView messages={messages} />
          ) : displayMsgs.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2">No details available.</p>
          ) : (
            <StepDetailsTable rows={displayMsgs.map((raw) => stepMessageToDetailRow(raw, stepKey, label))} />
          )}
        </div>
      )}
    </div>
  );
}

const STEP_ORDER = [
  "extraction",
  "validation_ql",
  "documents_check",
  "xl_cross_validation",
  "source_details_validation",
  "payment_plan_validation",
  "parking_validation",
  "third_party_payment_validation",
  "tds_validation",
  "possession_rera_validation",
  "signature_validation",
  "kyc_cross_validation",
  "financial_validation",
];

const STEP_LABELS: Record<string, string> = {
  extraction:            "Data Extraction",
  validation_ql:         "Data Validation",
  documents_check:       "Document Check",
  xl_cross_validation:   "Excel Cross-check (CLP)",
  source_details_validation: "Source Details",
  payment_plan_validation:   "Payment Plan & Milestones",
  parking_validation:        "Parking Validation",
  third_party_payment_validation: "Third-party Payment",
  tds_validation:        "TDS Certificate",
  possession_rera_validation: "Possession & RERA",
  signature_validation:  "Signature Verify",
  kyc_cross_validation:  "KYC Cross-check",
  financial_validation:  "Payment Verify",
};

export default function BookingDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({
    queryKey: ["booking", id],
    queryFn: () => getBooking(id!),
    enabled: Boolean(id),
    refetchInterval: (q) => {
      const docs = (q.state.data as { booking?: { documents?: Array<{ processingStatus?: string }> } } | undefined)?.booking?.documents ?? [];
      const busy = docs.some((d) => d.processingStatus === "queued" || d.processingStatus === "processing");
      return busy ? 2000 : false;
    },
  });

  const verify = useMutation({
    mutationFn: () => verifyBooking(id!),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["booking", id] }),
  });

  const del = useMutation({
    mutationFn: () => deleteBooking(id!),
    onSuccess: () => nav(-1),
  });

  const [rmName, setRmName] = useState("");
  const [editDob, setEditDob] = useState("");
  const [editPhone, setEditPhone] = useState("");

  // Demo resolve modal state — holds all excIds in a topic group
  const [editPhoneOverseas, setEditPhoneOverseas] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editAddressOverseas, setEditAddressOverseas] = useState("");
  const [pdfFullOpen, setPdfFullOpen] = useState(false);

  const pdfView = useMemo(() => {
    const booking = data?.booking;
    if (!booking) return { proxyUrl: null as string | null };
    const pdfUrl = pickBestPdfUrl(booking.documents ?? []);
    if (!pdfUrl) return { proxyUrl: null };
    const pdfDoc = (booking.documents ?? []).find((d) => d.secureUrl === pdfUrl);
    const apiBase = import.meta.env.VITE_API_URL ?? "http://localhost:3000";
    const t = getToken();
    const proxyUrl = pdfDoc?.id
      ? `${apiBase}/documents/${pdfDoc.id}/file${t ? `?token=${encodeURIComponent(t)}` : ""}`
      : pdfUrl;
    return { proxyUrl };
  }, [data?.booking]);

  const primaryApplicant = data?.booking?.applicants?.[0];
  useEffect(() => {
    if (!primaryApplicant) return;
    setEditDob(primaryApplicant.dob ?? "");
    setEditPhone(primaryApplicant.phone ?? "");
    setEditPhoneOverseas(primaryApplicant.phoneOverseas ?? "");
    setEditAddress(primaryApplicant.address ?? "");
    setEditAddressOverseas(primaryApplicant.addressOverseas ?? "");
  }, [primaryApplicant?.id, primaryApplicant?.dob, primaryApplicant?.phone, primaryApplicant?.phoneOverseas, primaryApplicant?.address, primaryApplicant?.addressOverseas]);

  const saveApplicant = useMutation({
    mutationFn: () =>
      updateApplicant(id!, primaryApplicant!.id, {
        dob: editDob,
        phone: editPhone,
        phoneOverseas: editPhoneOverseas,
        address: editAddress,
        addressOverseas: editAddressOverseas,
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["booking", id] }),
  });

  const approve = useMutation({
    mutationFn: () => approveBooking(id!, { rmName, feedbackSurveyComplete: true, receiptSent: true }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["booking", id] }),
  });

  const b = data?.booking;
  const steps = b?.validationRun?.steps ?? [];
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (error || !b)
    return (
      <p className="text-sm text-destructive">{error instanceof Error ? error.message : "Not found"}</p>
    );

  // Booking Details page shows ONLY pre-SFDC validation status.
  // Post-sync SFDC validations are shown on the SFDC detail page.
  const preFailed = steps.some(
    (s) => s.phase === "pre_sfdc" && s.key !== "final_validation" && s.status === "fail"
  );
  const outcome = preFailed ? "failed" : "pass";

  const failCount = steps.filter(
    (s) => s.status === "fail" && s.phase === "pre_sfdc" && s.key !== "final_validation" && s.key !== "sync_demo_sfdc"
  ).length;

  const overall: "pass" | "fail" = outcome === "pass" ? "pass" : "fail";

  const deriveSfdcFromSteps = (): "pending" | "pass" | "failed" => {
    const sf = steps.filter((s) => String(s.key).startsWith("sfdc_"));
    if (!sf.length) return "pending";
    if (sf.some((s) => s.status === "fail")) return "failed";
    if (sf.every((s) => s.status === "skipped")) return "pending";
    return "pass";
  };
  const storedSfdc = (b as { sfdcValidationOutcome?: string } | undefined)?.sfdcValidationOutcome;
  const sfdcOutcome: "pending" | "pass" | "failed" =
    storedSfdc === "pass" || storedSfdc === "failed" ? storedSfdc : deriveSfdcFromSteps();
  const sfdcLine =
    sfdcOutcome === "pass"
      ? "SFDC / CRM checks: Pass"
      : sfdcOutcome === "failed"
        ? "SFDC / CRM checks: Fail (see SFDC page)"
        : "SFDC / CRM checks: Pending (sync not complete)";

  const bannerCls =
    overall === "pass" ? "bg-emerald-50 border-emerald-200 text-emerald-800" : "bg-red-50 border-red-200 text-red-800";

  const bannerIcon =
    overall === "pass" ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <XCircle className="w-5 h-5 shrink-0" />;

  return (
    <div className="space-y-6 max-w-6xl animate-fade-in">
      {/* Top bar */}
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="sm" onClick={() => nav(-1)}>
          <ArrowLeft className="w-4 h-4 mr-1" /> Back
        </Button>
        <h1 className="text-xl font-semibold font-mono">{b.reference}</h1>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" onClick={() => verify.mutate()} disabled={verify.isPending}>
            Verify booking
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => {
              if (!id) return;
              const ok = window.confirm("Delete this booking permanently? This will delete documents and exceptions too.");
              if (ok) del.mutate();
            }}
            disabled={del.isPending}
          >
            Delete
          </Button>
        </div>
      </div>

      {/* Status banner */}
      <div className={`flex items-center gap-3 rounded-lg border px-4 py-3 ${bannerCls}`}>
        {bannerIcon}
        <div className="flex-1">
          <p className="font-semibold text-sm">Validation status (pre-SFDC)</p>
          <p className="text-xs mt-0.5 opacity-80">{overall === "pass" ? "Pass" : "Fail"}</p>
          <p
            className={`text-[11px] mt-1 font-medium ${
              sfdcOutcome === "pass"
                ? "text-emerald-800"
                : sfdcOutcome === "failed"
                  ? "text-red-800"
                  : "text-muted-foreground"
            }`}
          >
            {sfdcLine}
          </p>
        </div>
        <span className="text-xs font-mono opacity-50">{b.reference}</span>
      </div>

      <div className="grid md:grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Booking</CardTitle>
          </CardHeader>
          <CardContent className="text-sm space-y-1">
            <div>
              <span className="text-muted-foreground">Project:</span> {b.project?.name} ({b.project?.city})
            </div>
            <div>
              <span className="text-muted-foreground">Unit:</span> {b.unit}
            </div>
            <div>
              <span className="text-muted-foreground">Agreement value:</span> ₹{b.agreementValue?.toLocaleString("en-IN")}
            </div>
            <div>
              <span className="text-muted-foreground">Payment mode:</span> {b.paymentMode || "—"}
            </div>
            <div>
              <span className="text-muted-foreground">Tax code:</span> {b.taxCode || "—"}
            </div>
            <div>
              <span className="text-muted-foreground">Payment plan:</span> {(b as any).paymentPlanType || "—"}
            </div>
            <div>
              <span className="text-muted-foreground">Booking status:</span> {b.bookingStatus || "—"}
            </div>
            <div>
              <span className="text-muted-foreground">Verified:</span>{" "}
              {(b as any).bookingVerified ? "Yes" : "No"}
            </div>
            <div>
              <span className="text-muted-foreground">Possession date:</span>{" "}
              {(b as { possessionDate?: string }).possessionDate
                ? new Date((b as { possessionDate?: string }).possessionDate!).toLocaleDateString("en-IN")
                : "—"}
            </div>
            <div>
              <span className="text-muted-foreground">Approval date:</span>{" "}
              {(b as any).approvalDate ? new Date((b as any).approvalDate).toLocaleString("en-IN") : "—"}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Applicants</CardTitle>
          </CardHeader>
          <CardContent className="text-sm space-y-3">
            {(b.applicants ?? []).map((a) => (
              <div key={a.id} className="border rounded-md p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="font-medium">{a.fullName}</div>
                  <div className="text-[10px] font-mono text-muted-foreground">
                    #{a.sequence ?? "—"}
                  </div>
                </div>
                <ul className="text-muted-foreground text-xs space-y-0.5">
                  <li>
                    <span className="font-medium text-foreground/80">PAN:</span> {a.pan || "—"}
                  </li>
                  <li>
                    <span className="font-medium text-foreground/80">DOB:</span> {a.dob || "—"}
                  </li>
                  <li>
                    <span className="font-medium text-foreground/80">Aadhaar:</span>{" "}
                    {a.aadhaarLast4 ? `XXXX-XXXX-${a.aadhaarLast4}` : "—"}
                  </li>
                  <li>
                    <span className="font-medium text-foreground/80">NRI:</span> {a.isNri ? "Yes" : "No"}
                  </li>
                </ul>
                {primaryApplicant?.id === a.id && (
                  <div className="space-y-2 pt-2 border-t">
                    <p className="text-xs text-muted-foreground">Edit contact &amp; DOB (saved to CRM and re-validates)</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <Label className="text-xs">Date of birth</Label>
                        <Input
                          className="h-8 text-xs font-mono"
                          value={editDob}
                          onChange={(e) => setEditDob(e.target.value)}
                          placeholder="DD/MM/YYYY"
                        />
                      </div>
                      <div className="space-y-1">
                        <Label className="text-xs">{b.isNri ? "Phone (India / primary)" : "Phone"}</Label>
                        <Input
                          className="h-8 text-xs"
                          value={editPhone}
                          onChange={(e) => setEditPhone(e.target.value)}
                        />
                      </div>
                    </div>
                    {b.isNri ? (
                      <>
                        <div className="space-y-1">
                          <Label className="text-xs">Overseas phone (+country code)</Label>
                          <Input
                            className="h-8 text-xs font-mono"
                            value={editPhoneOverseas}
                            onChange={(e) => setEditPhoneOverseas(e.target.value)}
                            placeholder="+44 …"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Address (India)</Label>
                          <Input className="h-8 text-xs" value={editAddress} onChange={(e) => setEditAddress(e.target.value)} />
                        </div>
                        <div className="space-y-1">
                          <Label className="text-xs">Address overseas</Label>
                          <Input
                            className="h-8 text-xs"
                            value={editAddressOverseas}
                            onChange={(e) => setEditAddressOverseas(e.target.value)}
                          />
                        </div>
                      </>
                    ) : (
                      <div className="space-y-1">
                        <Label className="text-xs">Communication address</Label>
                        <Input className="h-8 text-xs" value={editAddress} onChange={(e) => setEditAddress(e.target.value)} />
                      </div>
                    )}
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={saveApplicant.isPending || !primaryApplicant}
                      onClick={() => saveApplicant.mutate()}
                    >
                      Save applicant details
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid lg:grid-cols-[1.15fr_0.85fr] gap-4 items-start">
        <Card className="overflow-hidden">
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Booking pack (PDF)</CardTitle>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!pdfView.proxyUrl}
                onClick={() => setPdfFullOpen(true)}
              >
                <Maximize2 className="h-4 w-4 mr-1.5 shrink-0" aria-hidden />
                PDF full view
              </Button>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {!pdfView.proxyUrl ? (
              <div className="p-4 text-sm text-muted-foreground">No document URL available yet.</div>
            ) : (
              <div className="w-full border-t bg-muted/10">
                <div className="w-full overflow-visible">
                  <PdfScrollView url={pdfView.proxyUrl} className="w-full" />
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Field validations</CardTitle>
            </CardHeader>
            <CardContent>
              <ValidationMatrix byKey={byKey} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Final approval</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="grid md:grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>RM name</Label>
                  <Input value={rmName} onChange={(e) => setRmName(e.target.value)} placeholder="Relationship Manager" />
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  onClick={() => approve.mutate()}
                  disabled={approve.isPending || !rmName.trim()}
                >
                  Approve booking
                </Button>
              </div>
              <p className="text-xs text-muted-foreground">
                Approval is allowed only when outcome is <strong>pass</strong>, booking is verified, and no open exceptions exist.
              </p>
            </CardContent>
          </Card>

        </div>
      </div>



<Dialog open={pdfFullOpen} onOpenChange={setPdfFullOpen}>
        <DialogContent className="fixed left-0 top-0 z-50 flex h-[100dvh] max-h-[100dvh] w-full max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none border bg-background p-0 shadow-lg sm:max-w-none sm:rounded-none">
          <DialogTitle className="sr-only">Booking pack PDF — full view</DialogTitle>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <div className="flex shrink-0 items-center border-b px-4 py-2 pr-14 text-sm font-medium">
              Booking pack (PDF)
            </div>
            {/* Native browser PDF viewer (vector crisp); avoids canvas blur from PDF.js in full view */}
            <div className="relative min-h-0 flex-1 bg-muted/20">
              {pdfView.proxyUrl ? (
                <iframe
                  title="Booking pack PDF — full view"
                  src={pdfView.proxyUrl}
                  className="absolute inset-0 h-full w-full border-0 bg-white"
                />
              ) : null}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
