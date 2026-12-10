import './styles.css'
import { startApp } from './app.js'
import { initTheme } from './lib/theme.js'

initTheme()
startApp(document.getElementById('app'))
