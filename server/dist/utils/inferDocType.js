export function inferDocType(filename) {
    const f = filename.toLowerCase();
    if (f.includes("pan"))
        return "PAN Card";
    if (f.includes("aadhaar") || f.includes("aadhar"))
        return "Aadhaar";
    if (f.includes("consent"))
        return "Consent Letter";
    if (f.includes("booking"))
        return "Booking Form";
    if (f.includes("agreement"))
        return "Agreement for Sale";
    if (f.includes("payment") || f.includes("bank"))
        return "Payment Proof";
    if (f.includes("passport"))
        return "Passport";
    if (f.includes("indemnity"))
        return "Indemnity Letter";
    // Most uploads are a single multi-page booking pack PDF (form + attachments).
    // If filename doesn't contain keywords, default PDFs to "Booking Pack" instead of "Other Document".
    if (f.endsWith(".pdf"))
        return "Booking Pack";
    return "Other Document";
}
