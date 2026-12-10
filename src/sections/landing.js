/**
 * Landing placeholder for the frontend redo base. RF02 replaces this with
 * the full hero stage (black-hole film + pixel-field title + auth panel)
 * modeled on the club-provided frontend/ folder.
 */
export function renderLanding(root) {
  root.innerHTML = `
    <a class="skip-link" href="#main">Skip to content</a>
    <main id="main" class="redo-placeholder">
      <h1>Hunting the Heavens</h1>
      <p>The frontend is being rebuilt from scratch. This stage returns with the new hero next.</p>
      <p><a data-link href="/admin">Admin</a></p>
    </main>
  `
}
