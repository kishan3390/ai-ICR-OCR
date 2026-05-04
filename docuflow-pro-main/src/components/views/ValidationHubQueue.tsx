import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { batchAutoIntake, listBookings, listProjects, type BookingListItem } from "@/api/client";
import { Button } from "@/components/ui/button";
import { useNavigate } from "react-router-dom";
import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  RefreshCw,
  Upload,
  Loader2,
  XCircle,
  AlertTriangle,
  Clock,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";

// ── Types ────────────────────────────────────────────────────────────────────

type Filter = "work" | "failed" | "exception_review" | "pass" | "all";
type StatusFilter = "all" | "approved" | "pending" | "exception";

const STEP_LABELS: Record<string, string> = {
  extraction:            "Data Extraction",
  validation_ql:         "Data Validation",
  documents_check:       "Document Check",
  kyc_cross_validation:  "KYC",
  validation_sfdc:       "Unit Details Verify",
  financial_validation:  "Payment Verify",
  sync_demo_sfdc:        "SFDC Sync",
};

const FAILURE_PREFIXES = ["[FAIL]", "[CRITICAL]", "[MISMATCH", "[WARNING]"];

function isFailMessage(m: string) {
  return FAILURE_PREFIXES.some((p) => m.startsWith(p));
}

function getFailedStepsWithReasons(steps: BookingListItem["validationRun"]["steps"]) {
  if (!steps) return [];
  return steps
    .filter((s) => s.status === "fail")
    .map((s) => ({
      label: STEP_LABELS[s.key] ?? s.key,
      reasons: s.messages.filter(isFailMessage),
    }))
    .filter((s) => s.reasons.length > 0);
}

function getExceptionMessages(steps: BookingListItem["validationRun"]["steps"]) {
  if (!steps) return [];
  const finalStep = steps.find((s) => s.key === "final_validation");
  if (!finalStep) return [];
  return finalStep.messages.filter((m) => m.trim().startsWith("⚠"));
}

function formatReason(m: string): string {
  return m
    .replace(/^\[FAIL\]\s*/i, "")
    .replace(/^\[CRITICAL\]\s*/i, "")
    .replace(/^\[MISMATCH — FAIL\]\s*/i, "")
    .replace(/^\[WARNING\]\s*/i, "")
    .trim();
}

function rowTone(b: BookingListItem): "red" | "yellow" | "green" | "none" {
  if ((b.openExceptionsCount ?? 0) > 0 || b.validationOutcome === "exception_review") return "red";
  if (b.bookingStatus === "Booking Approved") return "green";
  if (b.validationOutcome === "pending" || b.validationOutcome === "failed") return "yellow";
  return "none";
}

function StatusBadge({ b }: { b: BookingListItem }) {
  const outcome = b.validationOutcome;
  const hasExc = (b.openExceptionsCount ?? 0) > 0;
  const isApproved = b.bookingStatus === "Booking Approved";

  if (isApproved) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 text-xs font-semibold">
        <CheckCircle2 className="w-3 h-3" /> Approved
      </span>
    );
  }
  if (outcome === "pass") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 text-xs font-semibold">
        <CheckCircle2 className="w-3 h-3" /> Pass
      </span>
    );
  }
  if (outcome === "failed") {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 text-red-800 border border-red-200 px-2 py-0.5 text-xs font-semibold">
        <XCircle className="w-3 h-3" /> Failed
      </span>
    );
  }
  if (outcome === "exception_review" || hasExc) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 border border-amber-200 px-2 py-0.5 text-xs font-semibold">
        <AlertTriangle className="w-3 h-3" /> Exception
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 text-slate-600 border border-slate-200 px-2 py-0.5 text-xs font-semibold">
      <Clock className="w-3 h-3" /> Pending
    </span>
  );
}

// ── Upload drop zone ──────────────────────────────────────────────────────────

