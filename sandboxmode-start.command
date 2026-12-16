#!/usr/bin/env zsh

printf '\033]0;VRC Photo Atelier - 沙盒环境\007'
cd "${0:A:h}" || exit 1

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.volta/bin:$HOME/.asdf/shims:$HOME/.local/share/mise/shims:$HOME/.local/share/fnm:$PATH"
if ! command -v node >/dev/null 2>&1; then
  if [[ -s "$HOME/.nvm/nvm.sh" ]]; then
    source "$HOME/.nvm/nvm.sh" >/dev/null 2>&1
  elif command -v fnm >/dev/null 2>&1; then
    eval "$(fnm env)" >/dev/null 2>&1
  fi
fi

pause_exit() {
  echo ""
  echo "按任意键关闭..."
  read -k 1 -s
  echo ""
}

if ! command -v node >/dev/null 2>&1; then
  echo ""
  echo "  [缺少 Node.js] 请先安装 Node.js 22 或更高版本：https://nodejs.org/"
  echo ""
  pause_exit
  exit 1
fi

if [[ ! -f "node_modules/electron/package.json" ]]; then
  echo ""
  echo "  [缺少依赖] 请先在本目录执行 npm install。"
  echo ""
  pause_exit
  exit 1
fi

echo ""
echo "  VRC Photo Atelier 沙盒环境"
echo "  ─────────────────────────────"
echo "  沙盒使用独立的配置目录，不会改动你日常使用时的设置与最近目录。"
echo ""

CHOICE=""
while [[ "$CHOICE" != "1" && "$CHOICE" != "2" ]]; do
  printf "  1 = 继续当前沙盒    2 = 重置后启动（走首次启动向导）  "
  read -k 1 CHOICE
  echo ""
done

SANDBOX_ARGS=()
if [[ "$CHOICE" == "2" ]]; then
  SANDBOX_ARGS+=(--fresh)
fi
echo ""

node scripts/sandbox.mjs "${SANDBOX_ARGS[@]}" "$@"
VRCPA_EXIT=$?
if [[ $VRCPA_EXIT -ne 0 ]]; then
  pause_exit
fi
exit $VRCPA_EXIT
