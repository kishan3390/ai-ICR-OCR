import { useState, useRef, useCallback, useEffect } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { batchAutoIntake, getBooking, listBookings, listProjects } from "@/api/client";
import type { BatchIntakeResult } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { Link } from "react-router-dom";
import {
  FileText,
  Upload,
  X,
  CheckCircle2,
  XCircle,
  Clock,
  AlertTriangle,
  Loader2,
  ExternalLink,
  ChevronDown,
} from "lucide-react";
import ConfidenceMeter from "@/components/shared/ConfidenceMeter";
import BookingsTable from "@/components/shared/BookingsTable";

// ─── Constants ───────────────────────────────────────────────────────────────

const STEP_ORDER = [
  "extraction",
  "validation_ql",
  "documents_check",
  "xl_cross_validation",
  "source_details_validation",
  "payment_plan_validation",
  "parking_validation",
  "third_party_payment_validation",
  "kyc_cross_validation",
  "financial_validation",
  "sync_demo_sfdc",
  "sfdc_property_validation",
  "sfdc_offer_validation",
  "sfdc_application_validation",
] as const;

const STEP_LABELS: Record<string, string> = {
  extraction:            "Data Extraction",
  validation_ql:         "Data Validation",
  documents_check:       "Document Check",
  xl_cross_validation:   "Excel Cross-check (CLP)",
  source_details_validation: "Source Details",
  payment_plan_validation:   "Payment Plan & Milestones",
  parking_validation:        "Parking Validation",
  third_party_payment_validation: "Third-party Payment",
  kyc_cross_validation:  "KYC",
  financial_validation:  "Payment Verify",
  sync_demo_sfdc:        "SFDC Sync",
  sfdc_property_validation:    "SFDC — Property Level",
  sfdc_offer_validation:       "SFDC — Offer Level",
  sfdc_application_validation: "SFDC — Application Level",
};

const ALLOWED_EXTS = /\.(pdf|png|jpg|jpeg|webp)$/i;

// ─── Small helpers ────────────────────────────────────────────────────────────

function outcomeVariant(
  outcome: string
): "default" | "destructive" | "secondary" | "outline" {
  if (outcome === "pass") return "default";
  if (outcome === "failed") return "destructive";
  return "secondary";
}

function StepIcon({ status }: { status: string }) {
  if (status === "pass")
    return <CheckCircle2 className="w-4 h-4 text-green-500 shrink-0" />;
  if (status === "fail")
    return <XCircle className="w-4 h-4 text-red-500 shrink-0" />;
  return <Clock className="w-4 h-4 text-muted-foreground shrink-0" />;
}

function DocStatusBadge({ status }: { status: string }) {
  if (status === "completed")
    return (
      <Badge variant="outline" className="text-green-600 border-green-300 bg-green-50">
        Extracted
      </Badge>
    );
  if (status === "failed") return <Badge variant="destructive">Failed</Badge>;
  if (status === "processing")
    return (
      <Badge variant="secondary" className="animate-pulse">
        Processing…
      </Badge>
    );
  return <Badge variant="secondary">Queued</Badge>;
}

function OutcomeIcon({ outcome }: { outcome: string }) {
  if (outcome === "pass")
    return <CheckCircle2 className="w-5 h-5 text-green-500" />;
  if (outcome === "failed")
    return <XCircle className="w-5 h-5 text-red-500" />;
  if (outcome === "exception_review")
    return <AlertTriangle className="w-5 h-5 text-amber-500" />;
  return <Clock className="w-5 h-5 text-muted-foreground" />;
}

function fmt(v: unknown): string {
  if (v == null) return "—";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return v.toLocaleString("en-IN");
  return String(v).trim() || "—";
}

type ValidationFlag = {
  severity: "critical" | "warning" | "info";
  field: string;
  message: string;
  evidence?: string;
};

