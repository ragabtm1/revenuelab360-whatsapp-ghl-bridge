const BRAND = "Revenue Lab 360 WhatsApp";

export function page(opts: {
  title: string;
  body: string;
  nav?: boolean;
  role?: string;
}) {
  const { title, body, nav = true, role } = opts;
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title} · ${BRAND}</title>
<style>
  * { box-sizing: border-box; }
  body { font-family: -apple-system, system-ui, sans-serif; background: #f4f6f9; margin: 0; padding: 0; color: #1a1f2b; }
  .topbar { background: #111827; color: white; padding: 14px 24px; display: flex; align-items: center; justify-content: space-between; }
  .topbar .brand { font-weight: 700; font-size: 16px; letter-spacing: 0.2px; }
  .topbar nav { display: flex; gap: 20px; }
  .topbar nav a { color: #cbd5e1; text-decoration: none; font-size: 14px; }
  .topbar nav a:hover, .topbar nav a.active { color: white; }
  .topbar .logout { color: #94a3b8; font-size: 13px; text-decoration: none; }
  main { max-width: 880px; margin: 0 auto; padding: 28px 20px 60px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  .sub { color: #667085; margin-bottom: 24px; font-size: 14px; }
  .card { background: white; border-radius: 12px; padding: 20px; margin-bottom: 18px; box-shadow: 0 1px 3px rgba(0,0,0,0.06); border: 1px solid #eef0f3; }
  .status { display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 13px; font-weight: 600; }
  .status.open { background: #dcfce7; color: #166534; }
  .status.qr { background: #fef9c3; color: #854d0e; }
  .status.connecting, .status.starting { background: #e0e7ff; color: #3730a3; }
  .status.closed { background: #fee2e2; color: #991b1b; }
  img.qr { display: block; margin: 16px auto; width: 240px; height: 240px; }
  .msg { padding: 8px 12px; border-radius: 8px; margin-bottom: 6px; font-size: 14px; max-width: 70%; }
  .msg.in { background: #f1f5f9; margin-right: auto; }
  .msg.out { background: #dbeafe; margin-left: auto; text-align: right; }
  .msg .meta { font-size: 11px; color: #888; margin-top: 2px; }
  form.inline { display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap; }
  input, select { flex: 1; min-width: 160px; padding: 9px 10px; border: 1px solid #dde1e7; border-radius: 6px; font-size: 14px; }
  button { padding: 9px 16px; border: none; border-radius: 6px; background: #2563eb; color: white; cursor: pointer; font-size: 14px; font-weight: 600; }
  button.secondary { background: #eef0f3; color: #1a1f2b; }
  button.danger { background: #fee2e2; color: #991b1b; }
  button.link-btn { background: none; color: #991b1b; padding: 0; font-size: 13px; font-weight: 500; text-decoration: underline; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid #eef0f3; }
  th { color: #667085; font-weight: 600; font-size: 12px; text-transform: uppercase; letter-spacing: 0.4px; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 12px; font-weight: 600; }
  .pill.admin { background: #ede9fe; color: #5b21b6; }
  .pill.member { background: #e0f2fe; color: #075985; }
  .alert { background: #fef9c3; border: 1px solid #fde68a; color: #854d0e; padding: 10px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
  .error { background: #fee2e2; border: 1px solid #fecaca; color: #991b1b; padding: 10px 14px; border-radius: 8px; font-size: 13px; margin-bottom: 16px; }
  .center-card { max-width: 380px; margin: 80px auto; }
  a.link { color: #2563eb; text-decoration: none; font-size: 13px; }
  code.token { font-family: monospace; background: #f1f5f9; padding: 2px 6px; border-radius: 4px; }
</style>
</head>
<body>
${
  nav
    ? `<div class="topbar">
  <div class="brand">${BRAND}</div>
  <nav>
    <a href="/">Dashboard</a>
    <a href="/accounts">Sub-accounts</a>
    ${role === "admin" ? `<a href="/team">Team</a>` : ""}
  </nav>
  <a class="logout" href="/logout">Log out</a>
</div>`
    : ""
}
<main>
${body}
</main>
</body>
</html>`;
}
