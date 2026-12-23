# WAHA WhatsApp integration

This project uses the self-hosted WAHA Core API for opted-in order confirmations, order-status notifications, and basic inbound customer support. There is no WAHA subscription in this setup, but you need Docker and an always-on computer/server. WAHA uses an unofficial WhatsApp Web connection; review WhatsApp's terms and WAHA's guidance before using it with a business account.

## Local setup (Windows)

1. Copy `backend/.env.example` to `backend/.env` if you do not already have a backend environment file. Keep existing database and application settings.
2. Generate secrets in PowerShell and put the output in `backend/.env`:

   ```powershell
   node -e "console.log('WAHA_API_KEY=' + require('crypto').randomBytes(32).toString('hex')); console.log('WAHA_WEBHOOK_SECRET=' + require('crypto').randomBytes(32).toString('hex')); console.log('WAHA_DASHBOARD_USERNAME=admin'); console.log('WAHA_DASHBOARD_PASSWORD=' + require('crypto').randomBytes(24).toString('hex'))"
   ```

3. Add the WAHA settings shown in `backend/.env.example` to `backend/.env`. Keep `WAHA_BASE_URL=http://localhost:3001` and `WAHA_HOST_PORT=3001` (so the React frontend can keep port `3000`) and keep the default `WAHA_WEBHOOK_URL` while the backend runs on this Windows machine.
4. From the repository root, start WAHA:

   ```powershell
   docker compose --env-file backend/.env up -d
   ```

5. Start the backend with `cd backend; npm run dev`.
6. Open `http://localhost:3001/dashboard`, sign in with the dashboard credentials, start the `default` session, and scan its QR code using WhatsApp's **Linked devices** feature. Keep the WhatsApp phone and WAHA server connected.
7. Check the `default` session shows `WORKING`. Place a test COD order and opt in to WhatsApp updates. Test inbound support by messaging the linked WhatsApp account with `TRACK <order-id>` or `SUPPORT`.

The checkout checkbox is optional and unchecked by default. WhatsApp order messages are only sent to customers who opt in. Inbound replies use local rules and database lookups; they do not call a paid AI API. Order tracking only returns a status when the sender's phone number matches the phone saved for the order.

## Deploying the backend separately

WAHA must be able to reach the backend's public HTTPS webhook URL. Set `WAHA_WEBHOOK_URL` to `https://<your-backend-host>/api/whatsapp/webhook` and set `WAHA_BASE_URL` in the backend to the reachable WAHA URL. Keep both API and webhook secrets private; do not put them in the frontend or commit `backend/.env`. Do not expose WAHA's port publicly without appropriate network controls.

WAHA itself is open-source/self-hosted, but Docker hosting, an always-on device, internet access, and WhatsApp account costs are not necessarily free. Availability and account restrictions are controlled by WhatsApp and are not guaranteed by this integration.