function ValidationFlagsPanel({ flags }: { flags: ValidationFlag[] }) {
  if (!flags || flags.length === 0) {
    return (
      <div className="flex items-center gap-2 text-sm text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2 dark:bg-green-950/20 dark:border-green-800 dark:text-green-400">
        <CheckCircle2 className="w-4 h-4 shrink-0" />
        No issues detected — all cross-document checks passed
      </div>
    );
  }

  const critical = flags.filter((f) => f.severity === "critical");
  const warning = flags.filter((f) => f.severity === "warning");
  const info = flags.filter((f) => f.severity === "info");

  return (
    <div className="space-y-2">
      {critical.map((f, i) => (
        <div
          key={`c-${i}`}
          className="rounded-lg border border-red-300 bg-red-50 p-3 dark:bg-red-950/20 dark:border-red-800"
        >
          <div className="flex items-center gap-1.5 mb-1">
            <XCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
            <span className="text-xs font-bold uppercase tracking-wide text-red-700 dark:text-red-400">
              Critical — {f.field}
            </span>
          </div>
          <p className="text-sm text-red-800 dark:text-red-300">{f.message}</p>
          {f.evidence && (
            <p className="mt-1 text-xs font-mono text-red-600 dark:text-red-400 bg-red-100 dark:bg-red-900/30 rounded px-2 py-1">
              Evidence: {f.evidence}
            </p>
          )}
        </div>
      ))}

      {warning.map((f, i) => (
        <div
          key={`w-${i}`}
          className="rounded-lg border border-amber-300 bg-amber-50 p-3 dark:bg-amber-950/20 dark:border-amber-800"
        >
          <div className="flex items-center gap-1.5 mb-1">
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-400">
              Warning — {f.field}
            </span>
          </div>
          <p className="text-sm text-amber-800 dark:text-amber-300">{f.message}</p>
          {f.evidence && (
            <p className="mt-1 text-xs font-mono text-amber-600 dark:text-amber-400 bg-amber-100 dark:bg-amber-900/30 rounded px-2 py-1">
              Evidence: {f.evidence}
            </p>
          )}
        </div>
      ))}

      {info.map((f, i) => (
        <div
          key={`i-${i}`}
          className="rounded-lg border border-blue-200 bg-blue-50 p-3 dark:bg-blue-950/20 dark:border-blue-800"
        >
          <div className="flex items-center gap-1.5 mb-1">
            <Clock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span className="text-xs font-bold uppercase tracking-wide text-blue-700 dark:text-blue-400">
              Info — {f.field}
            </span>
          </div>
          <p className="text-sm text-blue-800 dark:text-blue-300">{f.message}</p>
        </div>
      ))}
    </div>
  );
}

// ─── Per-booking result card ──────────────────────────────────────────────────

