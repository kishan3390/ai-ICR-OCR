import Fastify, { type FastifyInstance } from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import multipart from "@fastify/multipart";
import { env } from "./config/env.js";
import { authRoutes } from "./routes/auth.js";
import { bookingRoutes } from "./routes/bookings.js";
import { intakeRoutes } from "./routes/intake.js";
import { adminRoutes } from "./routes/admin.js";

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (
      request: import("fastify").FastifyRequest,
      reply: import("fastify").FastifyReply
    ) => Promise<void>;
  }
}

declare module "@fastify/jwt" {
  interface FastifyJWT {
    payload: { sub: string; email: string; role: string };
  }
}

export async function buildApp(options?: { logger?: boolean }): Promise<FastifyInstance> {
  const app = Fastify({ logger: options?.logger ?? true });

  await app.register(cors, {
    origin: "*",
    credentials: true,
  });

  await app.register(jwt, { secret: env.jwtSecret });

  app.decorate(
    "authenticate",
    async function (request: import("fastify").FastifyRequest, reply: import("fastify").FastifyReply) {
      try {
        await request.jwtVerify();
      } catch {
        return reply.status(401).send({ error: "Unauthorized" });
      }
    }
  );

  await app.register(multipart, {
    limits: {
      fileSize: 25 * 1024 * 1024,
      files: 101,
    },
  });

  await app.register(async (f) => {
    await authRoutes(f);
  });
  await app.register(async (f) => {
    await bookingRoutes(f);
  });
  await app.register(async (f) => {
    await intakeRoutes(f);
  });
  await app.register(async (f) => {
    await adminRoutes(f);
  });

  app.get("/health", async () => ({ ok: true }));

  return app;
}
