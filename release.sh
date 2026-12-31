#!/usr/bin/env bash
set -e

# Wechselt automatisch in den Ordner, in dem das Skript liegt
cd "$(dirname "$0")"

read -p "Kurze Beschreibung fürs Update (Enter für 'Update'): " MSG
MSG=${MSG:-Update}

# Erhöht die Version automatisch um +0.0.1 (z.B. v1.0.2 -> v1.0.3)
NEW_VER=$(npm version patch --no-git-tag-version)

git add .
git commit -m "$MSG ($NEW_VER)"
git tag "$NEW_VER"
git push origin main "$NEW_VER"

echo ""
echo "✅ Release $NEW_VER wurde gepusht! GitHub Actions baut jetzt."
