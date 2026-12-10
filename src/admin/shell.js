/**
 * Admin placeholder for the frontend redo base. RF14 replaces this with the
 * access-key login, shell and overview on the new design system.
 */
export function renderAdminShell(root) {
  root.innerHTML = `
    <main id="main" class="redo-placeholder">
      <h1>Control Room</h1>
      <p>The organizer console is being rebuilt on the new frontend.</p>
      <p><a data-link href="/">Back to the hunt</a></p>
    </main>
  `
}
