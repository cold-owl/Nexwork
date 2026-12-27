import './lib/zodConfig';
import { createRoot } from 'react-dom/client';
import '@fontsource/archivo/latin-600.css';
import '@fontsource/archivo/latin-700.css';
import '@fontsource/manrope/latin-400.css';
import '@fontsource/manrope/latin-500.css';
import '@fontsource/manrope/latin-600.css';
import '@fontsource/manrope/latin-700.css';
import '@fontsource/jetbrains-mono/latin-400.css';
import '@fontsource/jetbrains-mono/latin-500.css';
import '@fontsource/jetbrains-mono/latin-700.css';
import App from './App.tsx';
import './index.css';
import { registerServiceWorker } from './lib/registerServiceWorker.ts';

createRoot(document.getElementById('root')!).render(<App />);
registerServiceWorker();
