import { z } from "zod";
/** Severity levels for AI-generated validation flags */
export const ValidationFlagSchema = z.object({
    severity: z.enum(["critical", "warning", "info"]),
    field: z.string(),
    message: z.string(),
    evidence: z.string().optional(),
});
const CoApplicantSchema = z.object({
    fullName: z.string().optional(),
    pan: z.string().optional(),
    dob: z.string().optional(),
    phone: z.string().optional(),
    email: z.string().optional(),
    address: z.string().optional(),
    aadhaarLast4: z.string().optional(),
    shareRatio: z.string().optional(),
});
/** Fixed shape for downstream validation + CRM merge (must match rules.ts expectations). */
export const CanonicalSchema = z.object({
    booking: z
        .object({
        unit: z.string().optional(),
        agreementValue: z.union([z.number(), z.string()]).optional(),
        bookingAmountReceived: z.union([z.number(), z.string()]).optional(),
        paymentMode: z.string().optional(),
        taxCode: z.string().optional(),
        towerName: z.string().optional(),
        isNri: z.boolean().optional(),
        /** Expected possession / handover date */
        possessionDate: z.string().optional(),
        /** Bank name from cheque / RTGS / NEFT payment document */
        bankName: z.string().optional(),
        /** Cheque date / RTGS date / card swipe date */
        instrumentDate: z.string().optional(),
        /** Cheque number / RTGS UTR / Razorpay transaction ID */
        instrumentNumber: z.string().optional(),
        /** Parking slot / car park details */
        parkingDetails: z.string().optional(),
        /** Booking source / channel / agent name */
        bookingSource: z.string().optional(),
        /** Source Details — person + company e.g. "Nitin Chaturvedi (Square yards consulting private limited)" */
        sourceName: z.string().optional(),
        /** Mobile / contact from Source Details (include +91 if printed) */
        sourceContact: z.string().optional(),
        /** RERA registration ID from Source Details */
        sourceReraId: z.string().optional(),
        /** Unit Details (Floor Plan / Annexure) */
        typology: z.string().optional(),
        reraCarpetArea: z.string().optional(),
        ebvtArea: z.string().optional(),
        unitFloor: z.string().optional(),
        carParking: z.string().optional(),
        /** Source of Funding in Unit Details e.g. Bank */
        unitFundingSource: z.string().optional(),
        /** Possession date as printed e.g. 28th Feb 2027 — also try to map to possessionDate */
        unitPossessionDateText: z.string().optional(),
        /** Payment plan type e.g. CLP, Down Payment */
        paymentPlanType: z.string().optional(),
        /** Digital signature date on booking form */
        digitallySignedDate: z.string().optional(),
    })
        .optional(),
    /**
     * Signature verification (PAN signature vs booking form applicant signature).
     * Produced by AI vision from the combined booking-pack PDF pages.
     */
    signature: z
        .object({
        /** True if PAN card signature region is found/visible in the pack */
        panSignaturePresent: z.boolean().optional(),
        /** True if applicant signature on booking form is found/visible in the pack */
        formSignaturePresent: z.boolean().optional(),
        /** True/false when AI is confident; null/undefined when not determinable */
        match: z.boolean().optional(),
        /** 0–100 confidence score when provided */
        confidence: z.number().min(0).max(100).optional(),
        /** Short explanation for audit/UI */
        reason: z.string().optional(),
        /** True when image quality/visibility is too low — should route to exception review */
        exceptionNeeded: z.boolean().optional(),
    })
        .optional(),
    applicant: z
        .object({
        fullName: z.string().optional(),
        pan: z.string().optional(),
        phone: z.string().optional(),
        email: z.string().optional(),
        dob: z.string().optional(),
        address: z.string().optional(),
        aadhaarLast4: z.string().optional(),
        /** PAN number as it appears on the physical PAN card image (may differ from typed form entry) */
        panOnCard: z.string().optional(),
        /** 12-digit Aadhaar as typed by applicant in the booking form */
        aadhaarFormEntry: z.string().optional(),
        /** 12-digit Aadhaar as read from the physical Aadhaar card image (typically front) */
        aadhaarOnCard: z.string().optional(),
        /** Full residential address as printed on the Aadhaar card BACK (English + local language lines) */
        aadhaarAddressOnBack: z.string().optional(),
        /** Legal name as printed on PAN card (for cross-check vs form) */
        nameOnPanCard: z.string().optional(),
        /** Name as printed on Aadhaar card front (for cross-check vs form / PAN) */
        nameOnAadhaarCard: z.string().optional(),
        /** DOB as printed on PAN card */
        dobOnPanCard: z.string().optional(),
        /** DOB as printed on Aadhaar card */
        dobOnAadhaarCard: z.string().optional(),
        /** Name as on passport (NRI) */
        nameOnPassport: z.string().optional(),
        /** DOB as on passport (NRI) */
        dobOnPassport: z.string().optional(),
        /** Co-applicants listed in the booking form */
        coApplicants: z.array(CoApplicantSchema).optional(),
    })
        .optional(),
    financials: z
        .object({
        allInclusiveTotal: z.union([z.number(), z.string()]).optional(),
        considerationPrincipal: z.union([z.number(), z.string()]).optional(),
        gstAmount: z.union([z.number(), z.string()]).optional(),
        /** e.g. "1%", "5%", "18%" */
        gstRate: z.string().optional(),
        stampDuty: z.union([z.number(), z.string()]).optional(),
        camTotal: z.union([z.number(), z.string()]).optional(),
        bookingAmountTotal: z.union([z.number(), z.string()]).optional(),
        isAffordableHousing: z.boolean().optional(),
    })
        .optional(),
    /**
     * Populated when the document IS a consent / declaration letter.
     * Used to validate that the letter actually covers the specific discrepancy.
     */
    consentLetter: z
        .object({
        /** Name of the person signing/declaring (should match booking applicant) */
        declarantName: z.string().optional(),
        /** Name exactly as it appears on Aadhaar card — as stated in the letter */
        nameOnAadhaar: z.string().optional(),
        /** Name exactly as it appears on PAN card — as stated in the letter */
        nameOnPan: z.string().optional(),
        /** Name as it appears on the booking form / sale agreement — as stated in the letter */
        nameOnBookingForm: z.string().optional(),
        /** PAN number mentioned in the letter for identification */
        panNumber: z.string().optional(),
        /** Aadhaar number (full or last 4) mentioned in the letter */
        aadhaarNumber: z.string().optional(),
        /** Permanent / correspondence address as stated in the letter */
        address: z.string().optional(),
        /** Free-text explanation the letter provides for the discrepancy */
        discrepancyExplanation: z.string().optional(),
        /** DOB as stated in the letter (PAN / booking) — for DOB discrepancy consent */
        dobOnPan: z.string().optional(),
        dobOnAadhaar: z.string().optional(),
        dobOnBookingForm: z.string().optional(),
        /** Name on passport if letter covers NRI passport vs form */
        nameOnPassport: z.string().optional(),
        /**
         * AI assessment: true = letter is properly executed and covers the discrepancy.
         * false = letter is present but missing key info or doesn't match the applicant.
         */
        isValid: z.boolean().optional(),
        /** Short reason if isValid=false */
        invalidReason: z.string().optional(),
    })
        .optional(),
    /** AI-generated flags when mismatches or issues are detected during extraction */
    validationFlags: z.array(ValidationFlagSchema).optional(),
});
export function parseMoneyLoose(v) {
    if (v === undefined || v === null)
        return undefined;
    if (typeof v === "number")
        return Number.isFinite(v) ? v : undefined;
    const t = String(v).replace(/[₹,\s]/g, "").replace(/[^\d.]/g, "");
    const n = parseFloat(t);
    return Number.isFinite(n) ? n : undefined;
}
