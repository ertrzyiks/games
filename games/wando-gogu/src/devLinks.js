// Dev-only links to the authoring pages, shown over the game. Vite replaces
// import.meta.env.DEV with a literal `false` in the production build, so
// none of this ever reaches players (same trick as hud.js's AI Editor link).
//
// Kept in its own module (loaded from index.html) rather than in hud.js so
// dev tooling links don't have to touch the HUD code.
if (import.meta.env.DEV) {
  const container = document.getElementById('game-container')

  // Model gallery (gallery.html) — prototype unit models vs. the current
  // ones. Sits just under hud.js's "✎ AI Editor" link (top:52px), same style.
  const galleryLink = document.createElement('a')
  galleryLink.textContent = '◈ Models'
  galleryLink.href = './gallery.html'
  galleryLink.target = '_blank'
  galleryLink.rel = 'noopener'
  galleryLink.style.cssText =
    'position:absolute;top:70px;right:10px;z-index:10;font-family:sans-serif;font-size:11px;' +
    'color:#9b6bff;text-shadow:0 0 3px #000;text-decoration:underline'
  container.appendChild(galleryLink)
}
