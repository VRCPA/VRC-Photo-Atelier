/** 主进程原生对话框的文本（语言来自软件设置，词条统一维护在 locales/*.json 的 electron 节） */
const meta = require('../locales/meta.json');

const l10n = {};
for (const { code } of meta.locales) {
  l10n[code] = require(`../locales/${code}.json`).electron;
}

module.exports = l10n;
