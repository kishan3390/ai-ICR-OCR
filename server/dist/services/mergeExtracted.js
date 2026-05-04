import { Booking, Applicant, DocumentModel } from "../models/index.js";
import { CanonicalSchema, parseMoneyLoose } from "./extractionCanonical.js";
const PAN_RE10 = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
function flattenDocuments(documents) {
    const out = {};
    for (const d of documents) {
        const ef = d.extractedFields ?? {};
        for (const [k, v] of Object.entries(ef)) {
            const val = v?.value;
            if (val != null && String(val).trim()) {
                out[k] = String(val).trim();
            }
        }
    }
    return out;
}
function pickField(flat, ...needles) {
    const scored = [];
    for (const [k, v] of Object.entries(flat)) {
        const kl = k.toLowerCase();
        for (const n of needles) {
            if (kl.includes(n.toLowerCase())) {
                scored.push({ k, v, score: n.length });
                break;
            }
        }
    }
    scored.sort((a, b) => b.score - a.score);
    return scored[0]?.v;
}
function parseDateLooseToUtc(s) {
    if (!s)
        return undefined;
    const t = String(s).trim();
    if (!t)
        return undefined;
    // YYYY-MM-DD
    const iso = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (iso) {
        const y = Number(iso[1]);
        const m = Number(iso[2]);
        const d = Number(iso[3]);
        if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            return new Date(Date.UTC(y, m - 1, d));
        }
    }
    // DD/MM/YYYY or DD-MM-YYYY
    const dmy = t.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{4})$/);
    if (dmy) {
        const d = Number(dmy[1]);
        const m = Number(dmy[2]);
        const y = Number(dmy[3]);
        if (y >= 1900 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31) {
            return new Date(Date.UTC(y, m - 1, d));
        }
    }
    // e.g. 28th Feb 2027, 28 February 2027
    const months = {
        jan: 0,
        january: 0,
        feb: 1,
        february: 1,
        mar: 2,
        march: 2,
        apr: 3,
        april: 3,
        may: 4,
        jun: 5,
        june: 5,
        jul: 6,
        july: 6,
        aug: 7,
        august: 7,
        sep: 8,
        sept: 8,
        september: 8,
        oct: 9,
        october: 9,
        nov: 10,
        november: 10,
        dec: 11,
        december: 11,
    };
    const ord = t.match(/^(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]+)\s+(\d{4})$/i);
    if (ord) {
        const day = Number(ord[1]);
        const monRaw = ord[2].toLowerCase();
        const y = Number(ord[3]);
        const mon = months[monRaw] ?? months[monRaw.slice(0, 3)];
        if (mon != null && y >= 1900 && y <= 2100 && day >= 1 && day <= 31) {
            return new Date(Date.UTC(y, mon, day));
        }
    }
    return undefined;
}
function applyCanonical(booking, applicant, c) {
    const b = c.booking;
    if (b) {
        if (b.unit?.trim() && !/^tbd$/i.test(b.unit.trim()))
            booking.unit = b.unit.trim().slice(0, 120);
        const av = parseMoneyLoose(b.agreementValue);
        if (av !== undefined)
            booking.agreementValue = av;
        const bar = parseMoneyLoose(b.bookingAmountReceived);
        if (bar !== undefined)
            booking.bookingAmountReceived = bar;
        if (b.paymentMode?.trim())
            booking.paymentMode = b.paymentMode.trim().slice(0, 80);
        if (b.taxCode?.trim())
            booking.taxCode = b.taxCode.trim().slice(0, 40);
        if (b.towerName?.trim())
            booking.towerName = b.towerName.trim().slice(0, 80);
        if (typeof b.isNri === "boolean")
            booking.isNri = b.isNri;
        const poss = parseDateLooseToUtc(b.possessionDate) ?? parseDateLooseToUtc(b.unitPossessionDateText);
        if (poss)
            booking.possessionDate = poss;
        // New Phase 3 fields
        const bk = booking;
        if (b.bankName?.trim())
            bk["bankName"] = b.bankName.trim().slice(0, 120);
        if (b.instrumentDate?.trim())
            bk["instrumentDate"] = b.instrumentDate.trim().slice(0, 40);
        if (b.instrumentNumber?.trim())
            bk["instrumentNumber"] = b.instrumentNumber.trim().slice(0, 120);
        if (b.parkingDetails?.trim())
            bk["parkingDetails"] = b.parkingDetails.trim().slice(0, 200);
        if (b.bookingSource?.trim())
            bk["bookingSource"] = b.bookingSource.trim().slice(0, 120);
        if (b.sourceName?.trim())
            bk["sourceName"] = b.sourceName.trim().slice(0, 240);
        if (b.sourceContact?.trim())
            bk["sourceContact"] = b.sourceContact.trim().slice(0, 40);
        if (b.sourceReraId?.trim())
            bk["sourceReraId"] = b.sourceReraId.trim().slice(0, 80);
        if (b.typology?.trim())
            bk["typology"] = b.typology.trim().slice(0, 80);
        if (b.reraCarpetArea?.trim())
            bk["reraCarpetArea"] = b.reraCarpetArea.trim().slice(0, 120);
        if (b.ebvtArea?.trim())
            bk["ebvtArea"] = b.ebvtArea.trim().slice(0, 120);
        if (b.unitFloor?.trim())
            bk["unitFloor"] = b.unitFloor.trim().slice(0, 40);
        if (b.carParking?.trim())
            bk["carParking"] = b.carParking.trim().slice(0, 120);
        if (b.unitFundingSource?.trim())
            bk["unitFundingSource"] = b.unitFundingSource.trim().slice(0, 80);
        if (b.unitPossessionDateText?.trim()) {
            bk["unitPossessionDateText"] = b.unitPossessionDateText.trim().slice(0, 80);
        }
        if (b.paymentPlanType?.trim())
            booking.paymentPlanType = b.paymentPlanType.trim().slice(0, 80);
        if (b.digitallySignedDate?.trim())
            bk["digitallySignedDate"] = b.digitallySignedDate.trim().slice(0, 40);
    }
    // Fallback: if booking.agreementValue missing, use canonical financials all-inclusive total
    // (many booking packs label the ₹22,00,000 as "All Inclusive Price" not "Agreement Value").
    if (!booking.agreementValue) {
        const fin = c.financials;
        const total = parseMoneyLoose(fin?.allInclusiveTotal);
        if (total !== undefined && total > 0)
            booking.agreementValue = total;
    }
    const a = c.applicant;
    if (a) {
        if (a.fullName?.trim() && !/^pending/i.test(a.fullName))
            applicant.fullName = a.fullName.trim().slice(0, 200);
        if (a.pan?.trim()) {
            const pan = a.pan.toUpperCase().replace(/\s/g, "").replace(/[^A-Z0-9]/g, "").slice(0, 10);
            if (pan.length === 10 && PAN_RE10.test(pan))
                applicant.pan = pan;
        }
        if (a.phone?.trim()) {
            const digits = a.phone.replace(/\D/g, "").slice(-10);
            if (digits.length >= 10)
                applicant.phone = digits.slice(-10);
        }
        if (a.aadhaarLast4?.trim()) {
            const last4 = a.aadhaarLast4.replace(/\D/g, "").slice(-4);
            if (last4.length === 4)
                applicant.aadhaarLast4 = last4;
        }
        // New Phase 3 fields
        const ap = applicant;
        if (a.email?.trim())
            ap["email"] = a.email.trim().slice(0, 200);
        if (a.dob?.trim())
            ap["dob"] = a.dob.trim().slice(0, 40);
        if (a.address?.trim())
            ap["address"] = a.address.trim().slice(0, 500);
        if (a.aadhaarAddressOnBack?.trim()) {
            ap["aadhaarBackAddress"] = a.aadhaarAddressOnBack.trim().slice(0, 800);
        }
    }
}
/**
 * After OCR/LLM extraction, copy values into Booking + primary Applicant.
 * Prefer AI `canonical` block when present; then fill gaps from flat extracted fields.
 */
