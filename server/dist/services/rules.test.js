import { describe, it, expect } from "vitest";
import { evaluateBookingPipeline } from "./rules.js";
const baseBooking = {
    unit: "A-1204",
    agreementValue: 85_00_000,
    bookingAmountReceived: 5_00_000,
    paymentMode: "NEFT",
    taxCode: "GST18",
    isNri: false,
    paymentPlanType: "CLP",
    bookingVerified: true,
    bookingStatus: "Confirm Booked",
};
/** Canonical extraction so KYC (PAN/Aadhaar on card) + identity checks pass */
const fullKycApplicant = {
    fullName: "Test User",
    dob: "15/01/1990",
    pan: "ABCDE1234F",
    panOnCard: "ABCDE1234F",
    aadhaarFormEntry: "123412341234",
    aadhaarOnCard: "123412341234",
    nameOnPanCard: "TEST USER",
    nameOnAadhaarCard: "TEST USER",
    dobOnPanCard: "15/01/1990",
    dobOnAadhaarCard: "15/01/1990",
    // Optional fields used by some rules (e.g., passport checks) in tests.
    nameOnPassport: "TEST USER",
    dobOnPassport: "15/01/1990",
};
const goodApplicant = {
    fullName: "Test User",
    pan: "ABCDE1234F",
    phone: "9876543210",
    dob: "15/01/1990",
};
function withApplicant(doc, applicant) {
    return {
        ...doc,
        aiCanonical: {
            applicant,
            signature: {
                panSignaturePresent: true,
                formSignaturePresent: true,
                match: true,
                confidence: 95,
                reason: "test fixture: signatures match",
                exceptionNeeded: false,
            },
        },
    };
}
function withApplicantSigMismatch(doc, applicant) {
    return {
        ...doc,
        aiCanonical: {
            applicant,
            signature: {
                panSignaturePresent: true,
                formSignaturePresent: true,
                match: false,
                confidence: 92,
                reason: "test fixture: signatures mismatch",
                exceptionNeeded: false,
            },
        },
    };
}
const panDoc = withApplicant({
    type: "PAN Card",
    processingStatus: "completed",
    extractedFields: { "PAN Number": { value: "ABCDE1234F" } },
}, fullKycApplicant);
const bookingFormDoc = withApplicant({
    type: "Booking Form",
    processingStatus: "completed",
    extractedFields: { "Aadhaar Number": { value: "123412341234" } },
}, fullKycApplicant);
const paymentProofDoc = {
    type: "Payment Proof",
    processingStatus: "completed",
    extractedFields: {
        "Payment Mode": { value: "NEFT" },
        "Bank Name": { value: "HDFC Bank" },
        "Instrument Date": { value: "13/04/2026" },
        "Instrument Number": { value: "N1234567890" },
        "Payment proof amount": { value: "500000" },
        "Payer name": { value: "Test User" },
    },
};
describe("evaluateBookingPipeline", () => {
    it("returns pass when all checks pass", () => {
        const { overall, steps, exceptionRules } = evaluateBookingPipeline({
            booking: baseBooking,
            applicants: [goodApplicant],
            documents: [panDoc, bookingFormDoc, paymentProofDoc],
        });
        expect(overall).toBe("pass");
        expect(exceptionRules).toHaveLength(0);
        expect(steps.map((s) => s.key)).toEqual([
            "data_review",
            "extraction",
            "validation_ql",
            "sync_demo_sfdc",
            "sfdc_property_validation",
            "sfdc_offer_validation",
            "sfdc_application_validation",
            "documents_check",
            "source_details_validation",
            "xl_cross_validation",
            "payment_plan_validation",
            "parking_validation",
            "signature_validation",
            "kyc_cross_validation",
            "third_party_payment_validation",
            "tds_validation",
            "possession_rera_validation",
            "financial_validation",
            "final_validation",
        ]);
        // 2-state policy: step statuses are pass/fail. Some SFDC steps may be gated by sync timing in unit tests.
        expect(steps.filter((s) => !String(s.key).startsWith("sfdc_") && s.key !== "final_validation").every((s) => s.status === "pass")).toBe(true);
    });
    it("fails data_review when unit missing", () => {
        const { overall, steps } = evaluateBookingPipeline({
            booking: { ...baseBooking, unit: "" },
            applicants: [goodApplicant],
            documents: [panDoc, bookingFormDoc],
        });
        expect(overall).toBe("failed");
        expect(steps.find((s) => s.key === "data_review")?.status).toBe("fail");
    });
    it("fails when no applicants", () => {
        const { overall } = evaluateBookingPipeline({
            booking: baseBooking,
            applicants: [],
            documents: [panDoc, bookingFormDoc],
        });
        expect(overall).toBe("failed");
    });
    it("fails extraction when document processing failed", () => {
        const { overall } = evaluateBookingPipeline({
            booking: baseBooking,
            applicants: [goodApplicant],
            documents: [
                { ...panDoc, processingStatus: "failed" },
                bookingFormDoc,
            ],
        });
        expect(overall).toBe("failed");
    });
    it("fails validation_ql on invalid PAN on applicant", () => {
        const { overall, steps } = evaluateBookingPipeline({
            booking: baseBooking,
            applicants: [{ ...goodApplicant, pan: "BAD" }],
            documents: [panDoc, bookingFormDoc],
        });
        expect(overall).toBe("failed");
        expect(steps.find((s) => s.key === "validation_ql")?.ruleIds).toContain("QL-KYC-PAN");
    });
    it("fails when payment mode is missing", () => {
        const { overall } = evaluateBookingPipeline({
            booking: { ...baseBooking, paymentMode: "" },
            applicants: [goodApplicant],
            documents: [panDoc, bookingFormDoc],
        });
        expect(overall).toBe("failed");
    });
    it("marks SFDC application check as fail after sync when tax code empty", () => {
        const { overall, steps } = evaluateBookingPipeline({
            booking: { ...baseBooking, taxCode: "", syncDemoSfdc: { status: "synced", syncedAt: new Date() } },
            applicants: [goodApplicant],
            documents: [panDoc, bookingFormDoc, paymentProofDoc],
        });
        // Overall reflects only pre-SFDC validations.
        expect(overall).toBe("pass");
        expect(steps.find((s) => s.key === "sfdc_application_validation")?.status).toBe("fail");
    });
    it("fails documents_check without PAN type", () => {
        const { overall } = evaluateBookingPipeline({
            booking: baseBooking,
            applicants: [goodApplicant],
            documents: [{ ...bookingFormDoc }],
        });
        expect(overall).toBe("failed");
    });
    it("passes documents_check for one combined PDF if extraction has PAN + booking keys", () => {
        const { steps, overall } = evaluateBookingPipeline({
            booking: { ...baseBooking, paymentMode: "", bookingVerified: true, bookingStatus: "Confirm Booked" },
            applicants: [goodApplicant],
            documents: [
                withApplicant({
                    type: "Booking Form",
                    processingStatus: "completed",
                    extractedFields: {
                        "PAN Number": { value: "ABCDE1234F" },
                        "Unit No": { value: "A-1204" },
                        "Agreement Value": { value: "8500000" },
                        "Aadhaar": { value: "123412341234" },
                        "Payment Mode": { value: "NEFT" },
                        "UTR": { value: "N1234567890" },
                        "Payer name": { value: "Test User" },
                    },
                }, fullKycApplicant),
                paymentProofDoc,
            ],
        });
        expect(steps.find((s) => s.key === "documents_check")?.status).toBe("pass");
        expect(overall).toBe("pass");
    });
    it("passes SFDC application check after sync when GST appears in extracted fields", () => {
        const { steps, overall } = evaluateBookingPipeline({
            booking: { ...baseBooking, taxCode: "", syncDemoSfdc: { status: "synced", syncedAt: new Date() } },
            applicants: [goodApplicant],
            documents: [
                panDoc,
                withApplicant({
                    type: "Booking Form",
                    processingStatus: "completed",
                    extractedFields: { "GST %": { value: "18%" }, "Aadhaar Number": { value: "123412341234" } },
                }, fullKycApplicant),
                paymentProofDoc,
            ],
        });
        expect(steps.find((s) => s.key === "sfdc_application_validation")?.status).toBe("pass");
        expect(overall).toBe("pass");
    });
    it("fails kyc_cross_validation when PAN name mismatches booking without consent letter", () => {
        const applicantBadPanName = { ...fullKycApplicant, nameOnPanCard: "WRONG NAME ON PAN" };
        const { overall, steps } = evaluateBookingPipeline({
            booking: baseBooking,
            applicants: [goodApplicant],
            documents: [
                withApplicant({
                    type: "Booking Form",
                    processingStatus: "completed",
                    extractedFields: { "Aadhaar Number": { value: "123412341234" } },
                }, applicantBadPanName),
                paymentProofDoc,
                panDoc,
            ],
        });
        expect(overall).toBe("failed");
        expect(steps.find((s) => s.key === "kyc_cross_validation")?.ruleIds).toContain("KYC-IDENTITY-MISMATCH");
    });
    it("fails when NRI without passport image", () => {
        const { overall, steps } = evaluateBookingPipeline({
            booking: { ...baseBooking, isNri: true },
            applicants: [{ ...goodApplicant, phone: "+44 7700 900123" }],
            documents: [panDoc, bookingFormDoc, paymentProofDoc],
        });
        expect(overall).toBe("failed");
        expect(steps.find((s) => s.key === "documents_check")?.status).toBe("fail");
    });
    it("passes when NRI with passport identity extracted", () => {
        const withPassport = withApplicant({
            type: "Passport",
            processingStatus: "completed",
        }, { ...fullKycApplicant, nameOnPassport: "TEST USER", dobOnPassport: "15/01/1990" });
        const { overall, steps } = evaluateBookingPipeline({
            booking: { ...baseBooking, isNri: true },
            applicants: [{ ...goodApplicant, phone: "+44 7700 900123" }],
            documents: [panDoc, bookingFormDoc, paymentProofDoc, withPassport],
        });
        expect(overall).toBe("pass");
        expect(steps.find((s) => s.key === "documents_check")?.status).toBe("pass");
        expect(steps.find((s) => s.key === "validation_ql")?.status).toBe("pass");
        expect(steps.find((s) => s.key === "kyc_cross_validation")?.status).toBe("pass");
    });
    it("fails when NRI with passport but signature mismatch (even if payment data is complete)", () => {
        const bookingPackWithSigMismatch = withApplicantSigMismatch({
            type: "Booking Form",
            processingStatus: "completed",
            extractedFields: { "Aadhaar Number": { value: "123412341234" } },
        }, fullKycApplicant);
        const passportDoc = withApplicant({ type: "Passport", processingStatus: "completed" }, { ...fullKycApplicant, nameOnPassport: "TEST USER", dobOnPassport: "15/01/1990" });
        const { overall, steps } = evaluateBookingPipeline({
            booking: { ...baseBooking, isNri: true },
            applicants: [{ ...goodApplicant, phone: "+44 7700 900123" }],
            // Payment proof fixture has full fields (mode/bank/date/ref/amount/payer) — same as case-13 style packs.
            // Put the mismatching signature doc first so signature_validation picks it deterministically.
            documents: [bookingPackWithSigMismatch, panDoc, paymentProofDoc, passportDoc],
        });
        expect(overall).toBe("failed");
        expect(steps.find((s) => s.key === "signature_validation")?.status).toBe("fail");
    });
    it("returns failed when paid over 10pct AV without indemnity doc (2-state policy)", () => {
        const paymentProof800k = {
            ...paymentProofDoc,
            extractedFields: { ...(paymentProofDoc.extractedFields ?? {}), "Payment proof amount": { value: "800000" } },
        };
        const { overall, exceptionRules } = evaluateBookingPipeline({
            booking: {
                ...baseBooking,
                agreementValue: 50_00_000,
                bookingAmountReceived: 8_00_000,
            },
            applicants: [goodApplicant],
            documents: [panDoc, bookingFormDoc, paymentProof800k],
        });
        expect(overall).toBe("failed");
        expect(exceptionRules).toContain("EXC-INDEMNITY-10PCT");
    });
    it("fails financial_validation when payment proof values mismatch booking", () => {
        const paymentProofMismatch = {
            ...paymentProofDoc,
            extractedFields: {
                ...(paymentProofDoc.extractedFields ?? {}),
                "Payment Mode": { value: "RTGS" },
                "Bank Name": { value: "AXIS BANK" },
                "Instrument Date": { value: "01/01/2026" },
                "Instrument Number": { value: "DIFFERENT123" },
                "Payment proof amount": { value: "499999" },
            },
        };
        const { overall, steps } = evaluateBookingPipeline({
            booking: baseBooking,
            applicants: [goodApplicant],
            documents: [panDoc, bookingFormDoc, paymentProofMismatch],
        });
        expect(overall).toBe("failed");
        expect(steps.find((s) => s.key === "financial_validation")?.status).toBe("fail");
    });
});
