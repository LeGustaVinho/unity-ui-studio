import {
  interpolateMessage,
  type SupportedLocale,
  type TranslationParams,
} from '@unity-ui-studio/schema';

export const bridgeEn = {
  // Workspace & API errors
  'error.workspaceNotConfigured':
    'Features root folder is not configured. Please declare a root folder where all features and projects should be saved.',
  'error.workspaceNotConfiguredShort':
    'Features root folder is not configured yet.',
  'error.workspaceAbsoluteRequired': 'A valid absolute folder path is required.',
  'error.workspaceAbsoluteExample':
    'Please enter an absolute folder path (e.g. D:\\Projects\\MyUIStudio or /Users/you/Projects/MyUIStudio).',
  'error.foreignOsUnityPath':
    '"{projectPath}" is a {sourceOs} path and cannot be opened on {currentOs}. Please select your local Unity project folder.',
  'error.workspacePathIsFile':
    'Path "{path}" exists but is a file, not a folder.',
  'error.workspaceFolderMissing': 'Folder does not exist: "{path}"',
  'error.projectNotFound': 'Project not found',
  'error.filenameBase64Required': 'filename and base64 are required',
  'error.forbiddenPath': 'Forbidden path',
  'error.assetNotFound': 'Asset file not found',
  'error.projectPathRequired': 'projectPath is required',
  'error.projectPathQueryRequired': 'projectPath query parameter is required',
  'error.syncJobNotFound': 'Sync job not found',
  'error.syncJobIdNotFound': "Sync job '{jobId}' not found.",
  'error.syncJobNotAwaitingEditor':
    'This sync job is not waiting for a Unity Editor version choice.',
  'error.resolveEditorInvalidBody':
    'Provide { action: "install" }, { action: "use-installed", editorVersion: "<version>" }, or { action: "use-manual-path", editorPath: "<path>" }.',
  'error.invalidUnityEditorPath':
    'Could not find a Unity Editor executable at "{editorPath}". Select Unity.exe (Windows), Unity.app (macOS), or the version installation folder.',
  'error.invalidDeltaPayload': 'Invalid UnitySyncDeltaPayload',
  'error.invalidCatalogPayload': 'Invalid UnitySyncCatalog payload',
  'error.unityPrefabNotFound': 'Unity prefab not found in catalog',
  'error.validPngBodyRequired': 'Valid PNG binary body is required',
  'error.unityGuidNotIndexed': 'Unity asset GUID not indexed',
  'error.assetRequiresRasterization':
    'Asset "{name}" requires rasterization via Unity Editor Sync.',
  'error.unityAssetMissingOnDisk': 'Unity asset file missing on disk',
  'error.projectAndUnityPathRequired':
    'project and unityProjectPath are required',
  'error.openPathRequired': 'A valid project folder or .uistudio.json file path is required.',
  'error.openPathNotFound': 'Path does not exist on disk: "{path}"',
  'error.backupSnapshotNotFound': 'Backup snapshot not found',
  'error.backupRestoreFailed': 'Failed to restore backup snapshot: {error}',
  'project.untitled': 'Untitled UI Project',

  // Unity Sync Orchestrator steps
  'sync.step.cli': 'Unity CLI',
  'sync.step.project': 'Validate Unity project',
  'sync.step.diff': 'Detect incremental changes',
  'sync.step.editor': 'Unity Editor version',
  'sync.step.license': 'Unity license',
  'sync.step.package': 'Unity UI Studio package',
  'sync.step.unitySync': 'Sync changed assets from Unity',
  'sync.step.apply': 'Update Studio catalog',

  // Unity Sync stage & detail messages
  'sync.starting': 'Starting Unity Sync...',
  'sync.failedTitle': 'Unity Sync failed',
  'sync.cancelled': 'Sync cancelled by user.',
  'sync.syncingInUnity': 'Syncing assets in Unity...',
  'sync.cli.checking': 'Checking Unity CLI...',
  'sync.cli.installing': 'Installing Unity CLI automatically ({platform})...',
  'sync.cli.readyWithVersion': 'Unity CLI {version} ready',
  'sync.cli.ready': 'Unity CLI ready',
  'sync.project.validating': 'Validating Unity project...',
  'sync.project.invalidTitle': 'Invalid Unity project folder',
  'sync.project.invalidMessage':
    'The folder "{projectPath}" does not contain an Assets/ directory.',
  'sync.project.invalidHint':
    'Select the root Unity project directory that directly contains Assets/ and ProjectSettings/.',
  'sync.project.foreignOsTitle': 'Unity project path is from another OS',
  'sync.project.foreignOsMessage':
    'The configured path "{projectPath}" is a {sourceOs} path and cannot be used on {currentOs}.',
  'sync.project.foreignOsHint':
    'Click Browse (or pick a detected local project) to select your local Unity project folder on this machine.',
  'sync.project.missingVersionTitle': 'Missing ProjectVersion.txt',
  'sync.project.missingVersionMessage':
    'Could not read ProjectSettings/ProjectVersion.txt inside "{projectPath}".',
  'sync.project.missingVersionHint':
    'Make sure this is a valid Unity project directory.',
  'sync.project.unsupportedDetail': 'Unsupported Unity version ({version})',
  'sync.project.unity6RequiredTitle': 'Unity 6+ required',
  'sync.project.unity6RequiredMessage':
    'This project targets Unity {version}, but Unity UI Studio requires Unity 6 (6000.0 or newer).',
  'sync.project.unity6RequiredHint':
    'Upgrade the project to Unity 6 to use automatic Unity Sync and deterministic uGUI 2.0 export.',
  'sync.project.validated': 'Unity {version} project validated',
  'sync.diff.scanning': 'Scanning for added, modified, or removed assets...',
  'sync.diff.noChanges': 'No changes detected',
  'sync.skipped': 'Skipped',
  'sync.skippedUpToDate': 'Skipped (already up to date)',
  'sync.skippedNoLaunch': 'Skipped (no Unity launch needed)',
  'sync.skippedRemovalsOnly': 'Skipped (removals only)',
  'sync.skippedFastPrune': 'Skipped (fast prune)',
  'sync.apply.alreadyUpToDate': 'Catalog already up to date',
  'sync.complete.alreadyUpToDate': 'Already up to date (0 changes detected)',
  'sync.apply.removingDeleted': 'Removing deleted assets from catalog...',
  'sync.apply.removedCount': 'Removed {count} deleted asset(s)',
  'sync.complete.removedWithoutUnity':
    'Removed {count} deleted asset(s) without opening Unity',
  'sync.editor.checking': 'Checking installed Unity Editors...',
  'sync.editor.reusingOpen': 'Reusing open Unity Editor ({version})',
  'sync.editor.runningFallback': 'running',
  'sync.license.activeInOpenEditor': 'Active in open Unity Editor',
  'sync.editor.installed': 'Unity {version} installed',
  'sync.editor.missingDetail':
    'Unity {version} was not detected — awaiting your choice',
  'sync.editor.missingTitle': 'Unity {version} was not detected',
  'sync.editor.missingMessageWithAlternatives':
    'This project uses Unity {version}, which was not detected automatically on this machine. You can pick an already-installed Unity 6+ version, point manually to your Unity executable/folder, or install Unity {version} (~3–6 GB).',
  'sync.editor.missingMessageNoAlternatives':
    'This project uses Unity {version}, which was not detected automatically on this machine. If you already have Unity installed, point manually to its executable or folder below — or download and install Unity {version} (~3–6 GB).',
  'sync.editor.usingInstalled': 'Using installed Unity {version}',
  'sync.editor.usingManualPath': 'Using manual Unity Editor ({path})',
  'sync.editor.downloading': 'Downloading & installing Unity {version}...',
  'sync.editor.installFailedDetail': 'Unity Editor installation failed',
  'sync.editor.installFailedTitle': 'Failed to install Unity {version}',
  'sync.editor.installFailedMessage': 'Unity Editor installation failed.',
  'sync.editor.installFailedHintWin':
    'If Windows prompted for administrator permission (UAC), approve it and try again.',
  'sync.editor.installFailedHintOther':
    'Check your internet connection and disk space, then try again.',
  'sync.license.checking': 'Checking Unity license...',
  'sync.license.rechecking': 'Re-checking Unity license...',
  'sync.license.signInRequiredDetail': 'Unity sign-in required',
  'sync.license.activationRequiredDetail': 'Unity license activation required',
  'sync.license.signInRequiredTitle': 'Sign in to Unity required',
  'sync.license.activationRequiredTitle': 'Active Unity license required',
  'sync.license.signInRequiredMessage':
    'Headless Unity Sync needs a signed-in Unity account with an active license. Click below to sign in via your browser, then Sync will resume automatically.',
  'sync.license.activationRequiredMessage':
    'You are signed in to Unity, but no active license was found on this machine. Activate your Unity license (or free Unity Personal license) to continue.',
  'sync.license.active': 'Unity license active',
  'sync.package.ensuring':
    'Ensuring Unity UI Studio package is installed in project...',
  'sync.package.ready': 'Package ready (v{version})',
  'sync.package.autoStatus': 'Package {status} automatically (v{version})',
  'sync.headless.running': 'Running Unity {version} headless in background...',
  'sync.headless.failedTitle': 'Headless Unity Sync failed',
  'sync.headless.compileErrorsTitle': 'Unity project has C# compile errors',
  'sync.headless.compileErrorsMessage':
    'Unity could not run the sync exporter because the project has C# compilation errors.',
  'sync.headless.compileErrorsHint':
    'Fix the compile errors listed below in your Unity project and run Sync again.',
  'sync.headless.exitCode': 'Unity exited with code {code}.',
  'sync.headless.exitShort': 'Headless sync failed (exit {code}).',
  'sync.headless.inspectLogHint': 'Inspect the sync log at: {logFile}',
  'sync.apply.finalizing': 'Finalizing Studio catalog...',
  'sync.deltaTimeout':
    'Unity completed without delivering a sync delta to Bridge Server.',
  'sync.unitySync.done': 'Unity assets synced',
  'sync.apply.done': 'Studio catalog updated',
  'sync.complete.stats':
    'Synced +{added} added, ~{modified} modified, -{removed} removed ({unchanged} unchanged)',
  'sync.complete.generic': 'Sync completed',
  'sync.openEditor.safeModeDetail': 'Open Unity Editor is in Safe Mode',
  'sync.openEditor.safeModeMessage':
    'Open Unity Editor is in Safe Mode due to C# compile errors:\n{errors}',
  'sync.openEditor.resolvingPackage':
    'Resolving & compiling Unity UI Studio package in open Unity Editor...',
  'sync.openEditor.compileErrors': 'Unity compile errors:\n{errors}',
  'sync.openEditor.runningPipeline':
    'Running incremental sync in open Unity Editor (Pipeline)...',
  'sync.openEditor.refreshingCommands':
    'Refreshing Unity UI Studio commands in open Unity Editor...',
  'sync.openEditor.waitingPackage':
    'Waiting for open Unity Editor to load the Unity UI Studio package...',
  'sync.openEditor.focusTitle': 'Focus the open Unity Editor once',
  'sync.openEditor.focusMessage':
    'Your Unity project is already open and Unity UI Studio just installed/updated its sync package. Click the Unity Editor window once so Unity imports the package (or close Unity to run headless sync automatically). Sync will continue automatically as soon as Unity connects.',
  'sync.openEditor.runningBridge':
    'Running incremental sync inside open Unity Editor...',
  'sync.openEditor.timeout':
    'Timed out waiting for the open Unity Editor to finish syncing.',
} as const;

