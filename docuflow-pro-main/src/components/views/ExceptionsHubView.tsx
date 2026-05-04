import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listBookings, listExceptions, resolveException, reopenException, type ExceptionDto } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Link } from "react-router-dom";
import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import BookingsTable from "@/components/shared/BookingsTable";

// ── Exception metadata map ────────────────────────────────────────────────────

interface ExceptionMeta {
  label: string;
  action: string;
  docNeeded?: string;
  icon?: "consent" | "indemnity" | "passport" | "phone" | "kyc";
}

function getExceptionMeta(ruleId: string): ExceptionMeta {
  if (ruleId === "EXC-INDEMNITY-10PCT")
    return {
      label: "Booking amount exceeds 10% of Agreement Value",
      action: "Obtain signed Indemnity Letter from applicant and upload to booking",
      docNeeded: "Indemnity Letter",
      icon: "indemnity",
    };
  if (ruleId === "EXC-NRI-PASSPORT")
    return {
      label: "NRI booking — passport not uploaded",
      action: "Upload applicant's passport copy to booking documents",
      docNeeded: "Passport",
      icon: "passport",
    };
  if (ruleId === "EXC-NRI-INDIAN-PHONE")
    return {
      label: "NRI booking — Indian mobile number on record",
      action: "Update to applicant's international mobile number in SFDC",
      icon: "phone",
    };
  if (ruleId === "EXC-AADHAAR-MISMATCH" || ruleId.includes("AADHAAR"))
    return {
      label: "Aadhaar number mismatch (form vs card)",
      action: "Obtain signed Consent Letter for Aadhaar mismatch and upload to booking",
      docNeeded: "Consent Letter — Aadhaar Mismatch",
      icon: "consent",
    };
  if (ruleId === "EXC-PAN-MISMATCH" || ruleId.includes("PAN"))
    return {
      label: "PAN number mismatch (form vs card)",
      action: "Obtain signed Consent Letter for PAN mismatch and upload to booking",
      docNeeded: "Consent Letter — PAN Mismatch",
      icon: "consent",
    };
  if (ruleId.includes("FULLNAME") || ruleId.includes("NAME"))
    return {
      label: "Name mismatch (booking form vs KYC card)",
      action: "Obtain signed Consent Letter for Name Mismatch and upload to booking",
      docNeeded: "Consent Letter — Name Mismatch",
      icon: "consent",
    };
  if (ruleId.includes("MISMATCH"))
    return {
      label: `Document mismatch — ${ruleId.replace("EXC-MISMATCH-", "").replace(/_/g, " ")}`,
      action: "Obtain signed Consent Letter for this mismatch and upload to booking",
      docNeeded: "Consent Letter",
      icon: "consent",
    };
  if (ruleId.includes("KYC"))
    return {
      label: "KYC document issue",
      action: "Verify and upload corrected KYC document to booking",
      docNeeded: "KYC Document",
      icon: "kyc",
    };
  return {
    label: ruleId,
    action: "Review and resolve manually — open booking for details",
  };
}

function ExcIcon({ type }: { type?: string }) {
  if (type === "indemnity") return <FileText className="w-4 h-4 text-amber-600" />;
  if (type === "passport")  return <ShieldCheck className="w-4 h-4 text-blue-600" />;
  if (type === "consent")   return <FileText className="w-4 h-4 text-purple-600" />;
  return <AlertTriangle className="w-4 h-4 text-amber-500" />;
}

// ── Resolve dialog ────────────────────────────────────────────────────────────

