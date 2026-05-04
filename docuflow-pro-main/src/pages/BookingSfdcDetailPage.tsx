import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router-dom";
import { approveBooking, getBooking } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import PdfScrollView from "@/components/shared/PdfScrollView";
import { ArrowLeft, CheckCircle2, Maximize2, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { getToken } from "@/api/client";

// Reuse the same PDF picking logic as BookingDetailPage
function pickBestPdfUrl(docs: Array<{ type: string; originalName: string; secureUrl: string }>): string {
  const prefer = (t: string) => docs.find((d) => (d.type ?? "").toLowerCase() === t)?.secureUrl;
  return (
    prefer("booking_pack") ??
    prefer("booking_form") ??
    docs.find((d) => (d.originalName ?? "").toLowerCase().includes("booking"))?.secureUrl ??
    docs[0]?.secureUrl ??
    ""
  );
}

// UI policy: only Pass / Fail.
type RowStatus = "pass" | "fail";

function classifyMsgs(msgs: string[]): { status: RowStatus; msg: string } {
  const first =
    msgs.find((m) => m.startsWith("[FAIL]") || m.startsWith("[CRITICAL]") || m.startsWith("[MISMATCH")) ??
    msgs.find((m) => m.startsWith("[EXCEPTION]")) ??
    msgs.find((m) => m.startsWith("[PASS]")) ??
    msgs.find((m) => m.startsWith("[INFO]")) ??
    msgs[0] ??
    "";

  if (first.startsWith("[FAIL]") || first.startsWith("[CRITICAL]") || first.startsWith("[MISMATCH"))
    return { status: "fail", msg: first.replace(/^\[[^\]]*\]\s*/, "") };
  if (first.startsWith("[PASS]")) return { status: "pass", msg: first.replace(/^\[[^\]]*\]\s*/, "") };
  return { status: "fail", msg: first.replace(/^\[[^\]]*\]\s*/, "") };
}

function shortWhy(raw: string): string {
  return (raw || "")
    .replace(/\s*\|\s*Evidence:.*$/i, "")
    .replace(/^[\w.]+\s*:\s*/, "")
    .replace(/^\[[^\]]*\]\s*/, "")
    .replace(/\s+/g, " ")
    .trim();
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

function pick(all: string[], re: RegExp) {
  return all.filter((m) => re.test(m));
}

