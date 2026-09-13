import "dotenv/config";
import express from "express";
import { getState, sendMessage, startWhatsApp } from "./whatsapp.js";
import { router } from "./routes.js";
import { initSchema } from "./db.js";

const app = express();

// /ghl/delivery reads the raw body itself (for signature verification), so
// keep express.json() from consuming it first on that one route.
app.use((req, res, next) => {
  if (req.path === "/ghl/delivery") return next();
  express.json()(req, res, next);
});

app.use(router);

app.get("/api/status", (_req, res) => {
  res.json(getState());
});

app.post("/api/send", async (req, res) => {
  const { to, text } = req.body ?? {};
  if (!to || !text) {
    res.status(400).json({ error: "to and text are required" });
    return;
  }
  try {
    await sendMessage(to, text);
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/", (_req, res) => {
  res.send(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>WhatsApp x GHL — Revenue Lab 360 mockup</title>
<style>
  body { font-family: system-ui, sans-serif; background: #f5f7fa; margin: 0; padding: 24px; color: #1a1a1a; }
  h1 { font-size: 20px; margin-bottom: 4px; }
  .sub { color: #666; margin-bottom: 24px; }
  .card { background: white; border-radius: 12px; padding: 20px; margin-bottom: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
  .status { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; }
  .status.open { background: #dcfce7; color: #166534; }
  .status.qr { background: #fef9c3; color: #854d0e; }
  .status.connecting, .status.starting { background: #e0e7ff; color: #3730a3; }
  .status.closed { background: #fee2e2; color: #991b1b; }
  img.qr { display: block; margin: 16px auto; width: 260px; height: 260px; }
  .msg { padding: 8px 12px; border-radius: 8px; margin-bottom: 6px; font-size: 14px; max-width: 70%; }
  .msg.in { background: #f1f5f9; margin-right: auto; }
  .msg.out { background: #dbeafe; margin-left: auto; text-align: right; }
  .msg .meta { font-size: 11px; color: #888; margin-top: 2px; }
  form { display: flex; gap: 8px; margin-top: 12px; }
  input { flex: 1; padding: 8px; border: 1px solid #ddd; border-radius: 6px; }
  button { padding: 8px 16px; border: none; border-radius: 6px; background: #2563eb; color: white; cursor: pointer; }
</style>
</head>
<body>
  <h1>WhatsApp ⇄ GHL — Revenue Lab 360 mockup</h1>
  <div class="sub">Local prototype. Proves WhatsApp pairing + inbound/outbound messaging. GHL side not wired yet.</div>

  <div class="card">
    <div>Status: <span id="status" class="status starting">starting</span></div>
    <img id="qr" class="qr" style="display:none" />
    <div id="connectedInfo" style="display:none">Connected as <b id="connectedNumber"></b></div>
  </div>

  <div class="card">
    <div><b>Send a test message</b> (simulates a GHL "Send WhatsApp Message" workflow action)</div>
    <form id="sendForm">
      <input id="to" placeholder="Recipient number, e.g. 15551234567" />
      <input id="text" placeholder="Message text" />
      <button type="submit">Send</button>
    </form>
  </div>

  <div class="card">
    <div><b>Message log</b> (this is what would populate the GHL "WhatsApp" conversation channel)</div>
    <div id="messages"></div>
  </div>

<script>
async function refresh() {
  const r = await fetch('/api/status');
  const s = await r.json();

  const statusEl = document.getElementById('status');
  statusEl.textContent = s.status;
  statusEl.className = 'status ' + s.status;

  const qrEl = document.getElementById('qr');
  if (s.qrDataUrl) {
    qrEl.src = s.qrDataUrl;
    qrEl.style.display = 'block';
  } else {
    qrEl.style.display = 'none';
  }

  const connectedInfo = document.getElementById('connectedInfo');
  if (s.connectedNumber) {
    connectedInfo.style.display = 'block';
    document.getElementById('connectedNumber').textContent = s.connectedNumber;
  } else {
    connectedInfo.style.display = 'none';
  }

  const msgs = document.getElementById('messages');
  msgs.innerHTML = s.messages.map(m => \`
    <div class="msg \${m.direction}">
      \${m.text}
      <div class="meta">\${m.direction === 'in' ? 'from ' + m.from : 'to ' + m.from} · \${new Date(m.timestamp).toLocaleTimeString()}</div>
    </div>
  \`).join('');
}

document.getElementById('sendForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const to = document.getElementById('to').value;
  const text = document.getElementById('text').value;
  await fetch('/api/send', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ to, text }),
  });
  document.getElementById('text').value = '';
  refresh();
});

setInterval(refresh, 1500);
refresh();
</script>
</body>
</html>`);
});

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
