import type { IncomingMessage, ServerResponse } from "node:http";
import { configureCloudinary } from "../src/services/cloudinary.js";
import { buildApp } from "../src/app.js";
import { connectMongo } from "../src/mongoConnect.js";

let bootPromise:
  | Promise<{ app: Awaited<ReturnType<typeof buildApp>> }>
  | null = null;

async function boot() {
  if (!bootPromise) {
    bootPromise = (async () => {
      configureCloudinary();
      const app = await buildApp({ logger: false });
      await connectMongo();
      await app.ready();
      return { app };
    })();
  }
  return bootPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const { app } = await boot();
  app.server.emit("request", req, res);
}

