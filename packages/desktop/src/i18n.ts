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
  'menu.installAgentPlugins': 'Install AI Agent Plugins (Codex, Claude, Antigravity)...',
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
  'menu.resetZoom': 'Zoom to 100%',
  'menu.zoomIn': 'Zoom In',
  'menu.zoomOut': 'Zoom Out',
  'menu.zoomToFit': 'Zoom to Fit',
  'menu.zoomToSelection': 'Zoom to Selection',
  'menu.toggleFullscreen': 'Toggle Full Screen',
  'menu.language': 'Language',
  'menu.window': 'Window',
  'menu.help': 'Help',
  'menu.checkForUpdates': 'Check for Updates...',
  'menu.installUpdate': 'Restart to Update (v{version})',
  'menu.whatsNew': "What's New (v{version})...",
  'menu.versionLabel': 'Version {version}',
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
  'dialog.upToDateTitle': 'Unity UI Studio is Up to Date',
  'dialog.upToDateMessage':
    'You are already running the latest version (v{version}).',
  'dialog.updateReadyTitle': 'Update Ready to Install',
  'dialog.updateReadyMessage':
    'Unity UI Studio v{version} has been downloaded and verified. Restart now to apply the update?',
  'dialog.shellUpdateTitle': 'Installer Update Available',
  'dialog.shellUpdateMessage':
    'Unity UI Studio v{version} includes an Electron runtime upgrade and requires downloading the new installer.',
  'dialog.updateErrorTitle': 'Update Check Failed',
  'dialog.updateErrorMessage':
    'Could not check for updates right now.\n\n{error}',
  'dialog.restartNow': 'Restart Now',
  'dialog.downloadInstaller': 'Download Installer',
  'dialog.later': 'Later',
} as const;

export type DesktopTranslationKey = keyof typeof desktopEn;

export const desktopPt: Record<DesktopTranslationKey, string> = {
  'menu.file': 'Arquivo',
  'menu.openInBrowser': 'Abrir no Navegador',
  'menu.openFeaturesRoot': 'Abrir Pasta Raiz de Features',
  'menu.openCliDocs': 'Abrir Documentação da CLI (CLI.md)',
  'menu.installAgentPlugins': 'Instalar Plugins de Agentes IA (Codex, Claude, Antigravity)...',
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
  'menu.resetZoom': 'Zoom em 100%',
  'menu.zoomIn': 'Aumentar Zoom',
  'menu.zoomOut': 'Diminuir Zoom',
  'menu.zoomToFit': 'Ajustar à Tela',
  'menu.zoomToSelection': 'Zoom na Seleção',
  'menu.toggleFullscreen': 'Tela Cheia',
  'menu.language': 'Idioma',
  'menu.window': 'Janela',
  'menu.help': 'Ajuda',
  'menu.checkForUpdates': 'Verificar atualizações...',
  'menu.installUpdate': 'Reiniciar para atualizar (v{version})',
  'menu.whatsNew': 'Novidades da v{version}...',
  'menu.versionLabel': 'Versão {version}',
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
  'dialog.upToDateTitle': 'Unity UI Studio está atualizado',
  'dialog.upToDateMessage':
    'Você já está usando a versão mais recente (v{version}).',
  'dialog.updateReadyTitle': 'Atualização pronta para instalar',
  'dialog.updateReadyMessage':
    'Unity UI Studio v{version} foi baixado e verificado. Deseja reiniciar agora para aplicar a atualização?',
  'dialog.shellUpdateTitle': 'Atualização de instalador disponível',
  'dialog.shellUpdateMessage':
    'Unity UI Studio v{version} inclui uma atualização do runtime Electron e requer baixar o novo instalador.',
  'dialog.updateErrorTitle': 'Falha ao verificar atualizações',
  'dialog.updateErrorMessage':
    'Não foi possível verificar atualizações no momento.\n\n{error}',
  'dialog.restartNow': 'Reiniciar agora',
  'dialog.downloadInstaller': 'Baixar instalador',
  'dialog.later': 'Mais tarde',
};

export const desktopEs: Record<DesktopTranslationKey, string> = {
  'menu.file': 'Archivo',
  'menu.openInBrowser': 'Abrir en el Navegador',
  'menu.openFeaturesRoot': 'Abrir Carpeta Raíz de Features',
  'menu.openCliDocs': 'Abrir Documentación de CLI (CLI.md)',
  'menu.installAgentPlugins': 'Instalar Plugins de Agentes IA (Codex, Claude, Antigravity)...',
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
  'menu.resetZoom': 'Zoom al 100%',
  'menu.zoomIn': 'Acercar',
  'menu.zoomOut': 'Alejar',
  'menu.zoomToFit': 'Ajustar a la Pantalla',
  'menu.zoomToSelection': 'Zoom a la Selección',
  'menu.toggleFullscreen': 'Pantalla Completa',
  'menu.language': 'Idioma',
  'menu.window': 'Ventana',
  'menu.help': 'Ayuda',
  'menu.checkForUpdates': 'Buscar actualizaciones...',
  'menu.installUpdate': 'Reiniciar para actualizar (v{version})',
  'menu.whatsNew': 'Novedades de v{version}...',
  'menu.versionLabel': 'Versión {version}',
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
  'dialog.upToDateTitle': 'Unity UI Studio está actualizado',
  'dialog.upToDateMessage':
    'Ya estás usando la versión más reciente (v{version}).',
  'dialog.updateReadyTitle': 'Actualización lista para instalar',
  'dialog.updateReadyMessage':
    'Unity UI Studio v{version} se descargó y verificó. ¿Reiniciar ahora para aplicar la actualización?',
  'dialog.shellUpdateTitle': 'Actualización de instalador disponible',
  'dialog.shellUpdateMessage':
    'Unity UI Studio v{version} incluye una actualización del runtime Electron y requiere descargar el nuevo instalador.',
  'dialog.updateErrorTitle': 'Error al buscar actualizaciones',
  'dialog.updateErrorMessage':
    'No se pudieron buscar actualizaciones en este momento.\n\n{error}',
  'dialog.restartNow': 'Reiniciar ahora',
  'dialog.downloadInstaller': 'Descargar instalador',
  'dialog.later': 'Más tarde',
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
