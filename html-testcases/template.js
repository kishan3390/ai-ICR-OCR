function byId(id){return document.getElementById(id);}

function fmtINR(n){
  try{
    return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(Number(n||0));
  }catch{
    return String(n ?? "");
  }
}

function setText(id, v){
  const el = byId(id);
  if(!el) return;
  el.textContent = v ?? "";
}

function setInputValue(id, v){
  const el = byId(id);
  if(!el) return;
  el.value = v ?? "";
}

/** KYC / payment images: overlay file input + hint hidden after pick (same pattern as signature). */
function wireDocUpload(inputId, imgId){
  const input = byId(inputId);
  const img = byId(imgId);
  if(!input || !img) return;
  const slot = input.closest(".doc-slot");
  const hint = slot ? slot.querySelector(".doc-hint") : null;
  input.addEventListener("change", () => {
    const f = input.files && input.files[0];
    if(!f){
      img.removeAttribute("src");
      img.style.display="none";
      if(hint) hint.style.visibility = "";
      return;
    }
    const url = URL.createObjectURL(f);
    img.src = url;
    img.style.display="block";
    if(hint) hint.style.visibility = "hidden";
  });
}

function wireSignature(inputId, imgId){
  const input = byId(inputId);
  const img = byId(imgId);
  if(!input || !img) return;
  const slot = input.closest(".sig-slot");
  const line = slot ? slot.querySelector(".sig-line") : null;
  input.addEventListener("change", () => {
    const f = input.files && input.files[0];
    if(!f){
      img.removeAttribute("src");
      img.style.display="none";
      if(line) line.style.visibility = "";
      return;
    }
    const url = URL.createObjectURL(f);
    img.src = url;
    img.style.display="block";
    if(line) line.style.visibility = "hidden";
  });
}

