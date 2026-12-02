import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { wireLockScreen } from './features/lockControls';
import './styles.css';

// Pide al navegador que no borre los datos por falta de espacio. No muestra ningún aviso en Safari.
void navigator.storage?.persist?.();

// El reproductor de la pantalla de bloqueo sigue al temporizador de descanso.
wireLockScreen();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
