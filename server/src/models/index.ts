import mongoose from "mongoose";

export type UserRole = "sales" | "ops" | "admin";

const userSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, index: true },
    passwordHash: { type: String, required: true },
    role: { type: String, enum: ["sales", "ops", "admin"] as const, required: true },
    name: { type: String, default: "" },
  },
  { timestamps: true }
);

const projectSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    city: { type: String, required: true },
  },
  { timestamps: true }
);

export type ValidationOutcome = "pass" | "failed" | "exception_review" | "pending";

const bookingSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true, index: true },
    projectId: { type: mongoose.Schema.Types.ObjectId, ref: "Project", required: true },
    unit: { type: String, required: true },
    agreementValue: { type: Number, default: 0 },
    bookingAmountReceived: { type: Number, default: 0 },
    paymentMode: { type: String, default: "" },
    towerName: { type: String, default: "" },
    isNri: { type: Boolean, default: false },
    affordableHousing: { type: Boolean, default: false },
    taxCode: { type: String, default: "" },
    possessionDate: { type: Date },
    bankName: { type: String, default: "" },
    instrumentDate: { type: String, default: "" },
    instrumentNumber: { type: String, default: "" },
    parkingDetails: { type: String, default: "" },
    bookingSource: { type: String, default: "" },
    /** Channel partner / broker — Source Details section */
    sourceName: { type: String, default: "" },
    sourceContact: { type: String, default: "" },
    sourceReraId: { type: String, default: "" },
    /** Unit Details block (Floor Plan / Annexure) */
    typology: { type: String, default: "" },
    reraCarpetArea: { type: String, default: "" },
    ebvtArea: { type: String, default: "" },
    unitFloor: { type: String, default: "" },
    carParking: { type: String, default: "" },
    /** Self / Bank / etc. from Unit Details (not broker source) */
    unitFundingSource: { type: String, default: "" },
    /** Raw possession line from Unit Details if needed alongside possessionDate */
    unitPossessionDateText: { type: String, default: "" },
    paymentPlanType: { type: String, default: "" },
    digitallySignedDate: { type: String, default: "" },
    /** Booking verification tick (must be checked before approval) */
    bookingVerified: { type: Boolean, default: false },
    bookingVerifiedAt: { type: Date },
    bookingVerifiedBy: { type: String, default: "" },
    /** Final approval metadata */
    approvalDate: { type: Date },
    approvedBy: { type: String, default: "" },
    rmName: { type: String, default: "" },
    feedbackSurveyComplete: { type: Boolean, default: false },
    receiptSent: { type: Boolean, default: false },
    /** Ops assignment (who is working this case) */
    assignedTo: { type: String, default: "" },
    bookingStatus: { type: String, default: "Confirm Booked" },
    crmNotes: { type: String, default: "" },
    validationOutcome: {
      type: String,
      enum: ["pass", "failed", "exception_review", "pending"],
      default: "pending",
      index: true,
    },
    /** Post-sync SFDC / CRM validation summary (separate from validationOutcome). */
    sfdcValidationOutcome: {
      type: String,
      enum: ["pending", "pass", "failed"],
      default: "pending",
      index: true,
    },
    syncDemoSfdc: {
      status: { type: String, enum: ["pending", "ready", "synced", "error"], default: "pending" },
      syncedAt: { type: Date },
    },
  },
  { timestamps: true }
);

const applicantSchema = new mongoose.Schema(
  {
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", required: true, index: true },
    fullName: { type: String, required: true },
    pan: { type: String, default: "" },
    aadhaarLast4: { type: String, default: "" },
    email: { type: String, default: "" },
    phone: { type: String, default: "" },
    /** Second / overseas mobile (+country code) — typical for NRI when primary is India */
    phoneOverseas: { type: String, default: "" },
    dob: { type: String, default: "" },
    address: { type: String, default: "" },
    /** Residence abroad (NRI) — separate from India communication address */
    addressOverseas: { type: String, default: "" },
    /** Address as read from Aadhaar card back (AI extraction) */
    aadhaarBackAddress: { type: String, default: "" },
    isNri: { type: Boolean, default: false },
    sequence: { type: Number, default: 1 },
  },
  { timestamps: true }
);

export type DocProcessingStatus = "uploaded" | "processing" | "completed" | "failed";

