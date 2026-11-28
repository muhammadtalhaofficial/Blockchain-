# Deploying VeriFlow (Vercel + Render)

This deploys the **Next.js frontend to Vercel** and the **FastAPI backend +
PostgreSQL to Render**. The repo already contains everything you need:
`render.yaml` (the Render blueprint) and the frontend under `frontend/`.

> Order matters only a little: deploy the **frontend first** to learn its URL,
> then the **backend** (which needs that URL for CORS), then point the frontend
> at the backend. Steps below do exactly that.

---

## 1. Frontend → Vercel

1. Go to **vercel.com** → **Add New… → Project** → import the GitHub repo
   `muhammadtalhaofficial/Blockchain-`.
2. **Root Directory:** click *Edit* and set it to **`frontend`**. Framework
   should auto-detect as **Next.js**.
3. **Environment Variables** — add these (all are public `NEXT_PUBLIC_*` values,
   no secrets):

   | Key | Value |
   |-----|-------|
   | `NEXT_PUBLIC_API_BASE` | `https://PLACEHOLDER` (update in step 3) |
   | `NEXT_PUBLIC_FUJI_RPC` | `https://api.avax-test.network/ext/bc/C/rpc` |
   | `NEXT_PUBLIC_REGISTRY_ADDRESS` | `0xac6A93C5B7e3c4047610A0d04CD580433ae8a7f1` |
   | `NEXT_PUBLIC_USDC_ADDRESS` | `0x5f5c8322D11673c75848c4B235d69739CAd37233` |
   | `NEXT_PUBLIC_USDC_VAULT_ADDRESS` | `0x6769E8d0944c33afb1169e24420C85BbD1FDB48C` |

4. **Deploy.** When it finishes, copy the URL, e.g. `https://veriflow-xxxx.vercel.app`.
   You'll need it in the next step. (The app loads even though the backend isn't
   up yet — it just can't talk to the API until step 3.)

---

## 2. Backend → Render (free web service) + Neon Postgres

Render's **managed Postgres needs a paid plan** (it asks for a card), so we host
the database on **Neon** (free, no card) and run only the free web service on
Render. First get a Neon connection string:

- Go to **neon.tech** → your project → **Connection Details** → copy the
  connection string (it already includes `?sslmode=require`). Use the **pooled**
  host. It looks like `postgresql://user:pass@ep-xxx-pooler.region.aws.neon.tech/veriflow?sslmode=require`.

Then deploy the backend:

1. Go to **render.com** → **New → Blueprint** → connect the same GitHub repo.
   Render detects **`render.yaml`** and shows just the web service
   (`veriflow-backend`) — **no database, so no card prompt**.
2. It will prompt for the `sync: false` values — fill these in:

   | Key | Value |
   |-----|-------|
   | `VERIFLOW_DATABASE_URL` | your Neon connection string (leave blank to use SQLite, which resets on redeploy) |
   | `VERIFLOW_ORIGINS` | your Vercel URL from step 1, e.g. `https://veriflow.vercel.app` |
   | `VERIFLOW_APP_URL` | the same Vercel URL (used in email links) |
   | `VERIFLOW_ADMINS` | your admin email, e.g. `you@example.com` |
   | `GROQ_API_KEY` | your Groq key (`gsk_…`) |
   | `VERIFLOW_SMTP_USER` | `veriflowofficial@gmail.com` |
   | `VERIFLOW_SMTP_PASSWORD` | your Gmail **App Password** (16 chars) |
   | `VERIFLOW_SMTP_FROM` | `veriflowofficial@gmail.com` |

   `VERIFLOW_SECRET` is generated automatically — leave it alone.
3. **Apply.** Render builds the service, creates the schema on first boot
   (on Neon), and serves it at e.g. `https://veriflow-backend.onrender.com`.
   Check `https://<backend>/health` returns `{"status":"ok", … "dialect":"postgres"}`.

> **Free-tier note:** Render free web services sleep after ~15 min idle and
> cold-start in ~50s on the next request. Fine for a demo; upgrade for always-on.

---

## 3. Point the frontend at the backend

1. Back in **Vercel → Project → Settings → Environment Variables**, change
   `NEXT_PUBLIC_API_BASE` to your Render backend URL
   (e.g. `https://veriflow-backend.onrender.com`).
2. **Redeploy** the frontend (Deployments → ⋯ → Redeploy) so the new value is
   baked into the build.

Done. Open your Vercel URL — register an account, check the verification email
arrives, connect a wallet, and use the live Fuji contracts.

---

## Checklist

- [ ] Vercel project root = `frontend`, Next.js detected
- [ ] Vercel env vars set (API base updated in step 3)
- [ ] Render blueprint applied; Postgres + web service created
- [ ] Render secrets set (`VERIFLOW_ORIGINS`, SMTP, Groq, admins)
- [ ] `GET /health` → `"dialect":"postgres"`
- [ ] Registration email arrives from the deployed backend
- [ ] `VERIFLOW_ORIGINS` exactly matches the Vercel URL (no trailing slash)

## Troubleshooting

- **Backend won't start** → it fails fast in production if `VERIFLOW_ORIGINS` is
  unset or `*`. Set it to your exact Vercel origin.
- **CORS errors in the browser** → `VERIFLOW_ORIGINS` must match the frontend
  origin exactly (scheme + host, no trailing slash).
- **No emails** → re-check `VERIFLOW_SMTP_PASSWORD` is the 16-char Gmail App
  Password, not the account password.
- **Data resets** → make sure `VERIFLOW_DATABASE_URL` is set (it is, via the
  blueprint). `GET /health` should report `"dialect":"postgres"`, not `sqlite`.
