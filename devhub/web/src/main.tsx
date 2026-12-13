import React from 'react'
import { createRoot } from 'react-dom/client'
import { DevHubPage } from './DevHubPage'

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <DevHubPage />
  </React.StrictMode>,
)
