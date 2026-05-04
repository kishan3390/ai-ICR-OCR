import { env } from "./config/env.js";
import { configureCloudinary } from "./services/cloudinary.js";
import { buildApp } from "./app.js";
import { connectMongo } from "./mongoConnect.js";

configureCloudinary();

const app = await buildApp();
await connectMongo();
await app.listen({ port: env.port, host: "0.0.0.0" });
console.log(`API http://localhost:${env.port}`);
