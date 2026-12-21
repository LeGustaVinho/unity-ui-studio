import {
  interpolateMessage,
  type SupportedLocale,
  type TranslationParams,
} from '@unity-ui-studio/schema';

export const desktopEn = {
  // File Menu
  'menu.file': 'File',
  'menu.newProject': 'New Project...',
  'menu.openProjectFolder': 'Open Project Folder...',
  'menu.openProjectFile': 'Open Project File (.uistudio.json)...',
  'menu.openRecent': 'Open Recent',
  'menu.noRecentProjects': 'No Recent Projects',
  'menu.clearRecent': 'Clear Recent Projects',
  'menu.renameProject': 'Rename Project...',
  'menu.save': 'Save',
  'menu.syncUnity': 'Sync with Unity...',
  'menu.importUnityPrefab': 'Import Unity Prefab as Screen...',
  'menu.exportProject': 'Export Project...',
  'menu.exportImage': 'Export Image...',
  'menu.changeWorkspaceRoot': 'Change Default Workspace Folder...',
  'menu.revealProjectFolder': 'Reveal Active Project Folder',
  'menu.openFeaturesRoot': 'Open Features Root Folder',
  'menu.settings': 'Settings...',
  'menu.openInBrowser': 'Open in Browser',
  'menu.openCliDocs': 'Open CLI Documentation (CLI.md)',
  'menu.installAgentPlugins': 'Install AI Agent Plugins (Codex, Claude, Antigravity)...',

  // Edit Menu
  'menu.edit': 'Edit',
  'menu.undo': 'Undo',
  'menu.redo': 'Redo',
  'menu.cut': 'Cut',
  'menu.copy': 'Copy',
  'menu.paste': 'Paste',
  'menu.pasteAsPlainText': 'Paste as Plain Text',
  'menu.selectAll': 'Select All',
  'menu.duplicate': 'Duplicate Selected',
  'menu.deleteSelected': 'Delete Selected',
  'menu.groupAsTemplate': 'Group Selected as Template',
  'menu.newFeature': 'New Feature...',
  'menu.newScreen': 'New Screen...',
  'menu.newPopup': 'New Popup...',
  'menu.findInHierarchy': 'Find in Hierarchy...',

  // View Menu
  'menu.view': 'View',
  'menu.modeDesign': 'Design Mode',
  'menu.modeFlow': 'Flow Map Mode',
  'menu.modePlay': 'Prototype Play Mode',
  'menu.reload': 'Reload',
  'menu.forceReload': 'Force Reload',
  'menu.toggleDevTools': 'Toggle Developer Tools',
  'menu.resetZoom': 'Zoom to 100%',
  'menu.zoomIn': 'Zoom In',
  'menu.zoomOut': 'Zoom Out',
  'menu.zoomToFit': 'Zoom to Fit',
  'menu.zoomToSelection': 'Zoom to Selection',
  'menu.showAnchors': 'Show Unity Anchor Pins',
  'menu.showGrid': 'Show Stage Grid',
  'menu.showComments': 'Show Comments',
  'menu.advancedMode': 'Advanced Mode',
  'menu.screenSize': 'Screen Size & Aspect Ratio',
  'menu.rotateOrientation': 'Rotate Orientation (Portrait / Landscape)',
  'menu.manageScreenSizes': 'Configure Screen Sizes & Aspect Ratios...',
  'menu.toggleFullscreen': 'Toggle Full Screen',
  'menu.language': 'Language',

  // Window Menu
  'menu.window': 'Window',
  'menu.showLeftSidebar': 'Show Left Sidebar',
  'menu.showRightInspector': 'Show Right Inspector',
  'menu.sidebarPanel': 'Sidebar Panel',
  'menu.tabFeatures': 'Features & Screens',
  'menu.tabHierarchy': 'Hierarchy',
  'menu.tabAssets': 'Assets & Templates',
  'menu.tabComments': 'Comments',
  'menu.resetPanelLayout': 'Reset Panel Layout',
  'menu.minimize': 'Minimize',
  'menu.maximize': 'Maximize / Restore',
  'menu.alwaysOnTop': 'Always on Top',
  'menu.close': 'Close',

  // Help & App Menu
  'menu.help': 'Help',
  'menu.keyboardShortcuts': 'Keyboard Shortcuts...',
  'menu.checkForUpdates': 'Check for Updates...',
  'menu.installUpdate': 'Restart to Update (v{version})',
  'menu.whatsNew': "What's New (v{version})...",
  'menu.versionLabel': 'Version {version}',
  'menu.quit': 'Quit',
  'menu.about': 'About Unity UI Studio',
  'menu.hide': 'Hide Unity UI Studio',
  'menu.hideOthers': 'Hide Others',
  'menu.unhide': 'Show All',

  // Dialogs
  'dialog.selectFolder': 'Select Folder',
  'dialog.rootNotConfiguredTitle': 'Features Root Folder Not Configured',
  'dialog.rootNotConfiguredMessage':
    'No features root folder has been configured yet. Choose a folder inside Unity UI Studio first.',
  'dialog.projectFolderNotFoundTitle': 'Project Folder Unavailable',
  'dialog.projectFolderNotFoundMessage':
    'The active project folder is not saved on disk yet.',
  'dialog.aboutTitle': 'About Unity UI Studio',
  'dialog.aboutDetail':
    'Version: v{version}\nShell: v{shellVersion}\nPlatform: {platform}\n\nDeterministic WYSIWYG Unity 6 uGUI Designer.',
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
  // File Menu
  'menu.file': 'Arquivo',
  'menu.newProject': 'Novo Projeto...',
  'menu.openProjectFolder': 'Abrir Pasta de Projeto...',
  'menu.openProjectFile': 'Abrir Arquivo de Projeto (.uistudio.json)...',
  'menu.openRecent': 'Abrir Recentes',
  'menu.noRecentProjects': 'Nenhum projeto recente',
  'menu.clearRecent': 'Limpar Projetos Recentes',
  'menu.renameProject': 'Renomear Projeto...',
  'menu.save': 'Salvar',
  'menu.syncUnity': 'Sincronizar com a Unity...',
  'menu.importUnityPrefab': 'Importar Prefab da Unity como Tela...',
  'menu.exportProject': 'Exportar Projeto...',
  'menu.exportImage': 'Exportar Imagem...',
  'menu.changeWorkspaceRoot': 'Alterar Pasta Padrão de Workspace...',
  'menu.revealProjectFolder': 'Mostrar Pasta do Projeto Atual',
  'menu.openFeaturesRoot': 'Abrir Pasta Raiz de Features',
  'menu.settings': 'Configurações...',
  'menu.openInBrowser': 'Abrir no Navegador',
  'menu.openCliDocs': 'Abrir Documentação da CLI (CLI.md)',
  'menu.installAgentPlugins': 'Instalar Plugins de Agentes IA (Codex, Claude, Antigravity)...',

  // Edit Menu
  'menu.edit': 'Editar',
  'menu.undo': 'Desfazer',
  'menu.redo': 'Refazer',
  'menu.cut': 'Recortar',
  'menu.copy': 'Copiar',
  'menu.paste': 'Colar',
  'menu.pasteAsPlainText': 'Colar sem Formatação',
  'menu.selectAll': 'Selecionar Tudo',
  'menu.duplicate': 'Duplicar Seleção',
  'menu.deleteSelected': 'Excluir Seleção',
  'menu.groupAsTemplate': 'Agrupar Seleção como Template',
  'menu.newFeature': 'Nova Feature...',
  'menu.newScreen': 'Nova Tela...',
  'menu.newPopup': 'Novo Popup...',
  'menu.findInHierarchy': 'Buscar na Hierarquia...',

  // View Menu
  'menu.view': 'Visualizar',
  'menu.modeDesign': 'Modo Design',
  'menu.modeFlow': 'Modo Mapa de Fluxo',
  'menu.modePlay': 'Modo Protótipo (Play)',
  'menu.reload': 'Recarregar',
  'menu.forceReload': 'Forçar Recarregamento',
  'menu.toggleDevTools': 'Ferramentas de Desenvolvedor',
  'menu.resetZoom': 'Zoom em 100%',
  'menu.zoomIn': 'Aumentar Zoom',
  'menu.zoomOut': 'Diminuir Zoom',
  'menu.zoomToFit': 'Ajustar à Tela',
  'menu.zoomToSelection': 'Zoom na Seleção',
  'menu.showAnchors': 'Mostrar Âncoras da Unity',
  'menu.showGrid': 'Mostrar Grade do Palco',
  'menu.showComments': 'Mostrar Comentários',
  'menu.advancedMode': 'Modo Avançado',
  'menu.screenSize': 'Tamanho de Tela e Proporção',
  'menu.rotateOrientation': 'Rotacionar Orientação (Retrato / Paisagem)',
  'menu.manageScreenSizes': 'Configurar Tamanhos e Proporções...',
  'menu.toggleFullscreen': 'Tela Cheia',
  'menu.language': 'Idioma',

  // Window Menu
  'menu.window': 'Janela',
  'menu.showLeftSidebar': 'Mostrar Barra Lateral Esquerda',
  'menu.showRightInspector': 'Mostrar Inspetor Direito',
  'menu.sidebarPanel': 'Aba da Barra Lateral',
  'menu.tabFeatures': 'Features e Telas',
  'menu.tabHierarchy': 'Hierarquia',
  'menu.tabAssets': 'Assets e Templates',
  'menu.tabComments': 'Comentários',
  'menu.resetPanelLayout': 'Restaurar Layout dos Painéis',
  'menu.minimize': 'Minimizar',
  'menu.maximize': 'Maximizar / Restaurar',
  'menu.alwaysOnTop': 'Sempre no Topo',
  'menu.close': 'Fechar',

  // Help & App Menu
  'menu.help': 'Ajuda',
  'menu.keyboardShortcuts': 'Atalhos de Teclado...',
  'menu.checkForUpdates': 'Verificar atualizações...',
  'menu.installUpdate': 'Reiniciar para atualizar (v{version})',
  'menu.whatsNew': 'Novidades da v{version}...',
  'menu.versionLabel': 'Versão {version}',
  'menu.quit': 'Sair',
  'menu.about': 'Sobre o Unity UI Studio',
  'menu.hide': 'Ocultar Unity UI Studio',
  'menu.hideOthers': 'Ocultar Outros',
  'menu.unhide': 'Mostrar Tudo',

  // Dialogs
  'dialog.selectFolder': 'Selecionar Pasta',
  'dialog.rootNotConfiguredTitle': 'Pasta Raiz de Features Não Configurada',
  'dialog.rootNotConfiguredMessage':
    'Nenhuma pasta raiz de features foi configurada ainda. Escolha uma pasta dentro do Unity UI Studio primeiro.',
  'dialog.projectFolderNotFoundTitle': 'Pasta do Projeto Indisponível',
  'dialog.projectFolderNotFoundMessage':
    'A pasta do projeto atual ainda não está salva em disco.',
  'dialog.aboutTitle': 'Sobre o Unity UI Studio',
  'dialog.aboutDetail':
    'Versão: v{version}\nShell: v{shellVersion}\nPlataforma: {platform}\n\nEditor WYSIWYG determinístico para Unity 6 uGUI.',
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
  // File Menu
  'menu.file': 'Archivo',
  'menu.newProject': 'Nuevo Proyecto...',
  'menu.openProjectFolder': 'Abrir Carpeta de Proyecto...',
  'menu.openProjectFile': 'Abrir Archivo de Proyecto (.uistudio.json)...',
  'menu.openRecent': 'Abrir Recientes',
  'menu.noRecentProjects': 'Sin proyectos recientes',
  'menu.clearRecent': 'Limpiar Proyectos Recientes',
  'menu.renameProject': 'Renombrar Proyecto...',
  'menu.save': 'Guardar',
  'menu.syncUnity': 'Sincronizar con Unity...',
  'menu.importUnityPrefab': 'Importar Prefab de Unity como Pantalla...',
  'menu.exportProject': 'Exportar Proyecto...',
  'menu.exportImage': 'Exportar Imagen...',
  'menu.changeWorkspaceRoot': 'Cambiar Carpeta Predeterminada de Workspace...',
  'menu.revealProjectFolder': 'Mostrar Carpeta del Proyecto Actual',
  'menu.openFeaturesRoot': 'Abrir Carpeta Raíz de Features',
  'menu.settings': 'Configuración...',
  'menu.openInBrowser': 'Abrir en el Navegador',
  'menu.openCliDocs': 'Abrir Documentación de CLI (CLI.md)',
  'menu.installAgentPlugins': 'Instalar Plugins de Agentes IA (Codex, Claude, Antigravity)...',

  // Edit Menu
  'menu.edit': 'Editar',
  'menu.undo': 'Deshacer',
  'menu.redo': 'Rehacer',
  'menu.cut': 'Cortar',
  'menu.copy': 'Copiar',
  'menu.paste': 'Pegar',
  'menu.pasteAsPlainText': 'Pegar sin Formato',
  'menu.selectAll': 'Seleccionar Todo',
  'menu.duplicate': 'Duplicar Selección',
  'menu.deleteSelected': 'Eliminar Selección',
  'menu.groupAsTemplate': 'Agrupar Selección como Plantilla',
  'menu.newFeature': 'Nueva Feature...',
  'menu.newScreen': 'Nueva Pantalla...',
  'menu.newPopup': 'Nuevo Popup...',
  'menu.findInHierarchy': 'Buscar en la Jerarquía...',

  // View Menu
  'menu.view': 'Ver',
  'menu.modeDesign': 'Modo Diseño',
  'menu.modeFlow': 'Modo Mapa de Flujo',
  'menu.modePlay': 'Modo Prototipo (Play)',
  'menu.reload': 'Recargar',
  'menu.forceReload': 'Forzar Recarga',
  'menu.toggleDevTools': 'Herramientas de Desarrollador',
  'menu.resetZoom': 'Zoom al 100%',
  'menu.zoomIn': 'Acercar',
  'menu.zoomOut': 'Alejar',
  'menu.zoomToFit': 'Ajustar a la Pantalla',
  'menu.zoomToSelection': 'Zoom a la Selección',
  'menu.showAnchors': 'Mostrar Anclas de Unity',
  'menu.showGrid': 'Mostrar Cuadrícula',
  'menu.showComments': 'Mostrar Comentarios',
  'menu.advancedMode': 'Modo Avanzado',
  'menu.screenSize': 'Tamaño de Pantalla y Relación de Aspecto',
  'menu.rotateOrientation': 'Rotar Orientación (Vertical / Horizontal)',
  'menu.manageScreenSizes': 'Configurar Tamaños y Proporciones...',
  'menu.toggleFullscreen': 'Pantalla Completa',
  'menu.language': 'Idioma',

  // Window Menu
  'menu.window': 'Ventana',
  'menu.showLeftSidebar': 'Mostrar Barra Lateral Izquierda',
  'menu.showRightInspector': 'Mostrar Inspector Derecho',
  'menu.sidebarPanel': 'Panel Lateral',
  'menu.tabFeatures': 'Features y Pantallas',
  'menu.tabHierarchy': 'Jerarquía',
  'menu.tabAssets': 'Assets y Plantillas',
  'menu.tabComments': 'Comentarios',
  'menu.resetPanelLayout': 'Restaurar Diseño de Paneles',
  'menu.minimize': 'Minimizar',
  'menu.maximize': 'Maximizar / Restaurar',
  'menu.alwaysOnTop': 'Siempre Encima',
  'menu.close': 'Cerrar',

  // Help & App Menu
  'menu.help': 'Ayuda',
  'menu.keyboardShortcuts': 'Atajos de Teclado...',
  'menu.checkForUpdates': 'Buscar actualizaciones...',
  'menu.installUpdate': 'Reiniciar para actualizar (v{version})',
  'menu.whatsNew': 'Novedades de v{version}...',
  'menu.versionLabel': 'Versión {version}',
  'menu.quit': 'Salir',
  'menu.about': 'Acerca de Unity UI Studio',
  'menu.hide': 'Ocultar Unity UI Studio',
  'menu.hideOthers': 'Ocultar Otros',
  'menu.unhide': 'Mostrar Todo',

  // Dialogs
  'dialog.selectFolder': 'Seleccionar Carpeta',
  'dialog.rootNotConfiguredTitle': 'Carpeta Raíz de Features No Configurada',
  'dialog.rootNotConfiguredMessage':
    'Aún no se ha configurado ninguna carpeta raíz de features. Selecciona primero una carpeta dentro de Unity UI Studio.',
  'dialog.projectFolderNotFoundTitle': 'Carpeta del Proyecto No Disponible',
  'dialog.projectFolderNotFoundMessage':
    'La carpeta del proyecto activo aún no está guardada en disco.',
  'dialog.aboutTitle': 'Acerca de Unity UI Studio',
  'dialog.aboutDetail':
    'Versión: v{version}\nShell: v{shellVersion}\nPlataforma: {platform}\n\nDiseñador WYSIWYG determinista para Unity 6 uGUI.',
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
