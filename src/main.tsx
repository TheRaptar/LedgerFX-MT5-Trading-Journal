import {createRoot} from 'react-dom/client';
import {LazyMotion} from 'motion/react';
import App from './App.tsx';
import './index.css';

const loadFeatures = () => import('./components/fx/motionFeatures.ts').then((mod) => mod.default);

createRoot(document.getElementById('root')!).render(
  <LazyMotion features={loadFeatures}>
    <App />
  </LazyMotion>,
);
