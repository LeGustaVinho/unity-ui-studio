import {
  interpolateMessage,
  type SupportedLocale,
  type TranslationParams,
} from '@unity-ui-studio/schema';

export const desktopEn = {
  'menu.file': 'File',
  'menu.openInBrowser': 'Open in Browser',
  'menu.openFeaturesRoot': 'Open Features Root Folder',
  'menu.openCliDocs': 'Open CLI Documentation (CLI.md)',
  'menu.edit': 'Edit',
  'menu.undo': 'Undo',
  'menu.redo': 'Redo',
  'menu.cut': 'Cut',
  'menu.copy': 'Copy',
  'menu.paste': 'Paste',
  'menu.selectAll': 'Select All',
  'menu.view': 'View',
  'menu.reload': 'Reload',
  'menu.forceReload': 'Force Reload',
  'menu.toggleDevTools': 'Toggle Developer Tools',
  'menu.resetZoom': 'Actual Size',
  'menu.zoomIn': 'Zoom In',
  'menu.zoomOut': 'Zoom Out',
  'menu.toggleFullscreen': 'Toggle Full Screen',
  'menu.language': 'Language',
  'menu.window': 'Window',
  'menu.minimize': 'Minimize',
  'menu.close': 'Close',
  'menu.quit': 'Quit',
  'menu.about': 'About Unity UI Studio',
  'menu.hide': 'Hide Unity UI Studio',
  'menu.hideOthers': 'Hide Others',
  'menu.unhide': 'Show All',

  'dialog.selectFolder': 'Select Folder',
  'dialog.rootNotConfiguredTitle': 'Features Root Folder Not Configured',
  'dialog.rootNotConfiguredMessage':
    'No features root folder has been configured yet. Choose a folder inside Unity UI Studio first.',
  'dialog.cliDocNotFoundTitle': 'CLI Documentation Not Found',
  'dialog.cliDocNotFoundMessage':
    'Could not locate CLI.md at:\n{cliDocPath}',
  'dialog.buildRequiredTitle': 'Unity UI Studio — Build Required',
  'dialog.buildRequiredMessage':
    'The Web Editor bundle was not found at:\n{webDistDir}\n\nRun "npm run build" in the Unity UI Studio repository or double-click "Unity UI Studio.cmd" to build automatically.',
  'dialog.failedStartTitle': 'Unity UI Studio — Failed to Start',
  'dialog.failedStartMessage':
    'Could not start the embedded Bridge Server on port {port}.\n\n{error}',
} as const;

export type DesktopTranslationKey = keyof typeof desktopEn;

export const desktopPt: Record<DesktopTranslationKey, string> = {
  'menu.file': 'Arquivo',
  'menu.openInBrowser': 'Abrir no Navegador',
  'menu.openFeaturesRoot': 'Abrir Pasta Raiz de Features',
  'menu.openCliDocs': 'Abrir Documentação da CLI (CLI.md)',
  'menu.edit': 'Editar',
  'menu.undo': 'Desfazer',
  'menu.redo': 'Refazer',
  'menu.cut': 'Recortar',
  'menu.copy': 'Copiar',
  'menu.paste': 'Colar',
  'menu.selectAll': 'Selecionar Tudo',
  'menu.view': 'Visualizar',
  'menu.reload': 'Recarregar',
  'menu.forceReload': 'Forçar Recarregamento',
  'menu.toggleDevTools': 'Ferramentas de Desenvolvedor',
  'menu.resetZoom': 'Tamanho Real',
  'menu.zoomIn': 'Aumentar Zoom',
  'menu.zoomOut': 'Diminuir Zoom',
  'menu.toggleFullscreen': 'Tela Cheia',
  'menu.language': 'Idioma',
  'menu.window': 'Janela',
  'menu.minimize': 'Minimizar',
  'menu.close': 'Fechar',
  'menu.quit': 'Sair',
  'menu.about': 'Sobre o Unity UI Studio',
  'menu.hide': 'Ocultar Unity UI Studio',
  'menu.hideOthers': 'Ocultar Outros',
  'menu.unhide': 'Mostrar Tudo',

  'dialog.selectFolder': 'Selecionar Pasta',
  'dialog.rootNotConfiguredTitle': 'Pasta Raiz de Features Não Configurada',
  'dialog.rootNotConfiguredMessage':
    'Nenhuma pasta raiz de features foi configurada ainda. Escolha uma pasta dentro do Unity UI Studio primeiro.',
  'dialog.cliDocNotFoundTitle': 'Documentação da CLI Não Encontrada',
  'dialog.cliDocNotFoundMessage':
    'Não foi possível localizar CLI.md em:\n{cliDocPath}',
  'dialog.buildRequiredTitle': 'Unity UI Studio — Build Necessário',
  'dialog.buildRequiredMessage':
    'O pacote do Web Editor não foi encontrado em:\n{webDistDir}\n\nExecute "npm run build" no repositório do Unity UI Studio ou clique duas vezes em "Unity UI Studio.cmd" para compilar automaticamente.',
  'dialog.failedStartTitle': 'Unity UI Studio — Falha ao Iniciar',
  'dialog.failedStartMessage':
    'Não foi possível iniciar o Bridge Server integrado na porta {port}.\n\n{error}',
};

