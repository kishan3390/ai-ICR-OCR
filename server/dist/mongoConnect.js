import dns from "node:dns";
import mongoose from "mongoose";
import { env } from "./config/env.js";
/**
 * Corporate / office networks often block outbound SRV DNS queries (type 33),
 * so `mongodb+srv://` fails even though MongoDB Compass works (it uses the
 * OS / Chromium resolver which bypasses the restriction).
 *
 * Fix priority:
 *  1. Try connecting with primary MONGODB_URI as-is (works at home / open networks).
 *  2. If SRV fails → try switching Node DNS servers to Google (8.8.8.8).
 *  3. If still failing → resolve SRV via DNS-over-HTTPS (port 443, always open).
 *     Auto-build a direct mongodb:// URI from the resolved hosts + TXT options.
 *  4. If MONGODB_URI_NON_SRV is set → use that (manual override).
 *  5. Throw with actionable message.
 */
dns.setDefaultResultOrder("ipv4first");
const BASE_OPTS = { serverSelectionTimeoutMS: 20_000, family: 4 };
// ── helpers ──────────────────────────────────────────────────────────────────
function isSrvDnsFailure(err) {
    const msg = err instanceof Error ? err.message : String(err);
    return (msg.includes("querySrv") ||
        msg.includes("ECONNREFUSED") ||
        msg.includes("ESERVFAIL") ||
        msg.includes("ENOTFOUND") ||
        msg.includes("ETIMEOUT"));
}
/** Fetch a DNS record via DoH (uses HTTPS/443 → bypasses corporate DNS blocks). */
async function dohQuery(name, type, endpoint) {
    const url = endpoint === "cloudflare"
        ? `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=${type}`
        : `https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`;
    const res = await fetch(url, {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(8_000),
    });
    if (!res.ok)
        return [];
    const data = (await res.json());
    return data.Answer ?? [];
}
/**
 * Convert a mongodb+srv:// URI into a direct mongodb:// URI by resolving
 * SRV and TXT records via DNS-over-HTTPS.
 */
