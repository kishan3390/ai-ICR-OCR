import { v2 as cloudinary } from "cloudinary";
import { env, hasCloudinary as envHasCloudinary } from "../config/env.js";
export function hasCloudinary() {
    return envHasCloudinary();
}
import { Readable } from "node:stream";
export function configureCloudinary() {
    if (!envHasCloudinary())
        return;
    cloudinary.config({
        cloud_name: env.cloudinaryCloudName,
        api_key: env.cloudinaryApiKey,
        api_secret: env.cloudinaryApiSecret,
    });
}
export async function uploadBuffer(buffer, folder, publicIdHint) {
    if (!envHasCloudinary()) {
        throw new Error("Cloudinary is not configured. Set CLOUDINARY_* in .env");
    }
    return new Promise((resolve, reject) => {
        const uploadStream = cloudinary.uploader.upload_stream({ folder, public_id: publicIdHint, resource_type: "auto" }, (err, result) => {
            if (err || !result)
                return reject(err ?? new Error("Upload failed"));
            resolve({ public_id: result.public_id, secure_url: result.secure_url });
        });
        Readable.from(buffer).pipe(uploadStream);
    });
}
/**
 * Parse a Cloudinary secureUrl and return a signed version of it.
 * Extracts resource_type, version, and publicId from the URL so the
 * signed URL matches exactly what Cloudinary has stored.
 *
 * secureUrl pattern:
 *   https://res.cloudinary.com/{cloud}/{type}/upload/v{ver}/{publicId}
 */
/** Parsed delivery URL for a stored upload (no transformation segment). */
export function parseCloudinaryStoredUrl(secureUrl) {
    const m = secureUrl.match(/^https:\/\/res\.cloudinary\.com\/[^/]+\/(image|raw|video)\/upload\/(?:(v\d+)\/)?(.+)$/);
    if (!m)
        return null;
    const version = m[2] ? parseInt(m[2].slice(1), 10) : undefined;
    return {
        resourceType: m[1],
        version,
        publicId: m[3],
    };
}
export function cloudinarySignedUrlFromSecureUrl(secureUrl) {
    if (!envHasCloudinary())
        return secureUrl;
    const parsed = parseCloudinaryStoredUrl(secureUrl);
    if (!parsed)
        return secureUrl;
    const { resourceType, version, publicId } = parsed;
    try {
        return cloudinary.url(publicId, {
            resource_type: resourceType,
            type: "upload",
            sign_url: true,
            secure: true,
            ...(version !== undefined ? { version } : {}),
        });
    }
    catch {
        return secureUrl;
    }
}
/**
 * Build a signed delivery URL for a stored upload.
 * Prefer parsing the stored secureUrl (preserves resource type + version).
 * Fallback to publicId + mimeType heuristic when secureUrl is unusable.
 */
export function cloudinarySignedUrlForStoredUpload(input) {
    const secureUrl = (input.secureUrl ?? "").trim();
    if (!envHasCloudinary())
        return secureUrl;
    const mt = (input.mimeType ?? "").toLowerCase();
    const preferAuthenticated = mt.includes("pdf");
    if (secureUrl) {
        const parsed = parseCloudinaryStoredUrl(secureUrl);
        if (parsed) {
            const { resourceType, version, publicId } = parsed;
            try {
                return cloudinary.url(publicId, {
                    resource_type: resourceType,
                    // If account uses Authenticated Delivery, signed upload URLs still 401.
                    // PDFs are the main pain-point, so prefer authenticated delivery for PDFs.
                    type: preferAuthenticated ? "authenticated" : "upload",
                    sign_url: true,
                    secure: true,
                    ...(version !== undefined ? { version } : {}),
                });
            }
            catch {
                // fall through
            }
        }
    }
    const publicId = (input.publicId ?? "").trim();
    if (!publicId)
        return secureUrl;
    const resourceType = mt.includes("pdf") || mt.includes("octet-stream") ? "raw" : "image";
    try {
        return cloudinary.url(publicId, {
            resource_type: resourceType,
            type: preferAuthenticated ? "authenticated" : "upload",
            sign_url: true,
            secure: true,
        });
    }
    catch {
        return secureUrl;
    }
}
/**
 * Signed URLs for each PDF page as JPG (pg_N), valid when strict signing / authenticated delivery is on.
 * Uses image delivery + page index so the signature covers the transformation.
 */
