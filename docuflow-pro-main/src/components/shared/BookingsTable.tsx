import type { BookingListItem } from "@/api/client";
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCircle2, XCircle, AlertTriangle, Clock } from "lucide-react";
import { Button } from "@/components/ui/button";

type Tone = "red" | "yellow" | "green" | "none";

function rowTone(b: BookingListItem): Tone {
  if ((b.openExceptionsCount ?? 0) > 0 || b.validationOutcome === "exception_review") return "red";
  if (b.bookingStatus === "Booking Approved") return "green";
  if (effectiveSfdcOutcome(b) === "failed") return "red";
  if (b.validationOutcome === "pending" || b.validationOutcome === "failed") return "yellow";
  return "none";
}

function fmtCreatedAt(s?: string): string {
  if (!s) return "—";
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function csvEscape(v: unknown): string {
  const s = v == null ? "" : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCsv(filename: string, rows: Array<Record<string, unknown>>) {
  const cols = Array.from(
    new Set(rows.flatMap((r) => Object.keys(r)))
  );
  const header = cols.map(csvEscape).join(",");
  const lines = rows.map((r) => cols.map((c) => csvEscape(r[c])).join(","));
  const csv = [header, ...lines].join("\r\n");

  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function toneClasses(t: Tone): string {
  if (t === "red") return "bg-red-50/70 dark:bg-red-950/20";
  if (t === "yellow") return "bg-amber-50/70 dark:bg-amber-950/15";
  if (t === "green") return "bg-emerald-50/70 dark:bg-emerald-950/15";
  return "";
}

function deriveSfdcFromRun(b: BookingListItem): "pending" | "pass" | "failed" {
  const steps = b.validationRun?.steps ?? [];
  const sf = steps.filter((s) => String(s.key).startsWith("sfdc_"));
  if (!sf.length) return "pending";
  if (sf.some((s) => s.status === "fail")) return "failed";
  if (sf.every((s) => s.status === "skipped")) return "pending";
  return "pass";
}

function effectiveSfdcOutcome(b: BookingListItem): "pending" | "pass" | "failed" {
  const sfdcRaw = b.sfdcValidationOutcome;
  if (sfdcRaw === "pass" || sfdcRaw === "failed") return sfdcRaw;
  return deriveSfdcFromRun(b);
}

function StatusBadge({ b }: { b: BookingListItem }) {
  const outcome = b.validationOutcome;
  const sfdc = effectiveSfdcOutcome(b);
  const hasExc = (b.openExceptionsCount ?? 0) > 0;
  const isApproved = b.bookingStatus === "Booking Approved";

  const sfdcLabel =
    sfdc === "pass" ? "SFDC: Pass" : sfdc === "failed" ? "SFDC: Fail" : "SFDC: Pending";

  if (isApproved) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 text-xs font-semibold">
        <CheckCircle2 className="w-3 h-3" /> Approved
      </span>
    );
  }
  if (outcome === "pass") {
    return (
      <div className="flex flex-col gap-0.5 items-start">
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 px-2 py-0.5 text-xs font-semibold">
          <CheckCircle2 className="w-3 h-3" /> Validations: Pass
        </span>
        <span
          className={`text-[10px] font-medium ${
            sfdc === "pass" ? "text-emerald-700" : sfdc === "failed" ? "text-red-700" : "text-muted-foreground"
          }`}
        >
          {sfdcLabel}
        </span>
      </div>
    );
  }
  if (outcome === "failed") {
    return (
      <div className="flex flex-col gap-0.5 items-start">
        <span className="inline-flex items-center gap-1 rounded-full bg-red-100 text-red-800 border border-red-200 px-2 py-0.5 text-xs font-semibold">
          <XCircle className="w-3 h-3" /> Validations: Fail
        </span>
        <span className="text-[10px] text-muted-foreground">{sfdcLabel}</span>
      </div>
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

export default function BookingsTable({
  bookings,
  isLoading,
  emptyText = "No bookings found.",
  showProject = true,
  openMode = "booking",
}: {
  bookings: BookingListItem[];
  isLoading?: boolean;
  emptyText?: string;
  showProject?: boolean;
  openMode?: "booking" | "sfdc";
}) {
  const nav = useNavigate();

  const rows = useMemo(() => bookings, [bookings]);

  return (
    <div className="bg-card border rounded-lg overflow-hidden">
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b bg-muted/20">
        <div className="text-xs text-muted-foreground">
          {rows.length} row(s)
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={isLoading || rows.length === 0}
          onClick={() => {
            const now = new Date();
            const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
            const name = openMode === "sfdc" ? `sfdc-bookings-${stamp}.csv` : `bookings-${stamp}.csv`;
            downloadCsv(
              name,
              rows.map((b) => ({
                reference: b.reference,
                bookingId: b.id,
                applicantNames: (b.applicantNames ?? []).filter(Boolean).join(" | "),
                unit: b.unit,
                projectName: b.project?.name ?? "",
                projectCity: b.project?.city ?? "",
                validationOutcome: b.validationOutcome,
                sfdcOutcome: effectiveSfdcOutcome(b),
                createdAt: b.createdAt ?? "",
                updatedAt: b.updatedAt ?? "",
              }))
            );
          }}
        >
          Export CSV
        </Button>
      </div>
      <table className="data-table">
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
                Loading…
              </td>
            </tr>
          )}
          {!isLoading && rows.length === 0 && (
            <tr>
              <td colSpan={5} className="text-muted-foreground text-sm p-4">
                {emptyText}
              </td>
            </tr>
          )}
          {!isLoading &&
            rows.map((b) => {
              const tone = rowTone(b);
              const names = (b.applicantNames ?? []).filter(Boolean);
              const unitOrProject = showProject
                ? `${b.unit}${b.project?.name ? ` — ${b.project.name}` : ""}`
                : b.unit;
              return (
                <tr
                  key={b.id}
                  className={`cursor-pointer hover:bg-muted/30 transition-colors ${toneClasses(tone)}`}
                  onClick={() => nav(openMode === "sfdc" ? `/bookings/${b.id}/sfdc` : `/bookings/${b.id}`)}
                >
                  <td className="font-mono text-xs">{b.reference}</td>
                  <td className="max-w-[260px] truncate" title={names.join(", ")}>
                    {names.length ? names.join(", ") : "—"}
                  </td>
                  <td className="max-w-[240px] truncate" title={unitOrProject}>
                    {unitOrProject || "—"}
                  </td>
                  <td className="whitespace-nowrap">
                    <StatusBadge b={b} />
                  </td>
                  <td className="whitespace-nowrap text-muted-foreground text-xs">
                    {fmtCreatedAt(b.createdAt)}
                  </td>
                </tr>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}
