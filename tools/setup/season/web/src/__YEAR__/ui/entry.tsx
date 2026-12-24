import { createRoot } from 'react-dom/client'
import { Runtime } from '../../../shared/ui/Runtime'
import { Simulator } from './Simulator'
import './style.css'

const load = () => import('./runtime')
createRoot(document.getElementById('root')!).render(
  <Runtime load={load}>
    <Simulator />
  </Runtime>,
)
