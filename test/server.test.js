const { after, before, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "grand-theater-test-"));
const previousDataDir = process.env.TICKET_DATA_DIR;
const previousAdminToken = process.env.ADMIN_TOKEN;
const previousDatabaseUrl = process.env.DATABASE_URL;
process.env.TICKET_DATA_DIR = dataDir;
process.env.ADMIN_TOKEN = "test-admin-token-with-at-least-24-chars";
process.env.DATABASE_URL = "";

const { startServer } = require("../server");
let server;
let baseUrl;

before(async () => {
  server = await startServer(0);
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (previousDataDir === undefined) delete process.env.TICKET_DATA_DIR;
  else process.env.TICKET_DATA_DIR = previousDataDir;
  if (previousAdminToken === undefined) delete process.env.ADMIN_TOKEN;
  else process.env.ADMIN_TOKEN = previousAdminToken;
  if (previousDatabaseUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = previousDatabaseUrl;
});

test("serves the migrated frontend and preserves support ticket workflows", async () => {
  const health = await fetch(`${baseUrl}/api/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { ok: true, service: "GRAND THEATER" });

  const page = await fetch(baseUrl);
  assert.equal(page.status, 200);
  assert.match(await page.text(), /GRAND THEATER \| Official/);
  assert.equal((await fetch(`${baseUrl}/styles.css`)).status, 200);
  assert.equal((await fetch(`${baseUrl}/app.js`)).status, 200);

  const unauthorized = await fetch(`${baseUrl}/api/admin/tickets`);
  assert.equal(unauthorized.status, 401);

  const login = await fetch(`${baseUrl}/api/admin/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token: process.env.ADMIN_TOKEN })
  });
  assert.equal(login.status, 200);

  const submission = await fetch(`${baseUrl}/api/tickets`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      name: "Player One",
      email: "player@example.com",
      category: "Bug report",
      subject: "Test issue",
      message: "This is a test support message."
    })
  });
  assert.equal(submission.status, 201);
  const { id } = await submission.json();
  assert.match(id, /^GT-[A-F0-9]{6}$/);

  const headers = { "x-admin-token": process.env.ADMIN_TOKEN, "content-type": "application/json" };
  const invalidStatus = await fetch(`${baseUrl}/api/admin/tickets/${id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "Unknown" })
  });
  assert.equal(invalidStatus.status, 400);

  const statusUpdate = await fetch(`${baseUrl}/api/admin/tickets/${id}`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ status: "In progress" })
  });
  assert.equal(statusUpdate.status, 200);

  const shortReply = await fetch(`${baseUrl}/api/admin/tickets/${id}/replies`, {
    method: "POST",
    headers,
    body: JSON.stringify({ message: "x" })
  });
  assert.equal(shortReply.status, 400);

  const reply = await fetch(`${baseUrl}/api/admin/tickets/${id}/replies`, {
    method: "POST",
    headers,
    body: JSON.stringify({ message: "We are looking into this." })
  });
  assert.equal(reply.status, 200);

  const inbox = await fetch(`${baseUrl}/api/admin/tickets`, { headers });
  assert.equal(inbox.status, 200);
  const { tickets } = await inbox.json();
  assert.equal(tickets.length, 1);
  assert.equal(tickets[0].status, "In progress");
  assert.equal(tickets[0].replies[0].message, "We are looking into this.");
});