function ResolveDialog({
  exc,
  open,
  onClose,
}: {
  exc: ExceptionDto;
  open: boolean;
  onClose: () => void;
}) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const [note, setNote] = useState("");
  const meta = getExceptionMeta(exc.ruleId);

  const m = useMutation({
    mutationFn: () => resolveException(exc.id, note),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["exceptions"] });
      qc.invalidateQueries({ queryKey: ["bookings"] });
      toast({
        title: "Exception resolved",
        description: data.remainingOpen === 0
          ? "All exceptions cleared — booking promoted to PASS."
          : `${data.remainingOpen} exception(s) still open for this booking.`,
      });
      setNote("");
      onClose();
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <CheckCircle2 className="w-5 h-5 text-green-600" />
            Resolve Exception
          </DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/20 p-3 text-sm">
            <p className="font-medium text-amber-800 dark:text-amber-300">{meta.label}</p>
            <p className="text-amber-700 dark:text-amber-400 mt-1">Booking: {exc.bookingReference} — {exc.bookingUnit}</p>
          </div>

          {meta.docNeeded && (
            <div className="rounded-lg border bg-muted/40 p-3 text-sm">
              <p className="font-medium mb-1">Required document</p>
              <p className="text-muted-foreground">{meta.docNeeded}</p>
              <Button variant="link" size="sm" className="px-0 h-auto mt-1" asChild>
                <Link to={`/bookings/${exc.bookingId}`} target="_blank">
                  Open booking to upload document →
                </Link>
              </Button>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="note">Resolution note (optional)</Label>
            <Textarea
              id="note"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={`e.g. "Consent letter received on 15/03/2024, uploaded to booking documents"`}
              rows={3}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => m.mutate()} disabled={m.isPending}>
            {m.isPending ? "Saving…" : "Mark as Resolved"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Per-booking exception group ───────────────────────────────────────────────

function BookingExceptionGroup({ bookingId, bookingRef, bookingUnit, exceptions }: {
  bookingId: string;
  bookingRef: string;
  bookingUnit: string;
  exceptions: ExceptionDto[];
}) {
  const [open, setOpen] = useState(true);
  const [resolveTarget, setResolveTarget] = useState<ExceptionDto | null>(null);
  const { toast } = useToast();
  const qc = useQueryClient();

  const reopenM = useMutation({
    mutationFn: (id: string) => reopenException(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["exceptions"] });
      qc.invalidateQueries({ queryKey: ["bookings"] });
      toast({ title: "Exception re-opened" });
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const openCount = exceptions.filter((e) => e.status === "open").length;
  const resolvedCount = exceptions.filter((e) => e.status === "resolved").length;

  return (
    <div className="rounded-lg border overflow-hidden">
      {/* Header */}
      <button
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-3 px-4 py-3 bg-card text-left hover:bg-muted/30 transition-colors"
      >
        {open ? <ChevronDown className="w-4 h-4 shrink-0 text-muted-foreground" /> : <ChevronRight className="w-4 h-4 shrink-0 text-muted-foreground" />}
        <div className="flex-1 min-w-0">
          <span className="font-mono text-sm">{bookingRef}</span>
          <span className="text-muted-foreground text-sm ml-2">— {bookingUnit}</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {openCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-400 px-2 py-0.5 text-xs font-semibold border border-amber-200">
              <AlertTriangle className="w-3 h-3" /> {openCount} open
            </span>
          )}
          {resolvedCount > 0 && (
            <span className="inline-flex items-center gap-1 rounded-full bg-green-100 text-green-800 dark:bg-green-950/40 dark:text-green-400 px-2 py-0.5 text-xs font-semibold border border-green-200">
              <CheckCircle2 className="w-3 h-3" /> {resolvedCount} resolved
            </span>
          )}
          <Button size="sm" variant="outline" asChild onClick={(e) => e.stopPropagation()}>
            <Link to={`/bookings/${bookingId}`}>Open booking</Link>
          </Button>
        </div>
      </button>

      {/* Exception list */}
      {open && (
        <div className="divide-y border-t">
          {exceptions.map((exc) => {
            const meta = getExceptionMeta(exc.ruleId);
            const isResolved = exc.status === "resolved";

            return (
              <div
                key={exc.id}
                className={`px-4 py-3 flex items-start gap-3 ${isResolved ? "bg-green-50/40 dark:bg-green-950/10" : "bg-amber-50/30 dark:bg-amber-950/5"}`}
              >
                <div className="mt-0.5 shrink-0">
                  {isResolved
                    ? <CheckCircle2 className="w-4 h-4 text-green-500" />
                    : <ExcIcon type={meta.icon} />
                  }
                </div>

                <div className="flex-1 min-w-0 space-y-1">
                  <p className={`text-sm font-medium ${isResolved ? "text-muted-foreground line-through" : ""}`}>
                    {meta.label}
                  </p>
                  {!isResolved && (
                    <p className="text-xs text-muted-foreground">
                      <span className="font-semibold">Action: </span>{meta.action}
                    </p>
                  )}
                  {isResolved && (
                    <p className="text-xs text-green-700 dark:text-green-400">
                      Resolved{exc.resolvedAt ? ` on ${new Date(exc.resolvedAt).toLocaleDateString("en-IN")}` : ""}
                      {exc.resolutionNote ? ` — "${exc.resolutionNote}"` : ""}
                    </p>
                  )}
                </div>

                <div className="shrink-0">
                  {isResolved ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-xs text-muted-foreground"
                      onClick={() => reopenM.mutate(exc.id)}
                      disabled={reopenM.isPending}
                    >
                      <RotateCcw className="w-3 h-3 mr-1" /> Re-open
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => setResolveTarget(exc)}>
                      Resolve
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {resolveTarget && (
        <ResolveDialog
          exc={resolveTarget}
          open={!!resolveTarget}
          onClose={() => setResolveTarget(null)}
        />
      )}
    </div>
  );
}

// ── Main view ─────────────────────────────────────────────────────────────────

type FilterTab = "open" | "resolved" | "all";

export default function ExceptionsHubView() {
  const [tab, setTab] = useState<FilterTab>("open");

  const { data: bookingsData, isLoading: bookingsLoading } = useQuery({
    queryKey: ["bookings"],
    queryFn: () => listBookings(),
    refetchInterval: 15000,
  });
  const exceptionBookings = (bookingsData?.bookings ?? []).filter(
    (b) => (b.openExceptionsCount ?? 0) > 0 || b.validationOutcome === "exception_review"
  );

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["exceptions"],
    queryFn: listExceptions,
    refetchInterval: 15000,
  });

  const all = data?.exceptions ?? [];
  const filtered = all.filter((e) =>
    tab === "all" ? true : tab === "open" ? e.status === "open" : e.status === "resolved"
  );

  // Group by booking
  const grouped = filtered.reduce<Record<string, ExceptionDto[]>>((acc, e) => {
    (acc[e.bookingId] ??= []).push(e);
    return acc;
  }, {});

  const openCount = all.filter((e) => e.status === "open").length;
  const resolvedCount = all.filter((e) => e.status === "resolved").length;

  const TABS: { id: FilterTab; label: string; count: number }[] = [
    { id: "open", label: "Open", count: openCount },
    { id: "resolved", label: "Resolved", count: resolvedCount },
    { id: "all", label: "All", count: all.length },
  ];

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="space-y-2">
        <h3 className="section-title">Exception bookings</h3>
        <p className="text-sm text-muted-foreground">
          Bookings that require manual review — click a row to open the booking workspace.
        </p>
        <BookingsTable
          bookings={exceptionBookings}
          isLoading={bookingsLoading}
          emptyText="No exception bookings right now."
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {TABS.map(({ id, label, count }) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium border transition-colors ${
              tab === id
                ? id === "open"
                  ? "bg-amber-500 text-white border-amber-500"
                  : id === "resolved"
                  ? "bg-green-600 text-white border-green-600"
                  : "bg-primary text-primary-foreground border-primary"
                : "bg-card text-muted-foreground border-border hover:border-primary/50"
            }`}
          >
            {label}
            <span className={`rounded-full px-1.5 text-xs font-bold ${tab === id ? "bg-white/20" : "bg-muted"}`}>
              {count}
            </span>
          </button>
        ))}
        <button
          onClick={() => refetch()}
          className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Info banner */}
      {tab === "open" && openCount > 0 && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 dark:bg-amber-950/20 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <p className="font-medium mb-1">How to resolve exceptions</p>
          <ol className="list-decimal pl-4 space-y-0.5 text-amber-700 dark:text-amber-400">
            <li>Open the booking → upload the required document (consent letter / indemnity / passport)</li>
            <li>Click <strong>Resolve</strong> on the exception and add a resolution note</li>
            <li>When all exceptions on a booking are resolved, it automatically moves to <span className="font-semibold">PASS</span></li>
          </ol>
        </div>
      )}

      {tab === "open" && openCount === 0 && !isLoading && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 dark:bg-green-950/20 px-4 py-3 text-sm text-green-700 dark:text-green-400">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          No open exceptions — all bookings cleared.
        </div>
      )}

      {isLoading && <p className="text-sm text-muted-foreground py-4">Loading…</p>}

      <div className="space-y-2">
        {Object.entries(grouped).map(([bookingId, excs]) => (
          <BookingExceptionGroup
            key={bookingId}
            bookingId={bookingId}
            bookingRef={excs[0]!.bookingReference}
            bookingUnit={excs[0]!.bookingUnit}
            exceptions={excs}
          />
        ))}
        {!isLoading && Object.keys(grouped).length === 0 && (
          <p className="text-sm text-muted-foreground py-4 text-center">
            No exceptions in this category.
          </p>
        )}
      </div>
    </div>
  );
}
