> **NOVEMBER 29, 2026 — ACTUAL BLANK-ESTIMATE ROOT CAUSE FOUND; LIVE WRITES STILL PAUSED:** The connected HOMEWORKS Zapier Create Estimate JSON schema requires `line_item_group` as a **top-level array of objects**. Previous code incorrectly flattened `item_name`, `item_quantity` and `item_rate` into top-level fields. HOMEWORKS created real **blank** estimates, then Zapier reported `Response needs to be JSON, form-urlencoded or parsed in middleware`. We fixed the request shape to `{customer: "10001", line_item_group: [{item_name: "Final leaf cleanup", item_quantity: 1, item_rate: 220, ...}]}` using the live field keys and validated the shape against the SDK JSON schema. We also deleted obsolete code that used customer-visible estimate notes. **This is verified with synthetic tests, not with a new live HOMEWORKS write.** The response-parser error may be a separate HOMEWORKS integration defect. The backend defaults to `estimateCreationPaused=true` until production mode is selected in Render. Use read-only diagnostics until one controlled test is agreed. Also keep `ZAPIER_LIVE_WRITES=false` and `D2D_MANUAL_WRITE_APPROVAL=locked`. Review/remove old unsent duplicates directly inside HOMEWORKS.

## Controlled final verification (one attempt only)

**Status:** The HOMEWORKS Create Estimate action's required `line_item_group` array is now mapped correctly and passed the read-only action test. The separate Zapier response-parsing problem could persist even if the draft is populated.

The **normal** `POST /api/quotes` route stays paused while `D2D_HOMEWORKS_MODE` is unset or set to `test`. For exactly ONE test estimate:
1. In Render, leave `D2D_HOMEWORKS_MODE` unset or set it to `test`, then set `ZAPIER_LIVE_WRITES=true` and `D2D_MANUAL_WRITE_APPROVAL=approved` and deploy. This arms only the special `POST /api/homeworks/one-time-test` endpoint, not normal production quoting.
2. In DoorKnockMap Quick Quote, sign in as the owner. You should see **One-time CRM test armed**.
3. Use the **same phone/email** as the existing test customer, with the standalone **Final leaf cleanup** preset priced **$220**. No snow, custom prices, or same-street add-on. Mark homeowner estimate contact consent as appropriate.
4. Review Estimate and enter your existing **owner PIN** in the confirmation modal. Click **Attempt ONE test estimate** **once**.
5. The backend checks owner auth/PIN, fixed $220 payload, an existing customer indexed in private Supabase, and one globally reserved UUID (database unique PK). It **never calls Create Customer**, sends no estimate, and it cannot call the Zapier Create Estimate action a second time through this endpoint, even if the action succeeds in HOMEWORKS but Zapier returns a parse error.
6. Inspect the newest estimate on that existing customer in HOMEWORKS: **Final leaf cleanup**, quantity 1, rate **$220**, total correct, no visible internal notes, and **not sent**. Do not retry, even if the app says `review_required`.
7. Return Render switches to `ZAPIER_LIVE_WRITES=false` and `D2D_MANUAL_WRITE_APPROVAL=locked` and save/deploy. Keep production paused until the confirmed result has been reviewed.

**No automatic sends:** The backend invokes only Create Estimate; existing HOMEWORKS automations could still react to a new estimate. Keep the test record under your own contact details and review any automatic notifications.

--- 

# Free HOMEWORKS estimate connection for DoorKnockMap

This is a separate, free-tier deployment of the customer/estimate backend. It **does not** use the paid HOMEWORKS GraphQL API and **does not** send emails or SMS. It creates a customer and then one HOMEWORKS draft estimate per selected service using Zapier's Homeworks actions. You manually send estimates from HOMEWORKS.

## Before setting up

- Your existing DoorKnockMap GitHub Pages and Supabase user login stay as-is.
- You need a Zapier Free account, your existing HOMEWORKS Growth account, access to your DoorKnockMap Supabase project, and a Render Free account.
- Zapier's SDK is in open beta. Starting **December 1, 2026**, successful actions count toward your **100-task/month** Zapier Free allowance. A brand-new customer + one estimate normally uses 2 tasks; a saved customer + one estimate normally uses 1. Leaf + snow for a new customer normally uses 3. Failures and extra actions can change usage.
- Render's free server sleeps after inactivity; the first quote after it sleeps can be slow.
- No API connection or live writes have yet been activated on your accounts.

## 1. Create the private Supabase tables (required)

