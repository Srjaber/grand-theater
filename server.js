require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "tickets.json");
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, "[]");

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(express.static(path.join(__dirname, "public")));

const ticketLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
function readTickets() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
  catch { return []; }
}
function writeTickets(items) {
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
function clean(v, max = 2000) {
  return String(v ?? "").replace(/[<>]/g, "").trim().slice(0, max);
}
function adminAuth(req, res, next) {
  const expected = process.env.ADMIN_TOKEN;
  const supplied = req.get("x-admin-token");
  if (!expected || expected.length < 24 || !supplied || supplied.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(401).json({ error: "Unauthorized" });
  }
  next();
}
async function notifyDiscord(ticket) {
  const url = process.env.DISCORD_WEBHOOK_URL;
  if (!url) return;
  const payload = {
    username: "GRAND THEATER Support",
    embeds: [{
      title: `New support ticket · ${ticket.id}`,
      color: 0x8b5cf6,
      fields: [
        { name: "Player", value: ticket.name, inline: true },
        { name: "Email", value: ticket.email, inline: true },
        { name: "Category", value: ticket.category, inline: true },
        { name: "Subject", value: ticket.subject },
        { name: "Message", value: ticket.message.slice(0, 1000) }
      ],
      footer: { text: "Reply to the player from the GRAND THEATER admin dashboard." },
      timestamp: ticket.createdAt
    }]
  };
  try {
    const response = await fetch(url, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(payload)
    });
    if (!response.ok) console.error("Discord webhook failed:", response.status);
  } catch (e) { console.error("Discord notification error:", e.message); }
}

app.get("/api/health", (req, res) => res.json({ ok: true, service: "GRAND THEATER" }));

app.post("/api/tickets", ticketLimiter, async (req, res) => {
  const name = clean(req.body.name, 80);
  const email = clean(req.body.email, 160);
  const category = clean(req.body.category, 60);
  const subject = clean(req.body.subject, 120);
  const message = clean(req.body.message, 3000);
  const website = clean(req.body.website, 200); // honeypot
  if (website) return res.status(200).json({ ok: true });
  if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !subject || message.length < 10 || !["Technical issue", "Account help", "Bug report", "General question"].includes(category)) {
    return res.status(400).json({ error: "Please complete all fields with a valid email and a message of at least 10 characters." });
  }
  const tickets = readTickets();
  const ticket = {
    id: "GT-" + crypto.randomBytes(3).toString("hex").toUpperCase(),
    name, email, category, subject, message,
    status: "Open", createdAt: new Date().toISOString(), replies: []
  };
  tickets.unshift(ticket);
  writeTickets(tickets);
  await notifyDiscord(ticket);
  res.status(201).json({ ok: true, id: ticket.id, message: "Your ticket has been received." });
});

app.post("/api/admin/login", (req, res) => {
  const expected = process.env.ADMIN_TOKEN || "";
  const supplied = String(req.body.token || "");
  if (expected.length < 24 || supplied.length !== expected.length ||
      !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) {
    return res.status(401).json({ error: "Invalid admin token." });
  }
  res.json({ ok: true });
});

app.get("/api/admin/tickets", adminAuth, (req, res) => {
  const tickets = readTickets().map(({ id, name, email, category, subject, message, status, createdAt, replies }) =>
    ({ id, name, email, category, subject, message, status, createdAt, replies }));
  res.json({ tickets });
});

app.patch("/api/admin/tickets/:id", adminAuth, (req, res) => {
  const tickets = readTickets();
  const ticket = tickets.find(t => t.id === req.params.id);
  if (!ticket) return res.status(404).json({ error: "Ticket not found." });
  const status = clean(req.body.status, 20);
  if (!["Open", "In progress", "Closed"].includes(status)) return res.status(400).json({ error: "Invalid status." });
  ticket.status = status;
  writeTickets(tickets);
  res.json({ ok: true });
});

app.post("/api/admin/tickets/:id/replies", adminAuth, async (req, res) => {
  const text = clean(req.body.message, 2000);
  if (text.length < 2) return res.status(400).json({ error: "Reply is too short." });
  const tickets = readTickets();
  const ticket = tickets.find(t => t.id === req.params.id);
  if (!ticket) return res.status(404).json({ error: "Ticket not found." });
  const reply = { message: text, createdAt: new Date().toISOString(), author: "GRAND THEATER Support" };
  ticket.replies.push(reply);
  writeTickets(tickets);
  const webhook = process.env.DISCORD_WEBHOOK_URL;
  if (webhook) {
    try {
      await fetch(webhook, { method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: "GRAND THEATER Support", embeds: [{
          title: `Staff reply · ${ticket.id}`, color: 0x22c55e,
          description: text.slice(0, 1800),
          fields: [{ name: "Player", value: ticket.name, inline: true }, { name: "Email", value: ticket.email, inline: true }]
        }] })
      });
    } catch (e) { console.error("Discord reply notification error:", e.message); }
  }
  res.json({ ok: true });
});

app.get("*", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`GRAND THEATER running on http://localhost:${PORT}`));
