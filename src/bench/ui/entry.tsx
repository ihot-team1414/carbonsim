import './style.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'

// The seasons ask for their models by paths from the top of the site.
const base = document.createElement('base')
base.href = new URL(location.protocol === 'file:' ? './' : '../', location.href).href
document.head.append(base)

createRoot(document.getElementById('root')!).render(<App />)
