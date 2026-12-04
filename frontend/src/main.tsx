import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applyAppearanceToDocument, loadAppearance } from './hooks/useAppearance';
import './index.css';

applyAppearanceToDocument(loadAppearance());

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
