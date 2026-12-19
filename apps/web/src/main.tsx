import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, HashRouter } from 'react-router-dom';

import { App } from './App';
import { PortsProvider } from './PortsContext';
import './styles.css';

const root = document.getElementById('root');
if (!root) {
  throw new Error('Missing #root');
}

// Static Pages hosting cannot serve deep links for the demo.
const Router = import.meta.env.MODE === 'demo' && import.meta.env.BASE_URL !== '/'
  ? HashRouter
  : BrowserRouter;

createRoot(root).render(
  <StrictMode>
    <Router>
      <PortsProvider>
        <App />
      </PortsProvider>
    </Router>
  </StrictMode>,
);
