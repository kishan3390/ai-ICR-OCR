import mongoose from "mongoose";
import "dotenv/config";

const id = process.argv[2];
if (!id) {
  console.error("Usage: node scripts/print-doc.mjs <documentId>");
  process.exit(1);
}

const uri = String(process.env.MONGODB_URI || "").replace(/"/g, "");
await mongoose.connect(uri);
const d = await mongoose.connection.db.collection("documents").findOne({
  _id: new mongoose.Types.ObjectId(id),
});
console.log(
  JSON.stringify(
    {
      _id: id,
      type: d?.type,
      originalName: d?.originalName,
      mimeType: d?.mimeType,
      secureUrl: d?.secureUrl,
      cloudinaryPublicId: d?.cloudinaryPublicId,
    },
    null,
    2
  )
);
await mongoose.disconnect();

