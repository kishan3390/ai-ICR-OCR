import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { listBookings, resetDemoData } from "@/api/client";
import StatCard from "@/components/shared/StatCard";
import { BadgeCheck, CheckCircle2, ClipboardList, Clock, RefreshCw, Trash2, XCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import BookingsTable from "@/components/shared/BookingsTable";
import { useAuth } from "@/context/AuthContext";
import { useState } from "react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

export default function HubDashboardView() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ["bookings"], queryFn: () => listBookings() });
  const [confirmOpen, setConfirmOpen] = useState(false);

  const resetMutation = useMutation({
    mutationFn: resetDemoData,
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bookings"] });
      qc.invalidateQueries({ queryKey: ["exceptions"] });
    },
  });

  const bookings = data?.bookings ?? [];
  const total    = bookings.length;
  const pass     = bookings.filter((b) => b.validationOutcome === "pass").length;
  const failed   = bookings.filter((b) => b.validationOutcome === "failed").length;
const approved = bookings.filter((b) => b.bookingStatus === "Booking Approved").length;
  const awaitingSync = bookings.filter(
    (b) => b.validationOutcome === "pass" && b.bookingStatus !== "Booking Approved"
  ).length;
  const avgTimeSaved = total > 0 ? (total * 0.35).toFixed(1) : "0.0";

  return (
    <div className="space-y-6 animate-fade-in">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        <StatCard
          label="Total Bookings"
          value={isLoading ? "…" : String(total)}
          icon={ClipboardList}
          iconColor="bg-slate-100"
        />
        <StatCard
          label="Validation Passed"
          value={isLoading ? "…" : String(pass)}
          icon={CheckCircle2}
          iconColor="bg-emerald-100"
        />
        <StatCard
          label="Validation Failed"
          value={isLoading ? "…" : String(failed)}
          icon={XCircle}
          iconColor="bg-red-100"
        />
        <StatCard
          label="Awaiting Sync"
          value={isLoading ? "…" : String(awaitingSync)}
          icon={RefreshCw}
          iconColor="bg-blue-100"
        />
<StatCard
          label="Approved"
          value={isLoading ? "…" : String(approved)}
          icon={BadgeCheck}
          iconColor="bg-emerald-100"
        />
        <StatCard
          label="Avg Time Saved"
          value={isLoading ? "…" : `${avgTimeSaved} hrs`}
          icon={Clock}
          iconColor="bg-blue-100"
        />
      </div>

      <div className="bg-card rounded-lg border p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="section-title">Recent bookings</h3>
          <div className="flex items-center gap-2">
            {user?.role === "admin" && (
              <Button
                variant="destructive"
                size="sm"
                onClick={() => setConfirmOpen(true)}
                disabled={resetMutation.isPending}
              >
                <Trash2 className="w-3.5 h-3.5 mr-1" />
                {resetMutation.isPending ? "Resetting…" : "Reset data"}
              </Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <Link to="/queue">Open validation queue</Link>
            </Button>
          </div>
        </div>
        {resetMutation.isSuccess && (
          <div className="mb-3 rounded-md bg-emerald-50 border border-emerald-200 px-3 py-2 text-sm text-emerald-700">
            Demo data cleared — {Object.values(resetMutation.data?.deleted ?? {}).reduce((a, b) => a + b, 0)} records deleted. Admin users preserved.
          </div>
        )}
        {resetMutation.isError && (
          <div className="mb-3 rounded-md bg-destructive/10 border border-destructive/20 px-3 py-2 text-sm text-destructive">
            Reset failed: {(resetMutation.error as Error)?.message}
          </div>
        )}
        <BookingsTable
          bookings={bookings.slice(0, 8)}
          isLoading={isLoading}
          emptyText="No bookings yet."
        />
      </div>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Reset demo data?</AlertDialogTitle>
            <AlertDialogDescription>
              This will permanently delete <strong>all bookings, documents, projects, applicants, and non-admin users</strong>.
              Only admin accounts will be kept. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => resetMutation.mutate()}
            >
              Yes, delete everything
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
