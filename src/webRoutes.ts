import { Router } from "express";
import { page } from "./layout.js";
import {
  countUsers,
  createUser,
  deleteUser,
  findUserByEmail,
  generateTempPassword,
  listUsers,
  requireAdmin,
  requireAuth,
  verifyPassword,
} from "./auth.js";
import { disconnectLocation, listSubAccounts } from "./ghl.js";
import { getState, requestPairingCode, resetWhatsAppSession, sendMessage } from "./whatsapp.js";
import { deleteSetting, getSetting, setSetting } from "./db.js";

const ACTIVE_LOCATION_KEY = "active_location_id";

export const webRouter = Router();

// --- First-run setup: only reachable while there are zero team users ---

webRouter.get("/setup", async (_req, res) => {
  if ((await countUsers()) > 0) {
    res.redirect("/login");
    return;
  }
  res.send(
    page({
      title: "Set up your account",
      nav: false,
      body: `
        <div class="card center-card">
          <h1>Create the first admin account</h1>
          <div class="sub">This is the only time this setup page is available.</div>
          <form class="inline" method="POST" action="/setup" style="flex-direction:column">
            <input type="email" name="email" placeholder="Email" required />
            <input type="password" name="password" placeholder="Password" minlength="8" required />
            <button type="submit">Create admin account</button>
          </form>
        </div>
      `,
    })
  );
});

webRouter.post("/setup", async (req, res) => {
  if ((await countUsers()) > 0) {
    res.redirect("/login");
    return;
  }
  const { email, password } = req.body ?? {};
  if (!email || !password) {
    res.status(400).send("Email and password are required.");
    return;
  }
  const user = await createUser(email, password, "admin");
  (req as any).session.userId = user.id;
  (req as any).session.role = user.role;
  res.redirect("/");
});

// --- Login / logout ---

webRouter.get("/login", async (req, res) => {
  if ((await countUsers()) === 0) {
    res.redirect("/setup");
    return;
  }
  const error = req.query.error ? "Invalid email or password." : null;
  res.send(
    page({
      title: "Log in",
      nav: false,
      body: `
        <div class="card center-card">
          <h1>Log in</h1>
          ${error ? `<div class="error">${error}</div>` : ""}
          <form class="inline" method="POST" action="/login" style="flex-direction:column">
            <input type="email" name="email" placeholder="Email" required />
            <input type="password" name="password" placeholder="Password" required />
            <button type="submit">Log in</button>
          </form>
        </div>
      `,
    })
  );
});

webRouter.post("/login", async (req, res) => {
  const { email, password } = req.body ?? {};
  const user = email ? await findUserByEmail(email) : null;
  if (!user || !(await verifyPassword(password ?? "", user.password_hash))) {
    res.redirect("/login?error=1");
    return;
  }
  (req as any).session.userId = user.id;
  (req as any).session.role = user.role;
  res.redirect("/");
});

webRouter.get("/logout", (req, res) => {
  (req as any).session = null;
  res.redirect("/login");
});

// --- Dashboard (pairing status, test send, message log) ---

