# Deploy DoorKnockMap HOMEWORKS backend with Render

## Before starting

The GitHub Pages door map is public static code. The REST API backend is a **separate web service** with a persistent encrypted data directory. This repository contains `render.yaml` and the `api/` source; secrets are not stored in GitHub.

**Budget:** Render paid web service currently starts at about **$7/month**, plus persistent SSD storage **$0.25/GB/month**, before potential usage charges. The blueprint selects the minimum paid compute plan (0.5c-512mb), 1 GB persistent disk. Review exact charges in Render before creating the service. Render Free web services cannot attach persistent disks, and should NOT be used for rotating OAuth tokens.

## 1. Create your account and connect GitHub

1. Go to https://dashboard.render.com/register . Create a Render account (or Sign up with GitHub).
2. Authorize Render to access only your `ethansmit1224-crypto/doorknockmap` repo if it offers that choice.
3. From Render Dashboard select **New > Blueprint**.
4. Choose `ethansmit1224-crypto/doorknockmap`, branch `main`, and `render.yaml` (at the repository root).
5. **Review the paid-service and disk charges**. Do not approve billing unless you want them.

## 2. Supply required environment values privately in Render

The blueprint will prompt for these two environment variables. Do **not** paste them in GitHub or this chat:

- `D2D_OWNER_USER_ID`: sign into your DoorKnockMap site; open `quote.html` > **Settings** > **Copy my login ID**. Paste the UUID into Render's private environment input.
- `D2D_ADMIN_PIN`: create a unique long private owner PIN or password. This is required for editing prices. Store it in your password manager.

`D2D_TOKEN_ENCRYPTION_KEY` is created automatically by Render, so do **not** regenerate it on future deployments. This encrypts the rotating HOMEWORKS OAuth tokens stored on the persistent disk. If you lose/change it, your stored tokens become unreadable and must be reconnected.

Other public project configuration comes from `render.yaml`. Never add a HOMEWORKS password, OAuth token, secret keys, or a Supabase service-role key to the repository.

If the Blueprint fails due to payment method, environment values, or availability, check the Render dashboard and complete that setup before retrying. Do not delete your GitHub Pages map.

## 3. Confirm backend is live

When Render reports the service as live, copy its actual HTTPS URL, e.g. `https://mn-lawn-pros-d2d-api.onrender.com` (your exact assigned hostname may vary).

Open `<YOUR_RENDER_URL>/health` in a browser. It should show `{"ok":true}`. This only confirms the **API server is running**—not HOMEWORKS access.

## 4. Point Quick Quote at Render

1. Open the published DoorKnockMap website and sign into its **Account** tab.
2. Tap a house > **Quick Quote | Leaf + Snow** (or open your `quote.html` directly).
3. In **Settings**, enter your actual Render HTTPS origin (no ending slash/path), and tap **Save backend URL**.
4. Tap **Refresh status**. You should see that the API responds, but HOMEWORKS is not authorized yet.
5. Tap **Connect HOMEWORKS** and **Open secure HOMEWORKS sign-in**. Authorize only on the official `api.home.works` / HOMEWORKS sign-in flow.
6. Return to Settings and tap **Test connection**. This runs only a read-only GraphQL connectivity query.

HOMEWORKS requires an eligible Enterprise account or active Growth API trial; your subscription must support the API.

## 5. Important: sending real customer estimates is NOT enabled yet

HOMEWORKS production GraphQL introspection is disabled. Customer lookup/creation, property lookup/creation, estimate creation and sending need verified operations from HOMEWORKS' current SDL schema before enabling real writes. The API deliberately returns a setup error until that mapping has been checked. **OAuth-connected does not mean estimates are sent.**

Ask HOMEWORKS support for the current SDL export and exact operations for finding/creating customers and properties, creating estimates (with tax-inclusive snow pricing) and emailing/texting them. The private `api/config/homeworks-operations.json` schema mapping is intentionally NOT in the public repository. Handle that configuration privately with the server owner.

## 6. Operational safety

- Do not share your Render account password, HOMEWORKS login, JWTs, PINs, or encryption key here.
- Keep the disk mounted at `/var/data` permanently: HOMEWORKS client registration, tokens, catalog changes and request safeguards live there.
- If you change your GitHub Pages domain, update `D2D_ALLOWED_ORIGINS` privately in Render before quoting.
- Before live use, create a test customer with your own email/phone; confirm no duplicates and verify snow tax, amounts, delivery outcomes, and persistence across a Render redeploy.
