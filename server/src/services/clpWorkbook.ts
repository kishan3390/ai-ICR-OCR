import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";

export interface UnitMasterRow {
  project?: string;
  mahareraNo?: string;
  tower?: string;
  floor?: number;
  unitNo?: string;
  typology?: string;
  reraCarpetSqft?: number;
  ebvtSqft?: number;
  totalSqft?: number;
  parkingCharges?: number;
  clubCorpus?: number;
  agreementValue?: number;
  gstAmount?: number;
  grandTotal?: number;
  possessionDate?: string;
}

export interface PaymentTrackerRow {
  receiptNo?: string;
  receiptDate?: string;
  paymentMode?: string;
  instrumentNo?: string;
  bankName?: string;
  instrumentDate?: string;
  amountReceived?: number;
  milestoneTagged?: string;
  approvalStatus?: string;
}

export interface PaymentScheduleRow {
  idx?: string;
  milestone?: string;
  stage?: string;
  dueTrigger?: string;
  pctOfAv?: string;
  principal?: number;
  gst?: number;
  totalDue?: number;
  notes?: string;
}

export interface CostSheetRow {
  costHead?: string;
  principal?: number;
  basis?: string;
  notes?: string;
}

export interface ClpWorkbookData {
  unitMaster: UnitMasterRow[];
  paymentTracker: PaymentTrackerRow[];
  paymentSchedule: PaymentScheduleRow[];
  costSheet: CostSheetRow[];
}

let cached: { mtimeMs: number; data: ClpWorkbookData } | null = null;

function num(v: unknown): number | undefined {
  if (v === null || v === undefined) return undefined;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const t = String(v).replace(/[₹,\s]/g, "").replace(/[^\d.\-]/g, "");
  if (!t) return undefined;
  const n = Number(t);
  return Number.isFinite(n) ? n : undefined;
}

function normKey(k: string): string {
  return String(k ?? "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[^\w ]/g, "");
}

function readSheetRows(ws: XLSX.WorkSheet): Array<Record<string, unknown>> {
  // defval keeps empty cells as null so column alignment remains stable
  return XLSX.utils.sheet_to_json(ws, { defval: null });
}

function readSheetRowsWithHeaderSearch(
  ws: XLSX.WorkSheet,
  requiredHeaders: string[]
): Array<Record<string, unknown>> {
  // Read as rows (arrays), find the first row that contains all required headers (normalized).
  const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null });
  const req = requiredHeaders.map((h) => normKey(h));
  let headerIdx = -1;
  for (let i = 0; i < Math.min(rows.length, 50); i++) {
    const r = rows[i] ?? [];
    const keys = (r as unknown[]).map((v) => normKey(String(v ?? ""))).filter(Boolean);
    const ok = req.every((h) => keys.includes(h));
    if (ok) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx < 0) {
    // fallback to default behavior
    return readSheetRows(ws);
  }
  const range = XLSX.utils.decode_range(ws["!ref"] ?? "A1:A1");
  range.s.r = headerIdx;
  range.e.r = Math.max(range.s.r, range.e.r);
  const newRef = XLSX.utils.encode_range(range);
  const sub = { ...ws, "!ref": newRef } as XLSX.WorkSheet;
  return XLSX.utils.sheet_to_json(sub, { defval: null });
}

function findWorkbookPath(): string {
  // Default: server/CLP_Mahindra.xlsx
  const p = path.resolve(process.cwd(), "CLP_Mahindra.xlsx");
  return p;
}

