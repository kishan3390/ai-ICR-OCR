import type { FastifyInstance } from "fastify";
import {
  User,
  Project,
  Booking,
  Applicant,
  DocumentModel,
  Job,
  ValidationRun,
  ExceptionCase,
} from "../models/index.js";

export async function adminRoutes(app: FastifyInstance) {
  /**
   * POST /admin/reset-demo
   * Admin-only. Deletes ALL data except users with role="admin".
   * Use before each demo to start with a clean slate.
   */
  app.post(
    "/admin/reset-demo",
    { preHandler: [app.authenticate] },
    async (request, reply) => {
      if (!["demo", "development", "test"].includes(process.env.NODE_ENV ?? "")) {
        return reply.status(403).send({ error: "Reset only allowed in demo or development environment" });
      }
      const caller = request.user as { sub: string; role: string };
      if (caller.role !== "admin") {
        return reply.status(403).send({ error: "Admin only" });
      }

      const [
        bookings,
        applicants,
        documents,
        jobs,
        validationRuns,
        exceptions,
        projects,
        nonAdminUsers,
      ] = await Promise.all([
        Booking.deleteMany({}),
        Applicant.deleteMany({}),
        DocumentModel.deleteMany({}),
        Job.deleteMany({}),
        ValidationRun.deleteMany({}),
        ExceptionCase.deleteMany({}),
        Project.deleteMany({}),
        User.deleteMany({ role: { $ne: "admin" } }),
      ]);

      return {
        ok: true,
        deleted: {
          bookings: bookings.deletedCount,
          applicants: applicants.deletedCount,
          documents: documents.deletedCount,
          jobs: jobs.deletedCount,
          validationRuns: validationRuns.deletedCount,
          exceptions: exceptions.deletedCount,
          projects: projects.deletedCount,
          nonAdminUsers: nonAdminUsers.deletedCount,
        },
      };
    }
  );
}