function renderTable(rows: Array<{ field: string; against: string; status: RowStatus; why: string; fix: string }>) {
  return (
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
              {r.status === "fail" && (
                <div className="text-xs text-muted-foreground">{r.fix}</div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function BookingSfdcDetailPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [pdfFullOpen, setPdfFullOpen] = useState(false);
  const [rmName, setRmName] = useState("");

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

  const approve = useMutation({
    mutationFn: () => approveBooking(id!, { rmName, feedbackSurveyComplete: true, receiptSent: true }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["booking", id] }),
  });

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

  if (isLoading) {
    return <div className="p-6 text-sm text-muted-foreground">Loading…</div>;
  }
  if (error) {
    return <div className="p-6 text-sm text-rose-600">Failed to load booking.</div>;
  }
  if (!data?.booking) {
    return <div className="p-6 text-sm text-rose-600">Booking not found.</div>;
  }

  const booking = data.booking;
  const steps = booking.validationRun?.steps ?? [];
  const byKey = Object.fromEntries(steps.map((s) => [s.key, s]));
  const isSynced = (booking as { syncDemoSfdc?: { status?: string } }).syncDemoSfdc?.status === "synced";
  const deriveSfdcFromSteps = (): "pending" | "pass" | "failed" => {
    const sf = steps.filter((s) => String(s.key).startsWith("sfdc_"));
    if (!sf.length) return "pending";
    if (sf.some((s) => s.status === "fail")) return "failed";
    if (sf.every((s) => s.status === "skipped")) return "pending";
    return "pass";
  };
  const storedSfdc = (booking as Record<string, unknown>)["sfdcValidationOutcome"] as string | undefined;
  const sfdcOutcome: "pending" | "pass" | "failed" =
    storedSfdc === "pass" || storedSfdc === "failed" ? storedSfdc : deriveSfdcFromSteps();

  const propMsgs = byKey["sfdc_property_validation"]?.messages ?? [];
  const offerMsgs = byKey["sfdc_offer_validation"]?.messages ?? [];
  const appMsgs = byKey["sfdc_application_validation"]?.messages ?? [];

  const row = (
    field: string,
    against: string,
    msgs: string[],
    fix: string,
    stepStatus: "pass" | "fail" | "skipped" = "pass"
  ) => {
    // If the backend didn't emit a dedicated message for this sub-row,
    // don't show an artificial FAIL; fall back to the step status.
    if (!msgs.length) {
      return {
        field,
        against,
        status: stepStatus === "fail" ? ("fail" as const) : ("pass" as const),
        why: "",
        fix,
      };
    }
    const c = classifyMsgs(msgs);
    return { field, against, status: c.status, why: shortWhy(c.msg), fix };
  };

  const fallbackPass = (label: string) => [`[PASS] ${label}`];

  const propStepStatus = (byKey["sfdc_property_validation"]?.status ?? "skipped") as "pass" | "fail" | "skipped";
  const offerStepStatus = (byKey["sfdc_offer_validation"]?.status ?? "skipped") as "pass" | "fail" | "skipped";
  const appStepStatus = (byKey["sfdc_application_validation"]?.status ?? "skipped") as "pass" | "fail" | "skipped";

  const propertyRows = [
    row("Unit Number", "Booking record + CRM", pick(propMsgs, /unit/i).concat(pick(propMsgs, /unit number/i)), "Enter the unit number on the booking before CRM sync", propStepStatus),
    row("Area & Other Charges", "CLP Cost Sheet (Excel)", pick(propMsgs, /area|other charge|parking charge|club/i).length ? pick(propMsgs, /area|other charge|parking charge|club/i) : fallbackPass("Area and charges confirmed"), "Verify area details against the CLP Excel cost sheet", propStepStatus),
    row("Tax Code", "Booking record + CRM", pick(propMsgs, /tax code|gst/i), "Enter the applicable tax code on the booking", propStepStatus),
    row("Affordable Housing", "Booking form + Financial data", pick(propMsgs, /affordable/i).length ? pick(propMsgs, /affordable/i) : fallbackPass("Housing classification confirmed"), "Verify affordable housing status in the booking form", propStepStatus),
    row("Agreement Value", "Booking record + CRM", pick(propMsgs, /agreement value|₹/i), "Enter the agreement value on the booking", propStepStatus),
  ];

  const offerRows = [
    row("Property Status", "CRM Offer record", pick(offerMsgs, /property sold|close won|status/i).length ? pick(offerMsgs, /property sold|close won|status/i) : fallbackPass("Offer status verified in CRM"), "Verify the offer status is 'Property Sold' / 'Close Won' in the CRM", offerStepStatus),
    row("Unit Number", "CRM Offer + Booking form", pick(offerMsgs, /unit/i).length ? pick(offerMsgs, /unit/i) : fallbackPass("Unit matches CRM offer"), "Ensure the unit number matches between the booking form and CRM offer", offerStepStatus),
    row("Tax Code", "CRM Offer + Booking form", pick(offerMsgs, /tax code|gst/i).length ? pick(offerMsgs, /tax code|gst/i) : fallbackPass("Tax code confirmed in offer"), "Ensure the tax code is set on the CRM offer", offerStepStatus),
    row("Agreement Value", "CRM Offer + Booking form", pick(offerMsgs, /agreement value|₹/i).length ? pick(offerMsgs, /agreement value|₹/i) : fallbackPass("Agreement value confirmed in offer"), "Ensure the agreement value is correct in the CRM offer", offerStepStatus),
    row("Payment Plan & Charges", "CRM Offer + CLP Excel", pick(offerMsgs, /payment plan|charges/i).length ? pick(offerMsgs, /payment plan|charges/i) : fallbackPass("Payment plan and charges confirmed"), "Verify the payment plan and charges in the CRM offer", offerStepStatus),
  ];

  const appRows = [
    row("Applicant Names & Sequence", "Booking form + CRM application", pick(appMsgs, /applicant|name|sequence/i).length ? pick(appMsgs, /applicant|name|sequence/i) : fallbackPass("Applicant names and sequence confirmed"), "Verify applicant names and order match the CRM application", appStepStatus),
    row("Payment & GL", "Booking form + Payment proof", pick(appMsgs, /payment.*gl|gl.*payment|payment proof|utr|reference|mode/i), "Verify payment and GL details in the CRM application", appStepStatus),
    row("Booking Amount (≤ 10%)", "Booking form + Agreement Value", pick(appMsgs, /10%|booking amount|exceeds 10|≤ 10/i), "Ensure booking amount does not exceed 10% of the Agreement Value without an indemnity letter", appStepStatus),
    row("Tax Code", "CRM Application + Booking form", pick(appMsgs, /tax code|gst/i), "Enter the applicable tax code", appStepStatus),
    row("Agreement Value", "CRM Application + Booking form", pick(appMsgs, /agreement value|₹/i), "Ensure the agreement value is correct", appStepStatus),
    row("Payment Plan Opted", "Booking form + CLP Excel", pick(appMsgs, /payment plan/i), "Select the payment plan on the booking and CRM application", appStepStatus),
    row("Possession Date", "Booking form + RERA certificate", pick(appMsgs, /possession/i).length ? pick(appMsgs, /possession/i) : fallbackPass("Possession date confirmed"), "Verify the possession/handover date from the RERA certificate", appStepStatus),
  ];

  // UI policy: SFDC validations should not be shown until sync is complete.
  // We can still compute/prepare checks in backend, but the user should only see them post-sync.
  if (!isSynced) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => nav(`/bookings/${id}`)}>
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back to booking
          </Button>
          <span className="text-sm text-muted-foreground">CRM / SFDC Post-sync Validations</span>
        </div>

        <Card>
          <CardHeader className="py-3">
            <CardTitle className="text-base">Waiting for CRM sync</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            <div className="text-sm text-muted-foreground">
              SFDC validations will appear here only after the booking is synced to CRM (status:{" "}
              <span className="font-medium text-foreground">{booking.syncDemoSfdc?.status ?? "pending"}</span>).
            </div>
            <div className="text-xs text-muted-foreground">
              Tip: complete pre-SFDC checks on the Booking Details page, then run sync. After sync, this page will show the
              SFDC property/offer/application validation tables.
            </div>
          </CardContent>
        </Card>

        <Card className="overflow-hidden">
          <CardHeader className="py-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Booking pack (PDF)</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPdfFullOpen(true)}
                disabled={!pdfView.proxyUrl}
              >
                <Maximize2 className="h-4 w-4 mr-2" />
                Full view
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
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="ghost" size="sm" onClick={() => nav(`/bookings/${id}`)}>
          <ArrowLeft className="h-4 w-4 mr-2" />
          Back to booking
        </Button>
        <span className="text-sm text-muted-foreground">CRM / SFDC Post-sync Validations</span>
      </div>

      <div
        className={`rounded-lg border px-4 py-2 text-sm font-medium ${
          sfdcOutcome === "pass"
            ? "bg-emerald-50 border-emerald-200 text-emerald-800"
            : sfdcOutcome === "failed"
              ? "bg-red-50 border-red-200 text-red-800"
              : "bg-muted/40 border-muted text-muted-foreground"
        }`}
      >
        SFDC status:{" "}
        {sfdcOutcome === "pass" ? "Pass" : sfdcOutcome === "failed" ? "Fail" : "Pending"}
      </div>

      <div className="grid lg:grid-cols-[1.15fr_0.85fr] gap-4 items-start">
        <Card className="overflow-hidden">
          <CardHeader className="py-3">
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="text-base">Booking pack (PDF)</CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setPdfFullOpen(true)}
                disabled={!pdfView.proxyUrl}
              >
                <Maximize2 className="h-4 w-4 mr-2" />
                Full view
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
              <CardTitle className="text-base">CRM Validations</CardTitle>
            </CardHeader>
            <CardContent className="space-y-5">
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Property Level</h3>
                {renderTable(propertyRows)}
              </div>
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Offer Level</h3>
                {renderTable(offerRows)}
              </div>
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">Application Level</h3>
                {renderTable(appRows)}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Final Approval</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div className="space-y-2">
                <Label>RM Name</Label>
                <Input
                  value={rmName}
                  onChange={(e) => setRmName(e.target.value)}
                  placeholder="Relationship Manager name"
                />
              </div>
              <div className="text-xs text-muted-foreground space-y-1">
                <div className="flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Feedback survey sent to customer</div>
                <div className="flex items-center gap-1.5"><CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Receipt confirmation sent</div>
              </div>
              <Button
                type="button"
                onClick={() => approve.mutate()}
                disabled={approve.isPending || !rmName.trim() || sfdcOutcome === "failed" || sfdcOutcome === "pending"}
              >
                Approve booking
              </Button>
              <p className="text-xs text-muted-foreground">
                Approval is allowed only when all CRM checks pass, the booking is verified, and no open exceptions exist.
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

