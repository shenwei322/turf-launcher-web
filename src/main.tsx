import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { DownloadWindow } from './windows/DownloadWindow'

const queueWindow = window.location.hash.startsWith('#download-window')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {queueWindow ? <DownloadWindow /> : <App />}
  </StrictMode>,
)
