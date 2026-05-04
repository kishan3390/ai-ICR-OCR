import fs from "node:fs";
import path from "node:path";
import * as XLSX from "xlsx";
let cached = null;
function num(v) {
    if (v === null || v === undefined)
        return undefined;
    if (typeof v === "number" && Number.isFinite(v))
        return v;
    const t = String(v).replace(/[₹,\s]/g, "").replace(/[^\d.\-]/g, "");
    if (!t)
        return undefined;
    const n = Number(t);
    return Number.isFinite(n) ? n : undefined;
}
function normKey(k) {
    return String(k ?? "")
        .trim()
        .toLowerCase()
        .replace(/\s+/g, " ")
        .replace(/[^\w ]/g, "");
}
function readSheetRows(ws) {
    // defval keeps empty cells as null so column alignment remains stable
    return XLSX.utils.sheet_to_json(ws, { defval: null });
}
function readSheetRowsWithHeaderSearch(ws, requiredHeaders) {
    // Read as rows (arrays), find the first row that contains all required headers (normalized).
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
    const req = requiredHeaders.map((h) => normKey(h));
    let headerIdx = -1;
    for (let i = 0; i < Math.min(rows.length, 50); i++) {
        const r = rows[i] ?? [];
        const keys = r.map((v) => normKey(String(v ?? ""))).filter(Boolean);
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
    const sub = { ...ws, "!ref": newRef };
    return XLSX.utils.sheet_to_json(sub, { defval: null });
}
function findWorkbookPath() {
    // Default: server/CLP_Mahindra.xlsx
    const p = path.resolve(process.cwd(), "CLP_Mahindra.xlsx");
    return p;
}
export function loadClpWorkbookCached() {
    const wbPath = findWorkbookPath();
    if (!fs.existsSync(wbPath))
        return null;
    const st = fs.statSync(wbPath);
    if (cached && cached.mtimeMs === st.mtimeMs)
        return cached.data;
    const buf = fs.readFileSync(wbPath);
    const wb = XLSX.read(buf, { type: "buffer" });
    const get = (name) => wb.Sheets[name];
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
    const unitMaster = unitRowsRaw.map((r) => {
        // Map by normalized header names (tolerant to line breaks)
        const keys = Object.fromEntries(Object.keys(r).map((k) => [normKey(k), k]));
        const pick = (k) => r[keys[normKey(k)] ?? k];
        return {
            project: pick("project") ?? undefined,
            mahareraNo: pick("maharera no") ?? undefined,
            tower: pick("tower / block") ?? undefined,
            floor: num(pick("floor")),
            unitNo: pick("unit no") ?? pick("unit no.") ?? undefined,
            typology: pick("typology") ?? undefined,
            reraCarpetSqft: num(pick("rera carpet sqft")),
            ebvtSqft: num(pick("ebvt area sqft")),
            totalSqft: num(pick("total area sqft")),
            parkingCharges: num(pick("parking charges")),
            clubCorpus: num(pick("club  corpus")),
            agreementValue: num(pick("agreement value")),
            gstAmount: num(pick("gst  5")),
            grandTotal: num(pick("grand total")),
            possessionDate: pick("possession date") ?? undefined,
        };
    });
    const paymentTracker = trackerRowsRaw.map((r) => {
        const keys = Object.fromEntries(Object.keys(r).map((k) => [normKey(k), k]));
        const pick = (k) => r[keys[normKey(k)] ?? k];
        return {
            receiptNo: pick("rcpt #") ?? pick("rcpt") ?? undefined,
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
    const paymentSchedule = schedRowsRaw.map((r) => {
        const keys = Object.fromEntries(Object.keys(r).map((k) => [normKey(k), k]));
        const pick = (k) => r[keys[normKey(k)] ?? k];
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
    const costSheet = costRowsRaw.map((r) => {
        const keys = Object.fromEntries(Object.keys(r).map((k) => [normKey(k), k]));
        const pick = (k) => r[keys[normKey(k)] ?? k];
        return {
            costHead: pick("cost head") ? String(pick("cost head")) : undefined,
            principal: num(pick("principal")),
            basis: pick("rate  basis") ? String(pick("rate  basis")) : pick("rate / basis") ? String(pick("rate / basis")) : undefined,
            notes: pick("notes") ? String(pick("notes")) : undefined,
        };
    }).filter((r) => r.costHead || r.principal);
    const data = {
        unitMaster,
        paymentTracker,
        paymentSchedule,
        costSheet,
    };
    cached = { mtimeMs: st.mtimeMs, data };
    return data;
}
export function findUnitRowByUnitNo(data, unitNo) {
    const target = String(unitNo ?? "").trim().toUpperCase();
    if (!target)
        return null;
    const row = data.unitMaster.find((r) => String(r.unitNo ?? "").trim().toUpperCase() === target);
    return row ?? null;
}
export function sumClearedReceipts(data) {
    return (data.paymentTracker ?? [])
        .filter((r) => String(r.approvalStatus ?? "").toLowerCase().includes("clear"))
        .map((r) => r.amountReceived ?? 0)
        .reduce((a, b) => a + b, 0);
}
