import "dotenv/config";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { connectMongo } from "../src/mongoConnect.js";
import {
  User,
  Project,
  Booking,
  Applicant,
  ValidationRun,
  DocumentModel,
  Job,
  ExceptionCase,
} from "../src/models/index.js";
import { evaluateBookingPipeline } from "../src/services/rules.js";

async function main() {
  await connectMongo();

  await User.deleteMany({});
  await Project.deleteMany({});
  await Booking.deleteMany({});
  await Applicant.deleteMany({});
  await ValidationRun.deleteMany({});
  await DocumentModel.deleteMany({});
  await Job.deleteMany({});
  await ExceptionCase.deleteMany({});

  const hash = (p: string) => bcrypt.hash(p, 10);
  await User.create([
    { email: "sales@demo.local", passwordHash: await hash("demo1234"), role: "sales", name: "Sales Demo" },
    { email: "ops@demo.local", passwordHash: await hash("demo1234"), role: "ops", name: "Ops Demo" },
    { email: "admin@gmail.com", passwordHash: await hash("Test@123"), role: "admin", name: "Admin" },
  ]);

  const p1 = await Project.create({ name: "Mahindra Eden", city: "Mumbai" });
  const p2 = await Project.create({ name: "Mahindra Luminare", city: "Pune" });

  const bPass = await Booking.create({
    reference: "BK-PASS-001",
    projectId: p1._id,
    unit: "A-1204",
    agreementValue: 85_00_000,
    bookingAmountReceived: 5_00_000,
    paymentMode: "NEFT",
    taxCode: "GST18",
    isNri: false,
    validationOutcome: "pending",
    syncDemoSfdc: { status: "pending" },
  });
  await Applicant.create({
    bookingId: bPass._id,
    fullName: "Rajesh Kumar Sharma",
    pan: "ABCDE1234F",
    dob: "15/01/1990",
    phone: "9876543210",
    sequence: 1,
  });
  // Minimal doc set that passes current pipeline rules:
  // - PAN card image readable (panOnCard)
  // - Aadhaar card image readable (aadhaarOnCard)
  // - Booking form evidence present
  // - Payment proof present (for NEFT/UTR)
  await DocumentModel.create({
    bookingId: bPass._id,
    type: "PAN Card",
    originalName: "pan_pass.pdf",
    secureUrl: "https://res.cloudinary.com/demo/image/upload/v1/pan_pass.pdf",
    processingStatus: "completed",
    extractedFields: { "PAN Number (on card)": { value: "ABCDE1234F", confidence: 95 } },
    aiCanonical: {
      applicant: {
        fullName: "Rajesh Kumar Sharma",
        dob: "15/01/1990",
        pan: "ABCDE1234F",
        panOnCard: "ABCDE1234F",
        nameOnPanCard: "RAJESH KUMAR SHARMA",
        dobOnPanCard: "15/01/1990",
      },
    },
    extractionConfidence: 95,
  });
  await DocumentModel.create({
    bookingId: bPass._id,
    type: "Aadhaar Card",
    originalName: "aadhaar_pass.pdf",
    secureUrl: "https://res.cloudinary.com/demo/image/upload/v1/aadhaar_pass.pdf",
    processingStatus: "completed",
    extractedFields: { "Aadhaar Number (front)": { value: "123412341234", confidence: 95 } },
    aiCanonical: {
      applicant: {
        fullName: "Rajesh Kumar Sharma",
        dob: "15/01/1990",
        aadhaarFormEntry: "123412341234",
        aadhaarOnCard: "123412341234",
        nameOnAadhaarCard: "RAJESH KUMAR SHARMA",
        dobOnAadhaarCard: "15/01/1990",
        aadhaarAddressOnBack: "C-101, Demo Residency, Mumbai, Maharashtra 400001",
      },
    },
    extractionConfidence: 95,
  });
  await DocumentModel.create({
    bookingId: bPass._id,
    type: "Booking Form",
    originalName: "booking_pass.pdf",
    secureUrl: "https://res.cloudinary.com/demo/image/upload/v1/bf.pdf",
    processingStatus: "completed",
    extractedFields: {
      "Unit No": { value: "A-1204", confidence: 90 },
      "Agreement Value": { value: "8500000", confidence: 90 },
      "Payment Mode": { value: "NEFT", confidence: 85 },
      "UTR": { value: "N1234567890", confidence: 85 },
    },
    extractionConfidence: 90,
  });
  await DocumentModel.create({
    bookingId: bPass._id,
    type: "Payment Proof",
    originalName: "payment_pass.pdf",
    secureUrl: "https://res.cloudinary.com/demo/image/upload/v1/payment_pass.pdf",
    processingStatus: "completed",
    extractedFields: {
      "Payment Mode": { value: "NEFT", confidence: 90 },
      "UTR": { value: "N1234567890", confidence: 90 },
    },
    extractionConfidence: 90,
  });

  const bFail = await Booking.create({
    reference: "BK-FAIL-001",
    projectId: p2._id,
    unit: "B-0803",
    agreementValue: 1_35_00_000,
    bookingAmountReceived: 0,
    paymentMode: "",
    taxCode: "",
    isNri: false,
    validationOutcome: "pending",
  });
  await Applicant.create({
    bookingId: bFail._id,
    fullName: "Priya Mehra",
    pan: "ABCD1234E",
    phone: "123",
    sequence: 1,
  });

  const bExc = await Booking.create({
    reference: "BK-EXC-001",
    projectId: p1._id,
    unit: "C-0501",
    agreementValue: 50_00_000,
    bookingAmountReceived: 8_00_000,
    paymentMode: "RTGS",
    taxCode: "GST18",
    isNri: true,
    validationOutcome: "pending",
    syncDemoSfdc: { status: "pending" },
  });
  await Applicant.create({
    bookingId: bExc._id,
    fullName: "NRI Buyer",
    pan: "ABCPD1234K",
    phone: "9876543210",
    phoneOverseas: "+44 7700 900123",
    sequence: 1,
  });
  await DocumentModel.create({
    bookingId: bExc._id,
    type: "PAN Card",
    originalName: "pan_nri.pdf",
    secureUrl: "https://res.cloudinary.com/demo/image/upload/v1/pan_nri.pdf",
    processingStatus: "completed",
    extractedFields: { "PAN Number": { value: "ABCPD1234K", confidence: 94 } },
    extractionConfidence: 94,
  });
  await DocumentModel.create({
    bookingId: bExc._id,
    type: "Booking Form",
    originalName: "booking_nri.pdf",
    secureUrl: "https://res.cloudinary.com/demo/image/upload/v1/bf_nri.pdf",
    processingStatus: "completed",
    extractedFields: {},
    extractionConfidence: 88,
  });

  await seedSyntheticValidation(bPass._id);
  await seedSyntheticValidation(bFail._id);
  await seedSyntheticValidation(bExc._id);

  const pass = await Booking.countDocuments({ validationOutcome: "pass" });
  const failed = await Booking.countDocuments({ validationOutcome: "failed" });
  const exc = await Booking.countDocuments({ validationOutcome: "exception_review" });
  const pend = await Booking.countDocuments({ validationOutcome: "pending" });

  console.log("Seed complete.");
  console.log("  User: admin@gmail.com — password Test@123");
  console.log(`  Bookings: pass=${pass}, failed=${failed}, exception_review=${exc}, pending=${pend}`);
  if (pend > 0) {
    console.warn("  Warning: some bookings are still pending — run revalidate from UI or check data.");
  }
  await mongoose.disconnect();
}