export const desktopEs: Record<DesktopTranslationKey, string> = {
  'menu.file': 'Archivo',
  'menu.openInBrowser': 'Abrir en el Navegador',
  'menu.openFeaturesRoot': 'Abrir Carpeta Raíz de Features',
  'menu.openCliDocs': 'Abrir Documentación de CLI (CLI.md)',
  'menu.edit': 'Editar',
  'menu.undo': 'Deshacer',
  'menu.redo': 'Rehacer',
  'menu.cut': 'Cortar',
  'menu.copy': 'Copiar',
  'menu.paste': 'Pegar',
  'menu.selectAll': 'Seleccionar Todo',
  'menu.view': 'Ver',
  'menu.reload': 'Recargar',
  'menu.forceReload': 'Forzar Recarga',
  'menu.toggleDevTools': 'Herramientas de Desarrollador',
  'menu.resetZoom': 'Tamaño Real',
  'menu.zoomIn': 'Acercar',
  'menu.zoomOut': 'Alejar',
  'menu.toggleFullscreen': 'Pantalla Completa',
  'menu.language': 'Idioma',
  'menu.window': 'Ventana',
  'menu.minimize': 'Minimizar',
  'menu.close': 'Cerrar',
  'menu.quit': 'Salir',
  'menu.about': 'Acerca de Unity UI Studio',
  'menu.hide': 'Ocultar Unity UI Studio',
  'menu.hideOthers': 'Ocultar Otros',
  'menu.unhide': 'Mostrar Todo',

  'dialog.selectFolder': 'Seleccionar Carpeta',
  'dialog.rootNotConfiguredTitle': 'Carpeta Raíz de Features No Configurada',
  'dialog.rootNotConfiguredMessage':
    'Aún no se ha configurado ninguna carpeta raíz de features. Selecciona primero una carpeta dentro de Unity UI Studio.',
  'dialog.cliDocNotFoundTitle': 'Documentación de CLI No Encontrada',
  'dialog.cliDocNotFoundMessage':
    'No se pudo encontrar CLI.md en:\n{cliDocPath}',
  'dialog.buildRequiredTitle': 'Unity UI Studio — Compilación Requerida',
  'dialog.buildRequiredMessage':
    'No se encontró el paquete del Web Editor en:\n{webDistDir}\n\nEjecuta "npm run build" en el repositorio de Unity UI Studio o haz doble clic en "Unity UI Studio.cmd" para compilar automáticamente.',
  'dialog.failedStartTitle': 'Unity UI Studio — Error al Iniciar',
  'dialog.failedStartMessage':
    'No se pudo iniciar el Bridge Server integrado en el puerto {port}.\n\n{error}',
};

export const DESKTOP_TRANSLATIONS: Record<
  SupportedLocale,
  Record<DesktopTranslationKey, string>
> = {
  en: desktopEn,
  pt: desktopPt,
  es: desktopEs,
};

export function tDesktop(
  locale: SupportedLocale,
  key: DesktopTranslationKey,
  params?: TranslationParams
): string {
  const dict = DESKTOP_TRANSLATIONS[locale] ?? desktopEn;
  const template = dict[key] ?? desktopEn[key];
  return interpolateMessage(template, params);
}
