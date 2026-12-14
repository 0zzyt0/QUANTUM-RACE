import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@quantum-race/suit-renderers/hangar.css';
import { SuitOverlayApp } from './App';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');

createRoot(root).render(
  <StrictMode>
    <SuitOverlayApp />
  </StrictMode>,
);
