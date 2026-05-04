import { useQuery, useQueryClient } from "@tanstack/react-query";
import { listBookings, uploadDocuments } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useEffect, useRef, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { Progress } from "@/components/ui/progress";

export default function IntakeHubView() {
  const { toast } = useToast();
  const qc = useQueryClient();
  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ["bookings"],
    queryFn: () => listBookings(),
  });
  const [bookingId, setBookingId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const bookings = data?.bookings ?? [];

  useEffect(() => {
    if (!bookingId && bookings.length > 0) {
      setBookingId(bookings[0]!.id);
    }
  }, [bookings, bookingId]);

  async function onFiles(files: FileList | null) {
    if (!files?.length || !bookingId) {
      toast({ title: "Select a booking and files", variant: "destructive" });
      return;
    }
    const arr = Array.from(files).slice(0, 100);
    setBusy(true);
    setProgress(10);
    try {
      await uploadDocuments(bookingId, arr);
      setProgress(100);
      toast({ title: "Upload queued", description: `${arr.length} file(s) sent to Cloudinary + extraction.` });
      qc.invalidateQueries({ queryKey: ["bookings"] });
    } catch (e) {
      toast({
        title: "Upload failed",
        description: e instanceof Error ? e.message : String(e),
        variant: "destructive",
      });
    } finally {
      setBusy(false);
      setTimeout(() => setProgress(0), 400);
    }
  }

  return (
    <div className="max-w-xl space-y-6 animate-fade-in">
      <p className="text-sm text-muted-foreground">
        Attach documents directly to a booking (no manual download — files go to Cloudinary from this app). Bulk up
        to 100 files.
      </p>

      <div className="space-y-2">
        <Label>Booking</Label>
        {isError && (
          <p className="text-sm text-destructive">
            {error instanceof Error ? error.message : "Could not load bookings."}{" "}
            <button type="button" className="underline" onClick={() => void refetch()}>
              Retry
            </button>
          </p>
        )}
        {!isLoading && !isError && bookings.length === 0 && (
          <p className="text-sm text-muted-foreground">
            No bookings yet. Create one under <strong>SFDC</strong> first, then return here.
          </p>
        )}
        {/* Radix Select: empty string value breaks the trigger — use undefined until a booking is chosen */}
        <Select
          value={bookingId || undefined}
          onValueChange={setBookingId}
          disabled={isLoading || isError || bookings.length === 0}
        >
          <SelectTrigger className="w-full">
            <SelectValue placeholder={isLoading ? "Loading…" : "Select booking"} />
          </SelectTrigger>
          <SelectContent position="popper" sideOffset={4}>
            {bookings.map((b) => (
              <SelectItem key={b.id} value={b.id}>
                {b.reference} — {b.unit}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="space-y-2">
        <Label>Files (max 100)</Label>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="text-sm"
          disabled={busy || !bookingId}
          onChange={(e) => void onFiles(e.target.files)}
        />
      </div>

      {progress > 0 && <Progress value={progress} className="h-1" />}

      <Button type="button" variant="outline" disabled={busy || !bookingId} onClick={() => inputRef.current?.click()}>
        Choose files
      </Button>
    </div>
  );
}
