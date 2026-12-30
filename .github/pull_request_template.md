## 变更概述 / Summary
- 

## 关联 Issue / Related Issue
- Closes #

## 自检清单 / Verification Checklist
- [ ] 已查阅 [`docs/ROADMAP.md`](../docs/ROADMAP.md) 与 [`docs/host-compat/matrix.md`](../docs/host-compat/matrix.md) / Reviewed roadmap and host compatibility matrix
- [ ] 本地运行 `npm run verify`（`npm run build && npm test`）全部通过（`0 fail`） / Local build and full test suite pass with `0 fail`
- [ ] 满足 **0 运行时外部依赖**、**0 处 `:has()`**、**0 处 `innerHTML`** 与构建产物 `client.js` 零顶层全局声明红线 / Preserved zero runtime deps, zero `:has()`, zero `innerHTML`, and zero top-level globals
- [ ] 已确认与 DSH 宿主主题（`host`）及第三方外观插件（如昔涟 / Wallpaper Engine）共存无冲突 / Verified coexistence with host and third-party appearance plugins
- [ ] 若改动界面文案，已同步更新 `src/shared/i18n.js` 的 `zh-CN` 与 `en`，并补充 `test/` 回归测试 / Updated bilingual i18n strings and regression tests
- [ ] 未提交任何明文 API Key、私有中转地址、个人本机路径或调试产物 / No secrets, private paths, or stray debug artifacts committed
- [ ] 完整保留 `GPL-3.0-only` 协议、`NOTICE` 与 `THIRD_PARTY_NOTICES.md` 开源署名链 / Preserved `GPL-3.0-only`, `NOTICE`, and `THIRD_PARTY_NOTICES.md` attribution
