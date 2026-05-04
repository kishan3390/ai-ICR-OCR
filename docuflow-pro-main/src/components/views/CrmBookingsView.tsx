import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createBooking, listBookings, listProjects } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "@/components/ui/dialog";
import BookingsTable from "@/components/shared/BookingsTable";

export default function CrmBookingsView() {
  const qc = useQueryClient();
  const { toast } = useToast();

  const [open, setOpen] = useState(false);
  const [reference, setReference] = useState("");
  const [projectId, setProjectId] = useState("");
  const [unit, setUnit] = useState("");
  const [agreementValue, setAgreementValue] = useState("");
  const [bookingAmount, setBookingAmount] = useState("");
  const [paymentMode, setPaymentMode] = useState("NEFT");
  const [taxCode, setTaxCode] = useState("GST18");
  const [isNri, setIsNri] = useState(false);
  const [applicantName, setApplicantName] = useState("");
  const [pan, setPan] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneOverseas, setPhoneOverseas] = useState("");
  const [dob, setDob] = useState("");
  const [address, setAddress] = useState("");
  const [addressOverseas, setAddressOverseas] = useState("");

  const { data: proj } = useQuery({ queryKey: ["projects"], queryFn: listProjects });

  useEffect(() => {
    if (!projectId && proj?.projects?.length) {
      setProjectId(proj.projects[0]!.id);
    }
  }, [proj, projectId]);

  const { data, isLoading } = useQuery({
    queryKey: ["bookings", "pass"],
    queryFn: () => listBookings("pass"),
  });

  const m = useMutation({
    mutationFn: () =>
      createBooking({
        reference,
        projectId,
        unit,
        agreementValue: agreementValue ? Number(agreementValue) : undefined,
        bookingAmountReceived: bookingAmount ? Number(bookingAmount) : undefined,
        paymentMode,
        taxCode,
        isNri,
        applicants: applicantName
          ? [
              {
                fullName: applicantName,
                pan: pan || undefined,
                phone: phone || undefined,
                phoneOverseas: isNri ? phoneOverseas.trim() || undefined : undefined,
                dob: dob.trim() || undefined,
                address: address.trim() || undefined,
                addressOverseas: isNri ? addressOverseas.trim() || undefined : undefined,
                isNri,
              },
            ]
          : undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["bookings"] });
      toast({ title: "Booking created" });
      setOpen(false);
    },
    onError: (e: Error) => toast({ title: "Error", description: e.message, variant: "destructive" }),
  });

  const bookings = data?.bookings ?? [];

  return (
    <div className="space-y-4 animate-fade-in">
      <div className="flex justify-between items-center">
        <p className="text-sm text-muted-foreground">Create and browse bookings.</p>
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger asChild>
            <Button>New booking</Button>
          </DialogTrigger>
          <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>New booking</DialogTitle>
            </DialogHeader>
            <div className="grid gap-3 py-2">
              <div className="space-y-2">
                <Label>Reference</Label>
                <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder="BK-NEW-001" />
              </div>
              <div className="space-y-2">
                <Label>Project</Label>
                <Select value={projectId} onValueChange={setProjectId}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select project" />
                  </SelectTrigger>
                  <SelectContent>
                    {(proj?.projects ?? []).map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.name} — {p.city}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Unit</Label>
                <Input value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="A-1204" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-2">
                  <Label>Agreement value (₹)</Label>
                  <Input
                    type="number"
                    value={agreementValue}
                    onChange={(e) => setAgreementValue(e.target.value)}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Booking amount received (₹)</Label>
                  <Input type="number" value={bookingAmount} onChange={(e) => setBookingAmount(e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-2">
                  <Label>Payment mode</Label>
                  <Select value={paymentMode} onValueChange={setPaymentMode}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select mode" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="NEFT">NEFT</SelectItem>
                      <SelectItem value="RTGS">RTGS</SelectItem>
                      <SelectItem value="Cheque">Cheque</SelectItem>
                      <SelectItem value="DD">Demand Draft (DD)</SelectItem>
                      <SelectItem value="Cash">Cash</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Tax code</Label>
                  <Select value={taxCode} onValueChange={setTaxCode}>
                    <SelectTrigger>
                      <SelectValue placeholder="Select tax code" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="GST18">GST 18%</SelectItem>
                      <SelectItem value="GST12">GST 12%</SelectItem>
                      <SelectItem value="GST5">GST 5%</SelectItem>
                      <SelectItem value="Exempt">Exempt</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Switch checked={isNri} onCheckedChange={setIsNri} id="nri" />
                <Label htmlFor="nri">NRI (Non-Resident Indian)</Label>
              </div>
              <div className="space-y-2">
                <Label>Primary applicant name</Label>
                <Input value={applicantName} onChange={(e) => setApplicantName(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>Date of birth</Label>
                <Input
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  placeholder="DD/MM/YYYY"
                  className="font-mono"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-2">
                  <Label>PAN</Label>
                  <Input value={pan} onChange={(e) => setPan(e.target.value)} />
                </div>
                <div className="space-y-2">
                  <Label>{isNri ? "Phone (India / primary)" : "Phone"}</Label>
                  <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={isNri ? "+91… or 10-digit" : "10-digit mobile"} />
                </div>
              </div>
              {isNri && (
                <>
                  <div className="space-y-2">
                    <Label>Overseas phone (second number, +country code)</Label>
                    <Input
                      value={phoneOverseas}
                      onChange={(e) => setPhoneOverseas(e.target.value)}
                      placeholder="+44 … / +1 …"
                      className="font-mono"
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Address (India — communication)</Label>
                    <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="India address" />
                  </div>
                  <div className="space-y-2">
                    <Label>Address overseas (residence abroad)</Label>
                    <Input
                      value={addressOverseas}
                      onChange={(e) => setAddressOverseas(e.target.value)}
                      placeholder="Foreign residence address"
                    />
                  </div>
                </>
              )}
              {!isNri && (
                <div className="space-y-2">
                  <Label>Communication address (optional)</Label>
                  <Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="India address" />
                </div>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button
                disabled={!reference || !projectId || !unit || m.isPending}
                onClick={() => m.mutate()}
              >
                Create
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <BookingsTable
        bookings={bookings}
        isLoading={isLoading}
        emptyText="No validated bookings yet — bookings appear here once they pass all checks."
        openMode="sfdc"
      />
    </div>
  );
}
