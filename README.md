# Unified Inbox — Maya's Flower Shop & Apros Wellness Spa

A \$0-to-run omnichannel inquiry inbox built on **Cloudflare Workers + Static Assets + D1 + R2 + Email Workers**.

## Configured Businesses & Channels

- **Maya's Flower Shop**: Website Inquiry Form, Email, Facebook Messenger, Instagram DMs
- **Apros Wellness Spa**: Email, Facebook Messenger, Instagram DMs, WhatsApp Cloud API, Telegram Bot

## Local Development

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **Initialize and seed the local D1 database:**
   ```bash
   npm run db:migrate:local
   npm run db:seed:local
   ```

3. **Build the frontend and start Wrangler locally:**
   ```bash
   npm run build
   npm run dev:worker
   ```
   Open `http://127.0.0.1:8787`.

4. *(Optional)* Enable admin passcode locally by copying `.dev.vars.example` to `.dev.vars`.

## Deploying to Cloudflare (\$0 Free Tier)

1. **Create D1 database and R2 bucket:**
   ```bash
   npx wrangler d1 create unified_inbox_db
   npx wrangler r2 bucket create unified-inbox-media
   ```
2. Put your returned `database_id` into `wrangler.jsonc`.
3. **Apply production migrations & seed:**
   ```bash
   npx wrangler d1 migrations apply unified_inbox_db --remote
   npx wrangler d1 execute unified_inbox_db --remote --file=./migrations/seed.sql
   ```
4. **Set secrets (optional passcode & channel tokens):**
   ```bash
   npx wrangler secret put ADMIN_PASSCODE
   npx wrangler secret put META_VERIFY_TOKEN
   ```
5. **Deploy:**
   ```bash
   npm run deploy
   ```

## Webhook Endpoints

- **Website Form:** `POST /webhooks/website/:externalId` (e.g. `/webhooks/website/mayas-flowers-web`)
- **Meta (FB Messenger & IG):** `GET` & `POST /webhooks/meta`
- **WhatsApp Cloud API:** `GET` & `POST /webhooks/whatsapp`
- **Telegram Bot:** `POST /webhooks/telegram/:externalId`
- **Email:** Bound automatically via the `email()` handler in `src/worker/index.ts` when using Cloudflare Email Routing.
