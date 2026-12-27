import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { registerApp } from './lib/appUpdate';
import { handleSpotifyCallback } from './lib/spotify';
import './styles.css';

// Pide al navegador que no borre los datos por falta de espacio. No muestra ningún aviso en Safari.
void navigator.storage?.persist?.();

// Si la app se abre con la vuelta del inicio de sesión de Spotify, se recoge antes de pintar.
handleSpotifyCallback();

registerApp();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