export type BridgeTranslationKey = keyof typeof bridgeEn;

export const bridgePt: Record<BridgeTranslationKey, string> = {
  // Workspace & API errors
  'error.workspaceNotConfigured':
    'A pasta raiz de Features não está configurada. Declare uma pasta raiz onde todas as features e projetos serão salvos.',
  'error.workspaceNotConfiguredShort':
    'A pasta raiz de Features ainda não foi configurada.',
  'error.workspaceAbsoluteRequired':
    'É obrigatório informar um caminho absoluto de pasta válido.',
  'error.workspaceAbsoluteExample':
    'Informe um caminho absoluto de pasta (ex.: D:\\Projects\\MyUIStudio ou /Users/voce/Projects/MyUIStudio).',
  'error.foreignOsUnityPath':
    '"{projectPath}" é um caminho do {sourceOs} e não pode ser aberto no {currentOs}. Selecione a pasta local do seu projeto Unity.',
  'error.workspacePathIsFile':
    'O caminho "{path}" existe, mas é um arquivo e não uma pasta.',
  'error.workspaceFolderMissing': 'A pasta não existe: "{path}"',
  'error.projectNotFound': 'Projeto não encontrado',
  'error.filenameBase64Required': 'filename e base64 são obrigatórios',
  'error.forbiddenPath': 'Caminho proibido',
  'error.assetNotFound': 'Arquivo de asset não encontrado',
  'error.projectPathRequired': 'O caminho do projeto Unity é obrigatório',
  'error.projectPathQueryRequired':
    'O parâmetro de consulta projectPath é obrigatório',
  'error.syncJobNotFound': 'Tarefa de sincronização não encontrada',
  'error.syncJobIdNotFound': "Tarefa de sincronização '{jobId}' não encontrada.",
  'error.syncJobNotAwaitingEditor':
    'Esta tarefa de sincronização não está aguardando escolha de versão do Unity Editor.',
  'error.resolveEditorInvalidBody':
    'Informe { action: "install" }, { action: "use-installed", editorVersion: "<version>" } ou { action: "use-manual-path", editorPath: "<path>" }.',
  'error.invalidUnityEditorPath':
    'Não foi possível encontrar um executável do Unity Editor em "{editorPath}". Selecione o Unity.exe (Windows), Unity.app (macOS) ou a pasta de instalação da versão.',
  'error.invalidDeltaPayload': 'Payload UnitySyncDeltaPayload inválido',
  'error.invalidCatalogPayload': 'Payload UnitySyncCatalog inválido',
  'error.unityPrefabNotFound': 'Prefab da Unity não encontrado no catálogo',
  'error.validPngBodyRequired': 'É obrigatório enviar um corpo binário PNG válido',
  'error.unityGuidNotIndexed': 'GUID de asset da Unity não indexada',
  'error.assetRequiresRasterization':
    'O asset "{name}" requer rasterização via Unity Editor Sync.',
  'error.unityAssetMissingOnDisk': 'Arquivo de asset da Unity ausente no disco',
  'error.projectAndUnityPathRequired':
    'project e unityProjectPath são obrigatórios',
  'error.openPathRequired':
    'É obrigatório informar uma pasta de projeto ou um arquivo .uistudio.json válido.',
  'error.openPathNotFound': 'O caminho não existe no disco: "{path}"',
  'error.backupSnapshotNotFound': 'Snapshot de backup não encontrado',
  'error.backupRestoreFailed': 'Falha ao restaurar snapshot de backup: {error}',
  'project.untitled': 'Projeto UI Sem Título',

  // Unity Sync Orchestrator steps
  'sync.step.cli': 'Unity CLI',
  'sync.step.project': 'Validar projeto Unity',
  'sync.step.diff': 'Detectar alterações incrementais',
  'sync.step.editor': 'Versão do Unity Editor',
  'sync.step.license': 'Licença Unity',
  'sync.step.package': 'Pacote Unity UI Studio',
  'sync.step.unitySync': 'Sincronizar assets alterados da Unity',
  'sync.step.apply': 'Atualizar catálogo do Studio',

  // Unity Sync stage & detail messages
  'sync.starting': 'Iniciando sincronização com a Unity...',
  'sync.failedTitle': 'Falha na sincronização com a Unity',
  'sync.cancelled': 'Sincronização cancelada pelo usuário.',
  'sync.syncingInUnity': 'Sincronizando assets na Unity...',
  'sync.cli.checking': 'Verificando Unity CLI...',
  'sync.cli.installing': 'Instalando Unity CLI automaticamente ({platform})...',
  'sync.cli.readyWithVersion': 'Unity CLI {version} pronto',
  'sync.cli.ready': 'Unity CLI pronto',
  'sync.project.validating': 'Validando projeto Unity...',
  'sync.project.invalidTitle': 'Pasta de projeto Unity inválida',
  'sync.project.invalidMessage':
    'A pasta "{projectPath}" não contém um diretório Assets/.',
  'sync.project.invalidHint':
    'Selecione o diretório raiz do projeto Unity que contém diretamente Assets/ e ProjectSettings/.',
  'sync.project.foreignOsTitle': 'Caminho do projeto Unity é de outro sistema',
  'sync.project.foreignOsMessage':
    'O caminho configurado "{projectPath}" é um caminho do {sourceOs} e não pode ser usado no {currentOs}.',
  'sync.project.foreignOsHint':
    'Clique em Procurar (ou selecione um projeto detectado) para escolher a pasta local do projeto Unity nesta máquina.',
  'sync.project.missingVersionTitle': 'ProjectVersion.txt ausente',
  'sync.project.missingVersionMessage':
    'Não foi possível ler ProjectSettings/ProjectVersion.txt dentro de "{projectPath}".',
  'sync.project.missingVersionHint':
    'Verifique se este é um diretório de projeto Unity válido.',
  'sync.project.unsupportedDetail': 'Versão da Unity não suportada ({version})',
  'sync.project.unity6RequiredTitle': 'Unity 6+ obrigatório',
  'sync.project.unity6RequiredMessage':
    'Este projeto usa Unity {version}, mas o Unity UI Studio requer Unity 6 (6000.0 ou superior).',
  'sync.project.unity6RequiredHint':
    'Atualize o projeto para o Unity 6 para usar o Unity Sync automático e a exportação determinística uGUI 2.0.',
  'sync.project.validated': 'Projeto Unity {version} validado',
  'sync.diff.scanning':
    'Verificando assets adicionados, modificados ou removidos...',
  'sync.diff.noChanges': 'Nenhuma alteração detectada',
  'sync.skipped': 'Ignorado',
  'sync.skippedUpToDate': 'Ignorado (já atualizado)',
  'sync.skippedNoLaunch': 'Ignorado (não precisa abrir a Unity)',
  'sync.skippedRemovalsOnly': 'Ignorado (apenas remoções)',
  'sync.skippedFastPrune': 'Ignorado (limpeza rápida)',
  'sync.apply.alreadyUpToDate': 'Catálogo já está atualizado',
  'sync.complete.alreadyUpToDate': 'Já atualizado (0 alterações detectadas)',
  'sync.apply.removingDeleted': 'Removendo assets excluídos do catálogo...',
  'sync.apply.removedCount': '{count} asset(s) excluído(s) removido(s)',
  'sync.complete.removedWithoutUnity':
    '{count} asset(s) excluído(s) removido(s) sem abrir a Unity',
  'sync.editor.checking': 'Verificando Unity Editors instalados...',
  'sync.editor.reusingOpen': 'Reutilizando Unity Editor aberto ({version})',
  'sync.editor.runningFallback': 'em execução',
  'sync.license.activeInOpenEditor': 'Ativa no Unity Editor aberto',
  'sync.editor.installed': 'Unity {version} instalado',
  'sync.editor.missingDetail':
    'Unity {version} não foi detectado — aguardando sua escolha',
  'sync.editor.missingTitle': 'Unity {version} não foi detectado',
  'sync.editor.missingMessageWithAlternatives':
    'Este projeto usa Unity {version}, que não foi detectado automaticamente nesta máquina. Você pode escolher uma versão do Unity 6+ já instalada, indicar manualmente o caminho da Unity ou instalar o Unity {version} (~3–6 GB).',
  'sync.editor.missingMessageNoAlternatives':
    'Este projeto usa Unity {version}, que não foi detectado automaticamente nesta máquina. Se a Unity já estiver instalada, indique manualmente o executável ou pasta abaixo — ou baixe e instale o Unity {version} (~3–6 GB).',
  'sync.editor.usingInstalled': 'Usando Unity {version} instalado',
  'sync.editor.usingManualPath': 'Usando Unity Editor manual ({path})',
  'sync.editor.downloading': 'Baixando e instalando Unity {version}...',
  'sync.editor.installFailedDetail': 'Falha na instalação do Unity Editor',
  'sync.editor.installFailedTitle': 'Falha ao instalar Unity {version}',
  'sync.editor.installFailedMessage': 'Falha na instalação do Unity Editor.',
  'sync.editor.installFailedHintWin':
    'Se o Windows solicitou permissão de administrador (UAC), aprove e tente novamente.',
  'sync.editor.installFailedHintOther':
    'Verifique sua conexão com a internet e o espaço em disco e tente novamente.',
  'sync.license.checking': 'Verificando licença Unity...',
  'sync.license.rechecking': 'Verificando licença Unity novamente...',
  'sync.license.signInRequiredDetail': 'Login na Unity obrigatório',
  'sync.license.activationRequiredDetail':
    'Ativação de licença Unity obrigatória',
  'sync.license.signInRequiredTitle': 'É necessário entrar na conta Unity',
  'sync.license.activationRequiredTitle': 'É necessária uma licença Unity ativa',
  'sync.license.signInRequiredMessage':
    'O Unity Sync em modo headless precisa de uma conta Unity conectada com licença ativa. Clique abaixo para entrar pelo navegador e o Sync continuará automaticamente.',
  'sync.license.activationRequiredMessage':
    'Você está conectado na Unity, mas nenhuma licença ativa foi encontrada nesta máquina. Ative sua licença Unity (ou a licença gratuita Unity Personal) para continuar.',
  'sync.license.active': 'Licença Unity ativa',
  'sync.package.ensuring':
    'Garantindo que o pacote Unity UI Studio está instalado no projeto...',
  'sync.package.ready': 'Pacote pronto (v{version})',
  'sync.package.autoStatus': 'Pacote ({status}) automaticamente (v{version})',
  'sync.headless.running':
    'Executando Unity {version} em modo headless em segundo plano...',
  'sync.headless.failedTitle': 'Falha no Unity Sync em modo headless',
  'sync.headless.compileErrorsTitle':
    'O projeto Unity possui erros de compilação C#',
  'sync.headless.compileErrorsMessage':
    'A Unity não pôde executar o exportador de sincronização porque o projeto possui erros de compilação C#.',
  'sync.headless.compileErrorsHint':
    'Corrija os erros de compilação listados abaixo no seu projeto Unity e execute o Sync novamente.',
  'sync.headless.exitCode': 'A Unity encerrou com o código {code}.',
  'sync.headless.exitShort': 'Falha no sync headless (código {code}).',
  'sync.headless.inspectLogHint': 'Inspecione o log de sync em: {logFile}',
  'sync.apply.finalizing': 'Finalizando catálogo do Studio...',
  'sync.deltaTimeout':
    'A Unity concluiu sem entregar o delta de sincronização ao Bridge Server.',
  'sync.unitySync.done': 'Assets da Unity sincronizados',
  'sync.apply.done': 'Catálogo do Studio atualizado',
  'sync.complete.stats':
    'Sincronizado: +{added} adicionados, ~{modified} modificados, -{removed} removidos ({unchanged} inalterados)',
  'sync.complete.generic': 'Sincronização concluída',
  'sync.openEditor.safeModeDetail': 'Unity Editor aberto está em Safe Mode',
  'sync.openEditor.safeModeMessage':
    'O Unity Editor aberto está em Safe Mode devido a erros de compilação C#:\n{errors}',
  'sync.openEditor.resolvingPackage':
    'Resolvendo e compilando o pacote Unity UI Studio no Unity Editor aberto...',
  'sync.openEditor.compileErrors': 'Erros de compilação Unity:\n{errors}',
  'sync.openEditor.runningPipeline':
    'Executando sync incremental no Unity Editor aberto (Pipeline)...',
  'sync.openEditor.refreshingCommands':
    'Atualizando comandos do Unity UI Studio no Unity Editor aberto...',
  'sync.openEditor.waitingPackage':
    'Aguardando o Unity Editor aberto carregar o pacote Unity UI Studio...',
  'sync.openEditor.focusTitle': 'Foque o Unity Editor aberto uma vez',
  'sync.openEditor.focusMessage':
    'Seu projeto Unity já está aberto e o Unity UI Studio acabou de instalar/atualizar o pacote de sync. Clique na janela do Unity Editor uma vez para que a Unity importe o pacote (ou feche a Unity para executar o sync headless automaticamente). O Sync continuará assim que a Unity conectar.',
  'sync.openEditor.runningBridge':
    'Executando sync incremental dentro do Unity Editor aberto...',
  'sync.openEditor.timeout':
    'Tempo esgotado aguardando o Unity Editor aberto concluir a sincronização.',
};

