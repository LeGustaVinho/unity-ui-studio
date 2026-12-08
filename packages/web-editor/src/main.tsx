import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { RenderView } from './components/render/RenderView';
import './index.css';

const isHeadlessRenderMode =
  typeof window !== 'undefined' &&
  (window.location.pathname === '/render' ||
    new URLSearchParams(window.location.search).get('__render') === '1');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isHeadlessRenderMode ? <RenderView /> : <App />}
  </React.StrictMode>
);
