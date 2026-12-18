# GRAND THEATER

A responsive gaming community website with:
- Gaming / neon visual identity
- Official Discord invite and Google Play game link
- Website-based support ticket submission
- Ticket storage in a local JSON file
- Staff dashboard to view tickets, change status, and reply
- Optional Discord webhook notifications for new tickets and staff replies

## Requirements
- Node.js 18.17+ (Node 20 LTS recommended)
- A hosting provider that supports persistent Node.js applications and writable storage

## Run locally
```bash
npm install
cp .env.example .env
```
Edit `.env` and set a strong `ADMIN_TOKEN` (at least 24 characters). Optionally set `DISCORD_WEBHOOK_URL`.
```bash
npm start
```
Open http://localhost:3000

## Discord integration
1. In Discord, open the server settings.
2. Go to Integrations → Webhooks → New Webhook.
3. Choose a private staff/support channel.
4. Copy the webhook URL and set `DISCORD_WEBHOOK_URL` in the hosting environment.
5. Restart the app.

The webhook posts new ticket details and staff replies to that channel. The website's admin dashboard is accessed by opening the STAFF ACCESS section at the bottom of the website and entering `ADMIN_TOKEN`.

## Deploy
Upload this project or its ZIP to a Node.js host. Set the start command to `npm start`, install dependencies with `npm install`, and configure:
- `ADMIN_TOKEN`
- `DISCORD_WEBHOOK_URL` (optional but recommended)
- `PORT` (usually supplied by the host)

**Important:** use persistent storage for the `data/` directory. The JSON ticket store is suitable for a small initial deployment, but for a busy production service use PostgreSQL or another managed database and add backups. Use HTTPS. Never put webhook URLs or admin tokens in frontend files or share them publicly.

## Current configured links
- Discord: https://discord.gg/gaE2XHtYZ
- Google Play: https://play.google.com/store/apps/details?id=ro.grandtheater_mobile.game

## Notes / next production upgrades
- Email verification and customer email replies
- Discord OAuth sign-in
- File/image attachments with validation and malware scanning
- Persistent managed database, backups, audit log, and role-based staff accounts
- Privacy policy and terms pages
