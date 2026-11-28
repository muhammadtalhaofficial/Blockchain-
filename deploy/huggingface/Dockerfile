# Hugging Face Spaces (Docker SDK) — VeriFlow backend. 100% free, no card.
#
# This Dockerfile pulls the backend straight from GitHub at build time, so the
# only files you add to your Space are this Dockerfile and README.md. Rebuild
# the Space (Settings → Factory rebuild) to pick up new commits.
FROM python:3.12-slim

RUN apt-get update && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
RUN git clone --depth 1 https://github.com/muhammadtalhaofficial/Blockchain-.git src
WORKDIR /app/src/backend
RUN pip install --no-cache-dir -r requirements.txt

# HF Spaces serves on port 7860. SQLite lives in /tmp (writable; resets on each
# rebuild). For persistence, set VERIFLOW_DATABASE_URL (Neon) in Space secrets.
ENV VERIFLOW_ENV=production \
    VERIFLOW_DB=/tmp/veriflow.db \
    VERIFLOW_PCHAIN_RPC=https://api.avax-test.network/ext/bc/P \
    VERIFLOW_LLM_MODEL=openai/gpt-oss-120b \
    VERIFLOW_SMTP_HOST=smtp.gmail.com \
    VERIFLOW_SMTP_PORT=587 \
    VERIFLOW_SMTP_TLS=starttls

EXPOSE 7860
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "7860"]
