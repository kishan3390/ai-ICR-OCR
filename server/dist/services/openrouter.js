import { z } from "zod";
import { readFile } from "node:fs/promises";
import { env, hasOpenRouter } from "../config/env.js";
import { CanonicalSchema } from "./extractionCanonical.js";
import { fetchImagesAsBase64 } from "./pdfText.js";
/** Recursively replace null → undefined so Zod optional fields don't reject AI nulls */
function stripNulls(obj) {
    if (obj === null)
        return undefined;
    if (Array.isArray(obj))
        return obj.map(stripNulls);
    if (typeof obj === "object") {
        return Object.fromEntries(Object.entries(obj)
            .map(([k, v]) => [k, stripNulls(v)])
            .filter(([, v]) => v !== undefined));
    }
    return obj;
}
const FieldEntry = z.object({
    value: z.string(),
    confidence: z.number().min(0).max(100).optional(),
});
const FlatExtractedFieldsSchema = z.record(z.union([z.string(), z.number(), z.boolean()]));
const ExtractionSchema = z.object({
    documentTypeGuess: z.string(),
    /** Free-form labels for UI / audit */
    fields: z.record(FieldEntry),
    /** Pre-aligned payload for validators + DB merge — fill from PDF text + page images */
    canonical: CanonicalSchema.optional(),
    notes: z.string().optional(),
    /**
     * New fixed-template output (preferred):
     * - extractedFields: flat string map (will be normalized into `fields`)
     * - postSfdc: ignored during PDF extraction (filled by CRM later)
     */
    extractedFields: FlatExtractedFieldsSchema.optional(),
    postSfdc: z.unknown().optional(),
});
let cachedFixedTemplateText = null;
async function loadFixedTemplateText() {
    if (cachedFixedTemplateText)
        return cachedFixedFixedTemplateTextGuard(cachedFixedTemplateText);
    try {
        const url = new URL("../../docs/booking-pack-extraction-template.json", import.meta.url);
        const raw = await readFile(url, "utf8");
        cachedFixedTemplateText = raw.trim();
        return cachedFixedFixedTemplateTextGuard(cachedFixedTemplateText);
    }
    catch {
        // If template isn't available (should not happen), still run extraction with legacy schema.
        cachedFixedTemplateText = "";
        return "";
    }
}
function cachedFixedFixedTemplateTextGuard(s) {
    // Prevent runaway prompt size.
    return s.length > 80_000 ? s.slice(0, 80_000) : s;
}
function buildSystemPrompt() {
    return `You are the first-stage extractor for an Indian real-estate booking / KYC PDF pack.
The app uses model: ${env.openRouterModel} (set via OPENROUTER_MODEL).

PRIMARY INPUT: the page images attached to this message. Read every page end-to-end — booking forms, payment receipts, terms pages, KYC photographs (PAN card, Aadhaar card), bank statements, cheque images, and parking schedules are all relevant.
SECONDARY INPUT: raw text from the PDF text layer (when present). Use it only to disambiguate or copy exact spellings; if text layer is empty or wrong, trust the images.

MANDATORY KYC EXTRACTION (do not skip):
- Many uploads are a single multi-page "booking pack" PDF (printed form + embedded photos). The document type may be labelled like "Booking Form pack" — you must still locate PAN and Aadhaar **card photos** on attachment pages (often near labels "PAN card", "Aadhaar", "Upload image").
- When you see a PAN card layout (Income Tax / GOVT OF INDIA / Permanent Account Number / photo of holder), you MUST transcribe applicant.panOnCard as the 10-character PAN shown on that card. Zoom mentally into the card region; read digits/letters even if the scan is slightly soft — typical user uploads are legible.
- When you see Aadhaar front (photo + 12-digit number) and Aadhaar back (address lines), you MUST fill applicant.aadhaarOnCard (12 digits from front) and applicant.aadhaarAddressOnBack (full visible address text from back, all languages).
- Put extra OCR text in "fields" as well, e.g. "PAN Number (on card)": "ABCDE1234F", "Aadhaar Number (on card)": "123456789012", so downstream tools can read values even if JSON nesting varies.

ANTI-FALSE-NEGATIVE RULES FOR validationFlags:
- Do NOT add warning/critical flags claiming "blurry", "unreadable", "too fuzzy", or "cannot read" for panOnCard or aadhaarAddressOnBack if you were able to fill canonical.applicant.panOnCard (valid 10-char PAN) or aadhaarAddressOnBack (substantial address text) respectively. Those contradict each other — pick one: either extract the value OR omit the field and explain once; never both fill and flag blur for the same field.
- Only use blur/unreadable flags when there is genuinely NO card image in the PDF, or the PAN/Aadhaar region is redacted/cropped out — not for normal JPEG/PDF print quality.

CRITICAL — CROSS-DOCUMENT KYC RULES:
1. Aadhaar: The booking form may have a typed-in Aadhaar number (aadhaarFormEntry). The PDF may show Aadhaar FRONT (photo + 12-digit number) and Aadhaar BACK (full address in English and/or regional language). Extract: (a) aadhaarOnCard from the FRONT image, (b) aadhaarAddressOnBack from the BACK, (c) applicant.nameOnAadhaarCard and applicant.dobOnAadhaarCard as printed on the Aadhaar FRONT. If form number vs front image differs, report a CRITICAL validation flag.
2. PAN: The booking form may have a typed-in PAN (applicant.pan) AND the PDF may contain a photo of the physical PAN card (panOnCard). Extract BOTH separately. Also extract applicant.nameOnPanCard and applicant.dobOnPanCard as printed on the PAN card image (required for identity verification).
3. Name: Compare the name in the booking form against the name on PAN/Aadhaar cards. Report mismatches as a WARNING flag.
4. Financials: Extract all financial figures. Verify: GST on consideration is 1% (affordable housing) or 5%/18% (non-affordable). Check that principal + GST ≈ total. Report any arithmetic mismatch.
Also for **Payment Proof / Receipt / Bank advice** pages, extract these into "fields" with clear labels so validators can check payment proof:
- "Payment proof amount": the amount shown/paid/received on the receipt or bank advice (numbers only if possible)
- "Payment proof reference": UTR / txn / cheque / reference number
- "Payment proof date": date shown on the receipt/advice (DD/MM/YYYY if possible)
- "Payment Mode": NEFT / RTGS / Cheque / Card Swipe / Razorpay / Online (as written)
- "Bank Name": bank shown on the slip/receipt (as written)
- "Payer name": payer/customer/account holder name on the slip/receipt (as written). Look for labels: "Payer name", "Account holder", "Remitter", "Paid by", "Sender name".

CRITICAL — CHECKLIST ATTACHMENTS INSIDE BOOKING PACK (must detect when present):
- If you see a page/section titled like **"FORM 16B"** or **"TDS CERTIFICATE"**, you MUST add at least one field key that clearly signals presence:
  - "TDS proof (Form 16B)": "Present"
  and also copy any visible "Buyer PAN", "Acknowledgement no", "Challan/CIN", "TDS amount", "Deposit date" into fields.
- If you see a section titled like **"RERA CERTIFICATE"** or **"MAHARERA"**, you MUST add:
  - "RERA certificate": "Present"
  and extract possession/handover date if printed (into fields key containing "Possession" or "Handover").
- If you see a section titled like **"THIRD-PARTY PAYMENT CONSENT"**, you MUST add:
  - "Third-party payment consent": "Present"
  and extract ALL of the following from it into fields:
  - "Payer name": the full name of the person who made the payment
  - "Applicant name": the full name of the applicant/buyer
  - "Relationship": the relationship of the payer to the applicant (e.g. "Self", "Father", "Spouse")
  - "Consent ID": the ID printed on the consent page (e.g. "TPC-0001")
5. Co-applicants: If there are multiple applicants/buyers, extract each one individually into the coApplicants array with their own PAN, DOB, phone, email, address, and share ratio.
5b. Passport (NRI): If booking.isNri or a passport image is present, extract applicant.nameOnPassport and applicant.dobOnPassport from the passport photo page.
5c. Identity verification: applicant.fullName and applicant.dob on the booking form must be cross-checked against nameOnPanCard, nameOnAadhaarCard, dobOnPanCard, dobOnAadhaarCard (and passport when NRI). If any mismatch exists and there is NO valid consent letter, report WARNING validationFlags for name/dob discrepancy.
5d. Signature verification (MANDATORY for approval): Within the same booking pack PDF, locate:
- the PAN card holder's signature (typically a small handwritten signature on the PAN card), and
- the applicant's handwritten signature on the booking form (often near declarations / signature line).
Then populate canonical.signature with:
- panSignaturePresent (true/false)
- formSignaturePresent (true/false)
- match (true/false) ONLY if you are reasonably confident; otherwise omit match
- confidence (0-100) when you provide match or when you are unsure
- exceptionNeeded=true when signatures are present but too unclear / too small / low-quality to compare reliably
- reason: 1 short line explaining your decision (e.g. "Both signatures present; overall stroke pattern matches" OR "Form signature too faint to compare")
6. Source Details: Many booking forms include a boxed "Source Details" section with Source Name (often person + company in parentheses), Mobile Number (may include +91), and RERA ID. Map these into canonical.booking.sourceName, sourceContact, and sourceReraId respectively. Also duplicate into "fields" with clear labels. If RERA is blank on the form, omit sourceReraId.
7. Applicant contact: The buyer/applicant section often has "Mobile number (applicant)" and "Email (applicant)" distinct from Source Details. Extract applicant.phone (10-digit Indian mobile or international for NRI) and applicant.email. Do not confuse applicant.mobile with booking.sourceContact (broker).
8. Unit Details (Floor Plan / Annexure): A section titled like "Unit Details – (As per Floor Plan – Annexure)" may appear above Source Details. It typically has: Typology, RERA Carpet Area, EBVT Area, Building, Floor, Unit Number, Car Parking, Source of Funding (self/bank/etc. — NOT the broker), Possession Date. Map into canonical.booking: typology, reraCarpetArea, ebvtArea, towerName (from Building line), unit (from Unit Number), unitFloor, carParking, unitFundingSource, unitPossessionDateText (verbatim e.g. "28th Feb 2027"). Also fill possessionDate string when you can normalize the date. Duplicate into "fields" with labels matching the form.

Return ONE JSON object ONLY (no markdown). Shape:
{
  "documentTypeGuess": "short English label e.g. Booking Form pack",
  "fields": { "Any human label": { "value": "string", "confidence": 0-100 } },
  "canonical": {
    "booking": {
      "unit": "flat/unit identifier e.g. HP 02-03-03",
      "agreementValue": number,
      "bookingAmountReceived": number,
      "paymentMode": "Cheque | NEFT | RTGS | Card Swipe | Razorpay | Online",
      "taxCode": "GST1 | GST5 | GST18",
      "towerName": "building/wing/tower name",
      "isNri": false,
      "possessionDate": "DD/MM/YYYY expected possession / handover date if present",
      "bankName": "name of bank for payment instrument e.g. HDFC Bank",
      "instrumentDate": "DD/MM/YYYY date on cheque or RTGS/NEFT transfer",
      "instrumentNumber": "cheque number OR UTR/RTGS reference OR Razorpay transaction ID",
      "parkingDetails": "parking slot / car park allotment details if mentioned",
      "bookingSource": "channel / agent / CP name if mentioned (legacy; prefer sourceName when Source Details block exists)",
      "sourceName": "Source Name from Source Details e.g. Nitin Chaturvedi (Square yards consulting private limited)",
      "sourceContact": "Mobile from Source Details e.g. +919892631808",
      "sourceReraId": "RERA ID from Source Details if printed, else omit",
      "typology": "e.g. 1 BHK B",
      "reraCarpetArea": "e.g. 328.62 sq.ft. / 30.53 sq.m.",
      "ebvtArea": "e.g. 61.89 sq.ft. / 5.75 sq.m.",
      "unitFloor": "floor number as string e.g. 3",
      "carParking": "parking slot text or empty",
      "unitFundingSource": "Source of Funding from Unit Details e.g. Bank",
      "unitPossessionDateText": "Possession date as printed e.g. 28th Feb 2027",
      "paymentPlanType": "CLP | Down Payment | Flexi | Subvention — whichever is ticked",
      "digitallySignedDate": "DD/MM/YYYY date when booking form was digitally signed/verified"
    },
    "signature": {
      "panSignaturePresent": true,
      "formSignaturePresent": true,
      "match": true,
      "confidence": 82,
      "reason": "Both signatures visible; stroke pattern and slant broadly match",
      "exceptionNeeded": false
    },
    "applicant": {
      "fullName": "primary buyer name from booking form",
      "pan": "10-char PAN typed in form (not from card image)",
      "phone": "10-digit Indian mobile (or international for NRI)",
      "email": "email address of primary applicant",
      "dob": "DD/MM/YYYY date of birth of primary applicant",
      "address": "full permanent/correspondence address of primary applicant",
      "aadhaarLast4": "last 4 digits of Aadhaar (from any source)",
      "panOnCard": "10-char PAN as read from physical PAN card image",
      "aadhaarFormEntry": "full 12-digit Aadhaar typed in the booking form fields",
      "aadhaarOnCard": "full 12-digit Aadhaar as read from the physical Aadhaar card FRONT image",
      "aadhaarAddressOnBack": "full address as printed on the Aadhaar card BACK (all readable lines; pin code if visible)",
      "nameOnPanCard": "full name as printed on PAN card",
      "nameOnAadhaarCard": "full name as printed on Aadhaar card front",
      "dobOnPanCard": "DOB as on PAN card DD/MM/YYYY",
      "dobOnAadhaarCard": "DOB as on Aadhaar card",
      "nameOnPassport": "name as on passport (NRI)",
      "dobOnPassport": "DOB as on passport (NRI)",
      "coApplicants": [
        {
          "fullName": "co-applicant name",
          "pan": "co-applicant PAN",
          "dob": "DD/MM/YYYY",
          "phone": "mobile number",
          "email": "email",
          "address": "address if different from primary",
          "aadhaarLast4": "last 4 digits",
          "shareRatio": "e.g. 50:50 or 33.34"
        }
      ]
    },
    "financials": {
      "allInclusiveTotal": number,
      "considerationPrincipal": number,
      "gstAmount": number,
      "gstRate": "1% or 5% or 18%",
      "stampDuty": number,
      "camTotal": number,
      "bookingAmountTotal": number,
      "isAffordableHousing": true or false
    },
    "consentLetter": {
      "declarantName": "full name of the person signing this letter",
      "nameOnAadhaar": "name exactly as written on Aadhaar card, as stated in the letter",
      "nameOnPan": "name exactly as written on PAN card, as stated in the letter",
      "nameOnBookingForm": "name as used in the booking form / agreement, as stated in the letter",
      "dobOnPan": "DOB as stated in the letter for PAN / income-tax record",
      "dobOnAadhaar": "DOB as stated in the letter for Aadhaar",
      "dobOnBookingForm": "DOB as stated in the letter for the booking form",
      "nameOnPassport": "if NRI: name on passport as stated in the letter",
      "panNumber": "PAN number mentioned in the letter for identification",
      "aadhaarNumber": "Aadhaar number (full or last 4 digits) mentioned in the letter",
      "address": "permanent / correspondence address of the declarant as stated in the letter",
      "discrepancyExplanation": "the letter's own explanation for why the names or DOBs differ",
      "isValid": true,
      "invalidReason": "leave blank if valid; otherwise state what is missing or wrong"
    },
    "validationFlags": [
      {
        "severity": "critical | warning | info",
        "field": "field name e.g. aadhaarNumber",
        "message": "Clear English explanation of the issue",
        "evidence": "exact values found e.g. form=594384478356 card=034391178333"
      }
    ]
  },
  "notes": "optional short comment"
}

Rules:
- Fill "canonical" as completely as possible from the PDF; this drives all downstream validation and CRM merge.
- Use "fields" for any extra key-value pairs not covered by canonical.
- If something is not visible, omit that key entirely (do not use null or empty string unless the field is genuinely blank on the document).
- Prefer numbers (not strings) for all monetary amounts in canonical.
- ALWAYS populate validationFlags when you detect: (a) Aadhaar form vs card mismatch, (b) PAN form vs card mismatch, (c) name mismatch between form and KYC cards, (d) GST arithmetic error, (e) payment amount that looks wrong.
- Do NOT add spurious blur/unreadable flags — see ANTI-FALSE-NEGATIVE RULES above.
- validationFlags can be empty array [] if everything checks out perfectly.
- For Indian affordable housing: GST on consideration is 1%. If you see a different rate applied, flag it as WARNING.
- CONSENT LETTER RULES: If this document is a consent / declaration letter for a name or DOB discrepancy, populate the "consentLetter" block. For a NAME mismatch: isValid=true if at least two of nameOnAadhaar / nameOnPan / nameOnBookingForm are filled AND discrepancyExplanation explains the difference. For a DOB-only mismatch: at least two of dobOnPan / dobOnAadhaar / dobOnBookingForm filled AND discrepancyExplanation. Do NOT require PAN number, Aadhaar number, or address in the letter. If unreadable, set isValid=false in invalidReason.`;
}
function stripCodeFences(s) {
    return s
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
}
function extractFirstJsonObject(s) {
    const text = stripCodeFences(s);
    const start = text.indexOf("{");
    if (start < 0)
        return null;
    let depth = 0;
    let inStr = false;
    let esc = false;
    for (let i = start; i < text.length; i++) {
        const ch = text[i];
        if (inStr) {
            if (esc) {
                esc = false;
                continue;
            }
            if (ch === "\\") {
                esc = true;
                continue;
            }
            if (ch === "\"")
                inStr = false;
            continue;
        }
        if (ch === "\"") {
            inStr = true;
            continue;
        }
        if (ch === "{")
            depth++;
        if (ch === "}") {
            depth--;
            if (depth === 0)
                return text.slice(start, i + 1);
        }
    }
    return null;
}
export async function extractFromDocument(params) {
    if (!hasOpenRouter()) {
        return heuristicExtraction(params.originalName, params.pdfPlainText);
    }
    const textLayer = params.pdfPlainText && params.pdfPlainText.length > 0
        ? `--- PDF text layer (${params.pdfPlainText.length} chars, ~${params.pdfNumPages ?? "?"} pages) ---\n${params.pdfPlainText.slice(0, 120_000)}`
        : "--- No PDF text layer (image-only); infer from page images. ---";
    const baseIntro = `Process this complete booking/KYC PDF.

File name: ${params.originalName}
MIME: ${params.mimeType}
Source URL: ${params.secureUrl}
Pages (if known): ${params.pdfNumPages ?? "unknown"}

${textLayer}

TASK REMINDER: If this PDF contains attachment pages with PAN card and/or Aadhaar card images, you must extract applicant.panOnCard, applicant.aadhaarOnCard, and applicant.aadhaarAddressOnBack (from Aadhaar back) into canonical, and duplicate key values into "fields" with clear labels. This is required for approval — give your best transcription.`;
    const maxPages = env.pdfVisionMaxPages;
    let visionUrls = params.pdfPageImageUrls && params.pdfPageImageUrls.length > 0
        ? params.pdfPageImageUrls.slice(0, maxPages)
        : [params.secureUrl];
    // Embed as data URLs so OpenRouter/Google never fetches Cloudinary (401 if URL unsigned / blocked).
    visionUrls = await fetchImagesAsBase64(visionUrls, maxPages);
    const userContent = [{ type: "text", text: baseIntro }];
    for (const url of visionUrls) {
        userContent.push({ type: "image_url", image_url: { url } });
    }
    async function callModel(model) {
        const fixedTemplate = await loadFixedTemplateText();
        const baseMessages = [
            {
                role: "system",
                content: buildSystemPrompt() +
                    (fixedTemplate
                        ? `\n\nIMPORTANT OUTPUT FORMAT (MUST FOLLOW):\n- Output ONLY valid JSON.\n- Prefer using the fixed template keys below.\n- If you output "extractedFields" (flat map), it will be used as the canonical extracted fields.\n- DO NOT populate postSfdc from PDF; set postSfdc.syncStatus='pending' if present.\n\nFIXED TEMPLATE (fill values, keep keys):\n${fixedTemplate}\n`
                        : ""),
            },
            { role: "user", content: userContent },
        ];
        async function runOnce(extraSystemNudge) {
            const messages = extraSystemNudge
                ? [
                    { role: "system", content: `${buildSystemPrompt()}\n\nIMPORTANT: ${extraSystemNudge}` },
                    { role: "user", content: userContent },
                ]
                : baseMessages;
            const res = await fetch(`${env.openRouterBaseUrl}/chat/completions`, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${env.openRouterApiKey}`,
                    "Content-Type": "application/json",
                    "HTTP-Referer": "http://localhost:8080",
                    "X-Title": "Booking Approval Hub",
                },
                body: JSON.stringify({
                    model,
                    messages,
                    // Try to force strict JSON when supported by the model/provider.
                    response_format: { type: "json_object" },
                    temperature: 0.05,
                    // Some providers truncate around ~8k; give more headroom for multi-page packs.
                    max_tokens: 12000,
                }),
            });
            if (!res.ok) {
                const t = await res.text();
                throw new Error(`OpenRouter error ${res.status}: ${t.slice(0, 500)}`);
            }
            const data = (await res.json());
            return data.choices?.[0]?.message?.content ?? "";
        }
        // Attempt 1: normal call
        let raw = await runOnce();
        function normalizeToLegacyShape(parsed) {
            // If the model returned the new fixed-template format:
            // { extractedFields: {k: v}, canonical: {...}, documentTypeGuess, notes, postSfdc }
            // normalize it into legacy { fields: {k:{value,confidence}} } expected by processor.ts.
            if (parsed && typeof parsed === "object") {
                const hasLegacyFields = parsed.fields && typeof parsed.fields === "object";
                const hasExtracted = parsed.extractedFields && typeof parsed.extractedFields === "object";
                if (!hasLegacyFields && hasExtracted) {
                    const out = {};
                    for (const [k, v] of Object.entries(parsed.extractedFields)) {
                        if (v === null || v === undefined)
                            continue;
                        const s = typeof v === "string" ? v : typeof v === "number" || typeof v === "boolean" ? String(v) : "";
                        if (!s.trim())
                            continue;
                        out[k] = { value: s.trim() };
                    }
                    parsed.fields = out;
                }
            }
            return parsed;
        }
        function parseOrThrow(rawText) {
            const jsonStr = extractFirstJsonObject(rawText) ?? stripCodeFences(rawText);
            let parsed;
            try {
                parsed = JSON.parse(jsonStr);
            }
            catch {
                const preview = stripCodeFences(rawText).slice(0, 500);
                throw new Error(`Model did not return valid JSON. Preview: ${preview}`);
            }
            return ExtractionSchema.parse(stripNulls(normalizeToLegacyShape(parsed)));
        }
        try {
            return parseOrThrow(raw);
        }
        catch (e) {
            // Attempt 2: strict nudge (common failure mode: truncated / trailing commentary)
            raw = await runOnce("Return ONE valid JSON object only (no markdown, no trailing text). Ensure all braces are closed. Keep 'notes' short.");
            return parseOrThrow(raw);
        }
    }
    function looksMissingCriticalSignals(r) {
        const hasTextLayer = Boolean(params.pdfPlainText && params.pdfPlainText.trim().length > 0);
        const isMultiPage = (params.pdfNumPages ?? 0) >= 4;
        // Only auto-retry for image-only multi-page booking packs (the tricky case).
        if (hasTextLayer || !isMultiPage)
            return false;
        const fields = r.fields ?? {};
        const fieldKeys = Object.keys(fields).map((k) => k.toLowerCase());
        const canonBk = r.canonical?.booking;
        const hasPossession = Boolean(canonBk?.possessionDate?.trim()) ||
            Boolean(canonBk?.unitPossessionDateText?.trim()) ||
            fieldKeys.some((k) => k.includes("possession"));
        const hasTdsMarker = fieldKeys.some((k) => k.includes("tds") || k.includes("form 16b"));
        const hasReraMarker = fieldKeys.some((k) => k.includes("rera") || k.includes("maharera"));
        const hasPayer = fieldKeys.some((k) => k.includes("payer")) ||
            fieldKeys.some((k) => k.includes("account holder")) ||
            fieldKeys.some((k) => k.includes("remitter"));
        // Retry if we missed any two of these critical “demo blockers”.
        const missingCount = [!hasPossession, !hasTdsMarker, !hasReraMarker, !hasPayer].filter(Boolean).length;
        return missingCount >= 2;
    }
    let result = await callModel(env.openRouterModel);
    if (env.openRouterModelFallback && looksMissingCriticalSignals(result)) {
        result = await callModel(env.openRouterModelFallback);
    }
    return result;
}
function heuristicExtraction(originalName, pdfPlainText) {
    const lower = originalName.toLowerCase();
    let doc = "Unknown";
    if (lower.includes("pan"))
        doc = "PAN Card";
    else if (lower.includes("aadhaar") || lower.includes("aadhar"))
        doc = "Aadhaar";
    else if (lower.includes("booking"))
        doc = "Booking Form";
    else if (lower.includes("agreement"))
        doc = "Agreement for Sale";
    else if (lower.includes("payment") || lower.includes("bank"))
        doc = "Payment Proof";
    const fields = {
        Note: {
            value: "OPENROUTER_API_KEY missing — AI not called. Add key + OPENROUTER_MODEL (e.g. google/gemini-2.5-pro-preview).",
            confidence: 40,
        },
    };
    if (pdfPlainText && pdfPlainText.trim().length > 30) {
        fields["PDF text layer (local, no AI)"] = {
            value: pdfPlainText.slice(0, 16_000),
            confidence: 65,
        };
    }
    return {
        documentTypeGuess: doc,
        fields,
        notes: "Configure OPENROUTER_API_KEY for structured AI extraction + canonical block.",
    };
}
