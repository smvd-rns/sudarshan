# Single-Server + GitHub Actions Deployment Guide

## 1. GitHub Repository Secrets
Add these under **GitHub Repo → Settings → Secrets and variables → Actions → New repository secret**:

### Server SSH Secrets (for automatic deploy)
- `SERVER_HOST` — Server IP or domain
- `SERVER_USER` — SSH username (e.g. `ubuntu` or `root`)
- `SERVER_SSH_KEY` — Private SSH key for the server
- `SERVER_PORT` — SSH port (default `22`)
- `SERVER_APP_DIR` — Target folder on the server (e.g. `/var/www/yt-lectures`)

### Application Secrets (written into `.env.production` during build)
- `DATABASE_URL`
- `SESSION_SECRET`
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `NEXT_PUBLIC_APP_URL`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`
- `SUPABASE_SERVICE_ROLE_KEY`
- `NEXT_PUBLIC_SUPABASE_IDKT_URL`
- `NEXT_PUBLIC_SUPABASE_IDKT_ANON_KEY`
- `SUPABASE_IDKT_SERVICE_ROLE_KEY`
- `NEXT_PUBLIC_SUPABASE_YT_URL`
- `NEXT_PUBLIC_SUPABASE_YT_ANON_KEY`
- `SUPABASE_YT_SERVICE_ROLE_KEY`
- `YOUTUBE_API_KEY`
- `YOUTUBE_API_KEY_FALLBACK`
- `CRON_SECRET`
- `SYNC_ENGINE_NAME`
- `NEXT_PUBLIC_VAPID_PUBLIC_KEY`
- `VAPID_PRIVATE_KEY`
- `FIREBASE_SERVICE_ACCOUNT`
- `USE_REMOTE_REDIS` (set `false` for fast single-server in-memory cache)
- `UPSTASH_REDIS_REST_URL` (optional)
- `UPSTASH_REDIS_REST_TOKEN` (optional)

## 2. One-Time Server Setup (Ubuntu/Debian)
1. Install Node.js 20, PostgreSQL, and PM2:
   ```bash
   npm install -g pm2
   mkdir -p /var/www/yt-lectures
   ```
2. Point Nginx/Caddy reverse proxy to `http://127.0.0.1:3100`.
3. Add daily cron on the server for YouTube sync (`0 2 * * *`):
   ```bash
   0 2 * * * curl -s -H "Authorization: Bearer YOUR_CRON_SECRET" http://127.0.0.1:3100/api/admin/youtube/sync-all > /dev/null 2>&1
   ```
4. Push to `main` — GitHub Actions will typecheck, build with your secrets, upload the bundle, and reload PM2 automatically.
