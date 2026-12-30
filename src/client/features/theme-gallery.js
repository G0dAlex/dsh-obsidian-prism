/**
 * Local Multi-Theme Cover Gallery: Classic (4 Built-in Palettes) + Borealis (4x2 Ceramic Studios).
 *
 * Every preset applies a local Prism configuration patch — zero remote downloads,
 * zero external network calls, and instant lossless switching.
 */

export const THEME_GALLERY_PRESETS = Object.freeze([
  Object.freeze({ id: 'obsidian', labelKey: 'themeGalleryObsidian', descriptionKey: 'themeGalleryObsidianDesc', mode: 'dark', tags: Object.freeze(['dark', 'focus']), gradient: 'linear-gradient(135deg,#0E0F14,#1B1E2A)', accent: '#669DF6', patch: Object.freeze({ palette: 'obsidian', lightPreset: 'crystal', accentTone: 'cobalt', cornerStyle: 'balanced', bubbleStyle: 'classic' }) }),
  Object.freeze({ id: 'warm', labelKey: 'themeGalleryWarm', descriptionKey: 'themeGalleryWarmDesc', mode: 'dark', tags: Object.freeze(['warm', 'comfort']), gradient: 'linear-gradient(135deg,#181613,#2A251F)', accent: '#D97757', patch: Object.freeze({ palette: 'warm', lightPreset: 'alabaster', accentTone: 'amber', cornerStyle: 'soft', bubbleStyle: 'aura' }) }),
  Object.freeze({ id: 'crystal', labelKey: 'themeGalleryCrystal', descriptionKey: 'themeGalleryCrystalDesc', mode: 'light', tags: Object.freeze(['light', 'clarity']), gradient: 'linear-gradient(135deg,#EAF3FF,#FFFFFF)', accent: '#669DF6', patch: Object.freeze({ palette: 'host', lightPreset: 'crystal', accentTone: 'cobalt', cornerStyle: 'balanced', bubbleStyle: 'prism' }) }),
  Object.freeze({ id: 'mono', labelKey: 'themeGalleryMono', descriptionKey: 'themeGalleryMonoDesc', mode: 'dark', tags: Object.freeze(['mono', 'low-distraction']), gradient: 'linear-gradient(135deg,#111318,#343943)', accent: '#AAB4C3', patch: Object.freeze({ palette: 'obsidian', lightPreset: 'crystal', accentTone: 'mono', cornerStyle: 'sharp', bubbleStyle: 'classic' }) }),
])

/** Borealis 4x2 Ceramic Studios (inspired by upstream RMvdesi/prism-borealis-console) */
export const BOREALIS_STUDIO_PRESETS = Object.freeze([
  Object.freeze({ id: 'terracotta', labelKey: 'borealisTerracotta', descriptionKey: 'borealisTerracottaDesc', mode: 'dual', tags: Object.freeze(['ceramic', 'warm']), gradient: 'linear-gradient(135deg,#211714,#3C241D)', accent: '#D97B5C', patch: Object.freeze({ palette: 'warm', borealisStudio: 'terracotta', lightPreset: 'alabaster', accentTone: 'follow', cornerStyle: 'soft' }) }),
  Object.freeze({ id: 'porcelain', labelKey: 'borealisPorcelain', descriptionKey: 'borealisPorcelainDesc', mode: 'dual', tags: Object.freeze(['ceramic', 'celadon']), gradient: 'linear-gradient(135deg,#151D21,#25353B)', accent: '#5DA9B4', patch: Object.freeze({ palette: 'obsidian', borealisStudio: 'porcelain', lightPreset: 'crystal', accentTone: 'follow', cornerStyle: 'soft' }) }),
  Object.freeze({ id: 'lilac_mint', labelKey: 'borealisLilacMint', descriptionKey: 'borealisLilacMintDesc', mode: 'dual', tags: Object.freeze(['ceramic', 'pastel']), gradient: 'linear-gradient(135deg,#1B1823,#2A2738)', accent: '#A894D6', patch: Object.freeze({ palette: 'obsidian', borealisStudio: 'lilac_mint', lightPreset: 'crystal', accentTone: 'follow', cornerStyle: 'soft' }) }),
  Object.freeze({ id: 'deep_night', labelKey: 'borealisDeepNight', descriptionKey: 'borealisDeepNightDesc', mode: 'dual', tags: Object.freeze(['ceramic', 'indigo']), gradient: 'linear-gradient(135deg,#0E1320,#1A2438)', accent: '#7CA4E8', patch: Object.freeze({ palette: 'obsidian', borealisStudio: 'deep_night', lightPreset: 'crystal', accentTone: 'follow', cornerStyle: 'balanced' }) }),
])

export function themePresetPresentation(id) {
  const preset = THEME_GALLERY_PRESETS.find(item => item.id === id)
  if (!preset) return null
  return { id: preset.id, labelKey: preset.labelKey, descriptionKey: preset.descriptionKey, mode: preset.mode, tags: [...preset.tags], gradient: preset.gradient, accent: preset.accent }
}

export function themePresetPatch(id) {
  const preset = THEME_GALLERY_PRESETS.find(item => item.id === id)
  return preset ? { ...preset.patch } : null
}

export function activeThemePreset(config, id) {
  const patch = themePresetPatch(id)
  if (!patch || !config || typeof config !== 'object') return false
  if (config.borealisStudio && config.borealisStudio !== 'off') return false
  return Object.entries(patch).every(([key, value]) => config[key] === value)
}

export function borealisPresetPatch(id) {
  const preset = BOREALIS_STUDIO_PRESETS.find(item => item.id === id)
  return preset ? { ...preset.patch } : null
}

export function activeBorealisPreset(config, id) {
  if (!config || typeof config !== 'object') return false
  return config.borealisStudio === id && config.palette !== 'host'
}

// Both the host settings and Studio must describe the palette that owns light mode.
export function prismPaletteState(cfg) {
  const borealis = BOREALIS_STUDIO_PRESETS.find(item => activeBorealisPreset(cfg, item.id))
  const gallery = THEME_GALLERY_PRESETS.find(item => activeThemePreset(cfg, item.id))
  const base = { obsidian: 'optPaletteObsidian', warm: 'optPaletteWarm', host: 'optPaletteHost' }
  const name = borealis?.labelKey || gallery?.labelKey || base[cfg.palette]
  const light = borealis || cfg.palette === 'host' ? null : cfg.palette === 'warm' ? 'alabaster' : cfg.lightPreset
  return { name, light, locked: Boolean(borealis) || cfg.palette !== 'obsidian' }
}
