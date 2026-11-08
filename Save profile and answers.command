#!/bin/zsh -l
# Double-click while Kestrel is running to save your current profile and saved answers into apps/web/seed/owner,
# so the next fresh copy (or the next job search) starts with them. Commit the folder afterwards. No passwords are saved.
cd "$(dirname "$0")"
curl -s -o /dev/null http://localhost:3000 || { echo "Kestrel isn't running. Start it with 'Start Kestrel.command' first."; read; exit 1; }
npm run export -w @kestrel/web -- seed/owner && echo "Saved. You can close this window."
