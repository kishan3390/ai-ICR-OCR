import { execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");

export default async function globalSetup() {
  try {
    execSync("npm run seed --prefix server", { cwd: repoRoot, stdio: "pipe", env: process.env });
  } catch {
    console.warn(
      "[e2e] Seed failed (MongoDB or server/.env missing). Ensure DB is up and run: npm run seed (from repo root)."
    );
  }
}
