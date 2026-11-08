#!/bin/zsh -l
# Double-click to run Kestrel locally: installs, builds the extension, starts the app, loads your profile.
cd "$(dirname "$0")"
if ! command -v node >/dev/null; then echo "Node.js 22+ is not installed. Install it (brew install node) and run this again."; read; exit 1; fi
echo "Node $(node -v)"
# Install when packages are missing or package-lock.json changed since the last install (an update was synced in).
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm install --no-audit --no-fund || { echo "npm install failed"; read; exit 1; }
fi
# A fresh copy has no settings: start from the owner's (no keys in them; add yours to apps/web/.env.local).
[ -f apps/web/.env.local ] || cp apps/web/.env.owner.example apps/web/.env.local
npm run build:ext || { echo "Extension build failed"; read; exit 1; }
npm run build:cli >/dev/null 2>&1 || echo "Note: the command line (packages/cli) did not build; the app still runs."
npm run dev &
DEV=$!
echo "Waiting for http://localhost:3000 ..."
for i in {1..90}; do curl -s -o /dev/null http://localhost:3000 && break; sleep 2; done
npm run seed -w @kestrel/web -- seed/owner && echo "Profile loaded. Sign-in password: apps/web/seed/owner/credentials.local.json"
open http://localhost:3000
echo "Kestrel is running. Close this window (or press Ctrl+C) to stop it."
wait $DEV
