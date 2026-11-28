# Render setup — free Zapier/HOMEWORKS backend

**Use the current free hosting instructions:** [FREE_ZAPIER_SETUP.md](FREE_ZAPIER_SETUP.md).

This repository now uses the **Render Free** web service defined in [render.yaml](render.yaml):
- `rootDir: free-api`
- `plan: free`
- No persistent paid disk
- Private Supabase tables hold quote/customer state across free server restarts
- HOMEWORKS customer + draft estimate actions run through Zapier SDK
- You must manually review and send the estimate in HOMEWORKS

The older `api/` GraphQL server was an experimental paid-disk integration and is **not** deployed by the current blueprint. Do **not** follow archived instructions to select a paid starter plan or add a persistent disk for this free setup.

Before enabling real writes, connect your own HOMEWORKS Growth account in Zapier, execute [free-api/setup.sql](free-api/setup.sql) in your existing Supabase project, configure **private** Render environment variables, and complete a read-only action test. The default `ZAPIER_LIVE_WRITES=false` is intentional.
