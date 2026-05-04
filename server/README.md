# Booking Approval Hub — API

Fastify + MongoDB. Used by the web app in **`../docuflow-pro-main/`**.

## Env

Copy `.env.example` to `.env` and fill values. Minimum: `MONGODB_URI`, `JWT_SECRET`.  
Cloudinary + OpenRouter are required for uploads / AI extraction in production demos.

## Scripts

| Script | Command |
|--------|---------|
| Dev | `npm run dev` |
| Seed | `npm run seed` |
| Build | `npm run build` |

From the **workspace root** (`new ocr/`), use `npm run seed` or `npm run dev` to run API + web together.