function BookingResultCard({ result }: { result: BatchIntakeResult }) {
  const [shouldPoll, setShouldPoll] = useState(true);

  const { data, isLoading, error } = useQuery({
    queryKey: ["booking", result.bookingId],
    queryFn: () => getBooking(result.bookingId),
    refetchInterval: shouldPoll ? 3000 : false,
  });

  const b = data?.booking;
  const docs = b?.documents ?? [];
  const doc = docs[0]; // quick-intake: one doc per booking

  useEffect(() => {
    if (docs.length > 0) {
      const allDone = docs.every(
        (d) => d.processingStatus === "completed" || d.processingStatus === "failed"
      );
      if (allDone) setShouldPoll(false);
    }
  }, [docs]);

  const allDone =
    docs.length > 0 &&
    docs.every(
      (d) => d.processingStatus === "completed" || d.processingStatus === "failed"
    );

  const failedSteps = (b?.validationRun?.steps ?? []).filter(
    (s) => s.status !== "pass"
  );

  return (
    <Card className="overflow-hidden">
      {/* Card header */}
      <CardHeader className="pb-3 border-b">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {/* Left: file name + reference */}
          <div className="flex items-start gap-2 min-w-0">
            <FileText className="w-5 h-5 text-primary shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div
                className="text-sm font-semibold truncate max-w-xs"
                title={result.originalName}
              >
                {result.originalName}
              </div>
              <div className="text-[11px] text-muted-foreground font-mono">
                {result.reference}
              </div>
            </div>
          </div>

          {/* Right: badges + link */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {doc && <DocStatusBadge status={doc.processingStatus} />}

            {b?.validationOutcome && (
              <div className="flex items-center gap-1">
                <OutcomeIcon outcome={b.validationOutcome} />
                <Badge variant={outcomeVariant(b.validationOutcome)}>
                  {b.validationOutcome}
                </Badge>
              </div>
            )}

            <Button variant="ghost" size="sm" className="h-7 px-2 gap-1" asChild>
              <Link to={`/bookings/${result.bookingId}`}>
                <ExternalLink className="w-3.5 h-3.5" />
                Full detail
              </Link>
            </Button>
          </div>
        </div>

        {/* Doc type row */}
        {doc && (
          <div className="flex flex-wrap items-center gap-4 mt-2 text-xs text-muted-foreground">
            <span>
              Document type:{" "}
              <span className="font-medium text-foreground">{doc.type}</span>
            </span>
          </div>
        )}
      </CardHeader>

      <CardContent className="pt-4">
        {/* Initial loading */}
        {isLoading && !b && (
          <div className="flex items-center gap-2 text-sm text-muted-foreground py-6 justify-center">
            <Loader2 className="w-4 h-4 animate-spin" />
            Loading results…
          </div>
        )}

        {error && (
          <div className="text-sm text-destructive py-2">
            {error instanceof Error ? error.message : "Failed to load"}
          </div>
        )}

        {b && (
          <>
            {/* Processing progress bar */}
            {!allDone && (() => {
              const docStatus = doc?.processingStatus ?? "queued";
              const isExtracting = docStatus === "processing" || docStatus === "queued";
              const isValidating = docStatus === "completed";
              const stage = isExtracting ? 1 : isValidating ? 2 : 1;
              const stageLabel = isExtracting ? "Extracting document data…" : "Running validation checks…";
              const stagePct = isExtracting ? 40 : 75;

              return (
                <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 dark:bg-blue-950/20 dark:border-blue-800 px-4 py-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 text-blue-700 dark:text-blue-400 font-medium">
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      {stageLabel}
                    </div>
                    <span className="text-blue-500 dark:text-blue-500">Step {stage} of 2</span>
                  </div>
                  {/* Indeterminate progress bar */}
                  <div className="h-1.5 bg-blue-100 dark:bg-blue-900/40 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-500 rounded-full transition-all duration-700"
                      style={{ width: `${stagePct}%` }}
                    />
                  </div>
                  <div className="flex gap-4 text-[11px] text-blue-500 dark:text-blue-500">
                    <span className={isExtracting ? "font-semibold text-blue-700 dark:text-blue-300" : "opacity-60"}>1. Data extraction</span>
                    <span className={isValidating ? "font-semibold text-blue-700 dark:text-blue-300" : "opacity-60"}>2. Validation</span>
                  </div>
                </div>
              );
            })()}

            {/* Failed extraction error */}
            {doc?.processingStatus === "failed" && doc.extractionError && (
              <div className="text-xs text-destructive bg-destructive/10 border border-destructive/20 rounded-lg px-3 py-2 mb-4">
                Extraction error: {doc.extractionError}
              </div>
            )}

            <Tabs defaultValue="extracted">
              <TabsList className="h-8 flex-wrap">
                <TabsTrigger value="extracted" className="text-xs">
                  Extracted Data
                </TabsTrigger>
                <TabsTrigger value="aiflags" className="text-xs">
                  Review flags
                  {(() => {
                    const flags = (doc?.aiCanonical as { validationFlags?: ValidationFlag[] } | undefined)?.validationFlags ?? [];
                    const crit = flags.filter((f) => f.severity === "critical").length;
                    return crit > 0 ? (
                      <span className="ml-1 rounded-full bg-destructive text-destructive-foreground text-[10px] px-1.5 py-0">
                        {crit}
                      </span>
                    ) : null;
                  })()}
                </TabsTrigger>
                <TabsTrigger value="validation" className="text-xs">
                  Validation
                  {failedSteps.length > 0 && (
                    <span className="ml-1 rounded-full bg-destructive text-destructive-foreground text-[10px] px-1.5 py-0">
                      {failedSteps.length}
                    </span>
                  )}
                </TabsTrigger>
                <TabsTrigger value="fields" className="text-xs">
                  All Fields
                </TabsTrigger>
              </TabsList>

              {/* ── Extracted Data ── */}
              <TabsContent value="extracted" className="mt-4 space-y-3">
                {doc?.aiCanonical ? (
                  <div className="grid sm:grid-cols-2 gap-3">
                    {/* Applicant block */}
                    {doc.aiCanonical.applicant &&
                      Object.keys(doc.aiCanonical.applicant).length > 0 && (
                        <div className="rounded-lg border p-3 space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-widest text-primary/70 mb-2">
                            Applicant / KYC
                          </div>
                          {Object.entries(doc.aiCanonical.applicant).map(([k, v]) =>
                            v != null && fmt(v) !== "—" ? (
                              <div
                                key={k}
                                className="flex justify-between gap-2 text-sm"
                              >
                                <span className="text-muted-foreground capitalize shrink-0">
                                  {k.replace(/_/g, " ")}
                                </span>
                                <span className="font-mono font-medium text-right break-all">
                                  {fmt(v)}
                                </span>
                              </div>
                            ) : null
                          )}
                        </div>
                      )}

                    {/* Booking block */}
                    {doc.aiCanonical.booking &&
                      Object.keys(doc.aiCanonical.booking).length > 0 && (
                        <div className="rounded-lg border p-3 space-y-2">
                          <div className="text-[11px] font-semibold uppercase tracking-widest text-primary/70 mb-2">
                            Booking Data
                          </div>
                          {Object.entries(doc.aiCanonical.booking).map(([k, v]) =>
                            v != null && fmt(v) !== "—" && fmt(v) !== "false" ? (
                              <div
                                key={k}
                                className="flex justify-between gap-2 text-sm"
                              >
                                <span className="text-muted-foreground capitalize shrink-0">
                                  {k.replace(/_/g, " ")}
                                </span>
                                <span className="font-mono font-medium text-right break-all">
                                  {k.toLowerCase().includes("value") ||
                                  k.toLowerCase().includes("amount")
                                    ? typeof v === "number"
                                      ? `₹${v.toLocaleString("en-IN")}`
                                      : fmt(v)
                                    : fmt(v)}
                                </span>
                              </div>
                            ) : null
                          )}
                        </div>
                      )}
                  </div>
                ) : (
                  /* Fallback: merged booking fields from DB */
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div className="rounded-lg border p-3 space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-widest text-primary/70 mb-2">
                        Applicant / KYC
                      </div>
                      {(b.applicants ?? []).map((a) => (
                        <div key={a.id} className="space-y-1">
                          {[
                            ["Name", a.fullName],
                            ["PAN", a.pan],
                            ["Phone", a.phone],
                            ["Email", a.email],
                          ]
                            .filter(([, v]) => v && String(v).trim())
                            .map(([label, val]) => (
                              <div
                                key={label}
                                className="flex justify-between gap-2 text-sm"
                              >
                                <span className="text-muted-foreground">{label}</span>
                                <span className="font-mono font-medium text-right break-all">
                                  {val}
                                </span>
                              </div>
                            ))}
                        </div>
                      ))}
                    </div>

                    <div className="rounded-lg border p-3 space-y-2">
                      <div className="text-[11px] font-semibold uppercase tracking-widest text-primary/70 mb-2">
                        Booking Data
                      </div>
                      {[
                        ["Unit", b.unit !== "TBD" ? b.unit : null],
                        [
                          "Agreement value",
                          b.agreementValue
                            ? `₹${b.agreementValue.toLocaleString("en-IN")}`
                            : null,
                        ],
                        [
                          "Booking amount",
                          b.bookingAmountReceived
                            ? `₹${b.bookingAmountReceived.toLocaleString("en-IN")}`
                            : null,
                        ],
                        ["Payment mode", b.paymentMode],
                        ["Tax code", b.taxCode],
                        ["Tower", b.towerName],
                      ]
                        .filter(([, v]) => v && String(v).trim())
                        .map(([label, val]) => (
                          <div
                            key={label}
                            className="flex justify-between gap-2 text-sm"
                          >
                            <span className="text-muted-foreground">{label}</span>
                            <span className="font-mono font-medium text-right break-all">
                              {val}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {/* Financials block */}
                {(doc?.aiCanonical as { financials?: Record<string, unknown> } | undefined)?.financials &&
                  Object.keys((doc!.aiCanonical as { financials: Record<string, unknown> }).financials).length > 0 && (
                    <div className="rounded-lg border p-3 space-y-2 mt-3">
                      <div className="text-[11px] font-semibold uppercase tracking-widest text-primary/70 mb-2">
                        Financial Breakdown
                      </div>
                      {Object.entries((doc!.aiCanonical as { financials: Record<string, unknown> }).financials).map(([k, v]) =>
                        v != null && fmt(v) !== "—" ? (
                          <div key={k} className="flex justify-between gap-2 text-sm">
                            <span className="text-muted-foreground capitalize shrink-0">
                              {k.replace(/([A-Z])/g, " $1").toLowerCase().trim()}
                            </span>
                            <span
                              className={`font-mono font-medium text-right break-all ${
                                k === "gstRate" ? "text-blue-600" : ""
                              }`}
                            >
                              {(k.toLowerCase().includes("total") ||
                                k.toLowerCase().includes("principal") ||
                                k.toLowerCase().includes("duty") ||
                                k.toLowerCase().includes("amount") ||
                                k.toLowerCase().includes("cam") ||
                                k.toLowerCase().includes("gstamount"))
                                ? typeof v === "number"
                                  ? `₹${v.toLocaleString("en-IN")}`
                                  : fmt(v)
                                : fmt(v)}
                            </span>
                          </div>
                        ) : null
                      )}
                    </div>
                  )}

                {!allDone && !doc?.aiCanonical && (
                  <p className="text-xs text-muted-foreground">
                    Structured fields (PAN, Aadhaar, booking fields, financials) appear after processing completes.
                  </p>
                )}
              </TabsContent>

              {/* ── Review flags ── */}
              <TabsContent value="aiflags" className="mt-4 space-y-3">
                <div className="text-xs text-muted-foreground mb-2">
                  Cross-document checks: form entry vs physical card, GST arithmetic, name consistency.
                </div>
                {doc?.aiCanonical ? (
                  <ValidationFlagsPanel
                    flags={(doc.aiCanonical as { validationFlags?: ValidationFlag[] }).validationFlags ?? []}
                  />
                ) : (
                  <p className="text-xs text-muted-foreground py-4 text-center">
                    {allDone ? "No flags." : "Flag checks run after processing completes…"}
                  </p>
                )}
              </TabsContent>

              {/* ── Validation ── */}
              <TabsContent value="validation" className="mt-4">
                {b.validationRun ? (
                  <div className="space-y-3">
                    {/* Overall outcome summary */}
                    <div
                      className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium ${
                        b.validationOutcome === "pass"
                          ? "bg-green-50 text-green-700 border border-green-200 dark:bg-green-950/20 dark:text-green-400"
                          : b.validationOutcome === "failed"
                            ? "bg-red-50 text-red-700 border border-red-200 dark:bg-red-950/20 dark:text-red-400"
                            : "bg-amber-50 text-amber-700 border border-amber-200 dark:bg-amber-950/20 dark:text-amber-400"
                      }`}
                    >
                      <OutcomeIcon outcome={b.validationOutcome ?? ""} />
                      Overall:{" "}
                      <span className="uppercase">{b.validationOutcome}</span>
                    </div>

                    {/* Steps accordion */}
                    <Accordion
                      type="multiple"
                      defaultValue={STEP_ORDER.filter((k) => {
                        const s = b.validationRun?.steps?.find(
                          (st) => st.key === k
                        );
                        return s?.status !== "pass";
                      })}
                    >
                      {STEP_ORDER.map((key) => {
                        const s = b.validationRun?.steps?.find(
                          (st) => st.key === key
                        );
                        const status = s?.status ?? "skipped";
                        return (
                          <AccordionItem
                            value={key}
                            key={key}
                            className="border-b last:border-0"
                          >
                            <AccordionTrigger className="py-2 hover:no-underline text-left [&>svg]:hidden">
                              <div className="flex items-center gap-2 w-full">
                                <StepIcon status={status} />
                                <span className="text-sm font-medium flex-1">
                                  {STEP_LABELS[key] ?? key}
                                </span>
                                <span className="text-[10px] font-mono text-muted-foreground mr-2">
                                  {key}
                                </span>
                                <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0 transition-transform duration-200 group-data-[state=open]:rotate-180" />
                              </div>
                            </AccordionTrigger>
                            <AccordionContent className="pb-3 pl-6">
                              <div className="space-y-1">
                                {(s?.messages ?? []).map((m, i) => (
                                  <div
                                    key={i}
                                    className="text-xs text-muted-foreground flex items-start gap-1.5"
                                  >
                                    <span className="opacity-50 shrink-0">•</span>
                                    {m}
                                  </div>
                                ))}
                                {(s?.ruleIds ?? []).length > 0 && (
                                  <div className="text-[10px] font-mono text-muted-foreground/60 mt-1">
                                    Rules: {s!.ruleIds.join(", ")}
                                  </div>
                                )}
                              </div>
                            </AccordionContent>
                          </AccordionItem>
                        );
                      })}
                    </Accordion>

                    {/* Exception cases */}
                    {(b.exceptions ?? []).length > 0 && (
                      <div className="space-y-2 mt-2">
                        <div className="text-xs font-semibold text-amber-600 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Exception cases ({b.exceptions.length})
                        </div>
                        {b.exceptions.map((e) => (
                          <div
                            key={e.id}
                            className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 dark:bg-amber-950/20 dark:border-amber-800"
                          >
                            <div className="text-xs font-mono font-semibold text-amber-800 dark:text-amber-400">
                              {e.ruleId || e.category}
                            </div>
                            <div className="text-xs text-muted-foreground mt-0.5">
                              {e.reason}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground py-4 text-center">
                    {allDone
                      ? "No validation run found."
                      : "Validation runs automatically after extraction completes…"}
                  </p>
                )}
              </TabsContent>

              {/* ── All Fields ── */}
              <TabsContent value="fields" className="mt-4">
                {doc?.extractedFields &&
                Object.keys(doc.extractedFields).length > 0 ? (
                  <div className="rounded-md border overflow-x-auto">
                    <table className="text-xs w-full">
                      <thead>
                        <tr className="border-b bg-muted/50">
                          <th className="text-left px-3 py-2 font-medium w-1/3">
                            Field
                          </th>
                          <th className="text-left px-3 py-2 font-medium">
                            Value
                          </th>
                          <th className="text-left px-3 py-2 font-medium w-32">
                            Confidence
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(doc.extractedFields).map(([k, v]) => {
                          const isLong =
                            v?.value && String(v.value).length > 200;
                          return (
                            <tr
                              key={k}
                              className="border-b last:border-0 hover:bg-muted/30 align-top"
                            >
                              <td className="px-3 py-2 font-medium text-muted-foreground">
                                {k}
                              </td>
                              <td className="px-3 py-2 font-mono break-all">
                                {isLong ? (
                                  <details>
                                    <summary className="cursor-pointer text-primary">
                                      {String(v.value).slice(0, 120)}…
                                    </summary>
                                    <div className="mt-1 whitespace-pre-wrap text-[10px]">
                                      {String(v.value)}
                                    </div>
                                  </details>
                                ) : (
                                  String(v?.value ?? "—")
                                )}
                              </td>
                              <td className="px-3 py-2">
                                {v?.confidence != null ? (
                                  <ConfidenceMeter value={v.confidence} />
                                ) : (
                                  <span className="text-muted-foreground">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground py-4 text-center">
                    {allDone
                      ? "No fields extracted."
                      : "Fields appear after extraction completes…"}
                  </p>
                )}
              </TabsContent>
            </Tabs>
          </>
        )}
      </CardContent>
    </Card>
  );
}

// ─── Main view ────────────────────────────────────────────────────────────────

export default function DocIntelligenceView() {
  const { toast } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [projectId, setProjectId] = useState<string>("");
  const [results, setResults] = useState<BatchIntakeResult[]>([]);

  const { data: bookingsData, isLoading: bookingsLoading } = useQuery({
    queryKey: ["bookings"],
    queryFn: () => listBookings(),
    refetchInterval: 8000,
  });

  const { data: projData } = useQuery({
    queryKey: ["projects"],
    queryFn: listProjects,
  });
  const projects = projData?.projects ?? [];

  const addFiles = useCallback((incoming: File[]) => {
    const valid = incoming.filter((f) => ALLOWED_EXTS.test(f.name));
    setFiles((prev) => {
      const combined = [...prev, ...valid];
      const seen = new Set<string>();
      return combined
        .filter((f) => {
          const key = `${f.name}-${f.size}`;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, 100);
    });
  }, []);

  function removeFile(idx: number) {
    setFiles((prev) => prev.filter((_, i) => i !== idx));
  }

  function clearAll() {
    setFiles([]);
  }

  function onDragOver(e: React.DragEvent) {
    e.preventDefault();
    setDragging(true);
  }
  function onDragLeave(e: React.DragEvent) {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false);
  }
  function onDrop(e: React.DragEvent) {
    e.preventDefault();
    setDragging(false);
    addFiles(Array.from(e.dataTransfer.files));
  }

  const m = useMutation({
    mutationFn: () => batchAutoIntake(projectId || undefined, files),
    onSuccess: (data) => {
      toast({
        title: `${data.count} file(s) uploaded`,
        description: `Processing started on "${data.projectName}".`,
      });
      // Prepend new results so latest batch is on top
      setResults((prev) => [...data.results, ...prev]);
      setFiles([]);
    },
    onError: (e: Error) =>
      toast({
        title: "Upload failed",
        description: e.message,
        variant: "destructive",
      }),
  });

  const hasFiles = files.length > 0;
  const totalSize = files.reduce((s, f) => s + f.size, 0);

  return (
    <div className="space-y-6 max-w-5xl animate-fade-in">
      {/* ── Header ── */}
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-primary/10 p-2.5 shrink-0">
          <FileText className="h-6 w-6 text-primary" />
        </div>
        <div>
          <h2 className="text-lg font-semibold">Bookings</h2>
          <p className="text-sm text-muted-foreground mt-0.5 max-w-2xl">
            Upload 1–100 PDFs or images. The system reads the documents, captures key booking/KYC fields, and runs standard validation checks automatically.
          </p>
        </div>
      </div>

      {/* ── Upload card ── */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Upload Documents</CardTitle>
          <CardDescription>
            Drag & drop or click to browse · PDF, PNG, JPG, JPEG, WEBP · up to 100 files · 25 MB each
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Project selector */}
          <div className="max-w-xs space-y-1.5">
            <Label className="text-xs">Project (optional)</Label>
            <Select
              value={projectId || undefined}
              onValueChange={setProjectId}
              disabled={!projects.length}
            >
              <SelectTrigger className="h-8 text-sm">
                <SelectValue
                  placeholder={
                    projects.length ? "Select a project…" : "No projects — run seed"
                  }
                />
              </SelectTrigger>
              <SelectContent>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} — {p.city}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Drop zone */}
          <div
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            onClick={() => inputRef.current?.click()}
            className={`relative flex flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed cursor-pointer transition-all duration-150 py-12 select-none ${
              dragging
                ? "border-primary bg-primary/5 scale-[1.01]"
                : "border-border hover:border-primary/60 hover:bg-muted/20"
            }`}
          >
            <div
              className={`rounded-full p-3 transition-colors ${dragging ? "bg-primary/10" : "bg-muted"}`}
            >
              <Upload
                className={`w-6 h-6 ${dragging ? "text-primary" : "text-muted-foreground"}`}
              />
            </div>
            <div className="text-center pointer-events-none">
              <p className="text-sm font-medium">
                {dragging ? "Release to add files" : "Drop files here or click to browse"}
              </p>
              <p className="text-xs text-muted-foreground mt-1">
                PDF, PNG, JPG, WEBP · max 100 files · 25 MB each
              </p>
            </div>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*"
              className="sr-only"
              onChange={(e) => {
                if (e.target.files) addFiles(Array.from(e.target.files));
                e.target.value = "";
              }}
            />
          </div>

          {/* File list */}
          {hasFiles && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {files.length} file{files.length !== 1 ? "s" : ""} selected ·{" "}
                  {(totalSize / 1024 / 1024).toFixed(1)} MB total
                </span>
                <button
                  type="button"
                  onClick={clearAll}
                  className="text-destructive hover:underline"
                >
                  Clear all
                </button>
              </div>

              <div className="max-h-56 overflow-y-auto space-y-1 pr-1">
                {files.map((f, i) => (
                  <div
                    key={i}
                    className="flex items-center gap-2 rounded-lg border px-3 py-1.5 bg-muted/20 text-sm"
                  >
                    <FileText className="w-4 h-4 text-primary shrink-0" />
                    <span className="flex-1 truncate min-w-0 font-medium">
                      {f.name}
                    </span>
                    <span className="text-xs text-muted-foreground shrink-0">
                      {(f.size / 1024 / 1024).toFixed(2)} MB
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeFile(i);
                      }}
                      className="p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-foreground shrink-0"
                      title="Remove file"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Action row */}
          <div className="flex items-center gap-3">
            <Button
              disabled={!hasFiles || m.isPending || !projects.length}
              onClick={() => m.mutate()}
              className="gap-2"
            >
              {m.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Uploading…
                </>
              ) : (
                <>
                  <Upload className="w-4 h-4" />
                  Upload & process
                  {hasFiles ? ` (${files.length})` : ""}
                </>
              )}
            </Button>

            {!projects.length && (
              <p className="text-xs text-destructive">
                No projects found — run{" "}
                <code className="font-mono">npm run seed</code> in the server folder.
              </p>
            )}
          </div>
        </CardContent>
      </Card>

      {/* ── Results ── */}
      {results.length > 0 && (
        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <h3 className="text-base font-semibold">Upload results</h3>
            <Badge variant="secondary">{results.length} document(s)</Badge>
            <button
              type="button"
              onClick={() => setResults([])}
              className="text-xs text-muted-foreground hover:text-destructive ml-auto"
            >
              Clear results
            </button>
          </div>

          <div className="space-y-4">
            {results.map((r) => (
              <BookingResultCard key={r.bookingId} result={r} />
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <h3 className="section-title">Bookings list</h3>
        <p className="text-sm text-muted-foreground">
          Same table layout as Validation queue — click a row to open the booking workspace.
        </p>
        <BookingsTable
          bookings={bookingsData?.bookings ?? []}
          isLoading={bookingsLoading}
          emptyText="No bookings found yet."
        />
      </div>
    </div>
  );
}
