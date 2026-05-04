import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import FormData from "form-data";
import { buildApp } from "./app.js";
import { connectMongo } from "./mongoConnect.js";
import { User, Project, DocumentModel } from "./models/index.js";
import { recomputeBookingPipeline } from "./services/processor.js";
describe("API integration (requires MongoDB)", () => {
    let app;
    let token;
    let projectId;
    let bookingId;
    beforeAll(async () => {
        app = await buildApp({ logger: false });
        try {
            await connectMongo({ serverSelectionTimeoutMS: 5000 });
        }
        catch {
            throw new Error("MongoDB not reachable. Start MongoDB or set MONGODB_URI (e.g. mongodb://127.0.0.1:27017/booking_hub_test). Run API integration tests with: npm run test:integration");
        }
        await mongoose.connection.db?.dropDatabase();
        const hash = await bcrypt.hash("secret12", 10);
        await User.create({
            email: "apitest@local",
            passwordHash: hash,
            role: "sales",
            name: "API Test",
        });
        const p = await Project.create({ name: "API Test Project", city: "Mumbai" });
        projectId = String(p._id);
        const login = await app.inject({
            method: "POST",
            url: "/auth/login",
            payload: { email: "apitest@local", password: "secret12" },
        });
        expect(login.statusCode).toBe(200);
        token = JSON.parse(login.body).token;
        const create = await app.inject({
            method: "POST",
            url: "/bookings",
            headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
            payload: {
                reference: "BK-API-001",
                projectId,
                unit: "X-101",
                agreementValue: 1000000,
                bookingAmountReceived: 50000,
                paymentMode: "NEFT",
                taxCode: "GST18",
                applicants: [{ fullName: "API Buyer", pan: "ABCDE1234F", phone: "9876543210" }],
            },
        });
        expect(create.statusCode).toBe(200);
        bookingId = JSON.parse(create.body).id;
        await DocumentModel.create({
            bookingId,
            type: "PAN Card",
            originalName: "pan.pdf",
            secureUrl: "https://example.com/pan",
            processingStatus: "completed",
            extractedFields: { "PAN Number": { value: "ABCDE1234F" } },
        });
        await DocumentModel.create({
            bookingId,
            type: "Booking Form",
            originalName: "bf.pdf",
            secureUrl: "https://example.com/bf",
            processingStatus: "completed",
            extractedFields: {},
        });
        await recomputeBookingPipeline(new mongoose.Types.ObjectId(bookingId));
    });
    afterAll(async () => {
        await mongoose.disconnect();
        await app.close();
    });
    it("GET /auth/me returns user", async () => {
        const res = await app.inject({
            method: "GET",
            url: "/auth/me",
            headers: { authorization: `Bearer ${token}` },
        });
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.user?.email).toBe("apitest@local");
    });
    it("GET /bookings returns list", async () => {
        const res = await app.inject({
            method: "GET",
            url: "/bookings",
            headers: { authorization: `Bearer ${token}` },
        });
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(Array.isArray(body.bookings)).toBe(true);
        expect(body.bookings.length).toBeGreaterThan(0);
    });
    it("GET /bookings/:id includes validationRun with 7 steps", async () => {
        const res = await app.inject({
            method: "GET",
            url: `/bookings/${bookingId}`,
            headers: { authorization: `Bearer ${token}` },
        });
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.booking?.validationRun?.steps?.length).toBe(9);
        expect(["pass", "failed", "exception_review", "pending"]).toContain(body.booking?.validationOutcome);
    });
    it("POST bulk rejects 101 files before Cloudinary (max 100)", async () => {
        const fd = new FormData();
        for (let i = 0; i < 101; i++) {
            fd.append("files", Buffer.from("x"), `f${i}.txt`);
        }
        const res = await app.inject({
            method: "POST",
            url: `/bookings/${bookingId}/documents/bulk`,
            headers: {
                authorization: `Bearer ${token}`,
                ...fd.getHeaders(),
            },
            payload: fd,
        });
        expect(res.statusCode).toBe(400);
        const body = JSON.parse(res.body);
        expect(body.error).toMatch(/100/);
    });
    it("GET /projects returns projects", async () => {
        const res = await app.inject({
            method: "GET",
            url: "/projects",
            headers: { authorization: `Bearer ${token}` },
        });
        expect(res.statusCode).toBe(200);
        const body = JSON.parse(res.body);
        expect(body.projects?.some((x) => x.id === projectId)).toBe(true);
    });
});
