require("dotenv").config();
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Pool } = require("pg");

const app = express();
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.TICKET_DATA_DIR || path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "tickets.json");
const pool = process.env.DATABASE_URL
  ? new Pool({ connectionString: process.env.DATABASE_URL })
  : null;
if (!pool) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DB_FILE)) fs.writeFileSync(DB_FILE, "[]");
}

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: "30kb" }));
app.use(express.static(path.join(__dirname, "public")));

const ticketLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
async function initializeStorage() {
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      category TEXT NOT NULL,
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL,
      replies JSONB NOT NULL DEFAULT '[]'::jsonb
    )
  `);
  if (!fs.existsSync(DB_FILE)) return;
  const legacyTickets = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
  if (!Array.isArray(legacyTickets)) throw new Error("Legacy ticket store must contain a JSON array.");
  if (!legacyTickets.length) return;

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const ticket of legacyTickets) {
      await client.query(`
        INSERT INTO support_tickets
          (id, name, email, category, subject, message, status, created_at, replies)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
        ON CONFLICT (id) DO NOTHING
      `, [ticket.id, ticket.name, ticket.email, ticket.category, ticket.subject,
        ticket.message, ticket.status, ticket.createdAt, JSON.stringify(ticket.replies || [])]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
function readTickets() {
  try { return JSON.parse(fs.readFileSync(DB_FILE, "utf8")); }
  catch { return []; }
}
function writeTickets(items) {
  const tmp = DB_FILE + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(items, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
async function listTickets() {
  if (!pool) return readTickets();
  const { rows } = await pool.query(`
    SELECT id, name, email, category, subject, message, status, created_at, replies
    FROM support_tickets
    ORDER BY created_at DESC
  `);
  return rows.map(row => ({
    id: row.id,
    name: row.name,
    email: row.email,
    category: row.category,
    subject: row.subject,
    message: row.message,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
    replies: row.replies || []
  }));
}
async function createTicket(ticket) {
  if (pool) {
    await pool.query(`
      INSERT INTO support_tickets
        (id, name, email, category, subject, message, status, created_at, replies)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)
    `, [ticket.id, ticket.name, ticket.email, ticket.category, ticket.subject,
      ticket.message, ticket.status, ticket.createdAt, JSON.stringify(ticket.replies)]);
    return;
  }
  const tickets = readTickets();
  tickets.unshift(ticket);
  writeTickets(tickets);
}
async function updateTicketStatus(id, status) {
  if (pool) {
    const result = await pool.query(
      "UPDATE support_tickets SET status = $2 WHERE id = $1 RETURNING id",
      [id, status]
    );
    return result.rowCount > 0;
  }
  const tickets = readTickets();
  const ticket = tickets.find(item => item.id === id);
  if (!ticket) return false;
  ticket.status = status;
  writeTickets(tickets);
  return true;
}
async function addTicketReply(id, reply) {
  if (pool) {
    const result = await pool.query(
      "UPDATE support_tickets SET replies = replies || $2::jsonb WHERE id = $1 RETURNING id",
      [id, JSON.stringify([reply])]
    );
    return result.rowCount > 0;
  }
  const tickets = readTickets();
  const ticket = tickets.find(item => item.id === id);
  if (!ticket) return false;
  ticket.replies.push(reply);
  writeTickets(tickets);
  return true;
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
  const ticket = {
    id: "GT-" + crypto.randomBytes(3).toString("hex").toUpperCase(),
    name, email, category, subject, message,
    status: "Open", createdAt: new Date().toISOString(), replies: []
  };
  try {
    await createTicket(ticket);
  } catch (e) {
    console.error("Ticket storage error:", e.message);
    return res.status(500).json({ error: "Could not save your ticket. Please try again later." });
  }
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

app.get("/api/admin/tickets", adminAuth, async (req, res) => {
  try {
    const tickets = await listTickets();
    res.json({ tickets });
  } catch (e) {
    console.error("Ticket listing error:", e.message);
    res.status(500).json({ error: "Could not load tickets." });
  }
});

app.patch("/api/admin/tickets/:id", adminAuth, async (req, res) => {
  const status = clean(req.body.status, 20);
  if (!["Open", "In progress", "Closed"].includes(status)) return res.status(400).json({ error: "Invalid status." });
  try {
    if (!await updateTicketStatus(req.params.id, status)) return res.status(404).json({ error: "Ticket not found." });
    res.json({ ok: true });
  } catch (e) {
    console.error("Ticket status update error:", e.message);
    res.status(500).json({ error: "Could not update ticket status." });
  }
});

app.post("/api/admin/tickets/:id/replies", adminAuth, async (req, res) => {
  const text = clean(req.body.message, 2000);
  if (text.length < 2) return res.status(400).json({ error: "Reply is too short." });
  const reply = { message: text, createdAt: new Date().toISOString(), author: "GRAND THEATER Support" };
  let ticket;
  try {
    const tickets = await listTickets();
    ticket = tickets.find(item => item.id === req.params.id);
    if (!ticket) return res.status(404).json({ error: "Ticket not found." });
    if (!await addTicketReply(ticket.id, reply)) return res.status(404).json({ error: "Ticket not found." });
  } catch (e) {
    console.error("Ticket reply storage error:", e.message);
    return res.status(500).json({ error: "Could not save reply." });
  }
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
async function startServer(port = PORT) {
  if (pool) {
    pool.on("error", error => console.error("Unexpected PostgreSQL error:", error.message));
  }
  await initializeStorage();
  const server = app.listen(port, () => {
    const address = server.address();
    const listeningPort = address && typeof address === "object" ? address.port : port;
    console.log(`GRAND THEATER running on http://localhost:${listeningPort}`);
  });
  return server;
}

if (require.main === module) {
  startServer().catch(error => {
    console.error("Failed to start GRAND THEATER:", error.message);
    process.exitCode = 1;
  });
}

module.exports = { app, startServer };