function buildScheduleRows(schedule){
  const tb = byId("scheduleBody");
  if(!tb) return;
  tb.innerHTML = "";
  for(const row of schedule){
    const tr = document.createElement("tr");
    const cells = [
      row.milestone,
      row.due,
      row.pct,
      "₹" + fmtINR(row.principal),
      "₹" + fmtINR(row.gst),
      "₹" + fmtINR(row.total),
    ];
    cells.forEach((c, idx) => {
      const td = document.createElement("td");
      td.textContent = String(c ?? "");
      if(idx >= 3) td.className = "right mono";
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  }
}

function buildPaymentsRows(payments){
  const tb = byId("paymentsBody");
  if(!tb) return;
  tb.innerHTML = "";
  for(const p of payments){
    const tr = document.createElement("tr");
    const cells = [
      p.paymentId,
      p.dueDate,
      p.mode,
      p.reference,
      "₹" + fmtINR(p.amount),
      p.status,
    ];
    cells.forEach((c, idx) => {
      const td = document.createElement("td");
      td.textContent = String(c ?? "");
      if(idx === 4) td.className = "right mono";
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  }
}

function buildPdfPaymentDueRows(rows){
  const tb = byId("pdfPaymentDueBody");
  if(!tb) return;
  tb.innerHTML = "";
  for(const r of (rows || [])){
    const tr = document.createElement("tr");
    const amountCell =
      typeof r.amount === "number" ? ("₹" + fmtINR(r.amount))
      : (r.amount == null ? "" : String(r.amount));
    const cells = [
      r.paymentDue,
      r.dueOn,
      amountCell,
      r.paymentId,
      r.transactionId,
    ];
    cells.forEach((c, idx) => {
      const td = document.createElement("td");
      const v = String(c ?? "");
      td.textContent = v;
      if(idx === 2) td.className = "right";
      if(idx === 2 && typeof r.amount === "number") td.className = "right mono";
      if((idx === 3 || idx === 4) && /[0-9]/.test(v)) td.className = (td.className ? td.className + " " : "") + "mono";
      if(v.trim() === "Payment Due") td.style.color = "#e31837";
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  }
}

function buildPdfKeyValueRows(tbodyId, rows){
  const tb = byId(tbodyId);
  if(!tb) return;
  tb.innerHTML = "";
  for(const r of (rows || [])){
    const tr = document.createElement("tr");
    const td1 = document.createElement("td");
    const td2 = document.createElement("td");
    td1.textContent = String(r.item ?? "");
    td2.textContent = String(r.details ?? "");
    tr.appendChild(td1);
    tr.appendChild(td2);
    tb.appendChild(tr);
  }
}

function buildPdfCostBreakupRows(rows){
  const tb = byId("pdfCostBreakupBody");
  if(!tb) return;
  tb.innerHTML = "";
  for(const r of (rows || [])){
    const tr = document.createElement("tr");
    const cells = [
      r.item,
      r.principal != null && r.principal !== "" ? ("₹" + fmtINR(r.principal)) : "",
      r.gst != null && r.gst !== "" ? ("₹" + fmtINR(r.gst)) : "",
      r.total != null && r.total !== "" ? ("₹" + fmtINR(r.total)) : "",
    ];
    cells.forEach((c, idx) => {
      const td = document.createElement("td");
      td.textContent = String(c ?? "");
      if(idx >= 1) td.className = "right mono";
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  }
}

function buildPdfScheduleRows(rows){
  const tb = byId("pdfScheduleBody");
  if(!tb) return;
  tb.innerHTML = "";
  for(const r of (rows || [])){
    const tr = document.createElement("tr");
    const cells = [
      r.milestone,
      r.pct,
      r.principal != null && r.principal !== "" ? ("₹" + fmtINR(r.principal)) : "",
      r.gst != null && r.gst !== "" ? ("₹" + fmtINR(r.gst)) : "",
      r.total != null && r.total !== "" ? ("₹" + fmtINR(r.total)) : "",
    ];
    cells.forEach((c, idx) => {
      const td = document.createElement("td");
      td.textContent = String(c ?? "");
      if(idx >= 2) td.className = "right mono";
      tr.appendChild(td);
    });
    tb.appendChild(tr);
  }
}

function applyCaseData(data){
  // Header/meta
  setText("caseName", data.caseName);
  setText("packId", data.packId);
  setText("projectName", data.projectName);
  setText("generatedOn", data.generatedOn);

  // Applicant inputs (user fills)
  setInputValue("applicantName", data.prefill?.applicantName ?? "");
  setInputValue("applicantDob", data.prefill?.applicantDob ?? "");
  setInputValue("applicantPhoneOverseas", data.prefill?.applicantPhoneOverseas ?? "");
  setInputValue("applicantAddressOverseas", data.prefill?.applicantAddressOverseas ?? "");
  setInputValue("applicantAddress", data.prefill?.applicantAddress ?? "");
  setInputValue("applicantMobile", data.prefill?.applicantMobile ?? "");
  setInputValue("applicantEmail", data.prefill?.applicantEmail ?? "");

  // PDF-layout form fields (editable + prefillable; fallback to existing prefill)
  const bf = data.bookingForm ?? {};
  const a1 = bf.applicant1 ?? {};
  const a2 = bf.applicant2 ?? {};
  const comm = bf.communicationAddress ?? {};

  setInputValue("pdfA1Title", a1.title ?? "");
  setInputValue("pdfA1FullName", a1.fullName ?? data.prefill?.applicantName ?? "");
  setInputValue("pdfA1Dob", a1.dob ?? data.prefill?.applicantDob ?? "");
  setInputValue("pdfA1Pan", a1.pan ?? data.prefill?.panForm ?? "");
  setInputValue("pdfA1Aadhaar", a1.aadhaar ?? data.prefill?.aadhaarForm ?? "");

  setInputValue("pdfA2Title", a2.title ?? "");
  setInputValue("pdfA2FullName", a2.fullName ?? "");
  setInputValue("pdfA2Dob", a2.dob ?? "");
  setInputValue("pdfA2Pan", a2.pan ?? "");
  setInputValue("pdfA2Aadhaar", a2.aadhaar ?? "");

  const commLine1 = comm.line1 ?? "";
  const commLine2 = comm.line2 ?? "";
  const commCity = comm.city ?? "";
  const commState = comm.state ?? "";
  const commCountry = comm.country ?? "";
  const commPin = comm.pinCode ?? "";
  const commPhone1 = comm.phone1 ?? data.prefill?.applicantMobile ?? "";
  const commPhone2 = comm.phone2 ?? "";
  const commEmail = comm.email ?? data.prefill?.applicantEmail ?? "";

  setInputValue("pdfCommLine1", commLine1);
  setInputValue("pdfCommLine2", commLine2);
  setInputValue("pdfCommCity", commCity);
  setInputValue("pdfCommState", commState);
  setInputValue("pdfCommCountry", commCountry);
  setInputValue("pdfCommPin", commPin);
  setInputValue("pdfCommPhone1", commPhone1);
  setInputValue("pdfCommPhone2", commPhone2);
  setInputValue("pdfCommEmail", commEmail);
  const sameCb = byId("pdfCommSameAsAadhaar");
  if(sameCb) sameCb.checked = Boolean(comm.sameAsAadhaar);

  setText("pdfPrimarySignNote", bf.signatures?.primary ?? "—");
  setText("pdfJointSignNote", bf.signatures?.joint ?? "—");
  setText("pdfSalesSignNote", bf.signatures?.salesRep ?? "—");
  buildPdfPaymentDueRows(bf.paymentDueRows ?? []);

  // Unit + source in PDF layout (can come from bookingForm or fallback to existing sections)
  const pdfU = bf.unitDetails ?? data.unitDetails ?? {};
  setInputValue("pdfUnitTypology", pdfU.typology ?? "");
  setInputValue("pdfUnitReraCarpetArea", pdfU.reraCarpetArea ?? "");
  setInputValue("pdfUnitEbvtArea", pdfU.ebvtArea ?? "");
  setInputValue("pdfUnitBuilding", pdfU.building ?? "");
  setInputValue("pdfUnitFloor", pdfU.floor ?? "");
  setInputValue("pdfUnitNumber", pdfU.unitNumber ?? "");
  setInputValue("pdfUnitCarParking", pdfU.carParking ?? "");
  setInputValue("pdfUnitSourceOfFunding", pdfU.sourceOfFunding ?? "");
  setInputValue("pdfUnitPossessionDate", pdfU.possessionDate ?? "");

  const pdfS = bf.sourceDetails ?? data.sourceDetails ?? {};
  setInputValue("pdfSourceName", pdfS.sourceName ?? "");
  setInputValue("pdfSourceMobile", pdfS.sourceContact ?? "");
  setInputValue("pdfSourceReraId", pdfS.sourceReraId ?? "");

  // Booking meta (helps extraction + checklist validations)
  setInputValue("pdfPaymentPlanType", bf.paymentPlanType ?? data.booking?.paymentPlanType ?? "");
  setInputValue("pdfPaymentMode", bf.paymentMode ?? data.booking?.paymentMode ?? "");
  setInputValue("pdfTaxCode", bf.taxCode ?? data.booking?.taxCode ?? "");

  // Value sheet + cost breakup + payment schedule (PDF layout)
  buildPdfKeyValueRows("pdfValueSheetBody", bf.valueSheetRows ?? []);
  buildPdfCostBreakupRows(bf.costBreakupRows ?? []);
  buildPdfScheduleRows(bf.paymentScheduleRows ?? []);

  const sd = data.sourceDetails ?? {};
  setInputValue("sourceName", sd.sourceName ?? "");
  setInputValue("sourceContact", sd.sourceContact ?? "");
  setInputValue("sourceReraId", sd.sourceReraId ?? "");

  const ud = data.unitDetails ?? {};
  const bk0 = data.booking ?? {};
  setInputValue("unitTypology", ud.typology ?? "");
  setInputValue("unitReraCarpetArea", ud.reraCarpetArea ?? "");
  setInputValue("unitEbvtArea", ud.ebvtArea ?? "");
  setInputValue("unitBuilding", ud.building ?? bk0.tower ?? "");
  setInputValue("unitFloor", ud.floor ?? "");
  setInputValue("unitNumberInput", ud.unitNumber ?? bk0.unit ?? "");
  setInputValue("unitCarParking", ud.carParking ?? "");
  setInputValue("unitSourceOfFunding", ud.sourceOfFunding ?? "");
  setInputValue("unitPossessionDate", ud.possessionDate ?? "");

  // Booking details (prefilled)
  setText("unit", data.booking.unit);
  setText("tower", data.booking.tower);
  setText("agreementValue", "₹" + fmtINR(data.booking.agreementValue));
  setText("bookingReceived", "₹" + fmtINR(data.booking.bookingAmountReceived));
  setText("taxCode", data.booking.taxCode);
  setText("paymentMode", data.booking.paymentMode);
  setText("paymentPlanType", data.booking.paymentPlanType);
  setText("instrumentNumber", data.booking.instrumentNumber);
  setText("instrumentDate", data.booking.instrumentDate);
  setText("bankName", data.booking.bankName);

  // Taxes (compute consistent GST vs principal)
  const principal = Number(data.booking.agreementValue || 0);
  const taxCode = String(data.booking.taxCode || "").toUpperCase();
  const rate =
    taxCode.includes("GST18") ? 0.18 :
    taxCode.includes("GST5")  ? 0.05 :
    taxCode.includes("GST1")  ? 0.01 :
    0.01;
  const gstAmount = Math.round(principal * rate);
  const allInclusive = principal + gstAmount;
  setText("taxPrincipal", "₹" + fmtINR(principal));
  setText("taxGstRate", `${Math.round(rate * 100)}%`);
  setText("taxGstAmount", "₹" + fmtINR(gstAmount));
  setText("taxAllInclusive", "₹" + fmtINR(allInclusive));

  // PAN / Aadhaar / passport — user fills (optional prefill only via prefill.* for automation)
  setInputValue("panForm", data.prefill?.panForm ?? "");
  setInputValue("aadhaarForm", data.prefill?.aadhaarForm ?? "");
  setInputValue("passportNo", data.prefill?.passportNo ?? "");

  // Tags
  setText("tagNri", data.flags.isNri ? "NRI" : "Resident");
  setText("tagConsent", data.flags.hasConsent ? "Consent letter attached" : "No consent letter");
  setText("tagIndemnity", data.flags.hasIndemnity ? "Indemnity letter attached" : "No indemnity letter");

  buildPaymentsRows(data.payments);
  buildScheduleRows(data.schedule);

  // Payment proof maker deep-link (prefill from case data)
  const ppLink = byId("paymentProofMakerLink");
  if (ppLink && typeof ppLink.getAttribute === "function") {
    const b = data.booking ?? {};
    const q = new URLSearchParams();
    if (data.projectName) q.set("project", String(data.projectName));
    if (b.unit) q.set("unit", String(b.unit));
    if (b.instrumentDate) q.set("date", String(b.instrumentDate));
    else if (data.generatedOn) q.set("date", String(data.generatedOn));
    if (b.paymentMode) q.set("mode", String(b.paymentMode));
    if (b.bankName) q.set("bank", String(b.bankName));
    if (b.instrumentNumber) q.set("ref", String(b.instrumentNumber));
    if (b.instrumentDate) q.set("instrDate", String(b.instrumentDate));
    if (b.bookingAmountReceived != null) q.set("amt", String(b.bookingAmountReceived));
    const name = data.prefill?.applicantName ?? "";
    if (name) q.set("name", String(name));
    const base = "./payment-proof-maker.html";
    ppLink.setAttribute("href", q.toString() ? `${base}?${q.toString()}` : base);
  }

  // Checklist maker deep-links (Third-party consent / TDS / RERA)
  const unit = String((data.booking ?? {}).unit ?? (data.bookingForm?.unitDetails?.unitNumber ?? "")).trim();
  const project = String(data.projectName ?? "").trim();
  const applicantName = String(data.prefill?.applicantName ?? data.bookingForm?.applicant1?.fullName ?? "").trim();
  const applicantPan = String(data.prefill?.panForm ?? data.bookingForm?.applicant1?.pan ?? "").trim();
  const possession = String(data.bookingForm?.unitDetails?.possessionDate ?? data.unitDetails?.possessionDate ?? "").trim();
  const payerDefault = applicantName || "—";

  const tpLink = byId("thirdPartyConsentMakerLink");
  if (tpLink && typeof tpLink.getAttribute === "function") {
    const q = new URLSearchParams();
    if (project) q.set("project", project);
    if (unit) q.set("unit", unit);
    if (applicantName) q.set("applicant", applicantName);
    if (applicantPan) q.set("pan", applicantPan);
    q.set("payer", payerDefault);
    const b = data.booking ?? {};
    if (b.instrumentNumber) q.set("ref", String(b.instrumentNumber));
    if (b.instrumentDate) q.set("date", String(b.instrumentDate));
    if (b.bookingAmountReceived != null) q.set("amt", String(b.bookingAmountReceived));
    const base = "./third-party-consent-maker.html";
    tpLink.setAttribute("href", q.toString() ? `${base}?${q.toString()}` : base);
  }

  const tdsLink = byId("tdsMakerLink");
  if (tdsLink && typeof tdsLink.getAttribute === "function") {
    const q = new URLSearchParams();
    if (project) q.set("project", project);
    if (unit) q.set("unit", unit);
    if (applicantName) q.set("buyer", applicantName);
    if (applicantPan) q.set("buyerPan", applicantPan);
    if (possession) q.set("possession", possession);
    const base = "./tds-form16b-maker.html";
    tdsLink.setAttribute("href", q.toString() ? `${base}?${q.toString()}` : base);
  }

  const reraLink = byId("reraCertMakerLink");
  if (reraLink && typeof reraLink.getAttribute === "function") {
    const q = new URLSearchParams();
    if (project) q.set("project", project);
    if (unit) q.set("unit", unit);
    if (possession) q.set("possession", possession);
    const base = "./rera-certificate-maker.html";
    reraLink.setAttribute("href", q.toString() ? `${base}?${q.toString()}` : base);
  }

  // Attachment slots
  wireDocUpload("uploadPan", "imgPan");
  wireDocUpload("uploadAadhaar", "imgAadhaar");
  wireDocUpload("uploadAadhaarBack", "imgAadhaarBack");
  wireDocUpload("uploadPassport", "imgPassport");
  wireDocUpload("uploadConsent", "imgConsent");
  wireDocUpload("uploadIndemnity", "imgIndemnity");
  wireDocUpload("uploadPaymentProof", "imgPaymentProof");
  wireDocUpload("uploadThirdPartyConsent", "imgThirdPartyConsent");
  wireDocUpload("uploadTdsForm16B", "imgTdsForm16B");
  wireDocUpload("uploadReraCertificate", "imgReraCertificate");
  wireSignature("uploadApplicantSign", "imgApplicantSign");

  // Show/hide passport slot based on case
  const passportBox = byId("passportBox");
  if(passportBox) passportBox.style.display = data.flags.isNri ? "block" : "none";
  ["nriPhoneOverseasRow","nriAddrOverseasRow","nriPhoneOverseasPrintRow","nriAddrOverseasPrintRow"].forEach((rid)=>{
    const row = byId(rid);
    if(row) row.style.display = data.flags.isNri ? "block" : "none";
  });

  // Default previews hidden
  ["imgPan","imgAadhaar","imgAadhaarBack","imgPassport","imgConsent","imgIndemnity","imgPaymentProof","imgThirdPartyConsent","imgTdsForm16B","imgReraCertificate","imgApplicantSign"].forEach((id)=>{
    const img = byId(id);
    if(img) img.style.display = "none";
  });
}

function bootstrap(){
  const raw = window.__CASE_DATA__;
  if(!raw) throw new Error("Missing __CASE_DATA__");
  applyCaseData(raw);

  // Live mirror of inputs into printed fields
  const nameIn = byId("applicantName");
  const dobIn = byId("applicantDob");
  const addrIn = byId("applicantAddress");
  const mobIn = byId("applicantMobile");
  const phoneOsIn = byId("applicantPhoneOverseas");
  const addrOsIn = byId("applicantAddressOverseas");
  const emIn = byId("applicantEmail");
  const nameOut = byId("applicantNamePrint");
  const dobOut = byId("applicantDobPrint");
  const addrOut = byId("applicantAddressPrint");
  const mobOut = byId("applicantMobilePrint");
  const phoneOsOut = byId("applicantPhoneOverseasPrint");
  const addrOsOut = byId("applicantAddressOverseasPrint");
  const emOut = byId("applicantEmailPrint");

  function sync(){
    if(nameOut) nameOut.textContent = nameIn?.value?.trim() || "—";
    if(dobOut) dobOut.textContent = dobIn?.value?.trim() || "—";
    if(addrOut) addrOut.textContent = addrIn?.value?.trim() || "—";
    if(mobOut) mobOut.textContent = mobIn?.value?.trim() || "—";
    if(phoneOsOut) phoneOsOut.textContent = phoneOsIn?.value?.trim() || "—";
    if(addrOsOut) addrOsOut.textContent = addrOsIn?.value?.trim() || "—";
    if(emOut) emOut.textContent = emIn?.value?.trim() || "—";
  }
  nameIn?.addEventListener("input", sync);
  dobIn?.addEventListener("input", sync);
  addrIn?.addEventListener("input", sync);
  mobIn?.addEventListener("input", sync);
  phoneOsIn?.addEventListener("input", sync);
  addrOsIn?.addEventListener("input", sync);
  emIn?.addEventListener("input", sync);
  sync();
}

window.addEventListener("DOMContentLoaded", bootstrap);