async function srvToDirectUri(srvUri) {
    try {
        // Parse the srv URI (replace scheme so URL constructor accepts it)
        const parsed = new URL(srvUri.replace(/^mongodb\+srv:\/\//, "https://"));
        const clusterHost = parsed.hostname; // e.g. cluster0.88jzlpr.mongodb.net
        const srvRecord = `_mongodb._tcp.${clusterHost}`;
        console.log(`[mongo] Resolving SRV ${srvRecord} via DNS-over-HTTPS…`);
        // Resolve SRV records (try Cloudflare then Google)
        let srvAnswers = [];
        for (const ep of ["cloudflare", "google"]) {
            srvAnswers = await dohQuery(srvRecord, "SRV", ep).catch(() => []);
            if (srvAnswers.length)
                break;
        }
        if (!srvAnswers.length) {
            console.warn("[mongo] DoH returned no SRV records.");
            return null;
        }
        const hosts = srvAnswers
            .map((r) => {
            const parts = r.data.trim().split(/\s+/);
            const port = parts[2] ?? "27017";
            const target = (parts[3] ?? "").replace(/\.$/, "");
            return target ? `${target}:${port}` : null;
        })
            .filter(Boolean)
            .join(",");
        if (!hosts)
            return null;
        // Resolve TXT records for authSource / replicaSet options
        let txtOptions = "";
        for (const ep of ["cloudflare", "google"]) {
            const txtAnswers = await dohQuery(clusterHost, "TXT", ep).catch(() => []);
            if (txtAnswers.length) {
                // TXT data from DoH may be quoted: "authSource=admin&replicaSet=..."
                txtOptions = txtAnswers[0]?.data?.replace(/^"|"$/g, "").replace(/\\"/g, "") ?? "";
                break;
            }
        }
        // Extract credentials from original SRV URI using regex to preserve encoding
        // e.g. mongodb+srv://user:p%40ss@cluster.../db → "user:p%40ss"
        const credMatch = srvUri.match(/^mongodb\+srv:\/\/([^@]+)@/);
        const credPart = credMatch ? credMatch[1] : ""; // already URL-encoded
        // Extract database name from pathname
        const dbName = parsed.pathname.replace(/^\//, "").split("?")[0] || "booking_approval_hub";
        // Build query params from original + TXT options
        const params = new URLSearchParams(parsed.search.replace(/^\?/, ""));
        if (txtOptions) {
            txtOptions.split("&").forEach((pair) => {
                const [k, v] = pair.split("=");
                if (k && v && !params.has(k))
                    params.set(k, v);
            });
        }
        params.set("tls", "true");
        // Mongoose prefers ssl=true alongside tls=true for older drivers
        params.set("ssl", "true");
        const userInfo = credPart ? `${credPart}@` : "";
        const directUri = `mongodb://${userInfo}${hosts}/${dbName}?${params.toString()}`;
        console.log(`[mongo] DoH resolved → direct URI with ${srvAnswers.length} host(s).`);
        return directUri;
    }
    catch (err) {
        console.warn("[mongo] DoH resolution error:", err instanceof Error ? err.message : String(err));
        return null;
    }
}
export async function connectMongo(options) {
    const baseOpts = { ...BASE_OPTS, ...options };
    const primaryUri = env.mongoUri;
    const isSrv = primaryUri.startsWith("mongodb+srv://");
    // ── Attempt 1: primary URI as-is ──────────────────────────────────────────
    try {
        await mongoose.connect(primaryUri, baseOpts);
        console.log("[mongo] Connected via primary URI.");
        return;
    }
    catch (err1) {
        if (!isSrv || !isSrvDnsFailure(err1))
            throw err1; // non-SRV error → bail
        console.warn("[mongo] Primary SRV connect failed:", err1.message.slice(0, 120));
    }
    // ── Attempt 2: switch to Google DNS, retry SRV ────────────────────────────
    try {
        console.log("[mongo] Retrying with Google DNS (8.8.8.8)…");
        dns.setServers(["8.8.8.8", "8.8.4.4", "1.1.1.1"]);
        await mongoose.connect(primaryUri, baseOpts);
        console.log("[mongo] Connected via Google DNS.");
        return;
    }
    catch (err2) {
        console.warn("[mongo] Google DNS retry failed:", err2.message.slice(0, 120));
    }
    // ── Attempt 3: DNS-over-HTTPS → direct mongodb:// URI ────────────────────
    const dohUri = await srvToDirectUri(primaryUri);
    if (dohUri) {
        try {
            await mongoose.connect(dohUri, baseOpts);
            console.log("[mongo] Connected via DoH-resolved direct URI.");
            return;
        }
        catch (err3) {
            console.warn("[mongo] DoH direct URI connect failed:", err3.message.slice(0, 120));
        }
    }
    // ── Attempt 4: manual MONGODB_URI_NON_SRV (set in .env if all else fails) ─
    if (env.mongoUriNonSrv) {
        try {
            console.log("[mongo] Trying MONGODB_URI_NON_SRV…");
            await mongoose.connect(env.mongoUriNonSrv, baseOpts);
            console.log("[mongo] Connected via MONGODB_URI_NON_SRV.");
            return;
        }
        catch (err4) {
            console.warn("[mongo] MONGODB_URI_NON_SRV failed:", err4.message.slice(0, 120));
        }
    }
    // ── All attempts exhausted ─────────────────────────────────────────────────
    throw new Error("[mongo] All connection attempts failed.\n" +
        "If you are on a corporate network:\n" +
        "  • Go to MongoDB Atlas → Connect → Drivers → Node.js → copy the standard " +
        "mongodb://host1,host2,host3/db?... URI (NOT the +srv one)\n" +
        "  • Add it to server/.env as:  MONGODB_URI_NON_SRV=mongodb://...\n" +
        "  • Or ask IT to allow outbound UDP/TCP port 53 to 8.8.8.8 and 1.1.1.1");
}
