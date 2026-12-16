#!/usr/bin/env zsh

printf '\033]0;VRC Photo Atelier\007'
cd "${0:A:h}" || exit 1

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.asdf/shims:$HOME/.local/share/mise/shims:$HOME/.local/share/fnm:$PATH"
if ! command -v node >/dev/null 2>&1; then
  if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
    source "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
  elif command -v fnm >/dev/null 2>&1; then
    eval "$(fnm env)" >/dev/null 2>&1
  fi
fi

pause_on_error() {
  echo ""
  echo "按任意键关闭..."
  read -k 1 -s
  echo ""
}

if ! command -v npm >/dev/null 2>&1; then
  echo ""
  echo "[ERROR] Node.js / npm not found. Please install Node.js 22+: https://nodejs.org/"
  pause_on_error
  exit 1
fi

echo "Building VRC Photo Atelier..."
npm run pack:mac
EXIT_CODE=$?
if [[ $EXIT_CODE -ne 0 ]]; then
  echo ""
  echo "[ERROR] Build failed with exit code $EXIT_CODE."
  pause_on_error
  exit $EXIT_CODE
fi

if [[ "$(uname -m)" == "arm64" ]]; then
  APP_DIR="release/mac-arm64"
else
  APP_DIR="release/mac"
fi

APP_PATH="$APP_DIR/VRCPA.app"
if [[ ! -d "$APP_PATH" ]]; then
  MATCHES=("$APP_DIR"/*.app(N) release/mac-arm64/*.app(N) release/mac/*.app(N))
  if (( ${#MATCHES[@]} > 0 )); then
    APP_PATH="${MATCHES[1]}"
  fi
fi

if [[ ! -d "$APP_PATH" ]]; then
  echo ""
  echo "[ERROR] App bundle not found: $APP_PATH"
  pause_on_error
  exit 1
fi

open "$APP_PATH"
