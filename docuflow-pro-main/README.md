# Booking Approval Hub — Web (Vite)

This folder is the **React frontend** only. The **API** lives next to it at **`../server/`**.

## Run from repo root (recommended)

From the parent folder `new ocr/`:

```bash
npm install
npm run install:all
npm run dev
```

This starts the API (`../server`) and this app together.

## Run UI only

```bash
npm run dev
```

Ensure `../server` is running separately if you need API calls, and set `VITE_API_URL` in `.env` (see `.env.example`).

## Env

Copy `.env.example` to `.env`:

- `VITE_API_URL=http://localhost:3000`

## Build

```bash
npm run build
```

For full setup (MongoDB, seed, Cloudinary, OpenRouter), see **`../README.md`**.
