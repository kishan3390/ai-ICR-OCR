import "dotenv/config";
function req(name, fallback) {
    const v = process.env[name] ?? fallback;
    if (!v)
        throw new Error(`Missing env ${name}`);
    return v;
}
export const env = {
    port: Number(process.env.PORT ?? 3000),
    mongoUri: req("MONGODB_URI", "mongodb://127.0.0.1:27017/booking_approval_hub"),
    /** Standard mongodb://… URI (no +srv) — use when Node reports querySrv errors but Compass works */
    mongoUriNonSrv: (process.env.MONGODB_URI_NON_SRV ?? "").trim(),
    jwtSecret: req("JWT_SECRET", "dev-only-secret-change-in-production-32chars"),
    // Vercel `env add` via stdin often leaves a trailing newline; always trim.
    corsOrigin: (process.env.CORS_ORIGIN ?? "http://localhost:8080").trim(),
    cloudinaryCloudName: (process.env.CLOUDINARY_CLOUD_NAME ?? "").trim(),
    cloudinaryApiKey: (process.env.CLOUDINARY_API_KEY ?? "").trim(),
    cloudinaryApiSecret: (process.env.CLOUDINARY_API_SECRET ?? "").trim(),
    openRouterApiKey: (process.env.OPENROUTER_API_KEY ?? "").trim(),
    openRouterModel: (process.env.OPENROUTER_MODEL ?? "google/gemini-2.0-flash-001").trim(),
    /** Optional second model used when the first model misses critical fields */
    openRouterModelFallback: (process.env.OPENROUTER_MODEL_FALLBACK ?? "").trim(),
    openRouterBaseUrl: (process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1").trim(),
    /** Cloudinary pg_N renders sent to OpenRouter vision (long PDFs: PAN/Aadhaar often at end) */
    pdfVisionMaxPages: Math.min(40, Math.max(1, Number(process.env.PDF_VISION_MAX_PAGES ?? 24))),
    /**
     * Demo-only: when true, mark sync status as "synced" automatically after pre-SFDC validations pass.
     * This enables SFDC detail tables to show without a real CRM integration.
     */
    demoAutoSync: /^(1|true|yes)$/i.test((process.env.DEMO_AUTO_SYNC ?? "true").trim()),
};
export function hasCloudinary() {
    return Boolean(env.cloudinaryCloudName && env.cloudinaryApiKey && env.cloudinaryApiSecret);
}
export function hasOpenRouter() {
    return Boolean(env.openRouterApiKey);
}