webRouter.get("/", requireAuth, async (req, res) => {
  const role = (req as any).session.role;

  let connectedSubAccounts: { id: string; name: string }[] = [];
  let linkError: string | null = null;
  try {
    const result = await listSubAccounts();
    connectedSubAccounts = result.subAccounts.filter((a) => a.connected);
  } catch (err: any) {
    linkError = err.message;
  }
  const activeLocationId = await getSetting(ACTIVE_LOCATION_KEY);
  const activeAccount = connectedSubAccounts.find((a) => a.id === activeLocationId);

  const options = connectedSubAccounts
    .map(
      (a) =>
        `<option value="${a.id}" ${a.id === activeLocationId ? "selected" : ""}>${a.name}</option>`
    )
    .join("");

  res.send(
    page({
      title: "Dashboard",
      role,
      body: `
        <h1>Dashboard</h1>
        <div class="sub">Connection status and message activity for your linked number.</div>

        <div class="card">
          <div>Status: <span id="status" class="status starting">starting</span></div>
          <img id="qr" class="qr" style="display:none" />
          <div id="pairBox" style="display:none;margin-top:14px">
            <div class="sub" style="margin-bottom:8px">
              Can't scan the QR? Link with a phone number instead: enter the number of the WhatsApp you want to link
              (country code first, digits only), press the button, then on that phone open WhatsApp &rarr; Linked devices
              &rarr; Link a device &rarr; "Link with phone number instead" and type the code.
            </div>
            <form class="inline" id="pairForm">
              <input id="pairPhone" placeholder="e.g. 201012345678" />
              <button type="submit" id="pairBtn">Get pairing code</button>
            </form>
            <div id="pairFeedback" style="margin-top:8px;font-size:13px"></div>
            <div id="pairCode" style="font-size:30px;font-weight:700;letter-spacing:4px;margin-top:10px"></div>
          </div>
          <div id="connectedInfo" style="display:none">Connected as <b id="connectedNumber"></b></div>
          ${
            role === "admin"
              ? `<form method="POST" action="/api/reset-whatsapp" style="margin-top:14px">
                   <div class="sub" style="margin-bottom:8px">This disconnects the current number and shows a fresh QR code to scan.</div>
                   <button class="secondary" type="submit">Reset connection / re-pair</button>
                 </form>`
              : ""
          }
        </div>

        <div class="card">
          <div><b>Linked sub-account</b></div>
          <div class="sub" style="margin-bottom:12px">Which sub-account this WhatsApp number's messages are tied to.</div>
          ${linkError ? `<div class="error">Couldn't load sub-accounts: ${linkError}</div>` : ""}
          <div style="margin-bottom:10px">
            Currently linked to: ${activeAccount ? `<b>${activeAccount.name}</b>` : `<span style="color:#98a2b3">Not linked — messages will just echo back until you link one</span>`}
            ${
              activeAccount
                ? ` &middot; <form class="inline" method="POST" action="/api/link-account/unlink" style="display:inline" onsubmit="return confirm('Unlink this sub-account? Messages will echo back until you link a new one.')"><button class="link-btn" type="submit">Unlink</button></form>`
                : ""
            }
          </div>
          <form class="inline" method="POST" action="/api/link-account">
            <select name="locationId" ${connectedSubAccounts.length === 0 ? "disabled" : ""}>
              <option value="">Select a connected sub-account…</option>
              ${options}
            </select>
            <button type="submit" ${connectedSubAccounts.length === 0 ? "disabled" : ""}>Link</button>
          </form>
          ${
            connectedSubAccounts.length === 0
              ? `<div class="sub" style="margin-top:8px">No sub-accounts are connected yet — go to <a class="link" href="/accounts">Sub-accounts</a> and connect one first.</div>`
              : ""
          }
        </div>

        <div class="card">
          <div><b>Send a test message</b></div>
          <form class="inline" id="sendForm">
            <input id="to" placeholder="Recipient number, e.g. 15551234567" />
            <input id="text" placeholder="Message text" />
            <button type="submit" id="sendBtn">Send</button>
          </form>
          <div id="sendFeedback" style="margin-top:10px;font-size:13px"></div>
        </div>

        <div class="card">
          <div><b>Message log</b></div>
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

          document.getElementById('pairBox').style.display = s.status === 'qr' ? 'block' : 'none';
          document.getElementById('pairCode').textContent = s.pairingCode || '';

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
          const to = document.getElementById('to').value.trim();
          const text = document.getElementById('text').value.trim();
          const feedback = document.getElementById('sendFeedback');
          const btn = document.getElementById('sendBtn');

          if (!to || !text) {
            feedback.style.color = '#991b1b';
            feedback.textContent = 'Enter both a recipient number and a message.';
            return;
          }

          btn.disabled = true;
          btn.textContent = 'Sending…';
          feedback.textContent = '';

          try {
            const r = await fetch('/api/send', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ to, text }),
            });
            const data = await r.json().catch(() => ({}));

            if (r.ok) {
              feedback.style.color = '#166534';
              feedback.textContent = 'Sent.';
              document.getElementById('text').value = '';
              refresh();
            } else {
              feedback.style.color = '#991b1b';
              feedback.textContent = 'Failed to send: ' + (data.error || ('HTTP ' + r.status));
            }
          } catch (err) {
            feedback.style.color = '#991b1b';
            feedback.textContent = 'Failed to send: ' + err.message;
          } finally {
            btn.disabled = false;
            btn.textContent = 'Send';
          }
        });

        document.getElementById('pairForm').addEventListener('submit', async (e) => {
          e.preventDefault();
          const phone = document.getElementById('pairPhone').value.trim();
          const feedback = document.getElementById('pairFeedback');
          const btn = document.getElementById('pairBtn');
          feedback.style.color = '#991b1b';
          feedback.textContent = '';
          if (!phone) {
            feedback.textContent = 'Enter the WhatsApp number first.';
            return;
          }
          btn.disabled = true;
          try {
            const r = await fetch('/api/pairing-code', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ phone }),
            });
            const data = await r.json().catch(() => ({}));
            if (r.ok) {
              feedback.style.color = '#166534';
              feedback.textContent = 'Type this code in WhatsApp on that phone:';
              document.getElementById('pairCode').textContent = data.code;
            } else {
              feedback.textContent = data.error || ('HTTP ' + r.status);
            }
          } catch (err) {
            feedback.textContent = err.message;
          } finally {
            btn.disabled = false;
          }
        });

        setInterval(refresh, 1500);
        refresh();
        </script>
      `,
    })
  );
});

webRouter.get("/api/status", requireAuth, (_req, res) => {
  res.json(getState());
});

webRouter.post("/api/pairing-code", requireAuth, async (req, res) => {
  const { phone } = req.body ?? {};
  if (!phone) {
    res.status(400).json({ error: "phone is required" });
    return;
  }
  try {
    res.json({ code: await requestPairingCode(String(phone)) });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

webRouter.post("/api/reset-whatsapp", requireAuth, requireAdmin, async (_req, res) => {
  try {
    await resetWhatsAppSession();
  } catch (err) {
    console.error("Failed to reset WhatsApp session:", err);
  }
  res.redirect("/");
});

webRouter.post("/api/send", requireAuth, async (req, res) => {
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

webRouter.post("/api/link-account", requireAuth, async (req, res) => {
  const { locationId } = req.body ?? {};
  if (!locationId) {
    res.status(400).send("locationId is required");
    return;
  }
  await setSetting(ACTIVE_LOCATION_KEY, locationId);
  res.redirect("/");
});

webRouter.post("/api/link-account/unlink", requireAuth, async (_req, res) => {
  await deleteSetting(ACTIVE_LOCATION_KEY);
  res.redirect("/");
});

// --- Sub-accounts (connect / view installed accounts) ---

webRouter.get("/accounts", requireAuth, async (req, res) => {
  const role = (req as any).session.role;
  let agencyConnected = false;
  let subAccounts: { id: string; name: string; connected: boolean }[] = [];
  let loadError: string | null = null;

  try {
    const result = await listSubAccounts();
    agencyConnected = result.agencyConnected;
    subAccounts = result.subAccounts;
  } catch (err: any) {
    loadError = err.message;
  }

  const rows = subAccounts
    .map(
      (a) => `
        <tr>
          <td>${a.name}</td>
          <td><code class="token">${a.id}</code></td>
          <td>${
            a.connected
              ? `<span class="pill admin">Connected</span>`
              : `<span class="pill member">Not connected</span>`
          }</td>
          <td>${
            a.connected
              ? `<form method="POST" action="/api/accounts/${a.id}/disconnect" onsubmit="return confirm('Disconnect ${a.name.replace(/'/g, "\\'")}? Messages for this sub-account will stop until you reconnect it.')">
                   <button class="danger" type="submit">Disconnect</button>
                 </form>`
              : `<a href="/oauth/install"><button class="secondary">Connect</button></a>`
          }</td>
        </tr>`
    )
    .join("");

  res.send(
    page({
      title: "Sub-accounts",
      role,
      body: `
        <h1>Sub-accounts</h1>
        <div class="sub">Every sub-account on the agency, and whether this integration is connected to it.</div>

        ${
          !agencyConnected && subAccounts.length === 0
            ? `<div class="alert">
                 To list every sub-account on the agency, this app needs to be connected at the agency level once
                 (in addition to connecting individual sub-accounts for messaging).
                 <a href="/oauth/install">Connect the agency</a> — when prompted, choose the "all sub-accounts" / agency-wide option instead of a single sub-account.
               </div>`
            : ""
        }
        ${loadError ? `<div class="error">Couldn't load the sub-account list: ${loadError}</div>` : ""}

        <div class="card">
          <a href="/oauth/install"><button>+ Connect a new sub-account</button></a>
        </div>

        <div class="card">
          <table>
            <thead><tr><th>Name</th><th>Account ID</th><th>Status</th><th></th></tr></thead>
            <tbody>
              ${rows || `<tr><td colspan="4" style="color:#98a2b3">${agencyConnected ? "No sub-accounts found." : "Connect the agency above to see the full list."}</td></tr>`}
            </tbody>
          </table>
        </div>
      `,
    })
  );
});

webRouter.post("/api/accounts/:locationId/disconnect", requireAuth, requireAdmin, async (req, res) => {
  const { locationId } = req.params;
  await disconnectLocation(locationId);
  const activeLocationId = await getSetting(ACTIVE_LOCATION_KEY);
  if (activeLocationId === locationId) {
    await deleteSetting(ACTIVE_LOCATION_KEY);
  }
  res.redirect("/accounts");
});

// --- Team management (admin only) ---

webRouter.get("/team", requireAuth, requireAdmin, async (req, res) => {
  const users = await listUsers();
  const created = req.query.created as string | undefined;
  const tempPassword = req.query.pw as string | undefined;

  const rows = users
    .map(
      (u) => `
        <tr>
          <td>${u.email}</td>
          <td><span class="pill ${u.role}">${u.role}</span></td>
          <td>${new Date(u.created_at).toLocaleDateString()}</td>
          <td>
            ${
              u.id !== (req as any).session.userId
                ? `<form method="POST" action="/team/${u.id}/delete" onsubmit="return confirm('Remove this team member?')">
                     <button class="danger" type="submit">Remove</button>
                   </form>`
                : `<span style="color:#98a2b3">You</span>`
            }
          </td>
        </tr>`
    )
    .join("");

  res.send(
    page({
      title: "Team",
      role: "admin",
      body: `
        <h1>Team</h1>
        <div class="sub">Manage who has access to this dashboard.</div>

        ${
          created && tempPassword
            ? `<div class="alert">Account created for <b>${created}</b>. Temporary password: <code class="token">${tempPassword}</code> — share this with them securely; they should change it after logging in.</div>`
            : ""
        }

        <div class="card">
          <div><b>Add a team member</b></div>
          <form class="inline" method="POST" action="/team">
            <input type="email" name="email" placeholder="Email" required />
            <select name="role">
              <option value="member">Member</option>
              <option value="admin">Admin</option>
            </select>
            <button type="submit">Add</button>
          </form>
        </div>

        <div class="card">
          <table>
            <thead><tr><th>Email</th><th>Role</th><th>Added</th><th></th></tr></thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      `,
    })
  );
});

webRouter.post("/team", requireAuth, requireAdmin, async (req, res) => {
  const { email, role } = req.body ?? {};
  if (!email) {
    res.status(400).send("Email is required.");
    return;
  }
  const tempPassword = generateTempPassword();
  await createUser(email, tempPassword, role === "admin" ? "admin" : "member");
  res.redirect(`/team?created=${encodeURIComponent(email)}&pw=${tempPassword}`);
});

webRouter.post("/team/:id/delete", requireAuth, requireAdmin, async (req, res) => {
  const id = Number(req.params.id);
  if (id === (req as any).session.userId) {
    res.status(400).send("You cannot remove your own account.");
    return;
  }
  await deleteUser(id);
  res.redirect("/team");
});
