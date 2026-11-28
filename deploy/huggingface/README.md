---
title: VeriFlow Backend
emoji: 🔗
colorFrom: gray
colorTo: blue
sdk: docker
app_port: 7860
pinned: false
---

# VeriFlow Backend (Hugging Face Space)

Free, card-free host for the VeriFlow FastAPI backend.

## How to deploy (≈5 minutes)

1. Create a free **huggingface.co** account (no card required).
2. **New → Space** → **Docker** (blank template). Name it e.g. `veriflow-backend`.
3. In the Space's **Files**, create two files with the contents from this folder
   (`deploy/huggingface/` in the GitHub repo):
   - `Dockerfile`
   - `README.md` (this file)
4. Open **Settings → Variables and secrets** and add these **secrets**:

   | Name | Value |
   |------|-------|
   | `VERIFLOW_SECRET` | any long random string (e.g. run `python -c "import secrets;print(secrets.token_urlsafe(48))"`) |
   | `VERIFLOW_ORIGINS` | your Vercel URL, no trailing slash (e.g. `https://veriflow.vercel.app`) |
   | `VERIFLOW_APP_URL` | the same Vercel URL |
   | `VERIFLOW_ADMINS` | your email |
   | `GROQ_API_KEY` | your Groq key (from local `backend/.env`) |
   | `VERIFLOW_SMTP_USER` | `veriflowofficial@gmail.com` |
   | `VERIFLOW_SMTP_PASSWORD` | your Gmail App Password (from `backend/.env`) |
   | `VERIFLOW_SMTP_FROM` | `veriflowofficial@gmail.com` |
   | `VERIFLOW_DATABASE_URL` | *(optional)* a Neon Postgres URL for persistence |

5. The Space builds and starts. Your backend URL is
   `https://<your-username>-veriflow-backend.hf.space`.
   Check `…/health` → `{"status":"ok", …}`.

## Notes

- Without `VERIFLOW_DATABASE_URL`, data lives in SQLite at `/tmp` and resets on
  rebuild. Set a Neon URL to persist accounts/invoices.
- Free Spaces sleep after ~48h idle and wake on the next request.
- After the backend is live, set `NEXT_PUBLIC_API_BASE` on Vercel to this URL
  and redeploy the frontend.
