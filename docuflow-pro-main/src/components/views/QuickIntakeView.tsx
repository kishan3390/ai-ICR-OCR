import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { batchAutoIntake, listBookings, listProjects } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useToast } from "@/hooks/use-toast";
import { useRef, useState, useEffect, useCallback } from "react";
import { Link } from "react-router-dom";
import { FileStack, Loader2, Upload, CheckCircle2, XCircle, AlertTriangle, Clock } from "lucide-react";

function OutcomeBadge({ outcome }: { outcome: string }) {
  if (outcome === "pass")
    return <span className="inline-flex items-center gap-1 rounded-full bg-green-100 text-green-800 px-2 py-0.5 text-xs font-semibold border border-green-200"><CheckCircle2 className="w-3 h-3" /> Pass</span>;
  if (outcome === "failed")
    return <span className="inline-flex items-center gap-1 rounded-full bg-red-100 text-red-800 px-2 py-0.5 text-xs font-semibold border border-red-200"><XCircle className="w-3 h-3" /> Failed</span>;
  if (outcome === "exception_review")
    return <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 text-amber-800 px-2 py-0.5 text-xs font-semibold border border-amber-200"><AlertTriangle className="w-3 h-3" /> Exception</span>;
  if (outcome === "pending" || outcome === "…")
    return <span className="inline-flex items-center gap-1 rounded-full bg-muted text-muted-foreground px-2 py-0.5 text-xs font-semibold border animate-pulse"><Clock className="w-3 h-3" /> {outcome}</span>;
  return <span className="inline-flex items-center gap-1 rounded-full bg-muted text-muted-foreground px-2 py-0.5 text-xs font-semibold border">{outcome}</span>;
}

