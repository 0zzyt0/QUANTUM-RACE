import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installUiErrorCapture, type EventTargetLike } from './ipc/diag';
import './styles.css';

// SQP-072: renderer exceptions go to the diagnostic log.
installUiErrorCapture(window as unknown as EventTargetLike);

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