export function cloudinarySignedPdfPageImageUrls(secureUrl, numPages, maxPages) {
    if (!envHasCloudinary())
        return [];
    const parsed = parseCloudinaryStoredUrl(secureUrl);
    if (!parsed)
        return [];
    const n = Math.max(1, Math.min(numPages || 1, maxPages));
    const urls = [];
    const { publicId, version } = parsed;
    for (let p = 1; p <= n; p++) {
        try {
            urls.push(cloudinary.url(publicId, {
                resource_type: "image",
                type: "upload",
                secure: true,
                sign_url: true,
                page: p,
                fetch_format: "jpg",
                // Render larger for better OCR/vision zoom (signatures are tiny otherwise)
                width: 2600,
                crop: "scale",
                quality: "auto:best",
                ...(version !== undefined ? { version } : {}),
            }));
        }
        catch (e) {
            console.warn(`[cloudinary] cloudinarySignedPdfPageImageUrls page ${p}:`, e);
        }
    }
    return urls;
}
/** Signed JPG for a specific PDF page (high-res). */
export function cloudinarySignedPdfPageImageUrlForPage(secureUrl, page) {
    if (!envHasCloudinary())
        return null;
    const parsed = parseCloudinaryStoredUrl(secureUrl);
    if (!parsed)
        return null;
    const { publicId, version } = parsed;
    try {
        return cloudinary.url(publicId, {
            resource_type: "image",
            type: "upload",
            secure: true,
            sign_url: true,
            page,
            fetch_format: "jpg",
            width: 3200,
            crop: "scale",
            quality: "auto:best",
            ...(version !== undefined ? { version } : {}),
        });
    }
    catch {
        return null;
    }
}
/**
 * Fetch the raw bytes of a Cloudinary resource using a signed URL derived
 * from the stored secureUrl. Avoids 401/403 on accounts with access control.
 */
export async function cloudinaryFetchBuffer(secureUrl) {
    if (!envHasCloudinary() || !secureUrl)
        return null;
    const signedUrl = cloudinarySignedUrlFromSecureUrl(secureUrl);
    console.log(`[cloudinary] fetching via signed URL: ${signedUrl.slice(0, 120)}`);
    try {
        const res = await fetch(signedUrl, { signal: AbortSignal.timeout(30_000) });
        if (res.ok) {
            return Buffer.from(await res.arrayBuffer());
        }
        console.warn(`[cloudinary] signed URL returned HTTP ${res.status} — trying original URL`);
        const res2 = await fetch(secureUrl, { signal: AbortSignal.timeout(30_000) });
        if (res2.ok)
            return Buffer.from(await res2.arrayBuffer());
        console.warn(`[cloudinary] original URL also failed HTTP ${res2.status} — trying Admin API + fresh signed URL`);
        const parsed = parseCloudinaryStoredUrl(secureUrl);
        if (parsed) {
            // Some uploads end up with slightly different public IDs (e.g. duplicated extensions).
            // Try a small set of safe variants.
            const candidates = Array.from(new Set([
                parsed.publicId,
                parsed.publicId.replace(/\.pdf\.pdf$/i, ".pdf"),
                parsed.publicId.replace(/\.pdf$/i, ""),
            ].filter((x) => x && x !== parsed.publicId || true)));
            for (const publicId of candidates) {
                for (const rt of ["image", "raw"]) {
                    for (const adminType of ["upload", "authenticated"]) {
                        try {
                            const asset = (await cloudinary.api.resource(publicId, {
                                resource_type: rt,
                                type: adminType,
                            }));
                            const resourceType = asset.resource_type ?? rt;
                            const versionPart = asset.version !== undefined ? { version: asset.version } : {};
                            // Try both upload + authenticated delivery, since some accounts enforce authenticated delivery.
                            for (const deliveryType of ["upload", "authenticated"]) {
                                const freshSigned = cloudinary.url(asset.public_id, {
                                    resource_type: resourceType,
                                    type: deliveryType,
                                    secure: true,
                                    sign_url: true,
                                    ...versionPart,
                                });
                                const res3 = await fetch(freshSigned, { signal: AbortSignal.timeout(30_000) });
                                if (res3.ok) {
                                    console.log(`[cloudinary] Admin API path succeeded (${resourceType}/${deliveryType})`);
                                    return Buffer.from(await res3.arrayBuffer());
                                }
                                console.warn(`[cloudinary] fresh signed URL HTTP ${res3.status} (${resourceType}/${deliveryType})`);
                            }
                        }
                        catch (e) {
                            console.warn(`[cloudinary] Admin API resource_type=${rt} type=${adminType} publicId=${publicId}:`, e);
                        }
                    }
                }
            }
        }
        return null;
    }
    catch (e) {
        console.warn(`[cloudinary] cloudinaryFetchBuffer error:`, e);
        return null;
    }
}
/**
 * Fetch bytes by Cloudinary public_id using Admin API to resolve
 * correct resource_type/version, then download via signed delivery URL.
 */
