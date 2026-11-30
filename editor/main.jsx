import './utils/invalidateCache';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import './index.css'
import * as templateService from './services/templateService';
import * as exportService from './services/exportService';

// Services that react to store changes are started once, here (never at import time).
templateService.start();
exportService.start();


createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