export async function mergeExtractedFieldsIntoBooking(bookingId) {
    const docs = await DocumentModel.find({ bookingId, processingStatus: "completed" })
        .sort({ updatedAt: -1 })
        .lean();
    if (!docs.length)
        return;
    const booking = await Booking.findById(bookingId);
    if (!booking)
        return;
    const applicant = await Applicant.findOne({ bookingId }).sort({ sequence: 1 });
    if (!applicant)
        return;
    let parsedCanonical = null;
    const withCanon = docs.find((d) => d.aiCanonical != null);
    if (withCanon?.aiCanonical) {
        const parsed = CanonicalSchema.safeParse(withCanon.aiCanonical);
        if (parsed.success) {
            parsedCanonical = parsed.data;
            applyCanonical(booking, applicant, parsed.data);
        }
    }
    const flat = flattenDocuments(docs);
    const last4Digits = (s) => {
        const d = String(s ?? "").replace(/\D/g, "");
        return d.length >= 4 ? d.slice(-4) : "";
    };
    const unit = pickField(flat, "unit no", "unit number", "flat no", "apartment", "unit");
    if ((!booking.unit || /^tbd$/i.test(booking.unit)) && unit && !/^tbd|pending|auto$/i.test(unit)) {
        booking.unit = unit.slice(0, 120);
    }
    // Possession date fallback (many packs have it only on booking form, and AI canonical may miss it).
    if (!booking.possessionDate) {
        const possRaw = pickField(flat, "possession date", "handover date", "handover", "possession");
        const poss = parseDateLooseToUtc(possRaw);
        if (poss) {
            booking.possessionDate = poss;
            const bk = booking;
            if (possRaw?.trim())
                bk["unitPossessionDateText"] = possRaw.trim().slice(0, 80);
        }
    }
    if (!booking.agreementValue) {
        const av = pickField(flat, "agreement value", "sale consideration", "basic cost", "carpet value", "all inclusive price", "net all inclusive value", "all inclusive value", "grand total");
        if (av) {
            const n = parseMoneyLoose(av);
            if (n !== undefined)
                booking.agreementValue = n;
        }
    }
    if (!booking.bookingAmountReceived) {
        const ba = pickField(flat, "booking amount", "amount received", "amount paid", "token amount");
        if (ba) {
            const n = parseMoneyLoose(ba);
            if (n !== undefined)
                booking.bookingAmountReceived = n;
        }
    }
    if (!booking.paymentMode?.trim()) {
        const pm = pickField(flat, "payment mode", "mode of payment", "payment type");
        if (pm)
            booking.paymentMode = pm.slice(0, 80);
    }
    // Payment instrument fields (Phase 3) — keep on booking record so validators can compare
    const bkAny = booking;
    if (!String(bkAny["bankName"] ?? "").trim()) {
        const bn = pickField(flat, "bank name", "bank");
        if (bn)
            bkAny["bankName"] = bn.trim().slice(0, 120);
    }
    if (!String(bkAny["instrumentNumber"] ?? "").trim()) {
        const ref = pickField(flat, "utr", "txn", "transaction", "reference", "instrument number", "instrument", "cheque", "check");
        if (ref)
            bkAny["instrumentNumber"] = ref.trim().slice(0, 120);
    }
    if (!String(bkAny["instrumentDate"] ?? "").trim()) {
        const dt = pickField(flat, "instrument date", "transaction date", "txn date", "payment date", "cheque date", "date");
        if (dt)
            bkAny["instrumentDate"] = dt.trim().slice(0, 40);
    }
    if (!booking.taxCode?.trim()) {
        const tax = pickField(flat, "tax code", "gst", "gstin");
        if (tax)
            booking.taxCode = tax.slice(0, 40);
    }
    if (!booking.towerName?.trim()) {
        const tower = pickField(flat, "tower", "wing", "building name");
        if (tower)
            booking.towerName = tower.slice(0, 80);
    }
    const nriHint = pickField(flat, "nri", "non-resident", "non resident");
    if (nriHint && /yes|y|true|^nri$/i.test(nriHint))
        booking.isNri = true;
    const bkFlat = booking;
    if (!String(bkFlat["sourceName"] ?? "").trim()) {
        const sn = pickField(flat, "source name", "source detail");
        if (sn)
            bkFlat["sourceName"] = sn.slice(0, 240);
    }
    if (!String(bkFlat["sourceContact"] ?? "").trim()) {
        const sc = pickField(flat, "source mobile", "source contact", "mobile number–");
        if (sc)
            bkFlat["sourceContact"] = sc.replace(/\s/g, "").slice(0, 40);
    }
    if (!String(bkFlat["sourceReraId"] ?? "").trim()) {
        const rid = pickField(flat, "rera id", "rera");
        if (rid)
            bkFlat["sourceReraId"] = rid.slice(0, 80);
    }
    if (!String(bkFlat["typology"] ?? "").trim()) {
        const t = pickField(flat, "typology", "bhk typology");
        if (t)
            bkFlat["typology"] = t.slice(0, 80);
    }
    if (!String(bkFlat["reraCarpetArea"] ?? "").trim()) {
        const t = pickField(flat, "rera carpet", "carpet area");
        if (t)
            bkFlat["reraCarpetArea"] = t.slice(0, 120);
    }
    if (!String(bkFlat["ebvtArea"] ?? "").trim()) {
        const t = pickField(flat, "ebvt");
        if (t)
            bkFlat["ebvtArea"] = t.slice(0, 120);
    }
    if (!String(bkFlat["unitFloor"] ?? "").trim()) {
        const t = pickField(flat, "floor", "unit floor");
        if (t)
            bkFlat["unitFloor"] = t.slice(0, 40);
    }
    if (!String(bkFlat["unitFundingSource"] ?? "").trim()) {
        const t = pickField(flat, "source of funding", "funding");
        if (t)
            bkFlat["unitFundingSource"] = t.slice(0, 80);
    }
    await booking.save();
    const namePending = !applicant.fullName?.trim() || /^pending extraction$/i.test(applicant.fullName.trim());
    if (namePending) {
        const name = pickField(flat, "applicant name", "customer name", "name of applicant", "primary applicant", "buyer name", "full name");
        if (name && name.length > 1 && !/^pending/i.test(name)) {
            applicant.fullName = name.slice(0, 200);
        }
    }
    if (!applicant.pan?.trim()) {
        const panRaw = pickField(flat, "pan number", "pan no", "p.a.n", "pan");
        if (panRaw) {
            const pan = panRaw.toUpperCase().replace(/\s/g, "").replace(/[^A-Z0-9]/g, "").slice(0, 10);
            if (pan.length === 10 && PAN_RE10.test(pan))
                applicant.pan = pan;
        }
    }
    if (!applicant.phone?.trim()) {
        const phone = pickField(flat, "mobile number", "mobile no", "phone", "contact number", "tel");
        if (phone) {
            const digits = phone.replace(/\D/g, "").slice(-10);
            if (digits.length === 10)
                applicant.phone = digits;
        }
    }
    if (!applicant.aadhaarLast4?.trim()) {
        const aadhaar = pickField(flat, "aadhaar", "aadhar", "uid");
        if (aadhaar) {
            const last4 = aadhaar.replace(/\D/g, "").slice(-4);
            if (last4.length === 4)
                applicant.aadhaarLast4 = last4;
        }
    }
    await applicant.save();
    // Co-applicants (2nd applicant, 3rd, ...) — create/update Applicant records if extracted.
    // Only add when a fullName is present; otherwise keep existing behavior (single applicant).
    const coApps = parsedCanonical?.applicant?.coApplicants ?? [];
    if (coApps.length) {
        for (let i = 0; i < coApps.length; i++) {
            const co = coApps[i];
            const seq = i + 2;
            const fullName = (co.fullName ?? "").trim();
            if (!fullName)
                continue;
            const existing = await Applicant.findOne({ bookingId, sequence: seq });
            const target = existing ?? new Applicant({ bookingId, sequence: seq, fullName });
            // Only overwrite when extracted value exists (avoid wiping manual edits).
            if (fullName)
                target.fullName = fullName.slice(0, 200);
            if (co.pan?.trim()) {
                const pan = co.pan.toUpperCase().replace(/\s/g, "").replace(/[^A-Z0-9]/g, "").slice(0, 10);
                if (pan.length === 10 && PAN_RE10.test(pan))
                    target.pan = pan;
            }
            if (co.phone?.trim()) {
                const digits = co.phone.replace(/\D/g, "").slice(-10);
                if (digits.length === 10)
                    target.phone = digits;
            }
            if (co.aadhaarLast4?.trim()) {
                const last4 = last4Digits(co.aadhaarLast4);
                if (last4)
                    target["aadhaarLast4"] = last4;
            }
            // Fallback: derive Aadhaar last4 for co-applicant from extracted flat fields (common key: "Co-Applicant Aadhaar")
            if (!target.aadhaarLast4?.trim()) {
                const raw = pickField(flat, "co-applicant aadhaar", "co applicant aadhaar", "coapplicant aadhaar", "2nd applicant aadhaar", "second applicant aadhaar") ?? "";
                const last4 = last4Digits(raw);
                if (last4)
                    target["aadhaarLast4"] = last4;
            }
            const any = target;
            if (co.email?.trim())
                any["email"] = String(co.email).trim().slice(0, 200);
            if (co.dob?.trim())
                any["dob"] = String(co.dob).trim().slice(0, 40);
            if (co.address?.trim())
                any["address"] = String(co.address).trim().slice(0, 500);
            if (co.shareRatio?.trim())
                any["shareRatio"] = String(co.shareRatio).trim().slice(0, 40);
            await target.save();
        }
    }
}