export async function cloudinaryFetchBufferByPublicId(publicId) {
    if (!envHasCloudinary() || !publicId)
        return null;
    for (const rt of ["raw", "image"]) {
        for (const adminType of ["upload", "authenticated"]) {
            try {
                const asset = (await cloudinary.api.resource(publicId, {
                    resource_type: rt,
                    type: adminType,
                }));
                const resourceType = asset.resource_type ?? rt;
                const versionPart = asset.version !== undefined ? { version: asset.version } : {};
                for (const deliveryType of ["upload", "authenticated"]) {
                    try {
                        const url = cloudinary.url(asset.public_id, {
                            resource_type: resourceType,
                            type: deliveryType,
                            secure: true,
                            sign_url: true,
                            ...versionPart,
                        });
                        const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
                        if (res.ok)
                            return Buffer.from(await res.arrayBuffer());
                    }
                    catch {
                        // ignore
                    }
                }
            }
            catch {
                // ignore
            }
        }
    }
    // Fallback: search within the folder prefix for any asset and try to fetch it.
    // This handles cases where Cloudinary normalizes the public_id (e.g. strips extensions).
    try {
        const prefix = publicId.includes("/") ? publicId.slice(0, publicId.lastIndexOf("/") + 1) : "";
        const base = publicId.includes("/") ? publicId.slice(publicId.lastIndexOf("/") + 1) : publicId;
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const searchTry = async (resource_type, type) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const res = (await cloudinary.api.resources({
                resource_type,
                type,
                prefix,
                max_results: 50,
            }));
            const list = res.resources ?? [];
            // prefer exact-ish match by base name
            const pick = list.find((r) => r.public_id.includes(base)) ?? list[0];
            return pick ?? null;
        };
        for (const resource_type of ["raw", "image"]) {
            for (const type of ["authenticated", "upload"]) {
                const hit = await searchTry(resource_type, type);
                if (!hit)
                    continue;
                const versionPart = hit.version !== undefined ? { version: hit.version } : {};
                for (const deliveryType of ["upload", "authenticated"]) {
                    const url = cloudinary.url(hit.public_id, {
                        resource_type,
                        type: deliveryType,
                        secure: true,
                        sign_url: true,
                        ...versionPart,
                    });
                    const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
                    if (res.ok)
                        return Buffer.from(await res.arrayBuffer());
                }
            }
        }
    }
    catch {
        // ignore
    }
    return null;
}
/**
 * Delete all assets under a Cloudinary prefix (folder path).
 * Used to fully delete booking uploads (serverless-safe; no local FS).
 */
export async function cloudinaryDeleteByPrefix(prefix) {
    if (!envHasCloudinary() || !prefix)
        return;
    try {
        // Delete all resource types (pdfs can be "raw", images are "image")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await cloudinary.api.delete_resources_by_prefix(prefix, { resource_type: "all" });
    }
    catch (e) {
        console.warn(`[cloudinary] delete_resources_by_prefix failed for ${prefix}:`, e);
    }
    try {
        // Best-effort folder delete (may fail if nested folders remain)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        await cloudinary.api.delete_folder(prefix);
    }
    catch {
        // Ignore
    }
}