export const bridgeEs: Record<BridgeTranslationKey, string> = {
  // Workspace & API errors
  'error.workspaceNotConfigured':
    'La carpeta raíz de Features no está configurada. Declara una carpeta raíz donde se guardarán todas las features y proyectos.',
  'error.workspaceNotConfiguredShort':
    'La carpeta raíz de Features aún no está configurada.',
  'error.workspaceAbsoluteRequired':
    'Se requiere una ruta absoluta de carpeta válida.',
  'error.workspaceAbsoluteExample':
    'Introduce una ruta absoluta de carpeta (ej.: D:\\Projects\\MyUIStudio o /Users/tu/Projects/MyUIStudio).',
  'error.foreignOsUnityPath':
    '"{projectPath}" es una ruta de {sourceOs} y no se puede abrir en {currentOs}. Selecciona tu carpeta local del proyecto Unity.',
  'error.workspacePathIsFile':
    'La ruta "{path}" existe pero es un archivo, no una carpeta.',
  'error.workspaceFolderMissing': 'La carpeta no existe: "{path}"',
  'error.projectNotFound': 'Proyecto no encontrado',
  'error.filenameBase64Required': 'Se requieren filename y base64',
  'error.forbiddenPath': 'Ruta prohibida',
  'error.assetNotFound': 'Archivo de asset no encontrado',
  'error.projectPathRequired': 'Se requiere la ruta del proyecto Unity',
  'error.projectPathQueryRequired':
    'Se requiere el parámetro de consulta projectPath',
  'error.syncJobNotFound': 'Trabajo de sincronización no encontrado',
  'error.syncJobIdNotFound': "Trabajo de sincronización '{jobId}' no encontrado.",
  'error.syncJobNotAwaitingEditor':
    'Este trabajo de sincronización no está esperando una selección de versión de Unity Editor.',
  'error.resolveEditorInvalidBody':
    'Proporciona { action: "install" }, { action: "use-installed", editorVersion: "<version>" } o { action: "use-manual-path", editorPath: "<path>" }.',
  'error.invalidUnityEditorPath':
    'No se pudo encontrar un ejecutable de Unity Editor en "{editorPath}". Selecciona Unity.exe (Windows), Unity.app (macOS) o la carpeta de instalación de la versión.',
  'error.invalidDeltaPayload': 'Payload UnitySyncDeltaPayload inválido',
  'error.invalidCatalogPayload': 'Payload UnitySyncCatalog inválido',
  'error.unityPrefabNotFound': 'Prefab de Unity no encontrado en el catálogo',
  'error.validPngBodyRequired': 'Se requiere un cuerpo binario PNG válido',
  'error.unityGuidNotIndexed': 'GUID de asset de Unity no indexado',
  'error.assetRequiresRasterization':
    'El asset "{name}" requiere rasterización mediante Unity Editor Sync.',
  'error.unityAssetMissingOnDisk': 'Falta el archivo de asset de Unity en disco',
  'error.projectAndUnityPathRequired':
    'Se requieren project y unityProjectPath',
  'error.openPathRequired':
    'Se requiere una carpeta de proyecto o un archivo .uistudio.json válido.',
  'error.openPathNotFound': 'La ruta no existe en el disco: "{path}"',
  'error.backupSnapshotNotFound': 'Snapshot de respaldo no encontrado',
  'error.backupRestoreFailed': 'Error al restaurar el snapshot de respaldo: {error}',
  'project.untitled': 'Proyecto UI Sin Título',

  // Unity Sync Orchestrator steps
  'sync.step.cli': 'Unity CLI',
  'sync.step.project': 'Validar proyecto Unity',
  'sync.step.diff': 'Detectar cambios incrementales',
  'sync.step.editor': 'Versión de Unity Editor',
  'sync.step.license': 'Licencia de Unity',
  'sync.step.package': 'Paquete Unity UI Studio',
  'sync.step.unitySync': 'Sincronizar assets modificados de Unity',
  'sync.step.apply': 'Actualizar catálogo de Studio',

  // Unity Sync stage & detail messages
  'sync.starting': 'Iniciando sincronización con Unity...',
  'sync.failedTitle': 'Error en la sincronización con Unity',
  'sync.cancelled': 'Sincronización cancelada por el usuario.',
  'sync.syncingInUnity': 'Sincronizando assets en Unity...',
  'sync.cli.checking': 'Comprobando Unity CLI...',
  'sync.cli.installing': 'Instalando Unity CLI automáticamente ({platform})...',
  'sync.cli.readyWithVersion': 'Unity CLI {version} listo',
  'sync.cli.ready': 'Unity CLI listo',
  'sync.project.validating': 'Validando proyecto Unity...',
  'sync.project.invalidTitle': 'Carpeta de proyecto Unity inválida',
  'sync.project.invalidMessage':
    'La carpeta "{projectPath}" no contiene un directorio Assets/.',
  'sync.project.invalidHint':
    'Selecciona la carpeta raíz del proyecto Unity que contiene directamente Assets/ y ProjectSettings/.',
  'sync.project.foreignOsTitle': 'La ruta del proyecto Unity es de otro sistema',
  'sync.project.foreignOsMessage':
    'La ruta configurada "{projectPath}" es una ruta de {sourceOs} y no puede usarse en {currentOs}.',
  'sync.project.foreignOsHint':
    'Haz clic en Examinar (o elige un proyecto detectado) para seleccionar la carpeta local de tu proyecto Unity en este equipo.',
  'sync.project.missingVersionTitle': 'Falta ProjectVersion.txt',
  'sync.project.missingVersionMessage':
    'No se pudo leer ProjectSettings/ProjectVersion.txt dentro de "{projectPath}".',
  'sync.project.missingVersionHint':
    'Asegúrate de que sea un directorio de proyecto Unity válido.',
  'sync.project.unsupportedDetail': 'Versión de Unity no compatible ({version})',
  'sync.project.unity6RequiredTitle': 'Se requiere Unity 6+',
  'sync.project.unity6RequiredMessage':
    'Este proyecto usa Unity {version}, pero Unity UI Studio requiere Unity 6 (6000.0 o superior).',
  'sync.project.unity6RequiredHint':
    'Actualiza el proyecto a Unity 6 para usar Unity Sync automático y exportación determinista uGUI 2.0.',
  'sync.project.validated': 'Proyecto Unity {version} validado',
  'sync.diff.scanning': 'Buscando assets añadidos, modificados o eliminados...',
  'sync.diff.noChanges': 'No se detectaron cambios',
  'sync.skipped': 'Omitido',
  'sync.skippedUpToDate': 'Omitido (ya actualizado)',
  'sync.skippedNoLaunch': 'Omitido (no es necesario abrir Unity)',
  'sync.skippedRemovalsOnly': 'Omitido (solo eliminaciones)',
  'sync.skippedFastPrune': 'Omitido (limpieza rápida)',
  'sync.apply.alreadyUpToDate': 'El catálogo ya está actualizado',
  'sync.complete.alreadyUpToDate': 'Ya actualizado (0 cambios detectados)',
  'sync.apply.removingDeleted': 'Eliminando assets borrados del catálogo...',
  'sync.apply.removedCount': '{count} asset(s) eliminado(s) del catálogo',
  'sync.complete.removedWithoutUnity':
    'Se eliminaron {count} asset(s) borrado(s) sin abrir Unity',
  'sync.editor.checking': 'Comprobando Unity Editors instalados...',
  'sync.editor.reusingOpen': 'Reutilizando Unity Editor abierto ({version})',
  'sync.editor.runningFallback': 'en ejecución',
  'sync.license.activeInOpenEditor': 'Activa en el Unity Editor abierto',
  'sync.editor.installed': 'Unity {version} instalado',
  'sync.editor.missingDetail':
    'Unity {version} no fue detectado — esperando tu elección',
  'sync.editor.missingTitle': 'Unity {version} no fue detectado',
  'sync.editor.missingMessageWithAlternatives':
    'Este proyecto usa Unity {version}, que no se detectó automáticamente en este equipo. Puedes elegir una versión de Unity 6+ ya instalada, indicar manualmente la ruta de Unity o instalar Unity {version} (~3–6 GB).',
  'sync.editor.missingMessageNoAlternatives':
    'Este proyecto usa Unity {version}, que no se detectó automáticamente en este equipo. Si ya tienes Unity instalado, indica manualmente su ejecutable o carpeta abajo — o descarga e instala Unity {version} (~3–6 GB).',
  'sync.editor.usingInstalled': 'Usando Unity {version} instalado',
  'sync.editor.usingManualPath': 'Usando Unity Editor manual ({path})',
  'sync.editor.downloading': 'Descargando e instalando Unity {version}...',
  'sync.editor.installFailedDetail': 'Error al instalar Unity Editor',
  'sync.editor.installFailedTitle': 'Error al instalar Unity {version}',
  'sync.editor.installFailedMessage': 'La instalación de Unity Editor falló.',
  'sync.editor.installFailedHintWin':
    'Si Windows solicitó permiso de administrador (UAC), apruébalo e inténtalo de nuevo.',
  'sync.editor.installFailedHintOther':
    'Comprueba tu conexión a internet y el espacio en disco, e inténtalo de nuevo.',
  'sync.license.checking': 'Comprobando licencia de Unity...',
  'sync.license.rechecking': 'Comprobando licencia de Unity nuevamente...',
  'sync.license.signInRequiredDetail': 'Inicio de sesión en Unity requerido',
  'sync.license.activationRequiredDetail':
    'Activación de licencia de Unity requerida',
  'sync.license.signInRequiredTitle': 'Se requiere iniciar sesión en Unity',
  'sync.license.activationRequiredTitle':
    'Se requiere una licencia activa de Unity',
  'sync.license.signInRequiredMessage':
    'Unity Sync en modo headless necesita una cuenta de Unity con sesión iniciada y licencia activa. Haz clic abajo para iniciar sesión en el navegador y Sync continuará automáticamente.',
  'sync.license.activationRequiredMessage':
    'Has iniciado sesión en Unity, pero no se encontró ninguna licencia activa en este equipo. Activa tu licencia de Unity (o la licencia gratuita Unity Personal) para continuar.',
  'sync.license.active': 'Licencia de Unity activa',
  'sync.package.ensuring':
    'Verificando que el paquete Unity UI Studio esté instalado en el proyecto...',
  'sync.package.ready': 'Paquete listo (v{version})',
  'sync.package.autoStatus': 'Paquete ({status}) automáticamente (v{version})',
  'sync.headless.running':
    'Ejecutando Unity {version} en modo headless en segundo plano...',
  'sync.headless.failedTitle': 'Error en Unity Sync headless',
  'sync.headless.compileErrorsTitle':
    'El proyecto Unity tiene errores de compilación C#',
  'sync.headless.compileErrorsMessage':
    'Unity no pudo ejecutar el exportador de sincronización porque el proyecto tiene errores de compilación C#.',
  'sync.headless.compileErrorsHint':
    'Corrige los errores de compilación mostrados abajo en tu proyecto Unity y vuelve a ejecutar Sync.',
  'sync.headless.exitCode': 'Unity finalizó con el código {code}.',
  'sync.headless.exitShort': 'Sync headless falló (código {code}).',
  'sync.headless.inspectLogHint': 'Revisa el log de sync en: {logFile}',
  'sync.apply.finalizing': 'Finalizando catálogo de Studio...',
  'sync.deltaTimeout':
    'Unity finalizó sin entregar un delta de sincronización al Bridge Server.',
  'sync.unitySync.done': 'Assets de Unity sincronizados',
  'sync.apply.done': 'Catálogo de Studio actualizado',
  'sync.complete.stats':
    'Sincronizado: +{added} añadidos, ~{modified} modificados, -{removed} eliminados ({unchanged} sin cambios)',
  'sync.complete.generic': 'Sincronización completada',
  'sync.openEditor.safeModeDetail': 'Unity Editor abierto está en Safe Mode',
  'sync.openEditor.safeModeMessage':
    'El Unity Editor abierto está en Safe Mode debido a errores de compilación C#:\n{errors}',
  'sync.openEditor.resolvingPackage':
    'Resolviendo y compilando el paquete Unity UI Studio en el Unity Editor abierto...',
  'sync.openEditor.compileErrors': 'Errores de compilación de Unity:\n{errors}',
  'sync.openEditor.runningPipeline':
    'Ejecutando sincronización incremental en el Unity Editor abierto (Pipeline)...',
  'sync.openEditor.refreshingCommands':
    'Actualizando comandos de Unity UI Studio en el Unity Editor abierto...',
  'sync.openEditor.waitingPackage':
    'Esperando a que el Unity Editor abierto cargue el paquete Unity UI Studio...',
  'sync.openEditor.focusTitle': 'Enfoca el Unity Editor abierto una vez',
  'sync.openEditor.focusMessage':
    'Tu proyecto Unity ya está abierto y Unity UI Studio acaba de instalar/actualizar su paquete de sincronización. Haz clic una vez en la ventana de Unity Editor para que importe el paquete (o cierra Unity para ejecutar sync headless automáticamente). Sync continuará en cuanto Unity se conecte.',
  'sync.openEditor.runningBridge':
    'Ejecutando sincronización incremental dentro del Unity Editor abierto...',
  'sync.openEditor.timeout':
    'Se agotó el tiempo de espera mientras el Unity Editor abierto terminaba la sincronización.',
};

export const BRIDGE_TRANSLATIONS: Record<
  SupportedLocale,
  Record<BridgeTranslationKey, string>
> = {
  en: bridgeEn,
  pt: bridgePt,
  es: bridgeEs,
};

export function tBridge(
  locale: SupportedLocale,
  key: BridgeTranslationKey,
  params?: TranslationParams
): string {
  const dict = BRIDGE_TRANSLATIONS[locale] ?? bridgeEn;
  const template = dict[key] ?? bridgeEn[key];
  return interpolateMessage(template, params);
}
