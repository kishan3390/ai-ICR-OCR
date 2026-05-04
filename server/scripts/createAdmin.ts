import "dotenv/config";
import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { connectMongo } from "../src/mongoConnect.js";
import { User } from "../src/models/index.js";

/** Default admin — override with ADMIN_EMAIL / ADMIN_PASSWORD */
const EMAIL = (process.env.ADMIN_EMAIL ?? "admin@gmail.com").toLowerCase();
const PASSWORD = process.env.ADMIN_PASSWORD ?? "Test@123";
const NAME = process.env.ADMIN_NAME ?? "Admin";

async function main() {
  await connectMongo({ serverSelectionTimeoutMS: 10_000 });
  const passwordHash = await bcrypt.hash(PASSWORD, 10);
  await User.findOneAndUpdate(
    { email: EMAIL },
    {
      $set: {
        email: EMAIL,
        passwordHash,
        role: "admin",
        name: NAME,
      },
    },
    { upsert: true }
  );
  console.log(`Admin user ready: ${EMAIL} (role: admin)`);
  await mongoose.disconnect();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