function UploadZone({ projectId }: { projectId: string }) {
  const { toast } = useToast();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const m = useMutation({
    mutationFn: (files: File[]) => batchAutoIntake(projectId || undefined, files),
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ["bookings"] });
      toast({
        title: `${data.count} booking(s) queued`,
        description: "Extraction & validation running — results appear below.",
      });
    },
    onError: (e: Error) => toast({ title: "Upload failed", description: e.message, variant: "destructive" }),
  });

  const submit = useCallback((files: FileList | null) => {
    if (!files?.length) return;
    m.mutate(Array.from(files));
  }, [m]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    submit(e.dataTransfer.files);
  }, [submit]);

  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
      onDragLeave={() => setDragging(false)}
      onDrop={onDrop}
      onClick={() => !m.isPending && inputRef.current?.click()}
      className={`flex items-center gap-3 rounded-lg border-2 border-dashed px-5 py-3 cursor-pointer transition-colors text-sm ${
        dragging
          ? "border-primary bg-primary/5"
          : "border-muted-foreground/30 hover:border-primary/50 hover:bg-muted/30"
      } ${m.isPending ? "pointer-events-none opacity-60" : ""}`}
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/*"
        className="sr-only"
        onChange={(e) => submit(e.target.files)}
      />
      {m.isPending ? (
        <Loader2 className="w-4 h-4 animate-spin text-primary" />
      ) : (
        <Upload className="w-4 h-4 text-muted-foreground" />
      )}
      <span className="text-muted-foreground">
        {m.isPending
          ? "Uploading & processing…"
          : "Drag & drop PDFs here or click to upload"}
      </span>
    </div>
  );
}

// ── Main view ─────────────────────────────────────────────────────────────────

export default function ValidationHubQueue() {
  const nav = useNavigate();
  const [filter, setFilter] = useState<Filter>("work");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [q, setQ] = useState("");
  const [projectId, setProjectId] = useState<string>("");
  const { data: projData } = useQuery({ queryKey: ["projects"], queryFn: listProjects });
  const projects = projData?.projects ?? [];

  useEffect(() => {
    if (!projectId && projects.length) setProjectId(projects[0]!.id);
  }, [projects, projectId]);

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ["bookings"],
    queryFn: () => listBookings(),
    refetchInterval: 8000,
  });

  const bookings = data?.bookings ?? [];

  const counts = {
    all: bookings.length,
    work: bookings.filter((b) => b.validationOutcome === "failed" || b.validationOutcome === "exception_review").length,
    failed: bookings.filter((b) => b.validationOutcome === "failed").length,
    exception_review: bookings.filter((b) => b.validationOutcome === "exception_review").length,
    pass: bookings.filter((b) => b.validationOutcome === "pass").length,
  };

  const filtered = useMemo(() => {
    const byOutcome = bookings.filter((b) => {
      if (filter === "all") return true;
      if (filter === "work") return b.validationOutcome === "failed" || b.validationOutcome === "exception_review";
      return b.validationOutcome === filter;
    });
    const byStatus = byOutcome.filter((b) => {
      if (statusFilter === "all") return true;
      if (statusFilter === "approved") return b.bookingStatus === "Booking Approved";
      if (statusFilter === "exception") return (b.openExceptionsCount ?? 0) > 0 || b.validationOutcome === "exception_review";
      return b.validationOutcome === "pending" || b.validationOutcome === "failed";
    });
    const needle = q.trim().toLowerCase();
    if (!needle) return byStatus;
    return byStatus.filter((b) => {
      const names = (b.applicantNames ?? []).join(", ").toLowerCase();
      return (
        b.reference.toLowerCase().includes(needle) ||
        b.unit.toLowerCase().includes(needle) ||
        names.includes(needle)
      );
    });
  }, [bookings, filter, statusFilter, q]);

  const TABS: { id: Filter; label: string }[] = [
    { id: "work", label: "Work queue" },
    { id: "failed", label: "Failed" },
    { id: "exception_review", label: "Exception" },
    { id: "pass", label: "Pass" },
    { id: "all", label: "All" },
  ];

  return (
    <div className="space-y-4 animate-fade-in">

      {/* Filters on top */}
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            onClick={() => setFilter(id)}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-medium transition-colors border ${
              filter === id
                ? "bg-primary text-primary-foreground border-primary"
                : "bg-card text-muted-foreground border-border hover:border-primary/50"
            }`}
          >
            {label}
            <span className={`rounded-full px-1.5 py-0 text-xs font-bold ${
              filter === id ? "bg-white/20" : "bg-muted"
            }`}>
              {counts[id]}
            </span>
          </button>
        ))}

        <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as StatusFilter)}>
          <SelectTrigger className="h-9 w-[200px] text-sm">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="exception">Exception</SelectItem>
            <SelectItem value="pending">Pending validation</SelectItem>
            <SelectItem value="approved">Approved</SelectItem>
          </SelectContent>
        </Select>

        <div className="flex-1 min-w-[220px]">
          <Input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search booking id, unit, applicant…"
            className="h-9"
          />
        </div>

        <button
          onClick={() => refetch()}
          className="ml-auto inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isFetching ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Bulk upload strip */}
      <div className="flex items-center gap-3">
        {projects.length > 1 && (
          <Select value={projectId} onValueChange={setProjectId}>
            <SelectTrigger className="w-[180px] h-9 text-sm">
              <SelectValue placeholder="Project" />
            </SelectTrigger>
            <SelectContent>
              {projects.map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="flex-1">
          <UploadZone projectId={projectId} />
        </div>
      </div>

      {/* Summary line */}
      {filter === "work" && counts.work === 0 && !isLoading && (
        <div className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 dark:bg-green-950/20 dark:border-green-800 px-4 py-3 text-sm text-green-700 dark:text-green-400">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          Work queue is clear — all bookings passed or are pending.
        </div>
      )}

      {/* Table view (primary) */}
      <div className="rounded-lg border bg-card overflow-x-auto">
        <table className="data-table text-sm">
          <thead>
            <tr>
              <th>Booking ID</th>
              <th>Applicant Name(s)</th>
              <th>Unit / Property</th>
              <th>Status</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={5} className="text-muted-foreground text-sm p-4">
                  <Loader2 className="w-4 h-4 animate-spin inline-block mr-2" /> Loading…
                </td>
              </tr>
            )}
            {!isLoading && filtered.length === 0 && (
              <tr>
                <td colSpan={5} className="text-muted-foreground text-sm p-4">
                  No bookings found.
                </td>
              </tr>
            )}
            {!isLoading &&
              filtered.map((b) => {
                const tone = rowTone(b);
                const unitOrProject = `${b.unit}${b.project?.name ? ` — ${b.project.name}` : ""}`;
                const rowClass =
                  tone === "red"
                    ? "bg-red-50/60 hover:bg-red-50"
                    : tone === "yellow"
                    ? "bg-amber-50/60 hover:bg-amber-50"
                    : tone === "green"
                    ? "bg-green-50/40 hover:bg-green-50"
                    : "hover:bg-muted/30";

                return (
                  <tr
                    key={b.id}
                    className={`cursor-pointer ${rowClass}`}
                    onClick={() => nav(`/bookings/${b.id}`)}
                    title="Open booking workspace"
                  >
                    <td className="font-mono text-xs">{b.reference}</td>
                    <td className="max-w-[220px] truncate" title={(b.applicantNames ?? []).join(", ")}>
                      {(b.applicantNames ?? []).length ? (b.applicantNames ?? []).join(", ") : "—"}
                    </td>
                    <td className="max-w-[220px] truncate" title={unitOrProject}>
                      {unitOrProject || "—"}
                    </td>
                    <td className="whitespace-nowrap">
                      <StatusBadge b={b} />
                    </td>
                    <td className="text-xs text-muted-foreground whitespace-nowrap">
                      {b.createdAt ? new Date(b.createdAt).toLocaleString("en-IN") : "—"}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