In your EXISTING DoorKnockMap Supabase project (the one already used by your map), open **SQL Editor**, create a new query, paste the COMPLETE contents of [free-api/setup.sql](free-api/setup.sql), and run it once. These tables are *private* and cannot be read by public browser users. Do not change the existing \`doors\` table.

In Supabase **Settings > API Keys > Publishable and secret API keys**, reveal/copy the server-only **secret key** beginning `sb_secret_`. If your older project has no secret key yet, create one in that same section. Paste it directly into the private Render environment variable `D2D_SUPABASE_SERVICE_ROLE_KEY` (the original variable name is retained for backwards compatibility, but the backend now also accepts modern `sb_secret_` values). **Never put this key in GitHub, this chat, or DoorKnockMap.** The normal publishable key is already in the browser app and is safe to expose.

## 2. Connect HOMEWORKS to a free Zapier account (required)

Go to https://zapier.com/app/assets/connections and sign up for Zapier Free, if needed. Click **Add connection**, search for **HOMEWORKS**, and authorize your existing HOMEWORKS account. This is Zapier's app-level connection; it does not require purchasing HOMEWORKS Enterprise API access.

## 3. Create credentials for your private Node service (required)

The secure server needs a **Zapier SDK client ID and secret**. On your Mac, open Terminal. If Node.js is not installed, install current Node.js from https://nodejs.org first. Then run:

    npx -y @zapier/zapier-sdk-cli login
    npx -y @zapier/zapier-sdk-cli list-connections homeworks
    npx -y @zapier/zapier-sdk-cli create-client-credentials "MN Lawn Pros D2D"

Follow the Zapier login/authorization prompts in your own browser. Save the resulting client ID and client secret **privately** in a password manager and later in Render Environment (never in GitHub or chat).

Useful optional commands if an action fails or the field mapping changes:

    npx -y @zapier/zapier-sdk-cli list-actions homeworks
    npx -y @zapier/zapier-sdk-cli list-action-input-fields homeworks write create_customer
    npx -y @zapier/zapier-sdk-cli list-action-input-fields homeworks write create_estimate

The last two example commands assume Zapier's live catalog uses those keys; always use the exact keys returned by list-actions.

## 4. Create a FREE Render service

Open https://dashboard.render.com/register and sign in with GitHub. Connect the repository \`ethansmit1224-crypto/doorknockmap\`. From the Render Dashboard select **New > Blueprint**, point it to branch \`main\` after the free-backend changes have been merged, and review the repository-root \`render.yaml\`.

**Do not approve any plan that asks you to add a paid disk.** The new \`render.yaml\` uses \`plan: free\`, \`rootDir: free-api\` and NO disk.

When Render asks for private variables, add:

- \`D2D_OWNER_USER_ID\`: sign in to DoorKnockMap, open **Quick Quote > Settings > Copy my login ID** and use that ID.
- \`D2D_ADMIN_PIN\`: a long random password used only to change prices.
- \`D2D_SUPABASE_SERVICE_ROLE_KEY\`: the private project key from Supabase.
- \`ZAPIER_CLIENT_ID\`: the SDK client ID from Step 3.
- \`ZAPIER_CLIENT_SECRET\`: the SDK client secret from Step 3.

The blueprint already supplies the other public values. The server starts with \`ZAPIER_LIVE_WRITES=false\` for safety.

## 5. Check the backend before allowing writes

When Render says **Live**, open your HTTPS service URL followed by \`/health\`; you should see \`{"ok":true,...}\`.

Go to your published DoorKnockMap map, sign in under Account, open a house's Quick Quote, go to **Settings**, paste the Render HTTPS origin into **Backend HTTPS URL**, and click **Save URL & check**. Click **Test Zapier actions**. This discovery operation does **not** create customers or estimates.

If it fails, check the Zapier HOMEWORKS connection and the client ID/secret in Render. The backend never auto-sends an estimate.

**Safety-lock note:** Until both values above are explicitly enabled in Render, the CRM **cannot create customer or estimate records**, even if one flag was accidentally left on. Keep `D2D_MANUAL_WRITE_APPROVAL=locked` when you stop working. You must manually review the next draft before sending it.

## 6. Turn on *draft creation* only after testing

After confirming in HOMEWORKS that the protected test created exactly one correctly populated, unsent draft, set these values in the Render service’s Environment settings:

    D2D_HOMEWORKS_MODE=production
    ZAPIER_LIVE_WRITES=true
    D2D_MANUAL_WRITE_APPROVAL=approved

Save and deploy. Open the Quick Quote Settings and verify the badge reports **CRM draft creation active**.

**First production quote:** Use your own contact details and one package. Confirm that HOMEWORKS has one draft with the correct customer, property, quantity, price, and tax. Review it before sending from HOMEWORKS. If Zapier reports an uncertain result, check HOMEWORKS before submitting again.

For 2-car, 3-car and 4+-car snow packages, the total price includes taxes; the integration sets Zapier's line-item tax percent to 0 and asks you to verify HOMEWORKS did not add taxes automatically.

## Important limitations

- An existing HOMEWORKS customer created before this integration might be duplicated: the first version deduplicates customers **created by this app**, by hashed phone/email within Supabase. Test using a contact NOT already in HOMEWORKS. We can add the Zapier Find Customer action if your linked account exposes a reliable email lookup.
- One HOMEWORKS estimate action supports **one line item**. Leaf + snow produces TWO separate draft estimates.
- No SMS or email is sent automatically. Manual send in HOMEWORKS is part of the expected workflow.
- **Correct line items (required nested input):** HOMEWORKS Create Estimate accepts one line item per estimate. The SDK JSON schema requires `line_item_group` as an array: `{ customer: customerId, line_item_group: [{item_name: service, item_quantity: 1, item_rate: price, item_description: scope, item_tax_percent: 0}] }`. Root-level `item_name`, `item_quantity` and `item_rate` are **invalid** for this action. The customer-visible `estimate_notes` field is **never populated** by this integration.
- **Verify before sending:** The Zapier action can report success without proving the HOMEWORKS estimate actually contains the expected item/total. Open the draft and visually confirm the service name, quantity, price, and taxes. If a line item is absent, turn `ZAPIER_LIVE_WRITES=false` and inspect the Zapier action schema; do NOT send a notes-only estimate.
- **Old malformed test drafts:** The change does not update or remove drafts already created in HOMEWORKS. Manually correct or delete those unsent drafts.
- If a Zapier action times out or the response doesn't include a confirmed HOMEWORKS ID, the server flags **review_required** or **partial**. Inspect HOMEWORKS before trying again. It intentionally does not auto-retry uncertain writes.
- Render Free may sleep and have usage limits. If accounts hit free quotas, new requests may stop; no paid tier is selected automatically.
- SDK is beta, so the exact input fields can change. The backend discovers action keys and fields at runtime rather than hardcoding them, and it fails safely if the schema changes.
- The server's state survives restarts in your existing Supabase project. The old paid backend under \`api/\` is unused; it has not been deleted.