export function loadClpWorkbookCached(): ClpWorkbookData | null {
  const wbPath = findWorkbookPath();
  if (!fs.existsSync(wbPath)) return null;
  const st = fs.statSync(wbPath);
  if (cached && cached.mtimeMs === st.mtimeMs) return cached.data;

  const buf = fs.readFileSync(wbPath);
  const wb = XLSX.read(buf, { type: "buffer" });

  const get = (name: string) => wb.Sheets[name];
  const unitWs = get("UNIT_MASTER");
  const trackerWs = get("PAYMENT_TRACKER");
  const schedWs = get("PAYMENT_SCHEDULE");
  const costWs = get("COST_SHEET");

  const unitRowsRaw = unitWs
    ? readSheetRowsWithHeaderSearch(unitWs, ["Unit No.", "Typology", "Floor"])
    : [];
  const trackerRowsRaw = trackerWs
    ? readSheetRowsWithHeaderSearch(trackerWs, ["Receipt Date", "Amount Received (₹)"])
    : [];
  const schedRowsRaw = schedWs
    ? readSheetRowsWithHeaderSearch(schedWs, ["Milestone / Demand", "Total Due (₹)"])
    : [];
  const costRowsRaw = costWs
    ? readSheetRowsWithHeaderSearch(costWs, ["Cost Head", "Principal (₹)"])
    : [];

  const unitMaster: UnitMasterRow[] = unitRowsRaw.map((r) => {
    // Map by normalized header names (tolerant to line breaks)
    const keys = Object.fromEntries(Object.keys(r).map((k) => [normKey(k), k]));
    const pick = (k: string) => r[keys[normKey(k)] ?? k];
    return {
      project: (pick("project") as string) ?? undefined,
      mahareraNo: (pick("maharera no") as string) ?? undefined,
      tower: (pick("tower / block") as string) ?? undefined,
      floor: num(pick("floor")),
      unitNo: (pick("unit no") as string) ?? (pick("unit no.") as string) ?? undefined,
      typology: (pick("typology") as string) ?? undefined,
      reraCarpetSqft: num(pick("rera carpet sqft")),
      ebvtSqft: num(pick("ebvt area sqft")),
      totalSqft: num(pick("total area sqft")),
      parkingCharges: num(pick("parking charges")),
      clubCorpus: num(pick("club  corpus")),
      agreementValue: num(pick("agreement value")),
      gstAmount: num(pick("gst  5")),
      grandTotal: num(pick("grand total")),
      possessionDate: (pick("possession date") as string) ?? undefined,
    };
  });

  const paymentTracker: PaymentTrackerRow[] = trackerRowsRaw.map((r) => {
    const keys = Object.fromEntries(Object.keys(r).map((k) => [normKey(k), k]));
    const pick = (k: string) => r[keys[normKey(k)] ?? k];
    return {
      receiptNo: (pick("rcpt #") as string) ?? (pick("rcpt") as string) ?? undefined,
      receiptDate: pick("receipt date") ? String(pick("receipt date")) : undefined,
      paymentMode: pick("payment mode") ? String(pick("payment mode")) : undefined,
      instrumentNo: pick("instrument  utr no") ? String(pick("instrument  utr no")) : undefined,
      bankName: pick("bank name") ? String(pick("bank name")) : undefined,
      instrumentDate: pick("instrument date") ? String(pick("instrument date")) : undefined,
      amountReceived: num(pick("amount received")),
      milestoneTagged: pick("milestone tagged") ? String(pick("milestone tagged")) : undefined,
      approvalStatus: pick("approval status") ? String(pick("approval status")) : undefined,
    };
  });

  // PAYMENT_SCHEDULE has a top banner row; sheet_to_json will likely skip it if not in header.
  // We accept whatever headers exist; best effort mapping.
  const paymentSchedule: PaymentScheduleRow[] = schedRowsRaw.map((r) => {
    const keys = Object.fromEntries(Object.keys(r).map((k) => [normKey(k), k]));
    const pick = (k: string) => r[keys[normKey(k)] ?? k];
    return {
      idx: pick("#") ? String(pick("#")) : undefined,
      milestone: pick("milestone  demand") ? String(pick("milestone  demand")) : pick("milestone / demand") ? String(pick("milestone / demand")) : undefined,
      stage: pick("stage") ? String(pick("stage")) : undefined,
      dueTrigger: pick("due trigger  condition") ? String(pick("due trigger  condition")) : pick("due trigger / condition") ? String(pick("due trigger / condition")) : undefined,
      pctOfAv: pick("% of av") ? String(pick("% of av")) : pick("% due") ? String(pick("% due")) : undefined,
      principal: num(pick("principal")),
      gst: num(pick("gst")),
      totalDue: num(pick("total due")),
      notes: pick("notes  rule") ? String(pick("notes  rule")) : pick("notes / rule") ? String(pick("notes / rule")) : undefined,
    };
  }).filter((r) => r.milestone || r.totalDue || r.principal);

  const costSheet: CostSheetRow[] = costRowsRaw.map((r) => {
    const keys = Object.fromEntries(Object.keys(r).map((k) => [normKey(k), k]));
    const pick = (k: string) => r[keys[normKey(k)] ?? k];
    return {
      costHead: pick("cost head") ? String(pick("cost head")) : undefined,
      principal: num(pick("principal")),
      basis: pick("rate  basis") ? String(pick("rate  basis")) : pick("rate / basis") ? String(pick("rate / basis")) : undefined,
      notes: pick("notes") ? String(pick("notes")) : undefined,
    };
  }).filter((r) => r.costHead || r.principal);

  const data: ClpWorkbookData = {
    unitMaster,
    paymentTracker,
    paymentSchedule,
    costSheet,
  };
  cached = { mtimeMs: st.mtimeMs, data };
  return data;
}

export function findUnitRowByUnitNo(data: ClpWorkbookData, unitNo: string): UnitMasterRow | null {
  const target = String(unitNo ?? "").trim().toUpperCase();
  if (!target) return null;
  const row = data.unitMaster.find((r) => String(r.unitNo ?? "").trim().toUpperCase() === target);
  return row ?? null;
}

export function sumClearedReceipts(data: ClpWorkbookData): number {
  return (data.paymentTracker ?? [])
    .filter((r) => String(r.approvalStatus ?? "").toLowerCase().includes("clear"))
    .map((r) => r.amountReceived ?? 0)
    .reduce((a, b) => a + b, 0);
}


