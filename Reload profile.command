#!/bin/zsh -l
# Double-click after editing apps/web/seed/owner/* to push profile, answers and story bank into the running app.
cd "$(dirname "$0")"
curl -s -o /dev/null http://localhost:3000 || { echo "Kestrel isn't running. Start it with 'Start Kestrel.command' first."; read; exit 1; }
npm run seed -w @kestrel/web -- seed/owner && echo "Profile reloaded. You can close this window."
