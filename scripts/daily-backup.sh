#!/bin/sh
# Turns the daily backup on or off for this Mac account.
#   npm run daily-backup on [https://app-address]     npm run daily-backup off
set -eu
cd "$(dirname "$0")/.."
name=photography-app.daily-backup
home="$HOME/Library/Application Support/photography-backup-job"
plist="${PLIST_DIR:-$HOME/Library/LaunchAgents}/$name.plist"
case "${1:-}" in
  on)
    url="${2:-http://localhost:5180}"
    case "$url" in
      https://*)
        security find-generic-password -s photography-backup >/dev/null 2>&1 || {
          echo "First save the backup token in this Mac's Keychain (see the README)."; exit 1; } ;;
    esac
    mkdir -p "$home" "$(dirname "$plist")"
    # one self-contained file, kept outside Downloads so macOS lets it run by itself
    npx vite build --config scripts/vite.backup.ts --outDir "$home" --logLevel error
    rm -f "$plist"
    plutil -create xml1 "$plist"
    plutil -insert Label -string "$name" "$plist"
    plutil -insert ProgramArguments -array "$plist"
    for a in "$(command -v node)" "$home/backup.mjs" --if-needed --url "$url"; do
      plutil -insert ProgramArguments -string "$a" -append "$plist"
    done
    plutil -insert RunAtLoad -bool true "$plist"
    # checks every hour, which catches up after the Mac was off or asleep
    plutil -insert StartInterval -integer 3600 "$plist"
    plutil -insert StandardOutPath -string "$home/log.txt" "$plist"
    plutil -insert StandardErrorPath -string "$home/log.txt" "$plist"
    [ -n "${PLIST_DIR:-}" ] && exit 0
    launchctl bootout "gui/$(id -u)/$name" 2>/dev/null || true
    launchctl bootstrap "gui/$(id -u)" "$plist"
    echo "Daily backup is on. Backups go in: $HOME/kraus_photos_management_backups"
    ;;
  off)
    launchctl bootout "gui/$(id -u)/$name" 2>/dev/null || true
    rm -f "$plist"
    echo "Daily backup is off. Your saved backups were kept."
    ;;
  *) echo "Use: npm run daily-backup on    or    npm run daily-backup off"; exit 1 ;;
esac
