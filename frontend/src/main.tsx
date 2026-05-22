import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './app/App.tsx'
import { CompatibilityProvider } from './shared/runtime/CompatibilityProvider.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <CompatibilityProvider>
      <App />
    </CompatibilityProvider>
  </StrictMode>,
)

