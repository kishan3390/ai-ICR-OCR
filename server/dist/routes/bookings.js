import { z } from "zod";
import mongoose from "mongoose";
import { Booking, Project, Applicant, DocumentModel, Job, ValidationRun, ExceptionCase, } from "../models/index.js";
import { uploadBuffer, hasCloudinary, cloudinaryDeleteByPrefix, cloudinarySignedUrlForStoredUpload, cloudinaryFetchBuffer, cloudinaryFetchBufferByPublicId, } from "../services/cloudinary.js";
import { queueProcessDocumentJob, recomputeBookingPipeline } from "../services/processor.js";
import { inferDocType } from "../utils/inferDocType.js";
const CreateBooking = z.object({
    reference: z.string().min(3),
    projectId: z.string(),
    unit: z.string(),
    agreementValue: z.number().optional(),
    bookingAmountReceived: z.number().optional(),
    paymentMode: z.string().optional(),
    taxCode: z.string().optional(),
    towerName: z.string().optional(),
    isNri: z.boolean().optional(),
    affordableHousing: z.boolean().optional(),
    applicants: z
        .array(z.object({
        fullName: z.string(),
        pan: z.string().optional(),
        phone: z.string().optional(),
        phoneOverseas: z.string().optional(),
        email: z.string().optional(),
        dob: z.string().optional(),
        address: z.string().optional(),
        addressOverseas: z.string().optional(),
        isNri: z.boolean().optional(),
        sequence: z.number().optional(),
    }))
        .optional(),
});
const PatchApplicantBody = z.object({
    fullName: z.string().optional(),
    pan: z.string().optional(),
    phone: z.string().optional(),
    phoneOverseas: z.string().optional(),
    email: z.string().optional(),
    dob: z.string().optional(),
    address: z.string().optional(),
    addressOverseas: z.string().optional(),
    isNri: z.boolean().optional(),
});
function serializeBooking(b, extras) {
    return {
        id: String(b._id),
        reference: b.reference,
        projectId: String(b.projectId),
        unit: b.unit,
        agreementValue: b.agreementValue,
        bookingAmountReceived: b.bookingAmountReceived,
        paymentMode: b.paymentMode,
        taxCode: b.taxCode,
        towerName: b.towerName,
        isNri: b.isNri,
        affordableHousing: b.affordableHousing,
        possessionDate: b.possessionDate,
        bankName: b.bankName,
        instrumentDate: b.instrumentDate,
        instrumentNumber: b.instrumentNumber,
        parkingDetails: b.parkingDetails,
        bookingSource: b.bookingSource,
        sourceName: b["sourceName"] ?? "",
        sourceContact: b["sourceContact"] ?? "",
        sourceReraId: b["sourceReraId"] ?? "",
        typology: b["typology"] ?? "",
        reraCarpetArea: b["reraCarpetArea"] ?? "",
        ebvtArea: b["ebvtArea"] ?? "",
        unitFloor: b["unitFloor"] ?? "",
        carParking: b["carParking"] ?? "",
        unitFundingSource: b["unitFundingSource"] ?? "",
        unitPossessionDateText: b["unitPossessionDateText"] ?? "",
        paymentPlanType: b.paymentPlanType,
        digitallySignedDate: b.digitallySignedDate,
        bookingVerified: b["bookingVerified"] ?? false,
        approvalDate: b["approvalDate"],
        rmName: b["rmName"] ?? "",
        feedbackSurveyComplete: b["feedbackSurveyComplete"] ?? false,
        receiptSent: b["receiptSent"] ?? false,
        assignedTo: b["assignedTo"] ?? "",
        bookingStatus: b.bookingStatus,
        validationOutcome: b.validationOutcome,
        sfdcValidationOutcome: b["sfdcValidationOutcome"] ?? "pending",
        syncDemoSfdc: b.syncDemoSfdc,
        createdAt: b.createdAt,
        updatedAt: b.updatedAt,
        ...extras,
    };
}
export async function bookingRoutes(app) {
    app.post("/bookings", { preHandler: [app.authenticate] }, async (request, reply) => {
        const body = CreateBooking.safeParse(request.body);
        if (!body.success)
            return reply.status(400).send({ error: body.error.flatten() });
        const project = await Project.findById(body.data.projectId);
        if (!project)
            return reply.status(400).send({ error: "Invalid projectId" });
        const booking = await Booking.create({
            reference: body.data.reference,
            projectId: body.data.projectId,
            unit: body.data.unit,
            agreementValue: body.data.agreementValue ?? 0,
            bookingAmountReceived: body.data.bookingAmountReceived ?? 0,
            paymentMode: body.data.paymentMode ?? "",
            taxCode: body.data.taxCode ?? "",
            towerName: body.data.towerName ?? "",
            isNri: body.data.isNri ?? false,
            affordableHousing: body.data.affordableHousing ?? false,
            validationOutcome: "pending",
        });
        if (body.data.applicants?.length) {
            for (const a of body.data.applicants) {
                await Applicant.create({
                    bookingId: booking._id,
                    fullName: a.fullName,
                    pan: a.pan ?? "",
                    phone: a.phone ?? "",
                    phoneOverseas: a.phoneOverseas ?? "",
                    email: a.email ?? "",
                    dob: a.dob ?? "",
                    address: a.address ?? "",
                    addressOverseas: a.addressOverseas ?? "",
                    isNri: a.isNri ?? false,
                    sequence: a.sequence ?? 1,
                });
            }
        }
        return serializeBooking(booking);
    });
    app.get("/bookings", { preHandler: [app.authenticate] }, async (request) => {
        const q = request.query;
        const filter = {};
        if (q.outcome && ["pass", "failed", "exception_review", "pending"].includes(q.outcome)) {
            filter.validationOutcome = q.outcome;
        }
        const list = await Booking.find(filter).sort({ updatedAt: -1 }).lean();
        const bookingIds = list.map((b) => b._id);
        // Batch-load applicants and open exceptions for table views (avoid N+1).
        const apps = await Applicant.find({ bookingId: { $in: bookingIds } })
            .sort({ sequence: 1 })
            .lean();
        const applicantsByBooking = new Map();
        for (const a of apps) {
            const key = String(a.bookingId);
            const arr = applicantsByBooking.get(key) ?? [];
            if (a.fullName)
                arr.push(a.fullName);
            applicantsByBooking.set(key, arr);
        }
        const openExcs = await ExceptionCase.find({ bookingId: { $in: bookingIds }, status: "open" })
            .select({ bookingId: 1 })
            .lean();
        const openExcCount = new Map();
        for (const e of openExcs) {
            const key = String(e.bookingId);
            openExcCount.set(key, (openExcCount.get(key) ?? 0) + 1);
        }
        // Batch-load projects and latest validation runs (avoid N+1).
        const projectIds = [...new Set(list.map((b) => String(b.projectId)))];
        const projects = await Project.find({ _id: { $in: projectIds } }).lean();
        const projectMap = new Map(projects.map((p) => [String(p._id), p]));
        const vRuns = await ValidationRun.find({ bookingId: { $in: bookingIds } })
            .sort({ createdAt: -1 })
            .lean();
        const vRunMap = new Map();
        for (const v of vRuns) {
            const key = String(v.bookingId);
            if (!vRunMap.has(key))
                vRunMap.set(key, v);
        }
        const out = [];
        for (const b of list) {
            const project = projectMap.get(String(b.projectId)) ?? null;
            const validationRun = vRunMap.get(String(b._id)) ?? null;
            out.push({
                ...serializeBooking(b),
                applicantNames: applicantsByBooking.get(String(b._id)) ?? [],
                openExceptionsCount: openExcCount.get(String(b._id)) ?? 0,
                project: project ? { id: String(project._id), name: project.name, city: project.city } : null,
                validationRun: validationRun
                    ? {
                        id: String(validationRun._id),
                        overallOutcome: validationRun.overallOutcome,
                        steps: validationRun.steps,
                    }
                    : null,
            });
        }
        return { bookings: out };
    });
    app.post("/bookings/:id/assign", { preHandler: [app.authenticate] }, async (request, reply) => {
        const bookingId = request.params.id;
        if (!mongoose.isValidObjectId(bookingId))
            return reply.status(400).send({ error: "Invalid booking id" });
        const body = z.object({ assignedTo: z.string().max(120).optional() }).safeParse(request.body);
        if (!body.success)
            return reply.status(400).send({ error: "Invalid payload" });
        const booking = await Booking.findById(bookingId);
        if (!booking)
            return reply.status(404).send({ error: "Booking not found" });
        booking["assignedTo"] = (body.data.assignedTo ?? "").trim();
        await booking.save();
        return { ok: true };
    });
    app.get("/bookings/:id", { preHandler: [app.authenticate] }, async (request, reply) => {
        const id = request.params.id;
        if (!mongoose.isValidObjectId(id))
            return reply.status(400).send({ error: "Invalid id" });
        const booking = await Booking.findById(id);
        if (!booking)
            return reply.status(404).send({ error: "Not found" });
        const project = await Project.findById(booking.projectId).lean();
        const applicants = await Applicant.find({ bookingId: booking._id }).sort({ sequence: 1 }).lean();
        const documents = await DocumentModel.find({ bookingId: booking._id }).sort({ createdAt: -1 }).lean();
        const validationRun = await ValidationRun.findOne({ bookingId: booking._id }).sort({ createdAt: -1 }).lean();
        const exceptions = await ExceptionCase.find({ bookingId: booking._id }).lean();
        return {
            booking: serializeBooking(booking, {
                project: project ? { id: String(project._id), name: project.name, city: project.city } : null,
                applicants: applicants.map((a) => ({
                    id: String(a._id),
                    fullName: a.fullName,
                    pan: a.pan,
                    phone: a.phone,
                    phoneOverseas: a.phoneOverseas ?? "",
                    email: a.email,
                    address: a.address ?? "",
                    addressOverseas: a.addressOverseas ?? "",
                    dob: a.dob ?? "",
                    aadhaarLast4: a.aadhaarLast4 ?? "",
                    aadhaarBackAddress: a.aadhaarBackAddress ?? "",
                    isNri: a.isNri,
                    sequence: a.sequence,
                })),
                documents: documents.map((d) => ({
                    id: String(d._id),
                    type: d.type,
                    originalName: d.originalName,
                    secureUrl: cloudinarySignedUrlForStoredUpload({
                        secureUrl: d.secureUrl,
                        publicId: d.cloudinaryPublicId,
                        mimeType: d.mimeType,
                    }),
                    processingStatus: d.processingStatus,
                    extractionConfidence: d.extractionConfidence,
                    extractedFields: d.extractedFields,
                    aiCanonical: d.aiCanonical,
                    extractionError: d.extractionError,
                    createdAt: d.createdAt,
                })),
                validationRun: validationRun
                    ? {
                        id: String(validationRun._id),
                        overallOutcome: validationRun.overallOutcome,
                        steps: validationRun.steps,
                    }
                    : null,
                exceptions: exceptions.map((e) => ({
                    id: String(e._id),
                    category: e.category,
                    reason: e.reason,
                    ruleId: e.ruleId,
                    status: e.status,
                    resolvedAt: e["resolvedAt"],
                    resolvedBy: e["resolvedBy"] ?? "",
                    resolutionNote: e["resolutionNote"] ?? "",
                })),
            }),
        };
    });
    /**
     * Proxy document bytes via API to avoid Cloudinary delivery auth issues (401/404).
     * Supports Range requests for PDF viewing.
     */
    app.get("/documents/:id/file", async (request, reply) => {
        // Allow JWT either via Authorization header (normal API) OR via query param (for iframe/pdf viewer).
        try {
            const q = request.query ?? {};
            const token = (q.token ?? "").toString().trim();
            if (token) {
                // Verify token manually; sets request.user
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                request.headers.authorization = `Bearer ${token}`;
            }
            await request.jwtVerify();
        }
        catch {
            return reply.status(401).send({ error: "Unauthorized" });
        }
        const docId = request.params.id;
        if (!mongoose.isValidObjectId(docId))
            return reply.status(400).send({ error: "Invalid id" });
        const doc = await DocumentModel.findById(docId).lean();
        if (!doc)
            return reply.status(404).send({ error: "Document not found" });
        const secureUrl = doc.secureUrl ?? "";
        const mimeType = doc.mimeType ?? "application/octet-stream";
        const publicId = doc.cloudinaryPublicId ?? "";
        const buf = (await cloudinaryFetchBuffer(secureUrl)) ?? (publicId ? await cloudinaryFetchBufferByPublicId(publicId) : null);
        if (!buf)
            return reply.status(502).send({ error: "Failed to fetch from storage" });
        const range = request.headers["range"];
        const total = buf.length;
        reply.header("Accept-Ranges", "bytes");
        reply.header("Content-Type", mimeType);
        reply.header("Cache-Control", "private, max-age=60");
        if (!range) {
            reply.header("Content-Length", String(total));
            return reply.send(buf);
        }
        const m = range.match(/bytes=(\d+)-(\d+)?/);
        if (!m) {
            reply.header("Content-Length", String(total));
            return reply.send(buf);
        }
        const start = Math.max(0, parseInt(m[1], 10));
        const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : Math.min(total - 1, start + 1024 * 1024 * 4 - 1);
        const chunk = buf.subarray(start, end + 1);
        reply.status(206);
        reply.header("Content-Range", `bytes ${start}-${end}/${total}`);
        reply.header("Content-Length", String(chunk.length));
        return reply.send(chunk);
    });
    // Hard delete booking + all related data (and Cloudinary uploads)
    app.delete("/bookings/:id", { preHandler: [app.authenticate] }, async (request, reply) => {
        const bookingId = request.params.id;
        if (!mongoose.isValidObjectId(bookingId))
            return reply.status(400).send({ error: "Invalid id" });
        const booking = await Booking.findById(bookingId);
        if (!booking)
            return reply.status(404).send({ error: "Booking not found" });
        // Delete Cloudinary folder for this booking (best effort)
        const folderPrefix = `booking-hub/${bookingId}`;
        await cloudinaryDeleteByPrefix(folderPrefix);
        // Delete related DB data
        await Promise.all([
            DocumentModel.deleteMany({ bookingId: booking._id }),
            Applicant.deleteMany({ bookingId: booking._id }),
            Job.deleteMany({ bookingId: booking._id }),
            ValidationRun.deleteMany({ bookingId: booking._id }),
            ExceptionCase.deleteMany({ bookingId: booking._id }),
        ]);
        await Booking.deleteOne({ _id: booking._id });
        return { ok: true };
    });
    app.post("/bookings/:id/verify", { preHandler: [app.authenticate] }, async (request, reply) => {
        const bookingId = request.params.id;
        if (!mongoose.isValidObjectId(bookingId))
            return reply.status(400).send({ error: "Invalid booking id" });
        const booking = await Booking.findById(bookingId);
        if (!booking)
            return reply.status(404).send({ error: "Booking not found" });
        booking["bookingVerified"] = true;
        booking["bookingVerifiedAt"] = new Date();
        booking["bookingVerifiedBy"] =
            (request.user?.email ?? "").toString();
        await booking.save();
        await recomputeBookingPipeline(new mongoose.Types.ObjectId(bookingId));
        return { ok: true };
    });
    app.post("/bookings/:id/approve", { preHandler: [app.authenticate] }, async (request, reply) => {
        const bookingId = request.params.id;
        if (!mongoose.isValidObjectId(bookingId))
            return reply.status(400).send({ error: "Invalid booking id" });
        const body = z
            .object({
            rmName: z.string().min(2).max(120),
            feedbackSurveyComplete: z.boolean().optional(),
            receiptSent: z.boolean().optional(),
        })
            .safeParse(request.body);
        if (!body.success)
            return reply.status(400).send({ error: "Invalid approve payload" });
        const booking = await Booking.findById(bookingId);
        if (!booking)
            return reply.status(404).send({ error: "Booking not found" });
        const bookingVerified = Boolean(booking["bookingVerified"]);
        if (!bookingVerified) {
            return reply.status(400).send({ error: "Booking must be verified before approval" });
        }
        // Must be in a clean pass state
        if (booking.validationOutcome !== "pass") {
            return reply.status(400).send({ error: `Cannot approve while outcome=${booking.validationOutcome}` });
        }
        // SFDC approval gate: require SFDC sync + post-sync validations to pass.
        const synced = booking.syncDemoSfdc?.status === "synced";
        if (!synced) {
            return reply.status(400).send({ error: "Cannot approve until SFDC sync is complete" });
        }
        const vRun = await ValidationRun.findOne({ bookingId }).sort({ createdAt: -1 }).lean();
        const steps = (vRun?.steps ?? []);
        const sfdcFails = steps.some((s) => String(s.key).startsWith("sfdc_") && s.status === "fail");
        if (sfdcFails) {
            return reply.status(400).send({ error: "Cannot approve while SFDC validations are failing" });
        }
        const openExceptions = await ExceptionCase.countDocuments({ bookingId: booking._id, status: "open" });
        if (openExceptions > 0) {
            return reply.status(400).send({ error: "Resolve all exceptions before approval" });
        }
        if (booking.bookingStatus !== "Confirm Booked") {
            return reply.status(400).send({ error: `Booking status must be "Confirm Booked" (got "${booking.bookingStatus}")` });
        }
        booking["rmName"] = body.data.rmName.trim();
        booking["feedbackSurveyComplete"] =
            body.data.feedbackSurveyComplete ?? true;
        booking["receiptSent"] =
            body.data.receiptSent ?? true;
        booking["approvalDate"] = new Date();
        booking["approvedBy"] =
            (request.user?.email ?? "").toString();
        booking.bookingStatus = "Booking Approved";
        await booking.save();
        await recomputeBookingPipeline(new mongoose.Types.ObjectId(bookingId));
        return { ok: true };
    });
    // Manual exception: signature mismatch (human-reported)
    app.post("/bookings/:id/exceptions/sign-mismatch", { preHandler: [app.authenticate] }, async (request, reply) => {
        const bookingId = request.params.id;
        if (!mongoose.isValidObjectId(bookingId))
            return reply.status(400).send({ error: "Invalid booking id" });
        const booking = await Booking.findById(bookingId);
        if (!booking)
            return reply.status(404).send({ error: "Booking not found" });
        const ruleId = "MANUAL-SIGN-MISMATCH";
        const existing = await ExceptionCase.findOne({ bookingId, ruleId, status: "open" }).lean();
        if (!existing) {
            await ExceptionCase.create({
                bookingId,
                category: "EXC-SIGN-MISMATCH",
                reason: "Manual flag: signature mismatch observed (needs human review)",
                ruleId,
                status: "open",
            });
        }
        await recomputeBookingPipeline(new mongoose.Types.ObjectId(bookingId));
        return { ok: true };
    });
    async function handleUpload(bookingId, parts) {
        if (!mongoose.isValidObjectId(bookingId))
            throw new Error("Invalid booking id");
        const booking = await Booking.findById(bookingId);
        if (!booking)
            throw new Error("Booking not found");
        const created = [];
        let count = 0;
        for await (const part of parts) {
            if (part.type !== "file")
                continue;
            count++;
            if (count > 100)
                throw new Error("Maximum 100 files per request");
            if (!hasCloudinary())
                throw new Error("Cloudinary not configured");
            const buffer = await part.toBuffer();
            const folder = `booking-hub/${bookingId}`;
            const publicIdHint = `${Date.now()}_${count}_${part.filename.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
            const { public_id, secure_url } = await uploadBuffer(buffer, folder, publicIdHint);
            const doc = await DocumentModel.create({
                bookingId,
                type: inferDocType(part.filename),
                originalName: part.filename,
                cloudinaryPublicId: public_id,
                secureUrl: secure_url,
                mimeType: part.mimetype,
                processingStatus: "uploaded",
            });
            const job = await Job.create({
                documentId: doc._id,
                bookingId,
                state: "queued",
            });
            queueProcessDocumentJob(String(job._id));
            created.push(String(doc._id));
        }
        return created;
    }
    app.post("/bookings/:id/documents", { preHandler: [app.authenticate] }, async (request, reply) => {
        const bookingId = request.params.id;
        try {
            const parts = request.parts();
            const ids = await handleUpload(bookingId, parts);
            return { documentIds: ids };
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            return reply.status(400).send({ error: msg });
        }
    });
    app.post("/bookings/:id/documents/bulk", { preHandler: [app.authenticate] }, async (request, reply) => {
        const bookingId = request.params.id;
        try {
            const parts = request.parts();
            const ids = await handleUpload(bookingId, parts);
            return { documentIds: ids, count: ids.length };
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            return reply.status(400).send({ error: msg });
        }
    });
    app.post("/bookings/:id/revalidate", { preHandler: [app.authenticate] }, async (request, reply) => {
        const bookingId = request.params.id;
        if (!mongoose.isValidObjectId(bookingId))
            return reply.status(400).send({ error: "Invalid id" });
        const b = await Booking.findById(bookingId);
        if (!b)
            return reply.status(404).send({ error: "Not found" });
        await recomputeBookingPipeline(b._id);
        const booking = await Booking.findById(bookingId);
        return { ok: true, validationOutcome: booking?.validationOutcome };
    });
    // ── Demo-only: force-pass failed steps via "document upload" ──────────────────
    // Accepts { excId } (resolve by exception — also fixes all related step failures)
    // or { stepKey } (direct step override, kept for internal use).
    // Does NOT call recomputeBookingPipeline so overrides persist.
    app.post("/bookings/:id/demo-resolve", { preHandler: [app.authenticate] }, async (request, reply) => {
        const caller = request.user;
        if (!["admin", "ops"].includes(caller.role)) {
            return reply.status(403).send({ error: "Admin or ops only" });
        }
        const bookingId = request.params.id;
        if (!mongoose.isValidObjectId(bookingId))
            return reply.status(400).send({ error: "Invalid id" });
        const body = z
            .union([
            z.object({ excId: z.string() }),
            z.object({ stepKey: z.string() }),
        ])
            .safeParse(request.body);
        if (!body.success)
            return reply.status(400).send({ error: "Invalid body" });
        const booking = await Booking.findById(bookingId);
        if (!booking)
            return reply.status(404).send({ error: "Booking not found" });
        const vRun = await ValidationRun.findOne({ bookingId }).sort({ createdAt: -1 });
        if (!vRun)
            return reply.status(404).send({ error: "No validation run found" });
        const rawSteps = vRun.steps;
        // ── Helper: force-pass a single step by index ──────────────────────────
        function patchStep(steps, idx) {
            return steps.map((s, i) => {
                if (i !== idx)
                    return s;
                const msgs = (s.messages ?? []).map((msg) => /^\[(FAIL|CRITICAL|MISMATCH[^\]]*|WARNING)\]/.test(msg)
                    ? msg.replace(/^\[[^\]]*\]\s*/, "[PASS] ")
                    : msg);
                msgs.push("[PASS] Resolved via document upload (demo)");
                return { key: s.key, status: "pass", messages: msgs, ruleIds: [] };
            });
        }
        // ── Extract search keywords from exception ruleId + reason ────────────
        function keywordsFromRule(ruleId, reason) {
            const text = `${ruleId} ${reason}`.toLowerCase();
            const kws = [];
            if (text.includes("passport"))
                kws.push("passport");
            if (text.includes("sign") && !text.includes("digitallysi"))
                kws.push("signature", "sign mismatch", "sign-mismatch");
            if (text.includes("indemnity"))
                kws.push("indemnity");
            if (text.includes("aadhaar") || text.includes("aadhar"))
                kws.push("aadhaar", "aadhar");
            if (text.includes("pan") && !text.includes("payment"))
                kws.push("pan card", "pan number", "pan format", "pan evidence", "pan not found", "pan mismatch");
            if (text.includes("identity"))
                kws.push("identity", "name mismatch", "dob mismatch", "dob does not match");
            if (text.includes("payment") || text.includes("financial") || text.includes("amount")) {
                kws.push("payment proof", "payment mode", "payment amount", "bank name", "instrument");
            }
            if (text.includes("consent"))
                kws.push("consent");
            if (text.includes("nri") && text.includes("phone"))
                kws.push("nri booking", "overseas", "international");
            // Generic fallback: include the part after last "-" as a keyword
            const tail = ruleId.split("_").pop()?.toLowerCase() ?? "";
            if (tail && tail.length > 2 && !kws.includes(tail))
                kws.push(tail);
            return kws;
        }
        let patchedSteps;
        if ("excId" in body.data) {
            // ── Path A: resolve by exception ID ───────────────────────────────
            const exc = await ExceptionCase.findById(body.data.excId);
            if (!exc)
                return reply.status(404).send({ error: "Exception not found" });
            if (exc.status === "resolved")
                return { ok: true, validationOutcome: booking.validationOutcome };
            // Resolve the exception
            await ExceptionCase.findByIdAndUpdate(body.data.excId, {
                $set: { status: "resolved", resolvedAt: new Date(), resolvedBy: "demo-upload", resolutionNote: "Resolved via document upload (demo)" },
            });
            // Derive keywords from this exception
            const kws = keywordsFromRule(exc.ruleId ?? exc.category ?? "", exc.reason ?? "");
            // Find every failed step whose fail/critical messages mention any keyword
            patchedSteps = rawSteps.map((s, i) => {
                if (s.status !== "fail" || s.key === "final_validation")
                    return s;
                const failMsgs = (s.messages ?? []).filter((m) => /^\[(FAIL|CRITICAL|MISMATCH[^\]]*|WARNING)\]/.test(m));
                const matched = kws.length === 0
                    ? true // no keywords → resolve any fail (edge case)
                    : failMsgs.some((m) => kws.some((kw) => m.toLowerCase().includes(kw)));
                if (!matched)
                    return s;
                const idx = i;
                return patchStep(rawSteps, idx)[idx];
            });
        }
        else {
            // ── Path B: resolve by stepKey (direct override) ──────────────────
            const d = body.data;
            const stepIdx = rawSteps.findIndex((s) => s.key === d.stepKey);
            if (stepIdx < 0)
                return reply.status(404).send({ error: "Step not found" });
            const step = rawSteps[stepIdx];
            // Also resolve any open exceptions linked to this step's ruleIds
            const capturedRuleIds = step.ruleIds ?? [];
            if (capturedRuleIds.length > 0) {
                await ExceptionCase.updateMany({ bookingId, ruleId: { $in: capturedRuleIds }, status: "open" }, { $set: { status: "resolved", resolvedAt: new Date(), resolvedBy: "demo-upload", resolutionNote: "Resolved via document upload (demo)" } });
            }
            patchedSteps = patchStep(rawSteps, stepIdx);
        }
        // ── Recompute outcome ──────────────────────────────────────────────────
        const hasHardFail = patchedSteps.some((s) => s.status === "fail" && s.key !== "final_validation");
        const remainingOpen = await ExceptionCase.countDocuments({ bookingId, status: "open" });
        let newOutcome;
        if (hasHardFail)
            newOutcome = "failed";
        else if (remainingOpen > 0)
            newOutcome = "exception_review";
        else
            newOutcome = "pass";
        const finalMsg = newOutcome === "pass"
            ? "Pipeline complete — all checks passed. Ready for SFDC sync and booking approval."
            : newOutcome === "exception_review"
                ? "Passed all hard checks — exception review required before final approval"
                : "One or more hard-fail steps remain";
        const finalSteps = patchedSteps.map((s) => s.key === "final_validation"
            ? { key: "final_validation", status: hasHardFail ? "fail" : "pass", messages: [finalMsg], ruleIds: [] }
            : s);
        await ValidationRun.findByIdAndUpdate(vRun._id, {
            $set: { steps: finalSteps, overallOutcome: newOutcome },
        });
        await Booking.findByIdAndUpdate(bookingId, { validationOutcome: newOutcome });
        return { ok: true, validationOutcome: newOutcome };
    });
    app.patch("/bookings/:bookingId/applicants/:applicantId", { preHandler: [app.authenticate] }, async (request, reply) => {
        const { bookingId, applicantId } = request.params;
        if (!mongoose.isValidObjectId(bookingId) || !mongoose.isValidObjectId(applicantId)) {
            return reply.status(400).send({ error: "Invalid id" });
        }
        const body = PatchApplicantBody.safeParse(request.body);
        if (!body.success)
            return reply.status(400).send({ error: body.error.flatten() });
        const applicant = await Applicant.findOne({ _id: applicantId, bookingId });
        if (!applicant)
            return reply.status(404).send({ error: "Applicant not found" });
        const p = body.data;
        if (p.fullName !== undefined)
            applicant.fullName = p.fullName.trim();
        if (p.pan !== undefined)
            applicant.pan = p.pan.trim();
        if (p.phone !== undefined)
            applicant.phone = p.phone.trim();
        if (p.phoneOverseas !== undefined)
            applicant.phoneOverseas = p.phoneOverseas.trim();
        if (p.email !== undefined)
            applicant.email = p.email.trim();
        if (p.dob !== undefined)
            applicant.dob = p.dob.trim().slice(0, 80);
        if (p.address !== undefined)
            applicant.address = p.address.trim();
        if (p.addressOverseas !== undefined)
            applicant.addressOverseas = p.addressOverseas.trim();
        if (p.isNri !== undefined)
            applicant.isNri = p.isNri;
        await applicant.save();
        await recomputeBookingPipeline(new mongoose.Types.ObjectId(bookingId));
        return {
            ok: true,
            applicant: {
                id: String(applicant._id),
                fullName: applicant.fullName,
                pan: applicant.pan,
                phone: applicant.phone,
                phoneOverseas: applicant.phoneOverseas,
                email: applicant.email,
                dob: applicant.dob,
                address: applicant.address,
                addressOverseas: applicant.addressOverseas,
                isNri: applicant.isNri,
                sequence: applicant.sequence,
            },
        };
    });
    // ── Exception management ───────────────────────────────────────────────────
    app.get("/exceptions", { preHandler: [app.authenticate] }, async () => {
        const exceptions = await ExceptionCase.find().sort({ createdAt: -1 }).lean();
        const out = [];
        for (const e of exceptions) {
            const booking = await Booking.findById(e.bookingId).lean();
            out.push({
                id: String(e._id),
                bookingId: String(e.bookingId),
                bookingReference: booking?.reference ?? "—",
                bookingUnit: booking?.unit ?? "—",
                category: e.category,
                reason: e.reason,
                ruleId: e.ruleId,
                status: e.status,
                resolvedAt: e.resolvedAt,
                resolvedBy: e.resolvedBy ?? "",
                resolutionNote: e.resolutionNote ?? "",
                createdAt: e.createdAt,
            });
        }
        return { exceptions: out };
    });
    app.patch("/exceptions/:id/resolve", { preHandler: [app.authenticate] }, async (request, reply) => {
        const { id } = request.params;
        const body = request.body ?? {};
        if (!mongoose.isValidObjectId(id))
            return reply.status(400).send({ error: "Invalid id" });
        const exc = await ExceptionCase.findById(id);
        if (!exc)
            return reply.status(404).send({ error: "Exception not found" });
        if (exc.status === "resolved")
            return reply.status(400).send({ error: "Already resolved" });
        exc.status = "resolved";
        exc["resolvedAt"] = new Date();
        exc["resolutionNote"] = body.note ?? "";
        exc["resolvedBy"] = body.resolvedBy ?? "ops";
        await exc.save();
        // Check if all exceptions for this booking are now resolved
        const openCount = await ExceptionCase.countDocuments({ bookingId: exc.bookingId, status: "open" });
        if (openCount === 0) {
            // No hard-fail steps? Promote to pass
            const vRun = await ValidationRun.findOne({ bookingId: exc.bookingId }).lean();
            const steps = (vRun?.steps ?? []);
            const hasHardFail = steps.some((s) => s.status === "fail" && s.key !== "final_validation" && s.key !== "kyc_cross_validation");
            if (!hasHardFail) {
                await Booking.findByIdAndUpdate(exc.bookingId, { validationOutcome: "pass" });
                await ValidationRun.findOneAndUpdate({ bookingId: exc.bookingId }, { $set: { overallOutcome: "pass" } });
            }
        }
        return { ok: true, status: "resolved", remainingOpen: openCount };
    });
    app.patch("/exceptions/:id/reopen", { preHandler: [app.authenticate] }, async (request, reply) => {
        const { id } = request.params;
        if (!mongoose.isValidObjectId(id))
            return reply.status(400).send({ error: "Invalid id" });
        const exc = await ExceptionCase.findById(id);
        if (!exc)
            return reply.status(404).send({ error: "Exception not found" });
        exc.status = "open";
        exc["resolvedAt"] = undefined;
        await exc.save();
        // Revert booking to exception_review if it was promoted
        await Booking.findByIdAndUpdate(exc.bookingId, { validationOutcome: "exception_review" });
        await ValidationRun.findOneAndUpdate({ bookingId: exc.bookingId }, { $set: { overallOutcome: "exception_review" } });
        return { ok: true, status: "open" };
    });
    app.get("/projects", { preHandler: [app.authenticate] }, async () => {
        const projects = await Project.find().lean();
        return {
            projects: projects.map((p) => ({ id: String(p._id), name: p.name, city: p.city })),
        };
    });
    app.get("/jobs/:id", { preHandler: [app.authenticate] }, async (request, reply) => {
        const id = request.params.id;
        const job = await Job.findById(id).lean();
        if (!job)
            return reply.status(404).send({ error: "Not found" });
        return {
            job: {
                id: String(job._id),
                state: job.state,
                error: job.error,
                documentId: String(job.documentId),
                bookingId: String(job.bookingId),
                updatedAt: job.updatedAt,
            },
        };
    });
}