const documentSchema = new mongoose.Schema(
  {
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", required: true, index: true },
    type: { type: String, required: true },
    originalName: { type: String, default: "" },
    cloudinaryPublicId: { type: String, default: "" },
    secureUrl: { type: String, default: "" },
    mimeType: { type: String, default: "" },
    processingStatus: {
      type: String,
      enum: ["uploaded", "processing", "completed", "failed"] as const,
      default: "uploaded",
    },
    extractedFields: { type: mongoose.Schema.Types.Mixed, default: {} },
    /** AI output aligned with validation (booking + applicant); set by extraction pipeline */
    aiCanonical: { type: mongoose.Schema.Types.Mixed, default: undefined },
    extractionConfidence: { type: Number, default: 0 },
    extractionError: { type: String, default: "" },
    /** Pre-extracted PDF text layer (set at intake time from the original buffer) */
    pdfCachedText: { type: String, default: "" },
    /** Number of PDF pages (set at intake time) */
    pdfNumPages: { type: Number, default: 0 },
    /** Base64-encoded PDF bytes for direct AI vision (set at intake time, capped at 10 MB) */
    pdfBase64: { type: String, default: "" },
  },
  { timestamps: true }
);

export type JobState = "queued" | "processing" | "completed" | "failed";

const jobSchema = new mongoose.Schema(
  {
    documentId: { type: mongoose.Schema.Types.ObjectId, ref: "Document", required: true, index: true },
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", required: true },
    state: {
      type: String,
      enum: ["queued", "processing", "completed", "failed"] as const,
      default: "queued",
    },
    error: { type: String, default: "" },
  },
  { timestamps: true }
);

export type StepKey =
  | "data_review"
  | "extraction"
  | "validation_ql"
  | "sync_demo_sfdc"
  | "validation_sfdc"
  | "sfdc_property_validation"
  | "sfdc_offer_validation"
  | "sfdc_application_validation"
  | "documents_check"
  | "xl_cross_validation"
  | "source_details_validation"
  | "payment_plan_validation"
  | "parking_validation"
  | "third_party_payment_validation"
  | "tds_validation"
  | "possession_rera_validation"
  | "signature_validation"
  | "kyc_cross_validation"
  | "financial_validation"
  | "final_validation";

export type StepStatus = "pass" | "fail" | "skipped";

export type StepPhase =
  | "pre_sfdc"
  | "post_sfdc_property"
  | "post_sfdc_offer"
  | "post_sfdc_application";

const stepSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    status: { type: String, enum: ["pass", "fail", "skipped"], required: true },
    phase: {
      type: String,
      enum: ["pre_sfdc", "post_sfdc_property", "post_sfdc_offer", "post_sfdc_application"],
      default: "pre_sfdc",
    },
    messages: [{ type: String }],
    ruleIds: [{ type: String }],
  },
  { _id: false }
);

const validationRunSchema = new mongoose.Schema(
  {
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", required: true, index: true },
    version: { type: Number, default: 1 },
    steps: [stepSchema],
    overallOutcome: {
      type: String,
      enum: ["pass", "failed", "exception_review", "pending"],
      default: "pending",
    },
  },
  { timestamps: true }
);

const exceptionCaseSchema = new mongoose.Schema(
  {
    bookingId: { type: mongoose.Schema.Types.ObjectId, ref: "Booking", required: true, index: true },
    documentId: { type: mongoose.Schema.Types.ObjectId, ref: "Document" },
    category: { type: String, required: true },
    reason: { type: String, required: true },
    ruleId: { type: String, default: "" },
    status: { type: String, enum: ["open", "resolved"], default: "open" },
    resolvedAt: { type: Date },
    resolvedBy: { type: String, default: "" },
    resolutionNote: { type: String, default: "" },
  },
  { timestamps: true }
);

export const User = mongoose.model("User", userSchema);
export const Project = mongoose.model("Project", projectSchema);
export const Booking = mongoose.model("Booking", bookingSchema);
export const Applicant = mongoose.model("Applicant", applicantSchema);
export const DocumentModel = mongoose.model("Document", documentSchema);
export const Job = mongoose.model("Job", jobSchema);
export const ValidationRun = mongoose.model("ValidationRun", validationRunSchema);
export const ExceptionCase = mongoose.model("ExceptionCase", exceptionCaseSchema);
