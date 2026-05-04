import { randomBytes } from "node:crypto";
import { Booking, Project, Applicant, DocumentModel, Job } from "../models/index.js";
import { uploadBuffer, hasCloudinary } from "../services/cloudinary.js";
import { queueProcessDocumentJob } from "../services/processor.js";
import { extractTextFromPdfBuffer } from "../services/pdfText.js";
import { inferDocType } from "../utils/inferDocType.js";
const PDF_BASE64_MAX_BYTES = 10 * 1024 * 1024; // 10 MB raw — skip base64 if larger
async function tryExtractPdfMeta(buffer, mimetype, filename) {
    const isPdf = mimetype.toLowerCase().includes("pdf") ||
        filename.toLowerCase().endsWith(".pdf");
    if (!isPdf)
        return null;
    try {
        const result = await extractTextFromPdfBuffer(buffer);
        const base64 = buffer.length <= PDF_BASE64_MAX_BYTES ? buffer.toString("base64") : "";
        return { text: result.text, numPages: result.numPages, base64 };
    }
    catch {
        return null;
    }
}
async function ensureUniqueReference(base) {
    let ref = base;
    let n = 0;
    while (await Booking.findOne({ reference: ref }).lean()) {
        n += 1;
        ref = `${base}-${n}`;
    }
    return ref;
}
export async function intakeRoutes(app) {
    app.post("/intake/batch", { preHandler: [app.authenticate] }, async (request, reply) => {
        if (!hasCloudinary()) {
            return reply.status(400).send({ error: "Cloudinary not configured" });
        }
        const files = [];
        let projectIdField = "";
        for await (const part of request.parts()) {
            if (part.type === "file") {
                if (files.length >= 100) {
                    return reply.status(400).send({ error: "Maximum 100 files per batch" });
                }
                const buffer = await part.toBuffer();
                files.push({ buffer, filename: part.filename, mimetype: part.mimetype });
            }
            else if (part.fieldname === "projectId") {
                projectIdField = String(part.value ?? "").trim();
            }
        }
        if (!files.length) {
            return reply.status(400).send({ error: "No files uploaded" });
        }
        let project = projectIdField
            ? await Project.findById(projectIdField).lean()
            : null;
        if (!project) {
            project = await Project.findOne().sort({ createdAt: 1 }).lean();
        }
        if (!project) {
            return reply.status(400).send({
                error: "No project in database — run seed or create a project first",
            });
        }
        const projectOid = project._id;
        const results = [];
        let idx = 0;
        for (const file of files) {
            idx += 1;
            const baseRef = `AUTO-${Date.now()}-${idx}-${randomBytes(3).toString("hex")}`;
            const reference = await ensureUniqueReference(baseRef);
            const booking = await Booking.create({
                reference,
                projectId: projectOid,
                unit: "TBD",
                agreementValue: 0,
                bookingAmountReceived: 0,
                paymentMode: "",
                taxCode: "",
                towerName: "",
                isNri: false,
                validationOutcome: "pending",
                syncDemoSfdc: { status: "pending" },
                crmNotes: "Created via quick document intake",
            });
            await Applicant.create({
                bookingId: booking._id,
                fullName: "Pending extraction",
                pan: "",
                phone: "",
                sequence: 1,
            });
            const bookingIdStr = String(booking._id);
            const folder = `booking-hub/${bookingIdStr}`;
            const publicIdHint = `${Date.now()}_${idx}_${file.filename.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
            const { public_id, secure_url } = await uploadBuffer(file.buffer, folder, publicIdHint);
            // Extract PDF text + base64 NOW (buffer in memory) — avoids re-downloading from Cloudinary later
            const pdfMeta = await tryExtractPdfMeta(file.buffer, file.mimetype, file.filename);
            const doc = await DocumentModel.create({
                bookingId: bookingIdStr,
                type: inferDocType(file.filename),
                originalName: file.filename,
                cloudinaryPublicId: public_id,
                secureUrl: secure_url,
                mimeType: file.mimetype,
                processingStatus: "uploaded",
                pdfCachedText: pdfMeta?.text ?? "",
                pdfNumPages: pdfMeta?.numPages ?? 0,
                pdfBase64: pdfMeta?.base64 ?? "",
            });
            const job = await Job.create({
                documentId: doc._id,
                bookingId: bookingIdStr,
                state: "queued",
            });
            queueProcessDocumentJob(String(job._id));
            results.push({
                bookingId: bookingIdStr,
                reference,
                documentId: String(doc._id),
                originalName: file.filename,
            });
        }
        return {
            count: results.length,
            projectId: String(projectOid),
            projectName: project.name,
            results,
        };
    });
}
