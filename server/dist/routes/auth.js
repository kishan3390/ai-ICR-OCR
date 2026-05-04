import bcrypt from "bcryptjs";
import { z } from "zod";
import { User } from "../models/index.js";
const LoginBody = z.object({
    email: z.string().email(),
    password: z.string().min(4),
});
export async function authRoutes(app) {
    app.post("/auth/login", async (request, reply) => {
        const body = LoginBody.safeParse(request.body);
        if (!body.success)
            return reply.status(400).send({ error: "Invalid body" });
        const user = await User.findOne({ email: body.data.email.toLowerCase() });
        if (!user)
            return reply.status(401).send({ error: "Invalid credentials" });
        const ok = await bcrypt.compare(body.data.password, user.passwordHash);
        if (!ok)
            return reply.status(401).send({ error: "Invalid credentials" });
        const token = await reply.jwtSign({
            sub: String(user._id),
            role: user.role,
            email: user.email,
        });
        return {
            token,
            user: {
                id: String(user._id),
                email: user.email,
                role: user.role,
                name: user.name,
            },
        };
    });
    app.get("/auth/me", { preHandler: [app.authenticate] }, async (request) => {
        const u = request.user;
        const user = await User.findById(u.sub).lean();
        if (!user)
            return { user: null };
        return {
            user: {
                id: String(user._id),
                email: user.email,
                role: user.role,
                name: user.name,
            },
        };
    });
}
