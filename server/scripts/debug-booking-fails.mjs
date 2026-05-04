import fs from "fs";
import mongoose from "mongoose";
import { Booking, ValidationRun } from "../dist/models/index.js";

function readMongoUri() {
  const txt = fs.readFileSync(new URL("../.env", import.meta.url), "utf8");
  const m = txt.match(/^MONGODB_URI\s*=\s*(.+)$/m);
  if (!m) throw new Error("MONGODB_URI not found in .env");
  let uri = m[1].trim();
  if (
    (uri.startsWith("\"") && uri.endsWith("\"")) ||
    (uri.startsWith("'") && uri.endsWith("'"))
  ) {
    uri = uri.slice(1, -1);
  }
  return uri;
}

const ids = process.argv.slice(2).filter(Boolean);
if (ids.length === 0) {
  console.error("Usage: node scripts/debug-booking-fails.mjs <bookingId...>");
  process.exit(2);
}

const uri = readMongoUri();
await mongoose.connect(uri);

for (const id of ids) {
  const b = await Booking.findById(id).lean();
  const vr = await ValidationRun.findOne({ bookingId: id })
    .sort({ createdAt: -1 })
    .lean();

  console.log("\nBOOKING", id);
  console.log("ref:", b?.reference ?? "—");
  console.log("outcome:", b?.validationOutcome ?? "—");

  if (!vr) {
    console.log("No validation run found");
    continue;
  }

  const steps = vr.steps ?? [];
  const fails = steps.filter((s) => s.status === "fail");
  console.log("failed step keys:", fails.map((s) => s.key).join(", ") || "none");

  for (const s of fails) {
    console.log(`\n- step: ${s.key}`);
    for (const msg of s.messages ?? []) console.log(`  ${msg}`);
  }
}

await mongoose.disconnect();

