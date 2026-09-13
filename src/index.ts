import "dotenv/config";
import express from "express";
import cookieSession from "cookie-session";
import { startWhatsApp } from "./whatsapp.js";
import { router } from "./routes.js";
import { webRouter } from "./webRoutes.js";
import { initSchema } from "./db.js";

// Baileys runs its own internal housekeeping (pre-key uploads, session
// maintenance, etc.) as fire-and-forget promises we never see or await. A
// transient timeout talking to WhatsApp's servers in one of those was
// crashing the entire process — taking down the dashboard and the GHL
// delivery webhook along with the WhatsApp socket itself, for something
// Baileys' own reconnect logic already recovers from. Log and keep running.
process.on("unhandledRejection", (err) => {
  console.error("Unhandled rejection (ignored, keeping process alive):", err);
});
process.on("uncaughtException", (err) => {
  console.error("Uncaught exception (ignored, keeping process alive):", err);
});

const app = express();

// /ghl/delivery reads the raw body itself (for signature verification), so
// keep express.json() from consuming it first on that one route.
app.use((req, res, next) => {
  if (req.path === "/ghl/delivery") return next();
  express.json()(req, res, next);
});
app.use(express.urlencoded({ extended: true }));

app.use(
  cookieSession({
    name: "session",
    keys: [process.env.SESSION_SECRET ?? "dev-secret-change-me"],
    maxAge: 30 * 24 * 60 * 60 * 1000,
  })
);

app.use(router);
app.use(webRouter);

const PORT = process.env.PORT ? Number(process.env.PORT) : 3000;

async function main() {
  await initSchema();
  app.listen(PORT, () => {
    console.log(`Dashboard: http://localhost:${PORT}`);
  });
  await startWhatsApp();
}

main().catch((err) => {
  console.error("Fatal startup error:", err);
  process.exit(1);
});
