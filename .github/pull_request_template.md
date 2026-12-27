## Summary / 变更概述
- 

## Related Issue / 关联 Issue
- Closes #

## Verification Checklist / 自检清单
- [ ] Read [`docs/ROADMAP.md`](../docs/ROADMAP.md) and [`docs/host-compat/matrix.md`](../docs/host-compat/matrix.md) *(已核对路线图与宿主兼容矩阵)*
- [ ] `npm run verify` (`npm run build && npm test`) passes completely with `0 fail` *(本地构建与全量测试全部通过)*
- [ ] Maintained **0 external runtime dependencies**, **0 `:has(` CSS selectors**, **0 `innerHTML`**, and **0 top-level globals** in built `client.js` *(满足零外部依赖、零 `:has()`、零 `innerHTML` 与作用域隔离红线)*
- [ ] Verified coexistence with DSH native themes (`host`) and third-party appearance plugins (e.g. Cyrene / Wallpaper Engine) *(已确认与宿主及第三方主题共存无冲突)*
- [ ] Updated both `zh-CN` and `en` entries in `src/shared/i18n.js` if UI copy changed, and added regression tests in `test/` *(已补齐中英文文案与回归测试)*
- [ ] No plaintext API keys, private relay URLs, personal local paths, or compiled binaries committed *(无密钥、私密路径或二进制残留)*
- [ ] Preserved `GPL-3.0-only` license, `NOTICE`, and `THIRD_PARTY_NOTICES.md` attribution chains *(保留完整开源署名链)*
