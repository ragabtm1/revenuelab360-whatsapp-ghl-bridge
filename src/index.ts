import "dotenv/config";
import express from "express";
import cookieSession from "cookie-session";
import { startWhatsApp } from "./whatsapp.js";
import { router } from "./routes.js";
import { webRouter } from "./webRoutes.js";
import { initSchema } from "./db.js";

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