async function seedSyntheticValidation(bookingId: mongoose.Types.ObjectId) {
  const booking = await Booking.findById(bookingId);
  if (!booking) return;
  const applicants = await Applicant.find({ bookingId });
  const documents = await DocumentModel.find({ bookingId });

  const { steps, overall, exceptionRules } = evaluateBookingPipeline({
    booking: {
      unit: booking.unit,
      agreementValue: booking.agreementValue,
      bookingAmountReceived: booking.bookingAmountReceived,
      paymentMode: booking.paymentMode,
      taxCode: booking.taxCode,
      isNri: booking.isNri,
      syncDemoSfdc: booking.syncDemoSfdc ?? undefined,
    },
    applicants: applicants.map((a) => ({
      fullName: a.fullName,
      pan: a.pan,
      phone: a.phone,
      phoneOverseas: a.phoneOverseas,
      dob: a.dob,
    })),
    documents: documents.map((d) => ({
      type: d.type,
      processingStatus: d.processingStatus,
      extractedFields: d.extractedFields as Record<string, { value?: string }>,
    })),
  });

  booking.syncDemoSfdc = { status: "synced", syncedAt: new Date() };
  booking.validationOutcome =
    overall === "pass" ? "pass" : overall === "failed" ? "failed" : "exception_review";
  await booking.save();

  await ValidationRun.findOneAndUpdate(
    { bookingId },
    {
      $set: {
        bookingId,
        steps,
        overallOutcome: booking.validationOutcome,
      },
    },
    { upsert: true, new: true }
  );

  await ExceptionCase.deleteMany({ bookingId });
  for (const r of exceptionRules) {
    await ExceptionCase.create({
      bookingId,
      category: r,
      reason: `Policy exception: ${r}`,
      ruleId: r,
      status: "open",
    });
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
