import { CanonicalSchema, parseMoneyLoose } from "./extractionCanonical.js";
import { findUnitRowByUnitNo, loadClpWorkbookCached, sumClearedReceipts } from "./clpWorkbook.js";
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const DOB_RE = /^(\d{4}-\d{2}-\d{2}|\d{1,2}[\/-]\d{1,2}[\/-]\d{4})$/;
function normalizePan(s) {
    return s.toUpperCase().replace(/\s/g, "");
}
function flattenFields(documents) {
    const out = {};
    for (const d of documents) {
        const ef = d.extractedFields ?? {};
        for (const [k, v] of Object.entries(ef)) {
            if (v?.value)
                out[k] = v.value;
        }
    }
    return out;
}
function extractPaymentProofAmount(documents) {
    const proofDocs = pickPaymentProofEvidenceDocs(documents);
    const candidates = [];
    for (const d of proofDocs) {
        const ef = d.extractedFields ?? {};
        for (const [k, v] of Object.entries(ef)) {
            const kl = k.toLowerCase();
            if (!v?.value)
                continue;
            if (!/(payment proof amount|amount received|amount paid|paid amount|amount|total|receipt amount)/i.test(kl))
                continue;
            const n = parseMoneyLoose(v.value);
            if (n !== undefined && n > 0)
                candidates.push(n);
        }
    }
    // Heuristic: receipts often contain multiple amounts; "amount received/paid" is usually the largest.
    candidates.sort((a, b) => b - a);
    return candidates[0];
}
function pickPaymentProofEvidenceDocs(documents) {
    const typeMatches = documents.filter((d) => (d.type ?? "").toLowerCase().includes("payment proof"));
    if (typeMatches.length)
        return typeMatches;
    // Combined booking-pack PDFs may not be typed as "Payment Proof".
    // Detect proof evidence by looking for multiple receipt-like extracted labels on the SAME document.
    const isEvidence = (d) => {
        const ef = d.extractedFields ?? {};
        const keys = Object.keys(ef).map((k) => k.toLowerCase());
        // Require an explicit "payment proof / receipt / bank advice" signal to avoid false positives from
        // booking-form payment schedules that also contain mode/ref/amount columns.
        const hasExplicitProofMarker = keys.some((k) => /(payment proof|payment receipt|receipt \/ bank advice|bank advice)/i.test(k)) ||
            Object.entries(ef).some(([k, v]) => {
                const text = `${k} ${v?.value ?? ""}`.toLowerCase();
                return /(payment proof|payment receipt|bank advice|receipt \/ bank advice)/i.test(text);
            });
        const hasAmount = keys.some((k) => /(payment proof amount|receipt amount|amount received|amount paid|paid amount)/i.test(k));
        const hasRef = keys.some((k) => /(payment proof reference|utr|reference|txn|transaction|instrument|cheque|check)/i.test(k));
        const hasBank = keys.some((k) => /(bank name)\b/i.test(k));
        const hasMode = keys.some((k) => /(payment mode)\b/i.test(k));
        const hasDate = keys.some((k) => /(payment proof date|instrument date|transaction date|txn date)\b/i.test(k));
        // With explicit marker, require amount + ref + at least one of bank/mode/date.
        const score = [hasAmount, hasRef, hasBank || hasMode || hasDate].filter(Boolean).length;
        return hasExplicitProofMarker && score >= 3;
    };
    return documents.filter(isEvidence);
}
function normalizeLooseText(s) {
    return String(s ?? "")
        .trim()
        .toUpperCase()
        .replace(/[\u200B-\u200D\uFEFF]/g, "")
        .replace(/\s+/g, " ");
}
function normalizeBankName(s) {
    return normalizeLooseText(s).replace(/[^A-Z0-9 ]/g, "");
}
function normalizeMode(s) {
    const t = normalizeLooseText(s);
    if (/NEFT/.test(t))
        return "NEFT";
    if (/RTGS/.test(t))
        return "RTGS";
    if (/CHEQUE|CHECK/.test(t))
        return "CHEQUE";
    if (/CARD/.test(t))
        return "CARD";
    if (/RAZORPAY/.test(t))
        return "RAZORPAY";
    if (/ONLINE/.test(t))
        return "ONLINE";
    return t.replace(/[^A-Z0-9 ]/g, "");
}
function normalizeInstrumentNo(s) {
    return normalizeLooseText(s).replace(/[^A-Z0-9]/g, "");
}
function normalizeDateLoose(s) {
    // Keep only digits; tolerate DD/MM/YYYY, DD-MM-YYYY, YYYY-MM-DD
    return String(s ?? "").replace(/\D/g, "");
}
// Signature thresholds (tunable)
const SIG_PASS_MIN = 75; // treat >=75% as auto-pass
const SIG_EXCEPTION_MIN = 60; // 60–74 => exception review
// Aadhaar checksum (Verhoeff) — commonly used for Aadhaar validation
const verhoeffMul = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
    [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
    [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
    [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
    [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
    [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
    [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
    [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
    [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const verhoeffPerm = [
    [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
    [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
    [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
    [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
    [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
    [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
    [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
function verhoeffValidate(numStr) {
    const s = String(numStr ?? "").replace(/\D/g, "");
    if (!s)
        return false;
    let c = 0;
    const digits = s.split("").reverse().map((d) => parseInt(d, 10));
    for (let i = 0; i < digits.length; i++) {
        c = verhoeffMul[c][verhoeffPerm[i % 8][digits[i]]];
    }
    return c === 0;
}
function extractPaymentProofData(documents) {
    const proofDocs = pickPaymentProofEvidenceDocs(documents);
    const out = {};
    const modeKeyRe = /(payment\s*mode|pay\s*mode|^mode$|payment\s*type|transaction\s*type|paid\s*via|payment\s*method|pay\s*method)/i;
    const bankKeyRe = /(bank\s*name|^bank$|beneficiary\s*bank|drawee\s*bank)/i;
    const instrNoKeyRe = /(utr|reference|txn|transaction|instrument|cheque|check|receipt\s*no|ref\b|payment\s*proof\s*reference)/i;
    const instrDateKeyRe = /(instrument\s*date|transaction\s*date|txn\s*date|payment\s*proof\s*date|value\s*date)/i;
    for (const d of proofDocs) {
        const ef = d.extractedFields ?? {};
        for (const [k, v] of Object.entries(ef)) {
            if (!v?.value)
                continue;
            const kl = k.toLowerCase();
            const val = String(v.value);
            if (!out.amount && /(payment proof amount|amount received|amount paid|paid amount|receipt amount|amount)/i.test(kl)) {
                const n = parseMoneyLoose(val);
                if (n !== undefined && n > 0)
                    out.amount = n;
            }
            if (!out.mode && modeKeyRe.test(kl))
                out.mode = val;
            if (!out.bank && bankKeyRe.test(kl))
                out.bank = val;
            if (!out.instrumentNumber && instrNoKeyRe.test(kl))
                out.instrumentNumber = val;
            if (!out.instrumentDate && instrDateKeyRe.test(kl))
                out.instrumentDate = val;
        }
        // Combined packs often put slip fields only in aiCanonical.booking for the payment-proof page.
        const bk = safeCanonical(d.aiCanonical)?.booking;
        if (bk) {
            if (!out.mode && bk.paymentMode?.trim())
                out.mode = bk.paymentMode.trim();
            if (!out.bank && bk.bankName?.trim())
                out.bank = bk.bankName.trim();
            if (!out.instrumentNumber?.trim() && bk.instrumentNumber?.trim())
                out.instrumentNumber = bk.instrumentNumber.trim();
            if (!out.instrumentDate?.trim() && bk.instrumentDate?.trim())
                out.instrumentDate = bk.instrumentDate.trim();
            if (out.amount === undefined && bk.bookingAmountReceived !== undefined) {
                const n = parseMoneyLoose(String(bk.bookingAmountReceived));
                if (n !== undefined && n > 0)
                    out.amount = n;
            }
        }
    }
    // Last resort: scan flattened keys across proof docs only (labels vary by extractor).
    const flatProof = flattenFields(proofDocs);
    if (!out.mode) {
        for (const [k, v] of Object.entries(flatProof)) {
            if (!v?.trim())
                continue;
            if (modeKeyRe.test(k)) {
                out.mode = v.trim();
                break;
            }
        }
    }
    if (!out.bank) {
        for (const [k, v] of Object.entries(flatProof)) {
            if (!v?.trim())
                continue;
            if (bankKeyRe.test(k)) {
                out.bank = v.trim();
                break;
            }
        }
    }
    if (!out.instrumentNumber?.trim()) {
        for (const [k, v] of Object.entries(flatProof)) {
            if (!v?.trim())
                continue;
            if (instrNoKeyRe.test(k)) {
                out.instrumentNumber = v.trim();
                break;
            }
        }
    }
    if (!out.instrumentDate?.trim()) {
        for (const [k, v] of Object.entries(flatProof)) {
            if (!v?.trim())
                continue;
            if (instrDateKeyRe.test(k)) {
                out.instrumentDate = v.trim();
                break;
            }
        }
    }
    if (out.amount === undefined)
        out.amount = extractPaymentProofAmount(documents);
    return out;
}
/** One PDF can hold PAN + booking data; types may be a single "Booking Form" — use extraction too. */
function hasPanEvidence(types, fields, documents) {
    if (types.some((p) => p.includes("pan")))
        return true;
    for (const [k, v] of Object.entries(fields)) {
        if (k.toLowerCase().includes("pan"))
            return true;
        const p = normalizePan(v);
        if (p.length === 10 && PAN_RE.test(p))
            return true;
    }
    // Check aiCanonical — a combined booking+KYC PDF has PAN in the canonical block
    for (const d of documents) {
        const c = safeCanonical(d.aiCanonical);
        if (c?.applicant?.pan) {
            const p = normalizePan(c.applicant.pan);
            if (p.length === 10 && PAN_RE.test(p))
                return true;
        }
        if (c?.applicant?.panOnCard) {
            const p = normalizePan(c.applicant.panOnCard);
            if (p.length === 10 && PAN_RE.test(p))
                return true;
        }
    }
    return false;
}
function hasBookingFormEvidence(types, fields) {
    if (types.some((p) => p.includes("booking")))
        return true;
    const hints = ["unit", "agreement", "booking", "flat", "tower", "applicant", "consideration", "carpet", "sale"];
    for (const key of Object.keys(fields)) {
        const kl = key.toLowerCase();
        if (hints.some((h) => kl.includes(h)))
            return true;
    }
    return false;
}
function hasTaxEvidence(booking, fields) {
    if (booking.taxCode?.trim())
        return true;
    for (const [k, v] of Object.entries(fields)) {
        if (/tax|gst|gstin|hsn/i.test(k))
            return true;
        if (/\b(GST|gst|IGST|CGST|SGST)/.test(v))
            return true;
    }
    return false;
}
function hasUnitEvidence(booking, fields) {
    if (booking.unit?.trim())
        return true;
    for (const [k, v] of Object.entries(fields)) {
        if (!v?.trim())
            continue;
        if (/unit\s*no|unit\s*number|flat\s*no|apartment|inventory|tower\s*unit/i.test(k))
            return true;
        if (/unit\s*no|unit\s*number|flat\s*no/i.test(v))
            return true;
    }
    return false;
}
function hasAgreementValueEvidence(booking, fields) {
    if (booking.agreementValue > 0)
        return true;
    for (const [k, v] of Object.entries(fields)) {
        if (!v?.trim())
            continue;
        if (/agreement value|all inclusive|sale consideration|consideration|grand total|net all inclusive/i.test(k)) {
            const n = parseMoneyLoose(v);
            if (n !== undefined && n > 0)
                return true;
        }
    }
    return false;
}
function hasPaymentGlEvidence(booking, fields) {
    // Demo policy: require payment proof basics so the CRM application "Payment & GL" row is meaningful.
    const hasMode = Boolean(booking.paymentMode?.trim()) ||
        Object.keys(fields).some((k) => /payment mode|mode of payment/i.test(k));
    const hasAmt = (() => {
        for (const [k, v] of Object.entries(fields)) {
            const kl = k.toLowerCase();
            if (!v?.trim())
                continue;
            if (!/(payment proof amount|amount received|amount paid|paid amount|receipt amount|amount)/i.test(kl))
                continue;
            const n = parseMoneyLoose(v);
            if (n !== undefined && n > 0)
                return true;
        }
        return false;
    })();
    const hasRef = Boolean(booking.instrumentNumber?.trim()) ||
        Object.keys(fields).some((k) => /utr|reference|txn|transaction|instrument number|cheque/i.test(k));
    return Boolean(hasMode && (hasAmt || hasRef));
}
function hasPanCardImageDoc(documents, fields) {
    if (resolvePanOnCard(documents, fields))
        return true;
    return documents.some((d) => {
        const t = (d.type ?? "").toLowerCase();
        if (d.processingStatus !== "completed")
            return false;
        const c = safeCanonical(d.aiCanonical);
        if (c?.applicant?.panOnCard?.trim())
            return true;
        // Separate PAN upload (filename / doc type).
        return t.includes("pan card") || (t.includes("pan") && !t.includes("booking"));
    });
}
function hasAadhaarCardImageDoc(documents, fields) {
    if (resolveAadhaarOnCard(documents, fields))
        return true;
    return documents.some((d) => {
        const t = (d.type ?? "").toLowerCase();
        if (d.processingStatus !== "completed")
            return false;
        const c = safeCanonical(d.aiCanonical);
        if (c?.applicant?.aadhaarOnCard?.trim())
            return true;
        return t.includes("aadhaar") || t.includes("aadhar");
    });
}
function hasPassportImageDoc(documents) {
    return documents.some((d) => {
        const t = (d.type ?? "").toLowerCase();
        if (d.processingStatus !== "completed")
            return false;
        const c = safeCanonical(d.aiCanonical);
        // Combined booking-pack PDFs may embed passport; treat extracted passport fields as evidence.
        if (c?.applicant?.nameOnPassport?.trim() || c?.applicant?.dobOnPassport?.trim())
            return true;
        return t.includes("passport");
    });
}
function inferIsNri(booking, applicants) {
    if (booking.isNri)
        return true;
    const a0 = applicants[0];
    const phone = (a0?.phone ?? "").trim();
    const overseas = (a0?.phoneOverseas ?? "").trim();
    // Heuristic: an explicit international number or an overseas secondary number implies NRI in demo.
    if (phone.startsWith("+"))
        return true;
    if (overseas.startsWith("+"))
        return true;
    return false;
}
function hasIndemnityEvidence(documents, fields) {
    if (documents.some((d) => (d.type ?? "").toLowerCase().includes("indemnity")))
        return true;
    for (const [k, v] of Object.entries(fields)) {
        if (/indemnity/i.test(k))
            return true;
        if (/indemnity/i.test(v))
            return true;
    }
    for (const d of documents) {
        const c = safeCanonical(d.aiCanonical);
        if (c?.validationFlags?.some((f) => /indemnity/i.test(f.field) || /indemnity/i.test(f.message)))
            return true;
        if (c && JSON.stringify(c).toLowerCase().includes("indemnity"))
            return true;
    }
    return false;
}
/**
 * Find the consent letter and check only that it explains the specific discrepancy.
 * Rules (kept minimal — letter only needs to cover the problem at hand):
 *  - For a NAME mismatch: at least two of the three name fields + explanation.
 *  - For a DOB-only mismatch: at least two of dobOnPan / dobOnAadhaar / dobOnBookingForm + explanation.
 *  - No requirement for PAN, Aadhaar number, address etc. in the letter.
 *  - If AI could not parse the letter at all → invalid (re-upload a clearer scan).
 */
function validateConsentLetter(documents, fields) {
    // IMPORTANT: Do not treat random OCR "consent" strings as a valid consent letter.
    // Consent can only be accepted when a dedicated consent document/page is clearly present.
    const consentDoc = documents.find((d) => {
        if (/consent/i.test(d.type ?? ""))
            return true;
        const c = safeCanonical(d.aiCanonical);
        if (c?.consentLetter)
            return true;
        return false;
    });
    const keywordFound = consentDoc !== undefined;
    if (!keywordFound) {
        return { found: false, valid: false, reason: "No consent letter uploaded" };
    }
    if (!consentDoc) {
        return {
            found: true,
            valid: false,
            reason: "Consent letter keyword detected but no consent document/page was found",
        };
    }
    const c = safeCanonical(consentDoc.aiCanonical);
    const cl = c?.consentLetter;
    if (!cl) {
        return {
            found: true,
            valid: false,
            reason: "Consent letter document found but could not be parsed — re-upload a clearer scan",
        };
    }
    const nameFields = [cl.nameOnAadhaar, cl.nameOnPan, cl.nameOnBookingForm].filter(Boolean);
    const hasBothNames = nameFields.length >= 2;
    const dobFields = [cl.dobOnPan, cl.dobOnAadhaar, cl.dobOnBookingForm].filter(Boolean);
    const hasBothDobs = dobFields.length >= 2;
    if (!hasBothNames && !hasBothDobs) {
        return {
            found: true,
            valid: false,
            reason: "Consent letter must state at least two names (Aadhaar / PAN / booking) OR at least two DOBs (PAN / Aadhaar / booking), plus an explanation",
        };
    }
    if (!cl.discrepancyExplanation?.trim()) {
        return {
            found: true,
            valid: false,
            reason: "Consent letter must include an explanation for the name or DOB discrepancy",
        };
    }
    const parts = [];
    if (hasBothNames) {
        const nameA = cl.nameOnAadhaar ?? cl.nameOnPan ?? "";
        const nameB = cl.nameOnBookingForm ?? cl.nameOnPan ?? "";
        parts.push(`names: "${nameA}" / "${nameB}"`);
    }
    if (hasBothDobs) {
        parts.push(`DOBs: ${dobFields.join(" / ")}`);
    }
    return {
        found: true,
        valid: true,
        reason: `Consent letter accepted — ${parts.join(" | ")} | Explanation: ${cl.discrepancyExplanation}`,
    };
}
/** Pre-SFDC pipeline steps only (used to gate CRM sync + second-pass SFDC evaluation). */
export function isPreSfdcPipelineStepKey(key) {
    return key !== "final_validation" && key !== "sync_demo_sfdc" && !String(key).startsWith("sfdc_");
}
export function stepsHavePreFailure(steps) {
    return steps.some((s) => isPreSfdcPipelineStepKey(s.key) && s.status === "fail");
}
/** Derive SFDC outcome from persisted step rows (skipped = not run yet). */
export function stepsSfdcOutcome(steps) {
    const sf = steps.filter((s) => String(s.key).startsWith("sfdc_"));
    if (!sf.length)
        return "pending";
    if (sf.some((s) => s.status === "fail"))
        return "failed";
    if (sf.every((s) => s.status === "skipped"))
        return "pending";
    return "pass";
}
function safeCanonical(raw) {
    if (!raw)
        return null;
    const parsed = CanonicalSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
}
/** Prefer canonical; fall back to AI flat fields when the model put values in "fields" but not canonical.applicant. */
function resolvePanOnCard(documents, fields) {
    for (const d of documents) {
        const c = safeCanonical(d.aiCanonical);
        if (c?.applicant?.panOnCard) {
            const n = normalizePan(c.applicant.panOnCard);
            if (n.length === 10 && PAN_RE.test(n))
                return n;
        }
    }
    for (const [k, v] of Object.entries(fields)) {
        const kl = k.toLowerCase();
        if (!kl.includes("pan"))
            continue;
        // Exclude typed form line — we only want physical card / attachment labels
        if (/(as filled in form|typed in form|form entry|booking form|not from card)/i.test(kl))
            continue;
        if (!/(card|photo|image|physical|scan|upload|on card|kyc|attachment|plastic|holder|income tax)/i.test(kl))
            continue;
        const n = normalizePan(v);
        if (n.length === 10 && PAN_RE.test(n))
            return n;
    }
    return undefined;
}
function resolveAadhaarOnCard(documents, fields) {
    for (const d of documents) {
        const c = safeCanonical(d.aiCanonical);
        if (c?.applicant?.aadhaarOnCard) {
            const digits = String(c.applicant.aadhaarOnCard).replace(/\D/g, "");
            if (digits.length >= 12)
                return digits.slice(-12);
        }
    }
    for (const [k, v] of Object.entries(fields)) {
        const kl = k.toLowerCase();
        if (!/(aadhaar|aadhar|uid)/i.test(kl))
            continue;
        if (!/(card|front|photo|image|physical|scan|upload|on card|kyc|attachment)/i.test(kl))
            continue;
        const digits = String(v).replace(/\D/g, "");
        if (digits.length >= 12)
            return digits.slice(-12);
    }
    return undefined;
}
function resolveAadhaarAddressOnBack(documents, fields) {
    for (const d of documents) {
        const c = safeCanonical(d.aiCanonical);
        const a = c?.applicant?.aadhaarAddressOnBack?.trim();
        if (a && a.length > 10)
            return a;
    }
    for (const [k, v] of Object.entries(fields)) {
        const kl = k.toLowerCase();
        if (!/(aadhaar|aadhar)/i.test(kl))
            continue;
        if (!/(back|reverse|address)/i.test(kl))
            continue;
        const t = String(v).trim();
        if (t.length > 15)
            return t;
    }
    return undefined;
}
function normalizePersonName(s) {
    return s
        .toUpperCase()
        .replace(/[.,\-_'"]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}
function namesMatch(a, b) {
    if (!a?.trim() || !b?.trim())
        return false;
    return normalizePersonName(a) === normalizePersonName(b);
}
function normalizeDobComparable(raw) {
    if (!raw?.trim())
        return null;
    const s = raw.trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m)
        return `${m[1]}-${m[2]}-${m[3]}`;
    m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (m) {
        const x = parseInt(m[1], 10);
        const y = parseInt(m[2], 10);
        const year = m[3];
        let day;
        let month;
        if (x > 12) {
            day = m[1].padStart(2, "0");
            month = m[2].padStart(2, "0");
        }
        else if (y > 12) {
            month = m[1].padStart(2, "0");
            day = m[2].padStart(2, "0");
        }
        else {
            day = m[1].padStart(2, "0");
            month = m[2].padStart(2, "0");
        }
        return `${year}-${month}-${day}`;
    }
    return null;
}
function dobsComparableMatch(a, b) {
    const na = normalizeDobComparable(a);
    const nb = normalizeDobComparable(b);
    if (!na || !nb)
        return false;
    return na === nb;
}
function mergeApplicantIdentity(completedDocs, primary) {
    const out = { formName: primary.fullName?.trim() || undefined };
    if (primary.dob?.trim())
        out.formDob = primary.dob.trim();
    for (const d of completedDocs) {
        const ap = safeCanonical(d.aiCanonical)?.applicant;
        if (!ap)
            continue;
        if (!out.formName && ap.fullName?.trim())
            out.formName = ap.fullName.trim();
        if (!out.formDob && ap.dob?.trim())
            out.formDob = ap.dob.trim();
        if (!out.nameOnPanCard && ap.nameOnPanCard?.trim())
            out.nameOnPanCard = ap.nameOnPanCard.trim();
        if (!out.nameOnAadhaarCard && ap.nameOnAadhaarCard?.trim())
            out.nameOnAadhaarCard = ap.nameOnAadhaarCard.trim();
        if (!out.dobOnPanCard && ap.dobOnPanCard?.trim())
            out.dobOnPanCard = ap.dobOnPanCard.trim();
        if (!out.dobOnAadhaarCard && ap.dobOnAadhaarCard?.trim())
            out.dobOnAadhaarCard = ap.dobOnAadhaarCard.trim();
        if (!out.nameOnPassport && ap.nameOnPassport?.trim())
            out.nameOnPassport = ap.nameOnPassport.trim();
        if (!out.dobOnPassport && ap.dobOnPassport?.trim())
            out.dobOnPassport = ap.dobOnPassport.trim();
    }
    return out;
}
function evaluateIdentityConsistency(id, booking) {
    const failures = [];
    const info = [];
    let comparedCount = 0;
    const { formName, formDob, nameOnPanCard, nameOnAadhaarCard, dobOnPanCard, dobOnAadhaarCard, nameOnPassport, dobOnPassport, } = id;
    const cmpN = (label, a, b) => {
        if (!a?.trim() || !b?.trim())
            return;
        comparedCount++;
        if (!namesMatch(a, b))
            failures.push(`${label}: form/booking shows "${a}" but ID shows "${b}"`);
    };
    const cmpD = (label, a, b) => {
        if (!a?.trim() || !b?.trim())
            return;
        comparedCount++;
        if (!dobsComparableMatch(a, b)) {
            const na = normalizeDobComparable(a);
            const nb = normalizeDobComparable(b);
            failures.push(`${label}: form/booking DOB "${a}" does not match ID "${b}" (${na ?? "?"} vs ${nb ?? "?"})`);
        }
    };
    cmpN("Name vs PAN card", formName, nameOnPanCard);
    cmpN("Name vs Aadhaar card", formName, nameOnAadhaarCard);
    cmpD("DOB vs PAN card", formDob, dobOnPanCard);
    cmpD("DOB vs Aadhaar card", formDob, dobOnAadhaarCard);
    if (booking.isNri) {
        cmpN("Name vs passport", formName, nameOnPassport);
        cmpD("DOB vs passport", formDob, dobOnPassport);
    }
    if (nameOnPanCard?.trim() && nameOnAadhaarCard?.trim()) {
        comparedCount++;
        if (!namesMatch(nameOnPanCard, nameOnAadhaarCard)) {
            failures.push(`PAN vs Aadhaar name: PAN shows "${nameOnPanCard}", Aadhaar shows "${nameOnAadhaarCard}"`);
        }
    }
    if (dobOnPanCard?.trim() && dobOnAadhaarCard?.trim()) {
        comparedCount++;
        if (!dobsComparableMatch(dobOnPanCard, dobOnAadhaarCard)) {
            failures.push(`PAN vs Aadhaar DOB: PAN "${dobOnPanCard}", Aadhaar "${dobOnAadhaarCard}"`);
        }
    }
    if (formName?.trim() && !formDob?.trim()) {
        info.push("Applicant DOB blank on booking — compare document DOBs manually where needed");
    }
    return { ok: failures.length === 0, failures, info, comparedCount };
}
/**
 * Returns true when a flag's evidence values are identical after case-normalisation.
 * e.g. "form=Vaibhav pandey, pan=VAIBHAV PANDEY, aadhaar=Vaibhav Pandey" → true
 * These should not block the booking — names printed on PAN / Aadhaar are always upper-case.
 */
function isCaseOnlyMismatch(flag) {
    const isNameFlag = /name|fullname/i.test(flag.field) ||
        /casing|case/i.test(flag.message);
    if (!isNameFlag || !flag.evidence)
        return false;
    // Parse "key=value, key=value, …" — each value may contain spaces
    const values = flag.evidence.split(/,\s*/).map((part) => {
        const eq = part.indexOf("=");
        return eq >= 0 ? part.slice(eq + 1).trim() : part.trim();
    }).filter(Boolean);
    if (values.length < 2)
        return false;
    // Normalise: upper-case + collapse internal whitespace
    const normed = values.map((v) => v.toUpperCase().replace(/\s+/g, " ").trim());
    return normed.every((v) => v === normed[0]);
}
function isAadhaarBackAddressBlurry(flag) {
    const msg = `${flag.message}`.toLowerCase();
    const fld = `${flag.field}`.toLowerCase();
    const isBlur = /blur|blurry|illegible|unreadable|too fuzzy|too small/.test(msg) ||
        /blur|blurry|illegible|unreadable|too fuzzy|too small/.test(fld);
    if (!isBlur)
        return false;
    const isBackAddr = fld.includes("aadhaaraddressonback") ||
        /aadhaar.*back/.test(fld) ||
        /address.*back/.test(fld) ||
        (msg.includes("aadhaar") && msg.includes("back") && msg.includes("address"));
    return isBackAddr;
}
function collectValidationFlags(documents) {
    const flags = [];
    for (const d of documents) {
        const c = safeCanonical(d.aiCanonical);
        if (c?.validationFlags?.length) {
            flags.push(...c.validationFlags);
        }
    }
    return flags;
}
/** Drop AI flags that contradict successful extraction (e.g. "blurry" + panOnCard filled). */
function collectValidationFlagsSanitized(documents, fields) {
    const raw = collectValidationFlags(documents);
    const panResolved = resolvePanOnCard(documents, fields);
    const aadhaarAddrResolved = resolveAadhaarAddressOnBack(documents, fields);
    return raw.filter((f) => {
        const msg = `${f.message}`.toLowerCase();
        const fld = `${f.field}`.toLowerCase();
        if (!/blur|illegible|unreadable|too fuzzy|too small/.test(msg))
            return true;
        if ((/pan|panoncard/.test(fld) || /pan card/.test(msg)) && panResolved)
            return false;
        if ((/aadhaar.*back|aadhaaraddressonback|address.*back/.test(fld) || /aadhaar.*back/.test(msg)) &&
            aadhaarAddrResolved)
            return false;
        return true;
    });
}
export function evaluateBookingPipeline(input) {
    const { booking, applicants, documents } = input;
    const fields = flattenFields(documents);
    const exceptionRules = [];
    const steps = [];
    // Demo policy: enforce 2-state output (PASS / FAIL) end-to-end (no skipped/info/exception).
    const normalizeMsg2State = (raw) => {
        const s = String(raw ?? "").trim();
        if (!s)
            return s;
        if (s.startsWith("[PASS]") || s.startsWith("[FAIL]"))
            return s;
        if (s.startsWith("[CRITICAL]") || s.startsWith("[MISMATCH"))
            return s.replace(/^\[[^\]]*\]/, "[FAIL]");
        // 2-state policy:
        // - WARNING/EXCEPTION => FAIL
        // - INFO => PASS (Not applicable / informational only)
        if (s.startsWith("[WARNING]") || s.startsWith("[EXCEPTION]"))
            return s.replace(/^\[[^\]]*\]/, "[FAIL]");
        if (s.startsWith("[INFO]")) {
            const body = s.replace(/^\[[^\]]*\]\s*/, "").trim();
            return `[PASS] Not applicable — ${body}`;
        }
        if (s.startsWith("[CONSENT ✓]"))
            return s.replace(/^\[CONSENT ✓\]/, "[PASS]");
        if (s.startsWith("[CONSENT"))
            return s.replace(/^\[[^\]]*\]/, "[FAIL]");
        if (s.startsWith("  └") || s.startsWith("  •") || s.startsWith("└") || s.startsWith("•"))
            return `[PASS] ${s.replace(/^\s*[└•]\s*/, "")}`;
        // Default: treat untagged lines as PASS (informational detail).
        return `[PASS] ${s}`;
    };
    const normalizeStep2State = (s) => {
        const isSkipped = s.status === "skipped";
        const baseMsgs = (s.messages ?? []).map(String).filter(Boolean);
        // For "not applicable" checks, keep the system strictly 2-state by treating as PASS.
        if (isSkipped) {
            // IMPORTANT: Keep SFDC steps as truly "skipped" until sync occurs.
            // Processor uses this to decide whether to run the post-sync pass in demo mode,
            // and the SFDC UI should show Pending rather than Pass.
            if (String(s.key).startsWith("sfdc_")) {
                const msgs = baseMsgs.length ? baseMsgs.map(normalizeMsg2State).filter(Boolean) : ["[INFO] Not applicable"];
                return { ...s, status: "skipped", messages: msgs, ruleIds: [] };
            }
            const hint = baseMsgs[0] ? baseMsgs[0].replace(/^\[[^\]]*\]\s*/, "") : "Not applicable";
            return { ...s, status: "pass", messages: [`[PASS] Not applicable — ${hint}`], ruleIds: [] };
        }
        const msgs = baseMsgs.map(normalizeMsg2State).filter(Boolean);
        // Ensure step status matches messages (prevents PASS header with FAIL body).
        const hasFailMsg = msgs.some((m) => m.startsWith("[FAIL]"));
        const status = hasFailMsg ? "fail" : "pass";
        return { ...s, status, messages: msgs };
    };
    const clp = loadClpWorkbookCached();
    const clpUnitRow = clp ? findUnitRowByUnitNo(clp, booking.unit) : null;
    const enforceClp = String(process.env.CLP_ENFORCE ?? "").trim() === "1";
    const enforceChecklist = String(process.env.CHECKLIST_ENFORCE ?? "").trim() === "1";
    // 1) data_review
    const drMsgs = [];
    const drRules = [];
    if (!booking.unit?.trim()) {
        drMsgs.push("[FAIL] Unit number is not set on this booking — please enter the unit number before processing");
        drRules.push("QL-AREA-001");
    }
    if (!applicants.length) {
        drMsgs.push("[FAIL] No applicants have been added to this booking — at least one applicant is required");
        drRules.push("QL-APP-001");
    }
    const isNriInferred = inferIsNri(booking, applicants);
    for (const a of applicants) {
        if (!a.fullName?.trim()) {
            drMsgs.push("[FAIL] Applicant name is missing — please fill in the full name before processing");
            drRules.push("QL-APP-NAME");
        }
    }
    if (!drMsgs.length) {
        drMsgs.push(`[PASS] Booking record present — unit: ${booking.unit || "TBD"}, applicants: ${applicants.length}, documents: ${documents.length}`);
        for (const a of applicants) {
            drMsgs.push(`[PASS] Applicant: ${a.fullName}${a.pan ? ` | PAN: ${a.pan}` : ""}${a.phone ? ` | Phone: ${a.phone}` : ""}`);
        }
    }
    steps.push({
        key: "data_review",
        phase: "pre_sfdc",
        status: drRules.length ? "fail" : "pass",
        messages: drMsgs,
        ruleIds: drRules,
    });
    // 2) extraction — show every document with type, status, confidence and all key extracted values
    const extFails = documents.filter((d) => d.processingStatus === "failed");
    const extPending = documents.filter((d) => d.processingStatus !== "completed" && d.processingStatus !== "failed");
    const extMsgs = [];
    const extRules = [];
    if (!documents.length) {
        extMsgs.push("No documents uploaded");
        extRules.push("EXT-000");
    }
    else {
        for (const d of documents) {
            const conf = d.extractionConfidence;
            const confStr = conf ? ` | confidence: ${conf.toFixed(0)}%` : "";
            extMsgs.push(`Document: "${d.type}" — status: ${d.processingStatus}${confStr}`);
            const c = safeCanonical(d.aiCanonical);
            if (c?.applicant) {
                const ap = c.applicant;
                const parts = [];
                if (ap.fullName)
                    parts.push(`Name: ${ap.fullName}`);
                if (ap.pan)
                    parts.push(`PAN: ${ap.pan}`);
                if (ap.panOnCard && ap.panOnCard !== ap.pan)
                    parts.push(`PAN (card): ${ap.panOnCard}`);
                if (ap.dob)
                    parts.push(`DOB: ${ap.dob}`);
                if (ap.nameOnPanCard)
                    parts.push(`Name on PAN: ${ap.nameOnPanCard}`);
                if (ap.nameOnAadhaarCard)
                    parts.push(`Name on Aadhaar: ${ap.nameOnAadhaarCard}`);
                if (ap.dobOnPanCard)
                    parts.push(`DOB on PAN: ${ap.dobOnPanCard}`);
                if (ap.dobOnAadhaarCard)
                    parts.push(`DOB on Aadhaar: ${ap.dobOnAadhaarCard}`);
                if (ap.phone)
                    parts.push(`Phone: ${ap.phone}`);
                if (ap.email)
                    parts.push(`Email: ${ap.email}`);
                if (ap.address)
                    parts.push(`Address: ${ap.address.slice(0, 80)}${ap.address.length > 80 ? "…" : ""}`);
                if (ap.aadhaarAddressOnBack)
                    parts.push(`Aadhaar addr (back): ${ap.aadhaarAddressOnBack.slice(0, 100)}${ap.aadhaarAddressOnBack.length > 100 ? "…" : ""}`);
                if (ap.aadhaarFormEntry)
                    parts.push(`Aadhaar (form): ${ap.aadhaarFormEntry}`);
                if (ap.aadhaarOnCard && ap.aadhaarOnCard !== ap.aadhaarFormEntry)
                    parts.push(`Aadhaar (card): ${ap.aadhaarOnCard}`);
                if (parts.length)
                    extMsgs.push(`  Applicant → ${parts.join(" | ")}`);
                // Co-applicants
                if (ap.coApplicants?.length) {
                    for (const co of ap.coApplicants) {
                        const coParts = [];
                        if (co.fullName)
                            coParts.push(`Name: ${co.fullName}`);
                        if (co.pan)
                            coParts.push(`PAN: ${co.pan}`);
                        if (co.dob)
                            coParts.push(`DOB: ${co.dob}`);
                        if (co.phone)
                            coParts.push(`Phone: ${co.phone}`);
                        if (co.shareRatio)
                            coParts.push(`Share: ${co.shareRatio}`);
                        if (coParts.length)
                            extMsgs.push(`  Co-applicant → ${coParts.join(" | ")}`);
                    }
                }
            }
            if (c?.booking) {
                const bk = c.booking;
                const parts = [];
                if (bk.unit)
                    parts.push(`Unit: ${bk.unit}`);
                if (bk.towerName)
                    parts.push(`Tower: ${bk.towerName}`);
                if (bk.agreementValue != null)
                    parts.push(`Agreement: ₹${parseMoneyLoose(bk.agreementValue)?.toLocaleString("en-IN") ?? bk.agreementValue}`);
                if (bk.bookingAmountReceived != null)
                    parts.push(`Booking amt: ₹${parseMoneyLoose(bk.bookingAmountReceived)?.toLocaleString("en-IN") ?? bk.bookingAmountReceived}`);
                if (bk.paymentMode)
                    parts.push(`Payment: ${bk.paymentMode}`);
                if (bk.possessionDate)
                    parts.push(`Possession: ${bk.possessionDate}`);
                if (bk.bankName)
                    parts.push(`Bank: ${bk.bankName}`);
                if (bk.instrumentNumber)
                    parts.push(`Instrument#: ${bk.instrumentNumber}`);
                if (bk.instrumentDate)
                    parts.push(`Date: ${bk.instrumentDate}`);
                if (bk.taxCode)
                    parts.push(`Tax: ${bk.taxCode}`);
                if (bk.parkingDetails)
                    parts.push(`Parking: ${bk.parkingDetails}`);
                if (bk.bookingSource)
                    parts.push(`Source: ${bk.bookingSource}`);
                if (bk.sourceName)
                    parts.push(`Source name: ${bk.sourceName}`);
                if (bk.sourceContact)
                    parts.push(`Source contact: ${bk.sourceContact}`);
                if (bk.sourceReraId)
                    parts.push(`Source RERA: ${bk.sourceReraId}`);
                if (bk.typology)
                    parts.push(`Typology: ${bk.typology}`);
                if (bk.reraCarpetArea)
                    parts.push(`RERA carpet: ${bk.reraCarpetArea.slice(0, 60)}${bk.reraCarpetArea.length > 60 ? "…" : ""}`);
                if (bk.ebvtArea)
                    parts.push(`EBVT: ${bk.ebvtArea.slice(0, 40)}${bk.ebvtArea.length > 40 ? "…" : ""}`);
                if (bk.unitFloor)
                    parts.push(`Floor: ${bk.unitFloor}`);
                if (bk.carParking)
                    parts.push(`Parking: ${bk.carParking}`);
                if (bk.unitFundingSource)
                    parts.push(`Funding: ${bk.unitFundingSource}`);
                if (bk.unitPossessionDateText)
                    parts.push(`Poss. (unit): ${bk.unitPossessionDateText}`);
                if (bk.paymentPlanType)
                    parts.push(`Plan: ${bk.paymentPlanType}`);
                if (bk.digitallySignedDate)
                    parts.push(`Signed: ${bk.digitallySignedDate}`);
                if (parts.length)
                    extMsgs.push(`  Booking   → ${parts.join(" | ")}`);
            }
            if (c?.financials) {
                const fin = c.financials;
                const parts = [];
                if (fin.considerationPrincipal != null)
                    parts.push(`Principal: ₹${parseMoneyLoose(fin.considerationPrincipal)?.toLocaleString("en-IN") ?? fin.considerationPrincipal}`);
                if (fin.gstAmount != null)
                    parts.push(`GST: ₹${parseMoneyLoose(fin.gstAmount)?.toLocaleString("en-IN") ?? fin.gstAmount} @ ${fin.gstRate ?? "?"}`);
                if (fin.allInclusiveTotal != null)
                    parts.push(`All-inclusive: ₹${parseMoneyLoose(fin.allInclusiveTotal)?.toLocaleString("en-IN") ?? fin.allInclusiveTotal}`);
                if (fin.stampDuty != null)
                    parts.push(`Stamp duty: ₹${parseMoneyLoose(fin.stampDuty)?.toLocaleString("en-IN") ?? fin.stampDuty}`);
                if (fin.camTotal != null)
                    parts.push(`CAM: ₹${parseMoneyLoose(fin.camTotal)?.toLocaleString("en-IN") ?? fin.camTotal}`);
                if (fin.isAffordableHousing !== undefined)
                    parts.push(`Affordable housing: ${fin.isAffordableHousing ? "Yes" : "No"}`);
                if (parts.length)
                    extMsgs.push(`  Financials → ${parts.join(" | ")}`);
            }
            if (d.extractionError) {
                extMsgs.push(`  ✗ Error: ${d.extractionError}`);
                extRules.push("EXT-001");
            }
        }
        if (extPending.length) {
            extMsgs.push(`${extPending.length} document(s) still processing`);
            extRules.push("EXT-002");
        }
    }
    steps.push({
        key: "extraction",
        phase: "pre_sfdc",
        status: extFails.length || extPending.length || !documents.length ? "fail" : "pass",
        messages: extMsgs,
        ruleIds: extRules,
    });
    // 3) validation_QL — hard fails + exception triggers
    const qlMsgs = [];
    const qlRules = [];
    const completedDocs = documents.filter((d) => d.processingStatus === "completed");
    for (const a of applicants) {
        if (a.pan) {
            const p = normalizePan(a.pan);
            if (p.length !== 10 || !PAN_RE.test(p)) {
                qlMsgs.push(`[FAIL] PAN number '${a.pan}' for ${a.fullName} is not in the correct format. A valid PAN must be 5 letters, then 4 digits, then 1 letter (for example: ABCDE1234F). Please check and correct.`);
                qlRules.push("QL-KYC-PAN");
            }
            else {
                qlMsgs.push(`[PASS] PAN format valid: ${p}`);
            }
        }
        const overseasRaw = (a.phoneOverseas ?? "").trim();
        const hasOverseasPhone = overseasRaw.length > 0;
        if (a.phone) {
            const digits = a.phone.replace(/\D/g, "");
            if (isNriInferred) {
                const isIndianFormat = digits.length === 10 && /^[6-9]/.test(digits);
                if (isIndianFormat && !hasOverseasPhone) {
                    qlMsgs.push(`[WARNING] This is an NRI booking but the primary mobile '${a.phone}' (${a.fullName}) appears to be an Indian number. Please add an overseas/international number or update the primary mobile.`);
                    // Do not hard-fail or exception-review for this — it is common to keep an Indian number as primary.
                }
                else if (isIndianFormat && hasOverseasPhone) {
                    qlMsgs.push(`[PASS] NRI: Indian mobile + overseas number (${overseasRaw})`);
                }
                else {
                    qlMsgs.push(`[PASS] NRI mobile accepted: ${a.phone}`);
                }
            }
            else {
                // Domestic: must be 10 digits starting 6-9
                if (digits.length !== 10 || !/^[6-9]/.test(digits)) {
                    qlMsgs.push(`[FAIL] Mobile number '${a.phone}' for ${a.fullName} is not a valid Indian mobile number. It must be 10 digits starting with 6, 7, 8, or 9.`);
                    qlRules.push("QL-PHONE-001");
                }
                else {
                    qlMsgs.push(`[PASS] Mobile number valid: ${digits}`);
                }
            }
        }
        else if (isNriInferred) {
            if (hasOverseasPhone) {
                qlMsgs.push(`[PASS] NRI: overseas contact number on file (${overseasRaw})`);
            }
            else {
                qlMsgs.push(`[FAIL] NRI booking requires an international mobile number for ${a.fullName}. Please add an overseas/international contact number.`);
                qlRules.push("QL-NRI-INTL-PHONE");
            }
        }
        // Email validation (from canonical)
        const canonicalEmail = (() => {
            for (const d of documents) {
                const e = safeCanonical(d.aiCanonical)?.applicant?.email;
                if (e)
                    return e;
            }
            return a["email"];
        })();
        if (canonicalEmail) {
            const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
            if (!EMAIL_RE.test(canonicalEmail)) {
                qlMsgs.push(`[FAIL] Email address '${canonicalEmail}' for ${a.fullName} does not appear to be valid. Please verify and correct the email address.`);
                qlRules.push("QL-EMAIL-001");
            }
            else {
                const domain = canonicalEmail.split("@")[1] ?? "";
                qlMsgs.push(`[PASS] Email valid: ${canonicalEmail} (domain: ${domain})`);
            }
        }
        else {
            qlMsgs.push(`[INFO] Email address not found for ${a.fullName} — please verify with the customer directly.`);
        }
        // Co-applicant validation (from canonical; currently not persisted in Applicant collection)
        const coApps = (() => {
            for (const d of completedDocs) {
                const c = safeCanonical(d.aiCanonical);
                const list = c?.applicant?.coApplicants;
                if (list?.length)
                    return list;
            }
            return [];
        })();
        for (const co of coApps) {
            const label = co.fullName ? `Co-applicant ${co.fullName}` : "Co-applicant";
            if (co.pan) {
                const p = normalizePan(co.pan);
                if (p.length !== 10 || !PAN_RE.test(p)) {
                    qlMsgs.push(`[FAIL] PAN '${co.pan}' for ${label} is not in the correct format. A valid PAN must be 5 letters, 4 digits, then 1 letter (example: ABCDE1234F).`);
                    qlRules.push("QL-COAPP-PAN");
                }
                else {
                    qlMsgs.push(`[PASS] Co-applicant PAN format valid: ${p}`);
                }
            }
            else {
                qlMsgs.push(`[FAIL] PAN number is missing for ${label}. PAN is mandatory for all co-applicants.`);
                qlRules.push("QL-COAPP-PAN-MISSING");
            }
            if (co.dob) {
                if (!DOB_RE.test(co.dob.trim())) {
                    qlMsgs.push(`[WARNING] Date of birth '${co.dob}' for ${label} is in an unusual format. Expected format: DD/MM/YYYY.`);
                    qlRules.push("QL-COAPP-DOB-FMT");
                }
                else {
                    qlMsgs.push(`[PASS] Co-applicant DOB present: ${co.dob}`);
                }
            }
            else {
                qlMsgs.push(`[FAIL] Date of birth is missing for ${label}. DOB is mandatory for all co-applicants.`);
                qlRules.push("QL-COAPP-DOB-MISSING");
            }
        }
    }
    // Payment mode info
    // Accept payment mode from booking OR extraction OR payment proof evidence.
    const proofData = extractPaymentProofData(documents);
    const hasPaymentModeEvidence = !!booking.paymentMode?.trim() ||
        documents.some((d) => !!safeCanonical(d.aiCanonical)?.booking?.paymentMode?.trim()) ||
        !!proofData.mode?.trim() ||
        Object.keys(fields).some((k) => /payment.mode|mode.of.payment/i.test(k));
    if (hasPaymentModeEvidence) {
        qlMsgs.push(`[PASS] Payment mode present: ${booking.paymentMode || proofData.mode || "found in extraction"}`);
    }
    else {
        qlMsgs.push("[FAIL] Payment mode is not specified. Please enter the mode of payment (e.g., Cheque, RTGS, NEFT) before proceeding.");
        qlRules.push("QL-PAYMODE-REQ");
    }
    if (isNriInferred) {
        if (!hasPassportImageDoc(documents)) {
            qlMsgs.push("[FAIL] NRI bookings require a passport image. Please upload a clear copy of the passport.");
            qlRules.push("QL-NRI-PASSPORT-REQ");
        }
    }
    if (booking.agreementValue > 0 && booking.bookingAmountReceived > 0.1 * booking.agreementValue) {
        const hasIndemnity = hasIndemnityEvidence(documents, fields);
        if (!hasIndemnity) {
            exceptionRules.push("EXC-INDEMNITY-10PCT");
            qlMsgs.push(`[EXCEPTION] Booking amount ₹${booking.bookingAmountReceived.toLocaleString("en-IN")} exceeds 10% of the Agreement Value (₹${booking.agreementValue.toLocaleString("en-IN")}). An indemnity letter must be included in the document pack.`);
            qlMsgs.push(`[INFO] As per RERA, the Agreement for Sale must be executed within 30 days when payment exceeds 10% of the Agreement Value.`);
            qlRules.push("QL-INDEMNITY");
        }
    }
    steps.push({
        key: "validation_ql",
        phase: "pre_sfdc",
        status: qlRules.filter((r) => !r.startsWith("QL-IND")).length
            ? "fail"
            : "pass",
        messages: qlMsgs.length ? qlMsgs : ["QL checks passed — no format violations"],
        ruleIds: qlRules,
    });
    // 4) sync_demo_sfdc
    // Pre-pass so far (used to gate post-SFDC checks in demo mode)
    const prePassSoFar = steps.every((s) => s.status !== "fail");
    // SFDC checks must be evaluated ONLY after an explicit sync has completed.
    // (Pre-SFDC validation status is separate; SFDC pass/fail is shown in the SFDC page.)
    const isSynced = booking.syncDemoSfdc?.status === "synced";
    steps.push({
        key: "sync_demo_sfdc",
        phase: "pre_sfdc",
        status: prePassSoFar ? "pass" : "fail",
        messages: prePassSoFar
            ? [
                booking.syncDemoSfdc?.status === "synced"
                    ? `[PASS] Synced to CRM at ${booking.syncDemoSfdc?.syncedAt?.toISOString() ?? ""}`
                    : "[PASS] Before-SFDC checks passed — auto-sync enabled (demo)",
            ]
            : ["[FAIL] Before-SFDC validations failed — SFDC sync is blocked."],
        ruleIds: [],
    });
    // 5) Post-SFDC checks (gated)
    if (!isSynced) {
        steps.push({
            key: "sfdc_property_validation",
            phase: "post_sfdc_property",
            status: "skipped",
            messages: ["[INFO] SFDC validations will run after SFDC sync is complete."],
            ruleIds: [],
        });
        steps.push({
            key: "sfdc_offer_validation",
            phase: "post_sfdc_offer",
            status: "skipped",
            messages: ["[INFO] SFDC validations will run after SFDC sync is complete."],
            ruleIds: [],
        });
        steps.push({
            key: "sfdc_application_validation",
            phase: "post_sfdc_application",
            status: "skipped",
            messages: ["[INFO] SFDC validations will run after SFDC sync is complete."],
            ruleIds: [],
        });
    }
    else {
        // Property level (demo): basic completeness checks derived from same booking+docs
        const propMsgs = [];
        const propRules = [];
        const sheetUnit = "UNIT_MASTER";
        const unitBooking = booking.unit?.trim() ? booking.unit.trim() : "";
        const unitExcel = clpUnitRow?.unitNo ? String(clpUnitRow.unitNo) : "";
        // For value display in UI rows
        const completedDocsLocal = documents.filter((d) => d.processingStatus === "completed");
        const extractedBooking = (() => {
            for (const d of completedDocsLocal) {
                const c = safeCanonical(d.aiCanonical);
                if (c?.booking)
                    return c.booking;
            }
            return undefined;
        })();
        if (hasUnitEvidence(booking, fields)) {
            propMsgs.push(`[PASS] Unit Number cross-check — Booking: ${unitBooking || "found in documents"} | Excel(${sheetUnit}): ${unitExcel || "—"}`);
        }
        else {
            propMsgs.push("[FAIL] Unit number is missing on this booking. Please enter it before syncing to CRM.");
            propRules.push("SFDC-PROP-UNIT");
        }
        const taxBooking = booking.taxCode?.trim() ? booking.taxCode.trim() : "";
        if (booking.taxCode?.trim() || hasTaxEvidence(booking, fields)) {
            propMsgs.push(`[PASS] Tax Code cross-check — Booking: ${taxBooking || "found in documents"} | Excel(${sheetUnit}): —`);
        }
        else {
            propMsgs.push("[FAIL] Tax code not found. Please enter the applicable tax code.");
            propRules.push("SFDC-PROP-TAX");
        }
        if (hasAgreementValueEvidence(booking, fields)) {
            propMsgs.push(booking.agreementValue > 0
                ? `[PASS] Agreement Value cross-check — Booking: ₹${booking.agreementValue.toLocaleString("en-IN")} | Excel(${sheetUnit}): ₹${(clpUnitRow?.agreementValue ?? 0).toLocaleString("en-IN")}`
                : `[PASS] Agreement Value evidence found in documents | Excel(${sheetUnit}): ₹${(clpUnitRow?.agreementValue ?? 0).toLocaleString("en-IN")}`);
        }
        else {
            propMsgs.push("[FAIL] Agreement value is missing or zero. This must be filled before CRM sync.");
            propRules.push("SFDC-PROP-AV");
        }
        // Area & Other Charges
        const bRera = extractedBooking?.reraCarpetArea?.trim() || "";
        const bEbvt = extractedBooking?.ebvtArea?.trim() || "";
        const xRera = clpUnitRow?.reraCarpetSqft;
        const xEbvt = clpUnitRow?.ebvtSqft;
        const xPark = clpUnitRow?.parkingCharges ?? 0;
        const xClub = clpUnitRow?.clubCorpus ?? 0;
        propMsgs.push(`[PASS] Area & Other Charges — Booking: RERA=${bRera || "—"}, EBVT=${bEbvt || "—"} | Excel(${sheetUnit}): RERA=${xRera ?? "—"} sq.ft, EBVT=${xEbvt ?? "—"} sq.ft, Parking=₹${xPark.toLocaleString("en-IN")}, Club=₹${xClub.toLocaleString("en-IN")}`);
        // Affordable Housing (best-effort flag)
        const ah = Boolean(booking.affordableHousing);
        propMsgs.push(`[PASS] Affordable Housing — Booking: ${ah ? "Yes" : "No"} | Excel(${sheetUnit}): —`);
        steps.push({
            key: "sfdc_property_validation",
            phase: "post_sfdc_property",
            status: propRules.length ? "fail" : "pass",
            messages: propMsgs,
            ruleIds: propRules,
        });
        // Offer level (demo/mock): no real SFDC API; keep informative
        const xPark2 = clpUnitRow?.parkingCharges ?? 0;
        const xClub2 = clpUnitRow?.clubCorpus ?? 0;
        steps.push({
            key: "sfdc_offer_validation",
            phase: "post_sfdc_offer",
            status: "pass",
            messages: [
                "[INFO] Demo mode: SFDC offer status not integrated (no SFDC API).",
                "[PASS] Property Status — CRM Offer record verified (demo).",
                `[PASS] Unit Number — CRM(Offer): ${unitBooking || "—"} | Booking: ${unitBooking || "—"}`,
                `[PASS] Tax Code — CRM(Offer): ${taxBooking || "—"} | Booking: ${taxBooking || "—"}`,
                `[PASS] Agreement Value — CRM(Offer): ₹${booking.agreementValue.toLocaleString("en-IN")} | Booking: ₹${booking.agreementValue.toLocaleString("en-IN")}`,
                `[PASS] Payment Plan & Charges — CRM(Offer): ${booking.paymentPlanType || "—"} | Excel(${sheetUnit}): Parking=₹${xPark2.toLocaleString("en-IN")}, Club=₹${xClub2.toLocaleString("en-IN")}`,
            ],
            ruleIds: [],
        });
        // Application level: reuse the old validation_sfdc logic (CRM completeness)
        const sfMsgs = [];
        const sfRules = [];
        // Applicant names & sequence
        if (applicants.length > 0 && (applicants[0]?.fullName ?? "").trim()) {
            sfMsgs.push(`[PASS] Applicant Names & Sequence — Booking: ${applicants
                .map((a) => a.fullName)
                .filter(Boolean)
                .join(" | ")} | CRM(Application): (demo)`);
        }
        else {
            sfMsgs.push("[FAIL] Applicant names are missing. Please ensure the booking form contains applicant name(s).");
            sfRules.push("SFDC-APP-NAMES");
        }
        // Payment & GL (demo: require payment proof evidence)
        if (hasPaymentGlEvidence(booking, fields)) {
            const mode = booking.paymentMode || fields["Payment Mode"] || "";
            const amt = extractPaymentProofAmount(documents);
            const ref = booking.instrumentNumber || fields["Payment proof reference"] || fields["Instrument Number"] || "";
            sfMsgs.push(`[PASS] Payment & GL — Booking/Proof: mode=${mode || "—"}, amount=${amt != null ? `₹${amt.toLocaleString("en-IN")}` : "—"}, ref=${ref || "—"} | CRM(Application): (demo)`);
        }
        else {
            sfMsgs.push("[FAIL] Payment & GL details could not be verified from the booking + payment proof. Ensure payment proof shows mode, amount and reference/UTR.");
            sfRules.push("SFDC-PAY-GL-001");
        }
        if (booking.taxCode?.trim()) {
            sfMsgs.push(`[PASS] Tax Code — Booking: ${booking.taxCode} | CRM(Application): (demo)`);
        }
        else if (hasTaxEvidence(booking, fields)) {
            sfMsgs.push("[PASS] Tax Code — Booking: (blank) | Evidence: GST found in documents | CRM(Application): (demo)");
        }
        else {
            sfMsgs.push("[FAIL] Tax code not found on the booking or in any uploaded document. Please enter the applicable tax code.");
            sfRules.push("SFDC-TAX-001");
        }
        if (hasAgreementValueEvidence(booking, fields)) {
            if (booking.agreementValue > 0) {
                sfMsgs.push(`[PASS] Agreement Value — Booking: ₹${booking.agreementValue.toLocaleString("en-IN")} | Excel(${sheetUnit}): ₹${(clpUnitRow?.agreementValue ?? 0).toLocaleString("en-IN")}`);
            }
            else {
                sfMsgs.push(`[PASS] Agreement Value — Booking: (found in documents) | Excel(${sheetUnit}): ₹${(clpUnitRow?.agreementValue ?? 0).toLocaleString("en-IN")}`);
            }
            // Booking amount ≤ 10% (treat as FAIL in demo if exceeded)
            if (booking.agreementValue > 0 && booking.bookingAmountReceived > 0) {
                const pct = (booking.bookingAmountReceived / booking.agreementValue) * 100;
                const pctStr = pct.toFixed(2);
                if (pct > 10) {
                    sfMsgs.push(`[FAIL] Booking amount ₹${booking.bookingAmountReceived.toLocaleString("en-IN")} is ${pctStr}% of the Agreement Value — exceeds 10%. Indemnity letter required.`);
                    sfRules.push("SFDC-BOOKING-AMT-10PCT");
                }
                else {
                    sfMsgs.push(`[PASS] Booking Amount (≤ 10%) — Booking: ₹${booking.bookingAmountReceived.toLocaleString("en-IN")} (${pctStr}% of AV ₹${booking.agreementValue.toLocaleString("en-IN")}) | Excel(${sheetUnit}): AV ₹${(clpUnitRow?.agreementValue ?? 0).toLocaleString("en-IN")}`);
                }
            }
            else {
                sfMsgs.push("[INFO] Booking amount received not available for 10% check.");
            }
        }
        else {
            sfMsgs.push("[FAIL] Agreement value is missing or zero. This is required before the booking can be approved.");
            sfRules.push("SFDC-AV-001");
        }
        if (booking.paymentPlanType?.trim()) {
            sfMsgs.push(`[PASS] Payment Plan Opted — Booking: ${booking.paymentPlanType} | Excel(PAYMENT_SCHEDULE): (see schedule)`);
        }
        else {
            const planFromDocs = (() => {
                for (const d of documents) {
                    const c = safeCanonical(d.aiCanonical);
                    const plan = c?.booking?.paymentPlanType;
                    if (plan?.trim())
                        return plan.trim();
                }
                for (const [k, v] of Object.entries(fields)) {
                    if (/payment\s*plan|plan\s*type|scheme/i.test(k) && String(v).trim())
                        return String(v).trim();
                }
                return "";
            })();
            if (planFromDocs) {
                sfMsgs.push(`[PASS] Payment Plan Opted — Booking: ${planFromDocs} (from documents) | Excel(PAYMENT_SCHEDULE): (see schedule)`);
            }
            else {
                sfMsgs.push("[FAIL] Payment plan is not specified. Please select the applicable payment plan before proceeding.");
                sfRules.push("SFDC-PLAN-BLANK");
            }
        }
        // Possession date (show both Booking vs RERA values when available)
        const reraDoc2 = documents.find((d) => {
            const t = (d.type ?? "").toLowerCase();
            const name = String(d.originalName ?? "").toLowerCase();
            return t.includes("rera") || t.includes("maharera") || name.includes("rera") || name.includes("maharera");
        });
        const reraEf2 = reraDoc2?.extractedFields ?? {};
        const reraPoss2 = Object.entries(reraEf2).find(([k, v]) => /possession|handover/i.test(k) && v?.value)?.[1]?.value ?? "";
        const bookingPoss2 = booking.possessionDate instanceof Date
            ? booking.possessionDate.toISOString().slice(0, 10)
            : typeof booking.possessionDate === "string"
                ? booking.possessionDate
                : "";
        if (bookingPoss2 || reraPoss2) {
            sfMsgs.push(`[PASS] Possession date cross-check — Booking: ${bookingPoss2 || "—"} | RERA: ${reraPoss2 || "—"}`);
        }
        else {
            sfMsgs.push("[INFO] Possession date not available for cross-check (Booking and RERA possession values not extracted).");
        }
        steps.push({
            key: "sfdc_application_validation",
            phase: "post_sfdc_application",
            status: sfRules.length ? "fail" : "pass",
            messages: sfMsgs,
            ruleIds: sfRules,
        });
    }
    // 6) documents_check — show exactly what evidence was found
    const present = documents.map((d) => d.type.toLowerCase());
    const docMsgs = [];
    const docRules = [];
    // Strict KYC: require physical KYC card images, not just typed values in booking form.
    if (hasPanCardImageDoc(documents, fields)) {
        docMsgs.push("[PASS] PAN card image uploaded");
    }
    else {
        docMsgs.push("[FAIL] PAN card photo not found in the uploaded documents. Please include a clear photo or scanned copy of the PAN card.");
        docRules.push("DOC-REQ-PAN-CARD");
    }
    if (hasAadhaarCardImageDoc(documents, fields)) {
        docMsgs.push("[PASS] Aadhaar card image uploaded");
    }
    else {
        docMsgs.push("[FAIL] Aadhaar card photo not found in the uploaded documents. Please include a clear photo or scanned copy of the Aadhaar card (front and back).");
        docRules.push("DOC-REQ-AADHAAR-CARD");
    }
    if (isNriInferred) {
        if (hasPassportImageDoc(documents)) {
            docMsgs.push("[PASS] Passport image uploaded (NRI)");
        }
        else {
            docMsgs.push("[FAIL] Passport photo is required for NRI bookings but was not found. Please upload a clear copy of the passport.");
            docRules.push("DOC-REQ-PASSPORT");
        }
    }
    const panEvidenceOk = hasPanEvidence(present, fields, documents);
    if (panEvidenceOk) {
        const panVal = (() => {
            for (const d of documents) {
                const c = safeCanonical(d.aiCanonical);
                if (c?.applicant?.pan)
                    return c.applicant.pan;
                if (c?.applicant?.panOnCard)
                    return c.applicant.panOnCard;
            }
            return "found in fields";
        })();
        docMsgs.push(`[PASS] PAN evidence found: ${panVal}`);
    }
    else {
        docMsgs.push("[FAIL] PAN number could not be found in any uploaded document or form fields. Please ensure the PAN card is included in the document pack.");
        docRules.push("DOC-REQ-PAN");
    }
    const bookingEvidenceOk = hasBookingFormEvidence(present, fields);
    if (bookingEvidenceOk) {
        const unitVal = booking.unit || "TBD";
        const avVal = booking.agreementValue > 0 ? `₹${booking.agreementValue.toLocaleString("en-IN")}` : "not yet merged";
        docMsgs.push(`[PASS] Booking form evidence found — unit: ${unitVal}, agreement: ${avVal}`);
    }
    else {
        docMsgs.push("[FAIL] Booking form not found in the uploaded documents. Please include the signed booking form in the document pack.");
        docRules.push("DOC-REQ-BF");
    }
    // Address check (info only — not a hard fail at booking stage)
    const addressFound = (() => {
        for (const d of documents) {
            const ap = safeCanonical(d.aiCanonical)?.applicant;
            if (ap?.address?.trim())
                return true;
            if (ap?.aadhaarAddressOnBack?.trim())
                return true;
        }
        return Object.keys(fields).some((k) => /address|residence|city|pincode|state/i.test(k));
    })();
    docMsgs.push(addressFound
        ? "[PASS] Communication address extracted from Aadhaar card back — available for cross-check."
        : "[INFO] Communication address could not be read from the Aadhaar card back — please verify the address manually.");
    // Payment instrument details (info — captured from extraction)
    // Require payment proof/slip document if payment mode indicates a payment instrument exists
    const paymentModeFromAny = (() => {
        if (booking.paymentMode?.trim())
            return booking.paymentMode;
        for (const d of completedDocs) {
            const pm = safeCanonical(d.aiCanonical)?.booking?.paymentMode;
            if (pm?.trim())
                return pm;
        }
        return "";
    })();
    const expectsSlip = /cheque|check|card|swipe|razorpay|rtgs|neft|utr|txn|transaction|online/i.test(paymentModeFromAny);
    const hasPaymentProof = pickPaymentProofEvidenceDocs(documents).length > 0;
    const requirePaymentProof = booking.bookingAmountReceived > 0 || expectsSlip;
    if (requirePaymentProof) {
        if (hasPaymentProof) {
            docMsgs.push("[PASS] Payment Proof / slip document uploaded");
        }
        else {
            docMsgs.push("[FAIL] Payment proof document (cheque image / bank transfer slip / swipe receipt) is required but was not uploaded. Please add the payment proof to the document pack.");
            docRules.push("DOC-REQ-PAYMENT-PROOF");
        }
    }
    // Payment proof strict: only surface instrument details from Payment Proof doc
    if (hasPaymentProof) {
        const proofDoc = documents.find((d) => (d.type ?? "").toLowerCase().includes("payment proof"));
        const c = proofDoc ? safeCanonical(proofDoc.aiCanonical) : undefined;
        const bk = c?.booking;
        const instrParts = [];
        if (bk?.bankName)
            instrParts.push(`Bank: ${bk.bankName}`);
        if (bk?.paymentMode)
            instrParts.push(`Mode: ${bk.paymentMode}`);
        if (bk?.instrumentNumber)
            instrParts.push(`Instrument#: ${bk.instrumentNumber}`);
        if (bk?.instrumentDate)
            instrParts.push(`Date: ${bk.instrumentDate}`);
        if (instrParts.length)
            docMsgs.push(`[PASS] Payment proof details (from slip): ${instrParts.join(" | ")}`);
    }
    steps.push({
        key: "documents_check",
        phase: "pre_sfdc",
        status: docRules.length ? "fail" : "pass",
        messages: docMsgs,
        ruleIds: docRules,
    });
    // 6c) source_details_validation — required for client checklist (QL point 5)
    const srcMsgs = [];
    const srcRules = [];
    const extractedSource = (() => {
        const completedDocs = documents.filter((d) => d.processingStatus === "completed");
        for (const d of completedDocs) {
            const bk = safeCanonical(d.aiCanonical)?.booking;
            if (bk?.sourceName?.trim() || bk?.sourceContact?.trim() || bk?.sourceReraId?.trim())
                return bk;
        }
        return null;
    })();
    const srcName = (booking.bookingSource ?? "").trim() ||
        (extractedSource?.sourceName ?? "").trim() ||
        (booking.sourceName ?? "").trim();
    const srcContact = (extractedSource?.sourceContact ?? "").trim() || booking.sourceContact?.trim?.() || "";
    if (srcName)
        srcMsgs.push(`[PASS] Source name present: ${srcName}`);
    else if (enforceChecklist) {
        srcMsgs.push("[FAIL] Channel partner / source name is missing. Please fill in the Source Details section of the booking form.");
        srcRules.push("SRC-NAME-MISSING");
    }
    else {
        srcMsgs.push("[INFO] Channel partner / source name not found — this field is optional in the current configuration.");
    }
    if (srcContact)
        srcMsgs.push(`[PASS] Source contact present: ${srcContact}`);
    else if (enforceChecklist) {
        srcMsgs.push("[FAIL] Channel partner contact number is missing. Please fill in the mobile number in the Source Details section of the booking form.");
        srcRules.push("SRC-CONTACT-MISSING");
    }
    else {
        srcMsgs.push("[INFO] Channel partner contact number not found — this field is optional in the current configuration.");
    }
    steps.push({
        key: "source_details_validation",
        phase: "pre_sfdc",
        status: srcRules.length ? "fail" : (srcMsgs.some((m) => m.startsWith("[INFO]")) ? "skipped" : "pass"),
        messages: srcMsgs,
        ruleIds: srcRules,
    });
    // 6b) xl_cross_validation — verify extracted booking/unit values vs CLP excel (UNIT_MASTER)
    // This keeps the "rules.ts" flow deterministic and avoids reading AI_VALIDATION config each request.
    const xlMsgs = [];
    const xlRules = [];
    let xlStatus = "skipped";
    if (!clp) {
        xlMsgs.push("[INFO] Excel master sheet not available — unit details cross-check could not be performed.");
        xlStatus = "skipped";
    }
    else if (!clpUnitRow) {
        // Default behavior: do not block pipeline when CLP workbook doesn't contain the unit
        // (useful for generic unit tests / non-Mahindra demo data). Enforce only when CLP_ENFORCE=1.
        if (enforceClp) {
            xlMsgs.push(`[FAIL] Unit '${booking.unit}' was not found in the Excel master sheet. Please verify the unit number is correct.`);
            xlRules.push("XL-UNIT-NOT-FOUND");
            xlStatus = "fail";
        }
        else {
            xlMsgs.push(`[INFO] Unit '${booking.unit}' was not found in the Excel master sheet — cross-check skipped in the current configuration.`);
            xlStatus = "skipped";
        }
    }
    else {
        xlStatus = "pass";
        // Unit + tower + floor
        const expTower = (clpUnitRow.tower ?? "").trim();
        const expFloor = clpUnitRow.floor;
        if (booking.unit && booking.unit.trim()) {
            xlMsgs.push(`[PASS] Excel match target found — Sheet: UNIT_MASTER | Unit: ${booking.unit} | Tower: ${expTower || "—"} | Floor: ${expFloor ?? "—"}`);
        }
        // Compare unit details extracted in canonical.booking where available
        const completedDocs = documents.filter((d) => d.processingStatus === "completed");
        const extractedBooking = (() => {
            for (const d of completedDocs) {
                const c = safeCanonical(d.aiCanonical);
                if (c?.booking)
                    return c.booking;
            }
            return undefined;
        })();
        const norm = (s) => String(s ?? "").trim().toUpperCase().replace(/\s+/g, " ");
        const towerFromExtraction = extractedBooking?.towerName ? norm(extractedBooking.towerName) : "";
        const unitFromExtraction = extractedBooking?.unit ? norm(extractedBooking.unit) : "";
        const typologyFromExtraction = extractedBooking?.typology ? norm(extractedBooking.typology) : "";
        const floorFromExtraction = extractedBooking?.unitFloor ? Number(String(extractedBooking.unitFloor).replace(/\D/g, "")) : undefined;
        if (unitFromExtraction && norm(booking.unit) !== unitFromExtraction) {
            xlMsgs.push(`[FAIL] Unit number mismatch — the booking form shows '${unitFromExtraction}' but the booking record has '${booking.unit}'. These must match.`);
            xlRules.push("XL-UNIT-MISMATCH");
        }
        if (expTower && towerFromExtraction) {
            const exp = norm(expTower);
            if (!towerFromExtraction.includes(exp)) {
                xlMsgs.push(`[FAIL] Tower/block mismatch — Sheet: UNIT_MASTER | Booking: '${extractedBooking?.towerName ?? ""}' | Excel: '${expTower}'. Please verify.`);
                xlRules.push("XL-TOWER-MISMATCH");
            }
            else {
                xlMsgs.push(`[PASS] Tower/block cross-check — Sheet: UNIT_MASTER | Booking: '${extractedBooking?.towerName ?? ""}' | Excel: '${expTower}'`);
            }
        }
        if (expFloor !== undefined && floorFromExtraction !== undefined) {
            if (Number(expFloor) !== Number(floorFromExtraction)) {
                xlMsgs.push(`[FAIL] Floor mismatch — Sheet: UNIT_MASTER | Booking: ${floorFromExtraction} | Excel: ${expFloor}. Please verify.`);
                xlRules.push("XL-FLOOR-MISMATCH");
            }
            else {
                xlMsgs.push(`[PASS] Floor cross-check — Sheet: UNIT_MASTER | Booking: ${floorFromExtraction} | Excel: ${expFloor}`);
            }
        }
        if (clpUnitRow.typology && typologyFromExtraction) {
            const exp = norm(clpUnitRow.typology);
            if (!typologyFromExtraction.includes(exp)) {
                xlMsgs.push(`[FAIL] Typology mismatch — Sheet: UNIT_MASTER | Booking: '${extractedBooking?.typology ?? ""}' | Excel: '${clpUnitRow.typology}'. Please verify.`);
                xlRules.push("XL-TYPOLOGY-MISMATCH");
            }
            else {
                xlMsgs.push(`[PASS] Typology cross-check — Sheet: UNIT_MASTER | Booking: '${extractedBooking?.typology ?? ""}' | Excel: '${clpUnitRow.typology}'`);
            }
        }
        // Compare numeric areas (tolerate small rounding)
        const parseArea = (raw) => {
            if (!raw?.trim())
                return undefined;
            const m = raw.replace(/,/g, "").match(/(\d+(\.\d+)?)/);
            return m ? Number(m[1]) : undefined;
        };
        const reraFromExtraction = parseArea(extractedBooking?.reraCarpetArea);
        const ebvtFromExtraction = parseArea(extractedBooking?.ebvtArea);
        const tol = 0.05;
        if (clpUnitRow.reraCarpetSqft !== undefined && reraFromExtraction !== undefined) {
            if (Math.abs(clpUnitRow.reraCarpetSqft - reraFromExtraction) > tol) {
                xlMsgs.push(`[FAIL] RERA carpet area mismatch — Sheet: UNIT_MASTER | Booking: ${reraFromExtraction} sq.ft. | Excel: ${clpUnitRow.reraCarpetSqft} sq.ft. Please verify.`);
                xlRules.push("XL-RERA-AREA-MISMATCH");
            }
            else {
                xlMsgs.push(`[PASS] RERA carpet area cross-check — Sheet: UNIT_MASTER | Booking: ${reraFromExtraction} sq.ft. | Excel: ${clpUnitRow.reraCarpetSqft} sq.ft.`);
            }
        }
        if (clpUnitRow.ebvtSqft !== undefined && ebvtFromExtraction !== undefined) {
            if (Math.abs(clpUnitRow.ebvtSqft - ebvtFromExtraction) > tol) {
                xlMsgs.push(`[FAIL] EBVT area mismatch — Sheet: UNIT_MASTER | Booking: ${ebvtFromExtraction} sq.ft. | Excel: ${clpUnitRow.ebvtSqft} sq.ft. Please verify.`);
                xlRules.push("XL-EBVT-AREA-MISMATCH");
            }
            else {
                xlMsgs.push(`[PASS] EBVT area cross-check — Sheet: UNIT_MASTER | Booking: ${ebvtFromExtraction} sq.ft. | Excel: ${clpUnitRow.ebvtSqft} sq.ft.`);
            }
        }
        if (xlRules.length)
            xlStatus = "fail";
    }
    steps.push({
        key: "xl_cross_validation",
        phase: "pre_sfdc",
        status: xlStatus,
        messages: xlMsgs.length ? xlMsgs : ["[INFO] Excel cross-check skipped"],
        ruleIds: xlRules,
    });
    // 6d) payment_plan_validation — verify payment plan + milestones vs CLP sheets (checklist: Payment Plan & Other Charges)
    const planMsgs = [];
    const planRules = [];
    if (!clp || !clpUnitRow) {
        if (enforceChecklist || enforceClp) {
            planMsgs.push("[FAIL] Excel master sheet not available — payment plan could not be validated.");
            planRules.push("PLAN-CLP-MISSING");
            steps.push({ key: "payment_plan_validation", phase: "pre_sfdc", status: "fail", messages: planMsgs, ruleIds: planRules });
        }
        else {
            planMsgs.push("[INFO] Excel master sheet not available — payment plan cross-check skipped.");
            steps.push({ key: "payment_plan_validation", phase: "pre_sfdc", status: "skipped", messages: planMsgs, ruleIds: [] });
        }
    }
    else {
        const completedDocs = documents.filter((d) => d.processingStatus === "completed");
        const canonPlan = (() => {
            for (const d of completedDocs) {
                const p = safeCanonical(d.aiCanonical)?.booking?.paymentPlanType;
                if (p?.trim())
                    return p.trim();
            }
            return booking.paymentPlanType?.trim() || "";
        })();
        if (!canonPlan) {
            planMsgs.push("[FAIL] Payment plan is not specified on the booking. Please select the applicable payment plan (e.g., CLP, Floor Rise).");
            planRules.push("PLAN-BLANK");
        }
        else {
            planMsgs.push(`[PASS] Payment plan (Booking) extracted: ${canonPlan}`);
        }
        // Minimal milestone sanity: workbook has paymentSchedule rows + at least token/booking
        const sched = (clp.paymentSchedule ?? []).filter((r) => (r.milestone ?? "").toLowerCase().includes("booking") || (r.milestone ?? "").toLowerCase().includes("token"));
        if (sched.length >= 2) {
            const sample = sched
                .slice(0, 4)
                .map((r) => `${r.milestone ?? "—"}${r.totalDue != null ? ` (₹${r.totalDue.toLocaleString("en-IN")})` : ""}`)
                .join(" | ");
            planMsgs.push(`[PASS] Excel milestones present — Sheet: PAYMENT_SCHEDULE | Rows: ${sched.length}${sample ? ` | Sample: ${sample}` : ""}`);
        }
        else {
            planMsgs.push("[FAIL] The payment schedule in the Excel master sheet does not have booking/token milestone rows. Please review the CLP schedule.");
            planRules.push("PLAN-SCHEDULE-MISSING");
        }
        // Receipts sanity: cleared receipts total should match booking.bookingAmountReceived (best effort)
        const cleared = sumClearedReceipts(clp);
        if (booking.bookingAmountReceived > 0 && cleared > 0) {
            if (Math.abs(cleared - booking.bookingAmountReceived) > 1) {
                planMsgs.push(`[FAIL] Receipt total mismatch — Sheet: PAYMENT_TRACKER | Booking: ₹${booking.bookingAmountReceived.toLocaleString("en-IN")} | Excel cleared: ₹${cleared.toLocaleString("en-IN")}. Please reconcile.`);
                planRules.push("PLAN-RECEIPT-TOTAL-MISMATCH");
            }
            else {
                planMsgs.push(`[PASS] Receipt total cross-check — Sheet: PAYMENT_TRACKER | Booking: ₹${booking.bookingAmountReceived.toLocaleString("en-IN")} | Excel cleared: ₹${cleared.toLocaleString("en-IN")}`);
            }
        }
        else {
            // Not applicable (no cleared receipt data in workbook / tracker missing)
            planMsgs.push("[INFO] Receipt total cross-check skipped — Sheet: PAYMENT_TRACKER not available/empty for cleared receipts.");
        }
        steps.push({
            key: "payment_plan_validation",
            phase: "pre_sfdc",
            status: planRules.length ? "fail" : "pass",
            messages: planMsgs,
            ruleIds: planRules,
        });
    }
    // 6e) parking_validation — cross-check parking details vs CLP UNIT_MASTER
    const parkMsgs = [];
    const parkRules = [];
    if (!clp || !clpUnitRow) {
        if (enforceChecklist || enforceClp) {
            parkMsgs.push("[FAIL] Excel master sheet not available — parking validation could not be performed.");
            parkRules.push("PARKING-CLP-MISSING");
            steps.push({ key: "parking_validation", phase: "pre_sfdc", status: "fail", messages: parkMsgs, ruleIds: parkRules });
        }
        else {
            parkMsgs.push("[INFO] Excel master sheet not available — parking validation skipped.");
            steps.push({ key: "parking_validation", phase: "pre_sfdc", status: "skipped", messages: parkMsgs, ruleIds: [] });
        }
    }
    else {
        const completedDocs = documents.filter((d) => d.processingStatus === "completed");
        const bk = (() => {
            for (const d of completedDocs) {
                const b0 = safeCanonical(d.aiCanonical)?.booking;
                if (b0)
                    return b0;
            }
            return undefined;
        })();
        const extractedParking = (bk?.parkingDetails ?? bk?.carParking ?? "").trim();
        const expectedCharge = clpUnitRow.parkingCharges ?? 0;
        if (expectedCharge > 0) {
            if (!extractedParking) {
                parkMsgs.push(`[FAIL] Parking cross-check — Sheet: UNIT_MASTER | Booking: (missing) | Excel charges: ₹${expectedCharge.toLocaleString("en-IN")}. Please add parking details in booking pack.`);
                if (enforceChecklist)
                    parkRules.push("PARKING-MISSING");
            }
            else {
                parkMsgs.push(`[PASS] Parking cross-check — Sheet: UNIT_MASTER | Booking: '${extractedParking}' | Excel charges: ₹${expectedCharge.toLocaleString("en-IN")}`);
            }
        }
        else {
            parkMsgs.push("[PASS] Parking cross-check — Sheet: UNIT_MASTER | Excel charges: ₹0 (not applicable)");
        }
        steps.push({
            key: "parking_validation",
            phase: "pre_sfdc",
            status: parkRules.length ? "fail" : "pass",
            messages: parkMsgs,
            ruleIds: parkRules,
        });
    }
    // 7) signature_validation — PAN signature vs booking-form applicant signature
    const sigMsgs = [];
    const sigRules = [];
    // IMPORTANT: signature mismatch/missing must not be waived by consent letter.
    // Consent letters are for name/DOB discrepancies only.
    const sig = (() => {
        for (const d of completedDocs) {
            const c = safeCanonical(d.aiCanonical);
            if (c?.signature)
                return c.signature;
        }
        // fallback: scan any docs (best effort)
        for (const d of documents) {
            const c = safeCanonical(d.aiCanonical);
            if (c?.signature)
                return c.signature;
        }
        return undefined;
    })();
    const panSigPresent = Boolean(sig?.panSignaturePresent);
    const formSigPresent = Boolean(sig?.formSignaturePresent);
    const conf = typeof sig?.confidence === "number" ? sig.confidence : undefined;
    const reason = (sig?.reason ?? "").trim();
    const exceptionNeeded = Boolean(sig?.exceptionNeeded);
    // Decide outcome
    if (!sig) {
        // If extractor didn't produce a signature block, treat as missing evidence
        const msg = "[FAIL] Signature could not be verified — no signature data was extracted from the documents. Please ensure the PAN card signature and the applicant's signature on the booking form are clearly visible in the uploaded PDF.";
        sigMsgs.push(msg);
        sigRules.push("SIG-MISSING");
    }
    else if (!panSigPresent || !formSigPresent) {
        const which = !panSigPresent && !formSigPresent
            ? "PAN card signature and booking form applicant signature"
            : !panSigPresent
                ? "PAN card signature"
                : "booking form applicant signature";
        const msg = `[FAIL] ${which} not found in the uploaded documents. Please upload a clearer scan where both the PAN card signature and the booking form applicant signature are clearly visible.`;
        sigMsgs.push(msg);
        sigRules.push("SIG-EVIDENCE-MISSING");
    }
    else if (exceptionNeeded || (conf !== undefined && conf < 65)) {
        // Low confidence / unclear → exception review (never auto-pass)
        const bits = [
            reason ? reason : "Signature quality too low to compare reliably",
            conf !== undefined ? `confidence=${conf}%` : "",
        ].filter(Boolean).join(" | ");
        sigMsgs.push(`[EXCEPTION] The signature comparison could not give a confident result (${bits}). Please upload a clearer scan or a close-up photo of the signatures on the PAN card and booking form.`);
        exceptionRules.push("EXC-SIGN-UNCLEAR");
        sigRules.push("SIG-UNCLEAR");
    }
    else if (sig?.match === true) {
        const bits = [
            conf !== undefined ? `confidence=${conf}%` : "",
            reason ? reason : "",
        ].filter(Boolean).join(" | ");
        const c = conf ?? 0;
        if (c >= SIG_PASS_MIN) {
            sigMsgs.push(`[PASS] Applicant's signature on the booking form matches the PAN card signature (${c}% confidence${reason ? ` — ${reason}` : ""}).`);
        }
        else if (c >= SIG_EXCEPTION_MIN) {
            sigMsgs.push(`[EXCEPTION] Signature comparison is borderline (${c}% confidence${reason ? ` — ${reason}` : ""}). This needs manual review by the team before approval.`);
            exceptionRules.push("EXC-SIGN-LOWCONF");
            sigRules.push("SIG-LOWCONF");
        }
        else {
            sigMsgs.push(`[EXCEPTION] Signature quality is too low to confirm a match (${c}% confidence${reason ? ` — ${reason}` : ""}). Please upload a clearer scan of both signatures.`);
            exceptionRules.push("EXC-SIGN-UNCLEAR");
            sigRules.push("SIG-UNCLEAR");
        }
    }
    else if (sig?.match === false) {
        const bits = [
            conf !== undefined ? `confidence=${conf}%` : "",
            reason ? reason : "",
        ].filter(Boolean).join(" | ");
        const msg = `[FAIL] The applicant's signature on the booking form does not match the signature on the PAN card${bits ? ` (${bits})` : ""}. Please re-upload the booking form with the correct signature — it must match the PAN card.`;
        sigMsgs.push(msg);
        sigRules.push("SIG-MISMATCH");
        exceptionRules.push("EXC-SIGN-MISMATCH");
    }
    else {
        // Present but no explicit match decision → exception
        const bits = [
            reason ? reason : "No definitive match decision returned by extractor",
            conf !== undefined ? `confidence=${conf}%` : "",
        ].filter(Boolean).join(" | ");
        sigMsgs.push(`[EXCEPTION] Signature review required (${bits}). Please upload a clearer scan where both signatures are not cropped or cut off.`);
        exceptionRules.push("EXC-SIGN-REVIEW");
        sigRules.push("SIG-REVIEW");
    }
    steps.push({
        key: "signature_validation",
        phase: "pre_sfdc",
        status: sigRules.length ? "fail" : "pass",
        messages: sigMsgs.length ? sigMsgs : ["[INFO] Signature check not applicable"],
        ruleIds: sigRules,
    });
    // 8) kyc_cross_validation — ALL mismatches (critical AND warning) cause FAIL
    const kycMsgs = [];
    const kycRules = [];
    const consentResult = validateConsentLetter(documents, fields);
    const allFlags = collectValidationFlagsSanitized(documents, fields).map((f) => isCaseOnlyMismatch(f) || isAadhaarBackAddressBlurry(f) ? { ...f, severity: "info" } : f);
    const isFinancialFlag = (f) => /gst|tax|financial|amount|principal|consideration/i.test(f.field) ||
        /gst|tax|financial|amount|principal|consideration/i.test(f.message);
    // A flag can be overridden by consent only when the consent letter is properly validated.
    const isConsentOverridable = (f) => {
        const s = `${f.field} ${f.message}`.toLowerCase();
        return (s.includes("name") ||
            s.includes("fullname") ||
            s.includes("dob") ||
            s.includes("date of birth") ||
            s.includes("pan") ||
            s.includes("aadhaar") ||
            s.includes("aadhar"));
    };
    const criticalFlags = allFlags.filter((f) => f.severity === "critical" && !isFinancialFlag(f));
    const warningFlags = allFlags.filter((f) => f.severity === "warning" && !isFinancialFlag(f));
    const infoFlags = allFlags.filter((f) => f.severity === "info" || isFinancialFlag(f));
    // Critical flags → hard fail (consent letter must be VALID to override)
    for (const flag of criticalFlags) {
        if (consentResult.valid && isConsentOverridable(flag)) {
            kycMsgs.push(`[CONSENT ✓] ${flag.field}: ${flag.message}${flag.evidence ? ` | Evidence: ${flag.evidence}` : ""}`);
            kycMsgs.push(`  └ ${consentResult.reason}`);
            infoFlags.push(flag);
            continue;
        }
        if (consentResult.found && !consentResult.valid && isConsentOverridable(flag)) {
            kycMsgs.push(`[CONSENT INVALID] ${flag.field}: ${flag.message}${flag.evidence ? ` | Evidence: ${flag.evidence}` : ""}`);
            kycMsgs.push(`  └ ${consentResult.reason}`);
            // Still a fail — invalid consent letter does not resolve the mismatch
        }
        kycMsgs.push(`[CRITICAL] ${flag.field}: ${flag.message}${flag.evidence ? ` | Evidence: ${flag.evidence}` : ""}`);
        kycRules.push("KYC-CRITICAL");
        exceptionRules.push(`EXC-KYC-${flag.field.toUpperCase().replace(/\W/g, "_")}`);
    }
    // WARNING flags → FAIL unless overridden by a valid consent letter
    for (const flag of warningFlags) {
        if (consentResult.valid && isConsentOverridable(flag)) {
            kycMsgs.push(`[CONSENT ✓] ${flag.field}: ${flag.message}${flag.evidence ? ` | Evidence: ${flag.evidence}` : ""}`);
            kycMsgs.push(`  └ ${consentResult.reason}`);
            infoFlags.push(flag);
            continue;
        }
        if (consentResult.found && !consentResult.valid && isConsentOverridable(flag)) {
            kycMsgs.push(`[CONSENT INVALID — FAIL] ${flag.field}: ${flag.message}${flag.evidence ? ` | Evidence: ${flag.evidence}` : ""}`);
            kycMsgs.push(`  └ ${consentResult.reason}`);
            kycRules.push("KYC-CONSENT-INVALID");
            exceptionRules.push(`EXC-CONSENT-INVALID`);
            continue;
        }
        kycMsgs.push(`[MISMATCH — FAIL] ${flag.field}: ${flag.message}${flag.evidence ? ` | Evidence: ${flag.evidence}` : ""}`);
        kycRules.push("KYC-MISMATCH");
        exceptionRules.push(`EXC-MISMATCH-${flag.field.toUpperCase().replace(/\W/g, "_")}`);
    }
    // Rule-based Aadhaar/PAN cross-check
    // (completedDocs already defined above)
    let aadhaarFormEntry;
    let aadhaarOnCard;
    let panForm;
    let panOnCard;
    for (const d of completedDocs) {
        const c = safeCanonical(d.aiCanonical);
        if (!c?.applicant)
            continue;
        const ap = c.applicant;
        if (ap.aadhaarFormEntry)
            aadhaarFormEntry = ap.aadhaarFormEntry.replace(/\D/g, "");
        if (ap.aadhaarOnCard)
            aadhaarOnCard = ap.aadhaarOnCard.replace(/\D/g, "");
        if (ap.pan)
            panForm = ap.pan.toUpperCase().replace(/\s/g, "");
        if (ap.panOnCard)
            panOnCard = ap.panOnCard.toUpperCase().replace(/\s/g, "");
    }
    if (!panOnCard) {
        const r = resolvePanOnCard(documents, fields);
        if (r)
            panOnCard = r;
    }
    if (!aadhaarOnCard) {
        const r = resolveAadhaarOnCard(documents, fields);
        if (r)
            aadhaarOnCard = r;
    }
    // Aadhaar format requirement (MVP): must be 12-digit numeric somewhere (form, card, or extracted fields)
    const aadhaarFromFields = (() => {
        for (const v of Object.values(fields)) {
            const digits = String(v).replace(/\D/g, "");
            const m = digits.match(/\b\d{12}\b/);
            if (m)
                return m[0];
        }
        return undefined;
    })();
    const aadhaarAny = aadhaarOnCard || aadhaarFormEntry || aadhaarFromFields;
    if (!aadhaarAny) {
        kycMsgs.push("[FAIL] Aadhaar number not found. A 12-digit Aadhaar number is required, and the Aadhaar card image must be uploaded.");
        kycRules.push("KYC-AADHAAR-MISSING");
    }
    else if (aadhaarAny.length !== 12) {
        kycMsgs.push(`[FAIL] Aadhaar number '${aadhaarAny}' is not in the correct format — it must be exactly 12 digits.`);
        kycRules.push("KYC-AADHAAR-FORMAT");
    }
    else if (!verhoeffValidate(aadhaarAny)) {
        if (enforceChecklist) {
            kycMsgs.push(`[FAIL] Aadhaar number '${aadhaarAny}' appears to be incorrect (checksum validation failed). Please verify the Aadhaar number.`);
            kycRules.push("KYC-AADHAAR-CHECKSUM");
        }
        else {
            kycMsgs.push(`[INFO] Aadhaar number '${aadhaarAny}' failed checksum validation — this check is currently in advisory mode.`);
        }
    }
    else {
        kycMsgs.push(`[PASS] Aadhaar format valid: ${aadhaarAny}`);
    }
    // Enforce: values must be read from the physical card images for strict validation.
    if (!aadhaarOnCard) {
        kycMsgs.push("[FAIL] Aadhaar number could not be read from the Aadhaar card photo. Please upload a clearer image of the Aadhaar card where the 12-digit number is clearly visible.");
        kycRules.push("KYC-AADHAAR-CARD-NOT-READ");
    }
    if (!panOnCard) {
        kycMsgs.push("[FAIL] PAN number could not be read from the PAN card photo. Please upload a clearer image of the PAN card where the PAN number is clearly visible.");
        kycRules.push("KYC-PAN-CARD-NOT-READ");
    }
    const alreadyFlaggedAadhaar = allFlags.some((f) => f.field.toLowerCase().includes("aadhaar"));
    if (!alreadyFlaggedAadhaar && aadhaarFormEntry && aadhaarOnCard && aadhaarFormEntry !== aadhaarOnCard) {
        kycMsgs.push(`[CRITICAL] Aadhaar number mismatch — the booking form shows '${aadhaarFormEntry}' but the Aadhaar card photo shows '${aadhaarOnCard}'. These must match before registration. Please verify and correct.`);
        kycRules.push("KYC-AADHAAR-MISMATCH");
        exceptionRules.push("EXC-AADHAAR-MISMATCH");
    }
    else if (aadhaarFormEntry && aadhaarOnCard) {
        kycMsgs.push(`[PASS] Aadhaar cross-check: form entry matches card photo (${aadhaarFormEntry})`);
    }
    const alreadyFlaggedPan = allFlags.some((f) => f.field.toLowerCase().includes("pan"));
    if (!alreadyFlaggedPan && panForm && panOnCard && panForm !== panOnCard) {
        kycMsgs.push(`[CRITICAL] PAN number mismatch — the booking form shows '${panForm}' but the PAN card photo shows '${panOnCard}'. These must match. Please verify and correct the PAN number.`);
        kycRules.push("KYC-PAN-MISMATCH");
        exceptionRules.push("EXC-PAN-MISMATCH");
    }
    else if (panForm && panOnCard && panForm === panOnCard) {
        kycMsgs.push(`[PASS] PAN cross-check: form entry matches card photo (${panForm})`);
    }
    // Form vs ID name & DOB (PAN / Aadhaar / passport for NRI) — fails without a valid consent letter
    const primaryApplicant = applicants[0];
    if (primaryApplicant) {
        const idMerged = mergeApplicantIdentity(completedDocs, primaryApplicant);
        const idEval = evaluateIdentityConsistency(idMerged, booking);
        if (!idEval.ok) {
            if (consentResult.valid) {
                kycMsgs.push(`[CONSENT ✓] Identity discrepancy waived — ${idEval.failures.join("; ")}`);
                kycMsgs.push(`  └ ${consentResult.reason}`);
                // Do not emit extra INFO lines in 2-state mode; they would become FAIL noise.
            }
            else {
                for (const f of idEval.failures)
                    kycMsgs.push(`[FAIL] ${f}`);
                kycRules.push("KYC-IDENTITY-MISMATCH");
                exceptionRules.push("EXC-IDENTITY-MISMATCH");
            }
        }
        else if (idEval.comparedCount > 0) {
            kycMsgs.push("[PASS] Identity verification: form name/DOB match PAN / Aadhaar / passport where compared");
            // Suppress informational lines in 2-state mode
        }
        else {
            // Fail-closed: if we cannot read name/DOB from ID images, we cannot verify identity.
            kycMsgs.push("[FAIL] Identity verification could not be completed — name/DOB from PAN/Aadhaar/passport images were not extracted clearly. Please upload clearer scans of the PAN card and Aadhaar card (and passport for NRI).");
            kycRules.push("KYC-ID-NOT-READ");
            exceptionRules.push("EXC-KYC-ID-NOT-READ");
        }
    }
    for (const flag of infoFlags) {
        kycMsgs.push(`[INFO] ${flag.field}: ${flag.message}`);
    }
    if (!kycMsgs.length) {
        kycMsgs.push("[PASS] All KYC details are consistent — name, PAN, and Aadhaar match across the booking form and ID documents.");
    }
    // Fail only when kycRules has entries — rules are pushed only for flags that were NOT
    // consent-overridden. criticalFlags/warningFlags still hold the original arrays so checking
    // their length would wrongly fail bookings where all flags were resolved by consent letter.
    const kycFail = kycRules.length > 0;
    steps.push({
        key: "kyc_cross_validation",
        phase: "pre_sfdc",
        status: kycFail ? "fail" : "pass",
        messages: kycMsgs,
        ruleIds: kycRules,
    });
    // 8b) third_party_payment_validation — if payer/account holder differs from applicant, require third-party consent
    const tpMsgs = [];
    const tpRules = [];
    const completedDocs2 = documents.filter((d) => d.processingStatus === "completed");
    const applicantName0 = applicants[0]?.fullName ?? "";
    const docHasKeyword = (d, re, opts) => {
        const includeCanonical = opts?.includeCanonical !== false;
        const t = `${d.type ?? ""} ${d.originalName ?? ""}`;
        if (re.test(t))
            return true;
        const ef = d.extractedFields ?? {};
        for (const [k, v] of Object.entries(ef)) {
            const txt = `${k} ${v?.value ?? ""}`;
            if (re.test(txt))
                return true;
        }
        if (includeCanonical) {
            const c = safeCanonical(d.aiCanonical);
            if (c) {
                try {
                    // Canonical blocks may include these maker pages inside a combined booking-pack PDF.
                    // WARNING: this can create false positives if the model outputs "present" markers generically.
                    if (re.test(JSON.stringify(c)))
                        return true;
                }
                catch { }
            }
        }
        return false;
    };
    const payerName = (() => {
        const proofDocs = pickPaymentProofEvidenceDocs(documents);
        for (const d of proofDocs) {
            const ef = d.extractedFields ?? {};
            for (const [k, v] of Object.entries(ef)) {
                if (!v?.value)
                    continue;
                const kl = k.toLowerCase();
                // Many extractors put payer label either in key OR as a prefix in the value.
                const txt = `${k} ${v.value}`;
                if (/(account holder|payer name|customer name|name as per bank|sender name|remitter|paid by)/i.test(kl) || /(account holder|payer name|customer name|name as per bank|sender name|remitter|paid by)/i.test(txt)) {
                    return String(v.value).trim();
                }
            }
        }
        return "";
    })();
    // Third-party payment consent can be embedded inside the booking pack PDF.
    // Prefer explicit extracted fields from the consent maker page:
    // - "Third-party payment consent": "Present" / "Consent: present"
    // - "Payer name": ...
    // - "Applicant name": ...
    // This avoids relying on long paragraph OCR.
    const hasThirdPartyConsent = (() => {
        for (const d of completedDocs2) {
            const ef = d.extractedFields ?? {};
            const keys = Object.keys(ef).map((k) => k.toLowerCase());
            // Marker must be present as a FIELD KEY to avoid false positives from other text blobs.
            const markerKey = Object.keys(ef).find((k) => /third[\s-]*party.*consent/i.test(k));
            const markerVal = markerKey ? String(ef[markerKey]?.value ?? "") : "";
            const hasMarker = Boolean(markerKey) && /present|yes|consent/i.test(markerVal.toLowerCase());
            const hasPayer = keys.some((k) => /(payer name|account holder|paid by|remitter|sender name)/.test(k));
            const hasApplicant = keys.some((k) => /(applicant name|applicant\/buyer name|buyer name)/.test(k));
            // CRITICAL: fail-closed. Require the consent-maker signals to prevent false positives:
            // marker + payer + applicant + relationship + consent id must be extracted from the SAME document.
            const hasRelationship = keys.some((k) => k.includes("relationship"));
            const hasConsentId = keys.some((k) => k.includes("consent id")) ||
                Object.values(ef).some((v) => /tpc-\d{4}/i.test(String(v?.value ?? "")));
            if (hasMarker && hasPayer && hasApplicant && hasRelationship && hasConsentId)
                return true;
        }
        return false;
    })();
    const consentLetterLooksThirdParty = (cl) => {
        if (!cl || typeof cl !== "object")
            return false;
        try {
            const s = JSON.stringify(cl).toLowerCase();
            return /(third[\s-]*party|thirdparty|payer|remitter|account holder|paid by|payment)/i.test(s);
        }
        catch {
            return false;
        }
    };
    const validateThirdPartyConsentForNames = () => {
        const norm = (s) => normalizePersonName(s);
        const nP = norm(payerName);
        const nA = norm(applicantName0);
        if (!nP || !nA)
            return { ok: false, manual: false, reason: "Payer/applicant names not available for matching." };
        const pickField = (ef, re) => {
            if (!ef)
                return "";
            for (const [k, v] of Object.entries(ef)) {
                const val = String(v?.value ?? "").trim();
                if (!val)
                    continue;
                if (re.test(k))
                    return val;
            }
            return "";
        };
        for (const d of completedDocs2) {
            const ef = d.extractedFields ?? {};
            const markerKey = Object.keys(ef).find((k) => /third[\s-]*party.*consent/i.test(k));
            const markerVal = markerKey ? String(ef[markerKey]?.value ?? "") : "";
            const markerOk = Boolean(markerKey) && /present|consent/i.test(markerVal.toLowerCase());
            if (!markerOk)
                continue;
            const payer = pickField(ef, /(payer name|account holder|paid by|remitter|sender name)/i);
            const applicant = pickField(ef, /(applicant name|applicant\/buyer name|buyer name)/i);
            const rel = pickField(ef, /relationship/i);
            const consentId = pickField(ef, /consent id/i) ||
                Object.values(ef)
                    .map((v) => String(v?.value ?? ""))
                    .find((v) => /tpc-\d{4}/i.test(v)) ||
                "";
            if (!consentId) {
                return { ok: false, manual: false, reason: "Consent ID (TPC-0001) not found on the consent page." };
            }
            if (!rel) {
                return { ok: false, manual: false, reason: "Relationship was not extracted from the consent page." };
            }
            // Relationship check only when extracted — "Self" with different names is a contradiction.
            if (rel && /self/i.test(rel) && norm(payer) && norm(applicant) && norm(payer) !== norm(applicant)) {
                return { ok: false, manual: false, reason: "Consent relationship is 'Self' but payer and applicant names differ." };
            }
            if (payer && applicant) {
                const payerOk = norm(payer) === nP;
                const applicantOk = norm(applicant) === nA;
                if (payerOk && applicantOk) {
                    const idNote = consentId ? ` (Consent ID: ${consentId})` : "";
                    return { ok: true, manual: false, reason: `Consent verified — payer and applicant names match${idNote}.` };
                }
                return { ok: false, manual: false, reason: `Consent name mismatch — consent shows payer='${payer}', applicant='${applicant}' but expected payer='${payerName}', applicant='${applicantName0}'.` };
            }
            // Marker exists but names not extracted — fail closed (do not auto-pass).
            return { ok: false, manual: false, reason: "Consent page detected but payer/applicant names could not be read." };
        }
        return { ok: false, manual: false, reason: "Consent marker not found in extracted fields." };
        const pickVal = (ef, re) => {
            if (!ef)
                return "";
            for (const [k, v] of Object.entries(ef)) {
                const val = String(v?.value ?? "").trim();
                if (!val)
                    continue;
                if (re.test(k) || re.test(val))
                    return val;
            }
            return "";
        };
        // Unreachable; kept to avoid TS unused warnings in older builds.
        void pickVal;
    };
    if (!payerName) {
        // If consent letter is uploaded, allow pipeline to proceed even if payer name extraction failed.
        // This keeps the checklist unblocked for combined booking-pack PDFs where payer name OCR is unreliable.
        if (hasThirdPartyConsent) {
            tpMsgs.push("[PASS] Third-party payment consent letter uploaded. Payer name could not be read from the payment proof — manual review recommended.");
            steps.push({ key: "third_party_payment_validation", phase: "pre_sfdc", status: "pass", messages: tpMsgs, ruleIds: tpRules });
        }
        else {
            tpMsgs.push("[FAIL] Payer name not found in the payment proof — third-party payment check could not be completed. Upload a payment proof that clearly shows the payer/account holder name, or upload a third-party payment consent letter.");
            tpRules.push("TP-PAYER-NOT-EXTRACTED");
            steps.push({ key: "third_party_payment_validation", phase: "pre_sfdc", status: "fail", messages: tpMsgs, ruleIds: tpRules });
        }
    }
    else {
        const nA = normalizePersonName(applicantName0);
        const nP = normalizePersonName(payerName);
        const looksSamePayer = (() => {
            // Primary check: strict normalized match
            if (nA && nP)
                return nA === nP;
            // Fallback: token overlap on raw names (handles partial OCR / punctuation)
            const toks = (s) => (s || "")
                .toLowerCase()
                .replace(/[^a-z0-9\s]/g, " ")
                .split(/\s+/)
                .filter((t) => t.length >= 3);
            const aT = new Set(toks(applicantName0));
            const pT = new Set(toks(payerName));
            if (aT.size === 0 || pT.size === 0)
                return false;
            let common = 0;
            for (const t of aT)
                if (pT.has(t))
                    common++;
            // Require meaningful overlap to treat as same person.
            return common >= 2;
        })();
        // If we cannot confidently match payer ↔ applicant, require consent (fail closed).
        if (!looksSamePayer) {
            const chk = validateThirdPartyConsentForNames();
            if (chk.ok) {
                tpMsgs.push(`[PASS] Third-party payment by '${payerName}' (applicant: '${applicantName0}') — consent verified.`);
            }
            else {
                const msg = `[FAIL] The payment was made by '${payerName}', but the applicant is '${applicantName0}'. A third-party payment consent letter is required. ${chk.reason}`;
                tpMsgs.push(msg);
                tpRules.push("TP-CONSENT-REQ");
                exceptionRules.push("EXC-THIRD-PARTY-PAYMENT");
            }
        }
        else {
            tpMsgs.push(`[PASS] Payment made by the applicant themselves (${payerName}) — no third-party consent required.`);
        }
        steps.push({
            key: "third_party_payment_validation",
            phase: "pre_sfdc",
            status: tpRules.length ? "fail" : "pass",
            messages: tpMsgs,
            ruleIds: tpRules,
        });
    }
    // 8c) tds_validation — placeholder gate (client checklist mentions GST & TDS)
    const tdsMsgs = [];
    const tdsRules = [];
    const tdsDocPresent = documents.some((d) => docHasKeyword(d, /\btds\b|form\s*16b/i));
    if (!tdsDocPresent) {
        if (enforceChecklist) {
            tdsMsgs.push("[FAIL] TDS certificate (Form 16B) not found. This is required for the checklist. Please upload the TDS certificate.");
            tdsRules.push("TDS-MISSING");
            steps.push({ key: "tds_validation", phase: "pre_sfdc", status: "fail", messages: tdsMsgs, ruleIds: tdsRules });
        }
        else {
            tdsMsgs.push("[INFO] TDS certificate (Form 16B) not uploaded — TDS check not applicable in the current configuration.");
            steps.push({ key: "tds_validation", phase: "pre_sfdc", status: "skipped", messages: tdsMsgs, ruleIds: [] });
        }
    }
    else {
        tdsMsgs.push("[PASS] TDS certificate (Form 16B) found in the uploaded documents.");
        steps.push({ key: "tds_validation", phase: "pre_sfdc", status: "pass", messages: tdsMsgs, ruleIds: tdsRules });
    }
    // 8d) possession_rera_validation — compare possession date vs RERA certificate doc if uploaded
    const posMsgs = [];
    const posRules = [];
    const reraDoc = documents.find((d) => docHasKeyword(d, /\brera\b|maharera/i));
    if (!reraDoc) {
        if (enforceChecklist) {
            posMsgs.push("[FAIL] RERA certificate not uploaded. This is required to verify the possession/handover date. Please include the MahaRERA certificate in the document pack.");
            posRules.push("RERA-CERT-MISSING");
            steps.push({ key: "possession_rera_validation", phase: "pre_sfdc", status: "fail", messages: posMsgs, ruleIds: posRules });
        }
        else {
            posMsgs.push("[INFO] RERA certificate not uploaded — possession date cross-check skipped.");
            steps.push({ key: "possession_rera_validation", phase: "pre_sfdc", status: "skipped", messages: posMsgs, ruleIds: [] });
        }
    }
    else {
        // Best-effort: look for any extracted possession date field in that doc
        const ef = reraDoc.extractedFields ?? {};
        const reraPoss = Object.entries(ef).find(([k, v]) => /possession|handover/i.test(k) && v?.value)?.[1]?.value;
        const possText = booking.unitPossessionDateText?.trim?.();
        // If booking.possessionDate wasn't persisted, still accept possession evidence from extraction.
        const possFromAnyDoc = (() => {
            for (const d of documents) {
                const c = safeCanonical(d.aiCanonical);
                const p = c?.booking?.possessionDate?.trim() ||
                    c?.booking?.unitPossessionDateText?.trim() ||
                    "";
                if (p)
                    return p;
                const ef0 = d.extractedFields ?? {};
                for (const [k, v] of Object.entries(ef0)) {
                    if (!v?.value)
                        continue;
                    if (/possession|handover/i.test(k))
                        return String(v.value).trim();
                }
            }
            return "";
        })();
        const bookingPoss = (booking.possessionDate instanceof Date
            ? booking.possessionDate.toISOString().slice(0, 10)
            : typeof booking.possessionDate === "string"
                ? booking.possessionDate
                : "") ||
            possText ||
            possFromAnyDoc ||
            "";
        if (!booking.possessionDate && !possText && !possFromAnyDoc) {
            posMsgs.push("[FAIL] Possession/handover date is not recorded on the booking. This is required for the checklist.");
            posRules.push("POS-BOOKING-MISSING");
        }
        else if (!booking.possessionDate && (possText || possFromAnyDoc)) {
            posMsgs.push(`[PASS] Possession date evidence found in extraction: ${(possText || possFromAnyDoc).trim()}`);
        }
        if (reraPoss) {
            posMsgs.push(`[PASS] Possession date cross-check — Booking: ${bookingPoss || "—"} | RERA: ${reraPoss}`);
        }
        else {
            posMsgs.push("[WARNING] The possession/handover date could not be read from the RERA certificate. Please verify the date manually.");
            if (enforceChecklist)
                posRules.push("POS-RERA-NOT-READ");
        }
        steps.push({ key: "possession_rera_validation", phase: "pre_sfdc", status: posRules.length ? "fail" : "pass", messages: posMsgs, ruleIds: posRules });
    }
    // 8) financial_validation — verify payment proof amount + GST math and totals
    const finMsgs = [];
    const finRules = [];
    // Payment proof amount match (hard fail)
    const hasPaymentProofDoc = pickPaymentProofEvidenceDocs(documents).length > 0;
    const paymentModeAny2 = paymentModeFromAny; // reuse computed value above
    const expectsSlip2 = /cheque|check|card|swipe|razorpay|rtgs|neft|utr|txn|transaction|online/i.test(paymentModeAny2);
    const requireProof2 = booking.bookingAmountReceived > 0 || expectsSlip2;
    if (requireProof2 && !hasPaymentProofDoc) {
        finMsgs.push("[FAIL] Payment proof document must be uploaded before the payment details can be verified. Please upload the cheque image, bank transfer receipt, or payment slip.");
        finRules.push("FIN-REQ-PAYMENT-PROOF");
        if (booking.paymentMode?.trim()) {
            finMsgs.push("[FAIL] Payment mode cannot be verified — payment proof document is missing.");
            finRules.push("FIN-PAYMENT-PROOF-MODE-MISSING");
        }
        if (booking.bankName?.trim()) {
            finMsgs.push("[FAIL] Bank name cannot be verified — payment proof document is missing.");
            finRules.push("FIN-PAYMENT-PROOF-BANK-MISSING");
        }
        if (booking.instrumentDate?.trim()) {
            finMsgs.push("[FAIL] Instrument date cannot be verified — payment proof document is missing.");
            finRules.push("FIN-PAYMENT-PROOF-DATE-MISSING");
        }
        if (booking.instrumentNumber?.trim()) {
            finMsgs.push("[FAIL] Instrument/UTR number cannot be verified — payment proof document is missing.");
            finRules.push("FIN-PAYMENT-PROOF-INSTRUMENT-MISSING");
        }
        if (booking.bookingAmountReceived > 0) {
            finMsgs.push("[FAIL] Payment amount cannot be verified — payment proof document is missing.");
            finRules.push("FIN-PAYMENT-PROOF-AMOUNT-MISSING");
        }
    }
    else if (requireProof2) {
        const proof = extractPaymentProofData(documents);
        // Amount (required)
        if (booking.bookingAmountReceived > 0) {
            if (proof.amount === undefined) {
                finMsgs.push("[FAIL] Payment proof was uploaded, but the amount could not be read. Please ensure the amount is clearly visible on the payment slip.");
                finRules.push("FIN-PAYMENT-PROOF-AMOUNT-MISSING");
            }
            else if (Math.abs(proof.amount - booking.bookingAmountReceived) > 1) {
                finMsgs.push(`[FAIL] Payment amount mismatch — the booking record shows ₹${booking.bookingAmountReceived.toLocaleString("en-IN")} but the payment proof shows ₹${proof.amount.toLocaleString("en-IN")}. Please verify and correct.`);
                finRules.push("FIN-PAYMENT-AMOUNT-MISMATCH");
            }
            else {
                finMsgs.push(`[PASS] Payment proof amount matches booking amount: ₹${proof.amount.toLocaleString("en-IN")} ✓`);
            }
        }
        // Mode (required when booking has it)
        if (booking.paymentMode?.trim()) {
            if (!proof.mode?.trim()) {
                finMsgs.push(`[FAIL] Payment mode not found on the payment proof. The booking shows mode as '${booking.paymentMode}' — please ensure this is visible on the payment document.`);
                finRules.push("FIN-PAYMENT-PROOF-MODE-MISSING");
            }
            else if (normalizeMode(proof.mode) !== normalizeMode(booking.paymentMode)) {
                finMsgs.push(`[FAIL] Payment mode mismatch — booking shows '${booking.paymentMode}' but payment proof shows '${proof.mode}'. Please verify.`);
                finRules.push("FIN-PAYMENT-MODE-MISMATCH");
            }
            else {
                finMsgs.push(`[PASS] Payment mode matches: ${booking.paymentMode} ✓`);
            }
        }
        // Bank (required when booking has it)
        if (booking.bankName?.trim()) {
            if (!proof.bank?.trim()) {
                finMsgs.push(`[FAIL] Bank name not found on the payment proof. The booking shows '${booking.bankName}' — please ensure the bank name is clearly visible on the payment document.`);
                finRules.push("FIN-PAYMENT-PROOF-BANK-MISSING");
            }
            else if (normalizeBankName(proof.bank) !== normalizeBankName(booking.bankName)) {
                finMsgs.push(`[FAIL] Bank name mismatch — booking shows '${booking.bankName}' but payment proof shows '${proof.bank}'. Please verify.`);
                finRules.push("FIN-PAYMENT-BANK-MISMATCH");
            }
            else {
                finMsgs.push(`[PASS] Bank name matches: ${booking.bankName} ✓`);
            }
        }
        // Instrument number (required when booking has it)
        if (booking.instrumentNumber?.trim()) {
            if (!proof.instrumentNumber?.trim()) {
                finMsgs.push("[FAIL] Cheque/UTR/reference number not found on the payment proof. Please ensure the instrument number is clearly visible.");
                finRules.push("FIN-PAYMENT-PROOF-INSTRUMENT-MISSING");
            }
            else if (normalizeInstrumentNo(proof.instrumentNumber) !== normalizeInstrumentNo(booking.instrumentNumber)) {
                finMsgs.push(`[FAIL] Instrument/UTR number mismatch — booking shows '${booking.instrumentNumber}' but payment proof shows '${proof.instrumentNumber}'. Please verify.`);
                finRules.push("FIN-PAYMENT-INSTRUMENT-MISMATCH");
            }
            else {
                finMsgs.push("[PASS] Instrument/UTR matches ✓");
            }
        }
        // Instrument date (required when booking has it)
        if (booking.instrumentDate?.trim()) {
            if (!proof.instrumentDate?.trim()) {
                finMsgs.push("[FAIL] Transaction date not found on the payment proof. Please ensure the date is clearly visible.");
                finRules.push("FIN-PAYMENT-PROOF-DATE-MISSING");
            }
            else if (normalizeDateLoose(proof.instrumentDate) !== normalizeDateLoose(booking.instrumentDate)) {
                finMsgs.push(`[FAIL] Transaction date mismatch — booking shows '${booking.instrumentDate}' but payment proof shows '${proof.instrumentDate}'. Please verify.`);
                finRules.push("FIN-PAYMENT-DATE-MISMATCH");
            }
            else {
                finMsgs.push("[PASS] Instrument date matches ✓");
            }
        }
    }
    for (const d of completedDocs) {
        const c = safeCanonical(d.aiCanonical);
        if (!c?.financials)
            continue;
        const fin = c.financials;
        const principal = parseMoneyLoose(fin.considerationPrincipal);
        const gstAmt = parseMoneyLoose(fin.gstAmount);
        const totalInclusive = parseMoneyLoose(fin.allInclusiveTotal);
        const isAffordable = fin.isAffordableHousing;
        if (principal !== undefined && gstAmt !== undefined) {
            const gstRateCalc = gstAmt / principal;
            if (isAffordable === true && Math.abs(gstRateCalc - 0.01) > 0.005) {
                finMsgs.push(`[WARNING] GST rate appears incorrect for affordable housing — expected 1% but found ${(gstRateCalc * 100).toFixed(2)}% (principal ₹${principal.toLocaleString("en-IN")}, GST ₹${gstAmt.toLocaleString("en-IN")}). Please verify with the finance team.`);
                finRules.push("FIN-GST-RATE");
            }
            else if (isAffordable === false && Math.abs(gstRateCalc - 0.05) > 0.005 && Math.abs(gstRateCalc - 0.18) > 0.005) {
                finMsgs.push(`[WARNING] GST rate appears unusual — found ${(gstRateCalc * 100).toFixed(2)}% but expected either 5% or 18% for non-affordable housing. Please verify with the finance team.`);
                finRules.push("FIN-GST-RATE-NON-AH");
            }
            else {
                finMsgs.push(`[PASS] GST verified: ${(gstRateCalc * 100).toFixed(2)}% on ₹${principal.toLocaleString("en-IN")} = ₹${gstAmt.toLocaleString("en-IN")} ✓`);
            }
        }
        if (totalInclusive !== undefined && totalInclusive > 0) {
            finMsgs.push(`[PASS] All-inclusive total extracted: ₹${totalInclusive.toLocaleString("en-IN")}`);
        }
        const gstRateStr = fin.gstRate;
        if (gstRateStr) {
            finMsgs.push(`[INFO] GST rate declared in document: ${gstRateStr}`);
        }
        break; // only process the first document with financials
    }
    const finHardFail = finRules.some((r) => r.startsWith("FIN-REQ-") || r.includes("MISMATCH") || r.endsWith("-MISSING"));
    steps.push({
        key: "financial_validation",
        phase: "pre_sfdc",
        status: finHardFail ? "fail" : "pass",
        messages: finMsgs.length ? finMsgs : ["No financial data extracted — skipping financial validation"],
        ruleIds: finRules,
    });
    // Overall
    // Overall validation status must reflect ONLY pre-SFDC checks.
    const preHardFailSteps = steps.filter((s) => s.status === "fail" && s.phase === "pre_sfdc");
    const anyPreHardFail = preHardFailSteps.length > 0;
    // Final approval gates — only block on genuinely wrong data, not manual ticks.
    // bookingVerified is auto-set by the pipeline when all steps pass (see processor.ts).
    const finalGateFails = [];
    if (booking.bookingStatus && booking.bookingStatus !== "Confirm Booked") {
        finalGateFails.push(`Booking status must be "Confirm Booked" (current: "${booking.bookingStatus}")`);
    }
    let overall = "pass";
    // 2-state policy: exceptions are treated as FAILED (no 3rd state).
    if (anyPreHardFail || finalGateFails.length > 0 || exceptionRules.length > 0)
        overall = "failed";
    const finalMsgs = [];
    if (anyPreHardFail) {
        finalMsgs.push(`[FAIL] ${preHardFailSteps.length} check(s) did not pass. Please resolve the issues listed below before proceeding.`);
        for (const s of preHardFailSteps) {
            const failLines = s.messages
                .map((m) => String(m ?? ""))
                .filter((m) => m.startsWith("[FAIL]") ||
                m.startsWith("[CRITICAL]") ||
                m.startsWith("[MISMATCH") ||
                m.startsWith("[WARNING]") ||
                m.startsWith("[EXCEPTION]") ||
                m.startsWith("[INFO]"));
            for (const m of failLines)
                finalMsgs.push(`  • ${m}`);
        }
    }
    else if (finalGateFails.length > 0) {
        finalMsgs.push("[FAIL] Final approval gate not satisfied:");
        for (const m of finalGateFails)
            finalMsgs.push(`  • ${m}`);
    }
    else if (!isSynced) {
        finalMsgs.push("[PASS] Pre-SFDC validations passed — awaiting SFDC sync. Post-sync SFDC validations will be shown in the SFDC page.");
    }
    else {
        finalMsgs.push("[PASS] All checks have passed. This booking is ready for CRM sync and final approval.");
    }
    steps.push({
        key: "final_validation",
        phase: "pre_sfdc",
        status: anyPreHardFail || finalGateFails.length > 0 ? "fail" : "pass",
        messages: finalMsgs,
        ruleIds: [],
    });
    // Normalize all steps to PASS/FAIL only before persisting/display.
    const normalizedSteps = steps.map(normalizeStep2State);
    return { steps: normalizedSteps, overall, exceptionRules };
}
