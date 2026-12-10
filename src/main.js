import './styles.css'
import { startApp } from './app.js'
import { initTheme } from './lib/theme.js'
import { isMockMode, preloadMockAdapter } from './lib/api/index.js'

initTheme()

// Mock mode (T23 bundle split): load the code-split mock adapter before
// the first render so its synchronous surfaces (auth.onChange, realtime
// subscribe) register immediately. In Supabase mode this is a no-op and
// the app starts synchronously as before; a failed mock load still
// starts the app (screens surface their normal error states).
const root = document.getElementById('app')
if (isMockMode()) {
  preloadMockAdapter()
    .catch(() => null)
    .finally(() => startApp(root))
} else {
  startApp(root)
}