export default function QuickIntakeView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [projectId, setProjectId] = useState<string>("");
  const [dragging, setDragging] = useState(false);
  const [lastBatch, setLastBatch] = useState<{
    projectName: string;
    results: Array<{ bookingId: string; reference: string; originalName: string }>;
  } | null>(null);
  const [poll, setPoll] = useState(false);

  const { data: projData } = useQuery({ queryKey: ["projects"], queryFn: listProjects });
  const projects = projData?.projects ?? [];

  useEffect(() => {
    if (!projectId && projects.length > 0) {
      setProjectId(projects[0]!.id);
    }
  }, [projects, projectId]);

  const { data: bookingsData, isLoading: bookingsLoading } = useQuery({
    queryKey: ["bookings"],
    queryFn: () => listBookings(),
    refetchInterval: poll ? 4000 : false,
  });

  useEffect(() => {
    if (!poll) return;
    const t = setTimeout(() => setPoll(false), 120_000);
    return () => clearTimeout(t);
  }, [poll]);

  const m = useMutation({
    mutationFn: (files: File[]) =>
      batchAutoIntake(projectId || undefined, files),
    onSuccess: (data) => {
      toast({
        title: "Upload queued",
        description: `${data.count} booking(s) created — extraction & validation running.`,
      });
      qc.invalidateQueries({ queryKey: ["bookings"] });
      setLastBatch({
        projectName: data.projectName,
        results: data.results.map((r) => ({
          bookingId: r.bookingId,
          reference: r.reference,
          originalName: r.originalName,
        })),
      });
      setPoll(true);
    },
    onError: (e: Error) =>
      toast({ title: "Batch failed", description: e.message, variant: "destructive" }),
  });

  const bookings = bookingsData?.bookings ?? [];
  const outcomeById = Object.fromEntries(bookings.map((b) => [b.id, b.validationOutcome]));

  const onPick = useCallback((files: FileList | null) => {
    if (!files?.length) return;
    m.mutate(Array.from(files));
  }, [m]);

  const onDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    onPick(e.dataTransfer.files);
  }, [onPick]);

  return (
    <div className="space-y-6 max-w-4xl animate-fade-in">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-primary/10 p-2">
          <FileStack className="h-6 w-6 text-primary" />
        </div>
        <div>
          <h2 className="text-lg font-semibold">Quick document intake</h2>
          <p className="text-sm text-muted-foreground mt-1">
            Each file creates a separate booking, uploads to Cloudinary, then runs AI extraction and the same
            seven-step validation. You do not need to pre-fill SFDC data—extracted fields merge onto the booking and
            drive the rules engine.
          </p>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Project (optional)</CardTitle>
          <CardDescription>
            If you pick a project, new bookings attach to it; otherwise the first project in the database is used.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2 max-w-md">
            <Label>Project</Label>
            <Select
              value={projectId || undefined}
              onValueChange={setProjectId}
              disabled={!projects.length}
            >
              <SelectTrigger>
                <SelectValue placeholder={projects.length ? "Select project" : "No projects — run seed"} />
              </SelectTrigger>
              <SelectContent position="popper" sideOffset={4}>
                {projects.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} — {p.city}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-2">
            <Label>2. PDF / documents (1–100 files)</Label>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*"
              className="sr-only"
              disabled={m.isPending || !projects.length}
              onChange={(e) => onPick(e.target.files)}
            />
            <div
              onDragOver={(e) => { e.preventDefault(); if (!m.isPending) setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              onClick={() => !m.isPending && projects.length && inputRef.current?.click()}
              className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center cursor-pointer transition-colors ${
                dragging
                  ? "border-primary bg-primary/5"
                  : m.isPending
                  ? "border-muted-foreground/20 bg-muted/30 pointer-events-none"
                  : !projects.length
                  ? "border-muted-foreground/20 cursor-not-allowed opacity-50"
                  : "border-muted-foreground/30 hover:border-primary/60 hover:bg-muted/30"
              }`}
            >
              {m.isPending ? (
                <>
                  <Loader2 className="w-8 h-8 animate-spin text-primary" />
                  <p className="text-sm font-medium">Uploading & processing…</p>
                  <p className="text-xs text-muted-foreground">AI extraction running in background</p>
                </>
              ) : (
                <>
                  <Upload className="w-8 h-8 text-muted-foreground" />
                  <p className="text-sm font-medium">Drag & drop PDFs here</p>
                  <p className="text-xs text-muted-foreground">or click to browse — up to 100 files at once</p>
                  {!projects.length && (
                    <p className="text-xs text-destructive mt-1">Run the Mongo seed first so projects exist.</p>
                  )}
                </>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {lastBatch && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Bookings from this batch ({lastBatch.projectName})</CardTitle>
            <CardDescription>
              Status below auto-refreshes for two minutes — open a booking to see the full pipeline and documents. The
              underlying flow is unchanged.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="rounded-md border overflow-x-auto">
              <table className="data-table text-sm">
                <thead>
                  <tr>
                    <th>Reference</th>
                    <th>File</th>
                    <th>Outcome</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {lastBatch.results.map((r) => (
                    <tr key={r.bookingId}>
                      <td className="font-mono text-xs">{r.reference}</td>
                      <td className="max-w-[200px] truncate" title={r.originalName}>
                        {r.originalName}
                      </td>
                      <td>
                        <OutcomeBadge outcome={outcomeById[r.bookingId] ?? "…"} />
                      </td>
                      <td>
                        <Button variant="link" className="px-0 h-auto" asChild>
                          <Link to={`/bookings/${r.bookingId}`}>Open</Link>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {poll && (
              <p className="text-xs text-muted-foreground mt-2">
                Live status refresh on… (outcomes update after extraction finishes)
              </p>
            )}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All AUTO bookings (quick reference)</CardTitle>
          <CardDescription>
            References start with <span className="font-mono">AUTO-</span> — you can also find them via SFDC filters.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {bookingsLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : (
            <ul className="text-sm space-y-1 max-h-48 overflow-y-auto">
              {bookings
                .filter((b) => b.reference.startsWith("AUTO-"))
                .map((b) => (
                  <li key={b.id} className="flex justify-between gap-2 border-b border-border/50 py-1">
                    <span className="font-mono text-xs">{b.reference}</span>
                    <span className="text-muted-foreground">{b.validationOutcome}</span>
                    <Link className="text-primary text-xs underline" to={`/bookings/${b.id}`}>
                      Open
                    </Link>
                  </li>
                ))}
              {!bookings.some((b) => b.reference.startsWith("AUTO-")) && (
                <li className="text-muted-foreground">No AUTO bookings yet.</li>
              )}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
