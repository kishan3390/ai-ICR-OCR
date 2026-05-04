import mongoose from "mongoose";
import { connectMongo } from "../src/mongoConnect.js";
import { DocumentModel } from "../src/models/index.js";

async function main() {
  const id = process.argv[2];
  if (!id) {
    console.error("Usage: npx tsx scripts/print-doc.ts <documentId>");
    process.exit(1);
  }
  await connectMongo();
  const doc = await DocumentModel.findById(new mongoose.Types.ObjectId(id)).lean();
  console.log(
    JSON.stringify(
      {
        _id: id,
        type: doc?.type,
        originalName: doc?.originalName,
        mimeType: doc?.mimeType,
        secureUrl: doc?.secureUrl,
        cloudinaryPublicId: doc?.cloudinaryPublicId,
      },
      null,
      2
    )
  );
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

