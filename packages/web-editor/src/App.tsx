import React, { useEffect, useLayoutEffect, useState } from 'react';
import { FileJson, FolderOpen, Plus, Settings } from 'lucide-react';
import {
  LeftTab,
  SettingsTab,
  useStudioStore,
  WorkspaceMode,
} from './store/useStudioStore';
import { requestDeleteNodesSafe } from './utils/deleteNodesGuard';
import {
  setLocale,
  syncInitialDocumentLocale,
  t,
  useI18n,
} from './i18n';
import { TopBar } from './components/layout/TopBar';
import { LeftSidebar } from './components/layout/LeftSidebar';
import { ViewportStage } from './components/canvas/ViewportStage';
import { RightInspector } from './components/inspector/RightInspector';
import { ResizeHandleBar } from './components/layout/ResizeHandleBar';
import { FlowMapView } from './features/flow/FlowMapView';
import { PrototypePlayer } from './features/play/PrototypePlayer';
import { NineSliceEditorModal } from './components/modals/NineSliceEditorModal';
import { UnitySyncModal } from './components/modals/UnitySyncModal';
import { AgentPluginModal } from './components/modals/AgentPluginModal';
import { ExportModal } from './components/modals/ExportModal';
import { ExportImageModal } from './components/modals/ExportImageModal';
import { ImportUnityPrefabModal } from './components/modals/ImportUnityPrefabModal';
import { WorkspaceRootModal } from './components/modals/WorkspaceRootModal';
import { StudioDialogModal } from './components/modals/StudioDialogModal';
import { UpdateModal } from './components/modals/UpdateModal';
import { WhatsNewModal } from './components/modals/WhatsNewModal';
import { SettingsModal } from './components/modals/SettingsModal';
import { ProjectLoadingOverlay } from './components/modals/ProjectLoadingOverlay';
import { FolderProjectsPickerModal } from './components/modals/FolderProjectsPickerModal';
import { KeyboardShortcutsModal } from './components/modals/KeyboardShortcutsModal';
import { ContextMenuHost } from './components/common/ContextMenuHost';
import {
  openContextMenuFromEvent,
  useContextMenuStore,
} from './store/useContextMenuStore';
import { openPromptDialog, useDialogStore } from './store/useDialogStore';
import { confirmAndDeleteScreens } from './utils/screenDeletion';
import { useUpdateStore } from './store/useUpdateStore';
import {
  runNewProjectFlow,
  runOpenProjectFileFlow,
  runOpenProjectFolderFlow,
  runRenameProjectFlow,
  useFolderPickerStore,
} from './utils/projectOpenFlow';
import { getArrowNudgeDelta } from './utils/nodeNudge';

export const App: React.FC = () => {
  const { t: tr } = useI18n();
  const mode = useStudioStore((s) => s.mode);
  const showLeftSidebar = useStudioStore((s) => s.showLeftSidebar);
  const showRightInspector = useStudioStore((s) => s.showRightInspector);
  const leftPanelWidth = useStudioStore((s) => s.leftPanelWidth);
  const rightPanelWidth = useStudioStore((s) => s.rightPanelWidth);
  const setLeftPanelWidth = useStudioStore((s) => s.setLeftPanelWidth);
  const setRightPanelWidth = useStudioStore((s) => s.setRightPanelWidth);
  const setShowLeftSidebar = useStudioStore((s) => s.setShowLeftSidebar);
  const setShowRightInspector = useStudioStore((s) => s.setShowRightInspector);
  const setWorkspaceModalOpen = useStudioStore((s) => s.setWorkspaceModalOpen);
  const openSettingsModal = useStudioStore((s) => s.openSettingsModal);
  const toastMessage = useStudioStore((s) => s.toastMessage);
  const bootstrap = useStudioStore((s) => s.bootstrap);

  // Fields synced to Electron native menu bar
  const showAnchors = useStudioStore((s) => s.showAnchors);
  const showGrid = useStudioStore((s) => s.showGrid);
  const showComments = useStudioStore((s) => s.showComments);
  const advancedMode = useStudioStore((s) => s.advancedMode);
  const leftTab = useStudioStore((s) => s.leftTab);
  const activeDevicePresetId = useStudioStore(
    (s) => s.project.activeDevicePresetId
  );
  const devicePresets = useStudioStore((s) => s.project.devicePresets);
  const activeProjectDir = useStudioStore((s) => s.activeProjectDir);
  const recentProjects = useStudioStore((s) => s.recentProjects);

  // Empty workspace detection (no Monster Market auto-creation)
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const workspaceConfigured = useStudioStore((s) => s.workspaceConfigured);
  const hasLoadedWorkspaceProjects = useStudioStore(
    (s) => s.hasLoadedWorkspaceProjects
  );
  const projectList = useStudioStore((s) => s.projectList);
  const projectLoading = useStudioStore((s) => s.projectLoading);

  const [whatsNewTrigger, setWhatsNewTrigger] = useState(0);

  const showEmptyWorkspaceState =
    bridgeOnline &&
    workspaceConfigured &&
    hasLoadedWorkspaceProjects &&
    projectList.length === 0 &&
    !activeProjectDir &&
    !projectLoading?.active;

  useEffect(() => {
    syncInitialDocumentLocale();
    window.__uistudioI18n = {
      setLocale: (next) => setLocale(next),
    };
    window.__uistudioModals = {
      openAgentPlugins: () =>
        useStudioStore.getState().setAgentPluginModalOpen(true),
      openWhatsNew: () => setWhatsNewTrigger((n) => n + 1),
    };
    window.__uistudioCommands = {
      run: (command: string, payload?: unknown) => {
        const state = useStudioStore.getState();
        const data = (payload ?? {}) as Record<string, unknown>;
        switch (command) {
          // File
          case 'file.newProject':
            void runNewProjectFlow();
            break;
          case 'file.openProjectFolder':
            void runOpenProjectFolderFlow();
            break;
          case 'file.openProjectFile':
            void runOpenProjectFileFlow();
            break;
          case 'file.openRecent': {
            const dirPath =
              typeof data.dirPath === 'string' ? data.dirPath : '';
            const id = typeof data.id === 'string' ? data.id : '';
            if (dirPath) {
              void state.openProjectFromPath(dirPath);
            } else if (id) {
              void state.openProjectById(id);
            }
            break;
          }
          case 'file.clearRecent':
            void state.clearRecentProjects();
            break;
          case 'file.save':
            void state.saveNow().then(() => {
              useStudioStore.getState().showToast(t('toast.projectSaved'));
            });
            break;
          case 'file.renameProject':
            void runRenameProjectFlow();
            break;
          case 'file.openUnitySync':
            state.setUnitySyncModalOpen(true);
            break;
          case 'file.importUnityPrefab':
            state.openImportUnityPrefabModal();
            break;
          case 'file.openExport':
            state.setExportModalOpen(true);
            break;
          case 'file.openExportImage':
            state.openExportImageForCurrentContext();
            break;
          case 'file.openWorkspaceRoot':
            state.setWorkspaceModalOpen(true);
            break;

          // Edit
          case 'edit.duplicate':
            state.duplicateSelectedNode();
            break;
          case 'edit.deleteSelected':
            if (state.selectedNodeIds.length > 0) {
              requestDeleteNodesSafe(state.selectedNodeIds);
            }
            break;
          case 'edit.groupAsTemplate': {
            const firstId = state.selectedNodeIds[0];
            if (firstId) {
              void (async () => {
                const name = await openPromptDialog({
                  title: t('hierarchy.groupNodeAsTemplateTooltip'),
                  message: t('hierarchy.groupNodeAsTemplateTooltip'),
                  defaultValue: 'NewTemplate',
                  confirmLabel: t('common.create'),
                });
                if (name) {
                  useStudioStore.getState().groupNodeAsPrefab(firstId, name);
                }
              })();
            }
            break;
          }
          case 'edit.newFeature':
            void (async () => {
              const name = await openPromptDialog({
                title: t('sidebar.addFeatureTooltip'),
                message: t('sidebar.featureNamePrompt'),
                defaultValue: '',
                confirmLabel: t('common.create'),
              });
              if (name) useStudioStore.getState().addFeature(name);
            })();
            break;
          case 'edit.newScreen':
          case 'edit.newPopup': {
            const kind = command === 'edit.newPopup' ? 'popup' : 'screen';
            const featId =
              state.activeFeatureId ??
              state.project.featureOrder[0] ??
              Object.keys(state.project.features)[0];
            if (!featId) break;
            void (async () => {
              const name = await openPromptDialog({
                title:
                  kind === 'popup'
                    ? t('sidebar.addOverlayPopupTooltip')
                    : t('sidebar.addFullscreenScreenTooltip'),
                message: t('sidebar.newScreenPrompt', {
                  kind: kind === 'popup' ? t('common.popup') : t('common.screen'),
                }),
                defaultValue:
                  kind === 'popup'
                    ? t('sidebar.newPopupDefault')
                    : t('sidebar.newScreenDefault'),
                confirmLabel: t('common.create'),
              });
              if (name) {
                useStudioStore.getState().addScreenOrPopup(featId, name, kind);
              }
            })();
            break;
          }
          case 'edit.findInHierarchy':
            state.triggerHierarchySearchFocus();
            break;

          // View
          case 'view.setMode': {
            const nextMode = data.mode as WorkspaceMode | undefined;
            if (nextMode === 'design' || nextMode === 'flow' || nextMode === 'play') {
              state.setMode(nextMode);
            }
            break;
          }
          case 'view.toggleAnchors':
            state.setShowAnchors(!state.showAnchors);
            break;
          case 'view.toggleGrid':
            state.setShowGrid(!state.showGrid);
            break;
          case 'view.toggleComments':
            state.setShowComments(!state.showComments);
            break;
          case 'view.toggleAdvancedMode':
            state.setAdvancedMode(!state.advancedMode);
            break;
          case 'view.selectDevicePreset':
            if (typeof data.id === 'string' && data.id) {
              state.setActiveDevicePreset(data.id);
            }
            break;
          case 'view.rotateOrientation':
            state.flipActiveDeviceOrientation();
            break;

          // Window
          case 'window.toggleLeftSidebar':
            state.setShowLeftSidebar(!state.showLeftSidebar);
            break;
          case 'window.toggleRightInspector':
            state.setShowRightInspector(!state.showRightInspector);
            break;
          case 'window.setLeftTab': {
            const tab = data.tab as LeftTab | undefined;
            if (
              tab === 'features' ||
              tab === 'hierarchy' ||
              tab === 'assets' ||
              tab === 'comments'
            ) {
              state.setMode('design');
              state.setShowLeftSidebar(true);
              state.setLeftTab(tab);
            }
            break;
          }
          case 'window.resetPanelLayout':
            state.resetPanelLayout();
            break;

          // App / Help
          case 'app.openSettings': {
            const tab = (data.tab as SettingsTab | undefined) ?? 'general';
            state.openSettingsModal(tab);
            break;
          }
          case 'help.openShortcuts':
            state.setShortcutsModalOpen(true);
            break;
          default:
            break;
        }
      },
    };
    return () => {
      delete window.__uistudioI18n;
      delete window.__uistudioModals;
      delete window.__uistudioCommands;
    };
  }, []);

  // Keep Electron native menu checkmarks, screen presets & recent projects in sync
  useEffect(() => {
    if (!window.uistudioDesktop?.syncMenuState) return;
    void window.uistudioDesktop
      .syncMenuState({
        mode,
        showAnchors,
        showGrid,
        showComments,
        advancedMode,
        showLeftSidebar,
        showRightInspector,
        leftTab,
        activeDevicePresetId,
        devicePresets: devicePresets.map((d) => ({
          id: d.id,
          name: d.name,
          width: d.width,
          height: d.height,
        })),
        activeProjectDir,
        recentProjects,
      })
      .catch(() => undefined);
  }, [
    mode,
    showAnchors,
    showGrid,
    showComments,
    advancedMode,
    showLeftSidebar,
    showRightInspector,
    leftTab,
    activeDevicePresetId,
    devicePresets,
    activeProjectDir,
    recentProjects,
  ]);

  useLayoutEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    useContextMenuStore.getState().closeMenu();
  }, [mode]);

  useEffect(() => {
    return useUpdateStore.getState().initDesktopListener();
  }, []);

  // Prevent accidental browser/Electron page-zoom when pinching outside the canvas stage
  useEffect(() => {
    const preventGlobalPinchZoom = (e: WheelEvent) => {
      if (e.ctrlKey) {
        e.preventDefault();
      }
    };
    const preventSafariPageGesture = (e: Event) => {
      e.preventDefault();
    };
    window.addEventListener('wheel', preventGlobalPinchZoom, { passive: false });
    window.addEventListener('gesturestart', preventSafariPageGesture, {
      passive: false,
    });
    window.addEventListener('gesturechange', preventSafariPageGesture, {
      passive: false,
    });
    return () => {
      window.removeEventListener('wheel', preventGlobalPinchZoom);
      window.removeEventListener('gesturestart', preventSafariPageGesture);
      window.removeEventListener('gesturechange', preventSafariPageGesture);
    };
  }, []);

  // Figma-familiar global keyboard shortcuts + Electron Edit menu bridge
  useEffect(() => {
    const runGlobalHistoryAction = (kind: 'undo' | 'redo'): boolean => {
      const activeEl = document.activeElement as HTMLElement | null;
      if (
        useDialogStore.getState().activeDialog ||
        Boolean(activeEl?.closest?.('[role="dialog"]'))
      ) {
        return false;
      }
      const state = useStudioStore.getState();
      if (kind === 'undo') state.undo();
      else state.redo();
      return true;
    };

    const win = window as unknown as {
      __uistudioHistory?: { undo: () => boolean; redo: () => boolean };
    };
    win.__uistudioHistory = {
      undo: () => runGlobalHistoryAction('undo'),
      redo: () => runGlobalHistoryAction('redo'),
    };

    const lastNudgeBurst = {
      ts: 0,
      selectionKey: '',
      projectRef: null as unknown,
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (useDialogStore.getState().activeDialog) return;
      const target = e.target as HTMLElement | null;
      const isTextInput =
        target instanceof HTMLInputElement &&
        ![
          'checkbox',
          'radio',
          'button',
          'submit',
          'reset',
          'range',
          'color',
          'file',
        ].includes(target.type);
      const inInput =
        isTextInput ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable;

      const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
      const state = useStudioStore.getState();
      const keyLower = e.key.toLowerCase();

      if (mod && (keyLower === 'z' || e.code === 'KeyZ')) {
        if (runGlobalHistoryAction(e.shiftKey ? 'redo' : 'undo')) {
          e.preventDefault();
        }
        return;
      }
      if (mod && (keyLower === 'y' || e.code === 'KeyY')) {
        if (runGlobalHistoryAction('redo')) {
          e.preventDefault();
        }
        return;
      }
      if (mod && (keyLower === 's' || e.code === 'KeyS')) {
        e.preventDefault();
        void state.saveNow();
        state.showToast(t('toast.projectSaved'));
        return;
      }
      if (mod && (e.key === ',' || e.code === 'Comma')) {
        e.preventDefault();
        state.openSettingsModal('general');
        return;
      }
      if (mod && (e.key === '/' || e.code === 'Slash')) {
        e.preventDefault();
        state.setShortcutsModalOpen(!state.shortcutsModalOpen);
        return;
      }
      if (mod && !e.shiftKey && (keyLower === 'o' || e.code === 'KeyO')) {
        e.preventDefault();
        void runOpenProjectFolderFlow();
        return;
      }
      if (mod && !e.shiftKey && (keyLower === 'n' || e.code === 'KeyN')) {
        e.preventDefault();
        void runNewProjectFlow();
        return;
      }
      if (mod && !e.shiftKey && (keyLower === 'e' || e.code === 'KeyE')) {
        e.preventDefault();
        state.setExportModalOpen(true);
        return;
      }
      if (mod && e.shiftKey && (keyLower === 'e' || e.code === 'KeyE')) {
        e.preventDefault();
        state.openExportImageForCurrentContext();
        return;
      }
      if (mod && e.shiftKey && (keyLower === 'u' || e.code === 'KeyU')) {
        e.preventDefault();
        state.setUnitySyncModalOpen(true);
        return;
      }
      if (mod && !e.shiftKey && (keyLower === 'b' || e.code === 'KeyB')) {
        e.preventDefault();
        state.setShowLeftSidebar(!state.showLeftSidebar);
        return;
      }
      if (mod && (e.key === '\\' || e.code === 'Backslash')) {
        e.preventDefault();
        state.setShowRightInspector(!state.showRightInspector);
        return;
      }
      if (mod && !e.shiftKey && (keyLower === 'f' || e.code === 'KeyF')) {
        e.preventDefault();
        state.triggerHierarchySearchFocus();
        return;
      }
      if (mod && !e.shiftKey && (e.code === 'Digit1' || e.key === '1')) {
        e.preventDefault();
        state.setMode('design');
        return;
      }
      if (mod && !e.shiftKey && (e.code === 'Digit2' || e.key === '2')) {
        e.preventDefault();
        state.setMode('flow');
        return;
      }
      if (mod && !e.shiftKey && (e.code === 'Digit3' || e.key === '3')) {
        e.preventDefault();
        state.setMode('play');
        return;
      }

      // Figma Desktop canvas zoom shortcuts (Cmd/Ctrl + '+', '-', '0')
      if (
        mod &&
        (e.key === '=' ||
          e.key === '+' ||
          e.code === 'Equal' ||
          e.code === 'NumpadAdd')
      ) {
        e.preventDefault();
        if (!inInput) window.__uistudioViewport?.zoomIn();
        return;
      }
      if (
        mod &&
        (e.key === '-' ||
          e.key === '_' ||
          e.code === 'Minus' ||
          e.code === 'NumpadSubtract')
      ) {
        e.preventDefault();
        if (!inInput) window.__uistudioViewport?.zoomOut();
        return;
      }
      if (
        mod &&
        (e.key === '0' || e.code === 'Digit0' || e.code === 'Numpad0')
      ) {
        e.preventDefault();
        if (!inInput) window.__uistudioViewport?.zoomTo100();
        return;
      }

      if (inInput) return;

      // Viewport zoom shortcuts available in both Design and Flow modes (Figma standard)
      if (
        !mod &&
        !e.altKey &&
        (state.mode === 'design' || state.mode === 'flow')
      ) {
        if (e.shiftKey && (e.code === 'Digit1' || e.key === '!')) {
          e.preventDefault();
          window.__uistudioViewport?.fitToViewport();
          return;
        }
        if (e.shiftKey && (e.code === 'Digit2' || e.key === '@')) {
          e.preventDefault();
          window.__uistudioViewport?.zoomToSelection();
          return;
        }
        if (e.shiftKey && (e.code === 'Digit0' || e.key === ')')) {
          e.preventDefault();
          window.__uistudioViewport?.zoomTo100();
          return;
        }
        if (
          e.key === '+' ||
          (!e.shiftKey && e.key === '=') ||
          e.code === 'NumpadAdd'
        ) {
          e.preventDefault();
          window.__uistudioViewport?.zoomIn();
          return;
        }
        if (
          !e.shiftKey &&
          (e.key === '-' || e.code === 'NumpadSubtract')
        ) {
          e.preventDefault();
          window.__uistudioViewport?.zoomOut();
          return;
        }
      }

      const anyModalOpen =
        state.settingsModal.open ||
        state.exportModalOpen ||
        Boolean(state.exportImageTarget) ||
        state.unitySyncModalOpen ||
        Boolean(state.nineSliceSpriteId) ||
        state.agentPluginModalOpen ||
        state.importUnityPrefabModal.open ||
        state.workspaceModalOpen ||
        state.shortcutsModalOpen ||
        Boolean(state.projectLoading) ||
        Boolean(useFolderPickerStore.getState().dirPath) ||
        useUpdateStore.getState().modalOpen ||
        Boolean(document.querySelector('[role="dialog"]'));

      if (e.key === 'Escape') {
        if (anyModalOpen || useContextMenuStore.getState().isOpen) return;
        if (state.mode === 'flow' && state.selectedScreenIds.length > 0) {
          e.preventDefault();
          state.setSelectedScreenIds([], { focus: false });
          return;
        }
        if (state.mode === 'design') {
          if (state.activeCommentId) {
            e.preventDefault();
            state.setActiveCommentId(null);
            return;
          }
          if (state.activeTool !== 'select') {
            e.preventDefault();
            state.setActiveTool('select');
            return;
          }
          if (state.selectedScreenIds.length > 1) {
            e.preventDefault();
            state.clearMultiScreenSelection();
            return;
          }
          if (state.selectedNodeIds.length > 0) {
            e.preventDefault();
            state.selectNodes([]);
            return;
          }
        }
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (state.mode === 'flow' && state.flowViewMode === 'edit') {
          const visibleFlowSelected = state.selectedScreenIds.filter((id) => {
            const sc = state.project.screens[id];
            if (!sc) return false;
            return (
              !state.flowFilterFeatureId ||
              sc.featureId === state.flowFilterFeatureId
            );
          });
          if (visibleFlowSelected.length > 0) {
            e.preventDefault();
            void confirmAndDeleteScreens(visibleFlowSelected, t);
          }
          return;
        }
        if (state.mode === 'design') {
          if (state.activeTool === 'comment' || state.activeCommentId) return;
          const activeEl = document.activeElement as HTMLElement | null;
          const insideFeaturesList =
            Boolean(target?.closest?.('[data-testid="features-screens-list"]')) ||
            Boolean(activeEl?.closest?.('[data-testid="features-screens-list"]'));
          const shouldDeleteScreens =
            state.selectedScreenIds.length > 0 &&
            (insideFeaturesList ||
              (state.screenSelectionFocused &&
                state.leftTab === 'features' &&
                state.selectedScreenIds.length > 1));
          e.preventDefault();
          if (shouldDeleteScreens) {
            void confirmAndDeleteScreens(state.selectedScreenIds, t);
          } else {
            requestDeleteNodesSafe(state.selectedNodeIds);
          }
          return;
        }
      }

      if (state.mode !== 'design') return;

      // Keyboard arrow-key nudging (1px normal, 10px with Shift, Unity Y-up, 500ms undo coalescing)
      const arrowDelta =
        !anyModalOpen &&
        !mod &&
        !e.altKey &&
        !useContextMenuStore.getState().isOpen &&
        state.activeTool !== 'comment' &&
        !state.activeCommentId &&
        state.selectedNodeIds.length > 0 &&
        !(target instanceof HTMLInputElement) &&
        !target?.closest?.(
          '[role="menu"], [role="listbox"], [role="slider"], [role="dialog"]'
        )
          ? getArrowNudgeDelta(e.key, e.shiftKey)
          : null;
      if (arrowDelta) {
        e.preventDefault();
        const now = Date.now();
        const selectionKey = state.selectedNodeIds.join('|');
        const shouldCoalesce =
          now - lastNudgeBurst.ts < 500 &&
          lastNudgeBurst.selectionKey === selectionKey &&
          lastNudgeBurst.projectRef === state.project;
        const movedCount = state.nudgeSelectedNodes(
          arrowDelta.dx,
          arrowDelta.dy,
          { skipHistory: shouldCoalesce }
        );
        if (movedCount > 0) {
          lastNudgeBurst.ts = now;
          lastNudgeBurst.selectionKey = selectionKey;
          lastNudgeBurst.projectRef = useStudioStore.getState().project;
        }
        return;
      }

      if (!anyModalOpen && mod && !e.shiftKey && (keyLower === 'c' || e.code === 'KeyC')) {
        const hasTextSelection = Boolean(window.getSelection?.()?.toString());
        if (!hasTextSelection && state.selectedNodeIds.length > 0) {
          e.preventDefault();
          state.copySelectedNodes();
          return;
        }
      }
      if (!anyModalOpen && mod && !e.shiftKey && (keyLower === 'x' || e.code === 'KeyX')) {
        if (state.selectedNodeIds.length > 0) {
          e.preventDefault();
          state.cutSelectedNodes();
          return;
        }
      }
      if (!anyModalOpen && mod && !e.shiftKey && (keyLower === 'v' || e.code === 'KeyV')) {
        if (state.nodeClipboard) {
          e.preventDefault();
          state.pasteNodes();
          return;
        }
      }

      if (mod && (keyLower === 'd' || e.code === 'KeyD')) {
        e.preventDefault();
        state.duplicateSelectedNode();
        return;
      }

      // Figma Alignment & Distribution keyboard shortcuts (Design Mode, using e.code for macOS Option compatibility)
      if (!anyModalOpen && e.altKey && state.mode === 'design' && state.selectedNodeIds.length > 0) {
        const hasCtrlOrMeta = e.ctrlKey || e.metaKey;
        if (!hasCtrlOrMeta && !e.shiftKey) {
          if (e.code === 'KeyA') {
            e.preventDefault();
            state.alignNodes(state.selectedNodeIds, 'left');
            return;
          }
          if (e.code === 'KeyH') {
            e.preventDefault();
            state.alignNodes(state.selectedNodeIds, 'centerH');
            return;
          }
          if (e.code === 'KeyD') {
            e.preventDefault();
            state.alignNodes(state.selectedNodeIds, 'right');
            return;
          }
          if (e.code === 'KeyW') {
            e.preventDefault();
            state.alignNodes(state.selectedNodeIds, 'top');
            return;
          }
          if (e.code === 'KeyV') {
            e.preventDefault();
            state.alignNodes(state.selectedNodeIds, 'centerV');
            return;
          }
          if (e.code === 'KeyS') {
            e.preventDefault();
            state.alignNodes(state.selectedNodeIds, 'bottom');
            return;
          }
        } else if (hasCtrlOrMeta && !e.shiftKey) {
          if (e.code === 'KeyH') {
            e.preventDefault();
            state.distributeNodes(state.selectedNodeIds, 'horizontal');
            return;
          }
          if (e.code === 'KeyV') {
            e.preventDefault();
            state.distributeNodes(state.selectedNodeIds, 'vertical');
            return;
          }
        } else if (hasCtrlOrMeta && e.shiftKey && e.code === 'KeyT') {
          e.preventDefault();
          state.tidyUpNodes(state.selectedNodeIds);
          return;
        }
      }

      // Figma Auto Layout -> Unity LayoutGroup shortcut (Shift+A)
      if (
        !anyModalOpen &&
        e.shiftKey &&
        !mod &&
        !e.altKey &&
        state.mode === 'design' &&
        state.selectedNodeIds.length > 0 &&
        e.code === 'KeyA'
      ) {
        e.preventDefault();
        state.wrapNodesInLayoutGroup(state.selectedNodeIds, 'auto');
        return;
      }

      const k = keyLower;
      if (k === 'c' && e.shiftKey && !mod && !e.altKey) {
        e.preventDefault();
        state.setShowComments(!state.showComments);
      } else if (k === 'c' && !mod && !e.altKey && !e.shiftKey) {
        if (!state.editingPrefabId) {
          state.setActiveTool('comment');
        }
      } else if (!mod && !e.altKey && !e.shiftKey) {
        if (k === 'v') state.setActiveTool('select');
        else if (k === 'h') state.setActiveTool('hand');
        else if (k === 'f') state.setActiveTool('Empty');
        else if (k === 'r') state.setActiveTool('Image');
        else if (k === 't') state.setActiveTool('TMP_Text');
        else if (k === 'b') state.setActiveTool('Button');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      delete win.__uistudioHistory;
    };
  }, []);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-[#16171b] text-zinc-100">
      <TopBar />

      <main className="flex-1 flex overflow-hidden min-h-0 relative">
        {showEmptyWorkspaceState ? (
          <div
            data-testid="empty-workspace-state"
            onContextMenu={(e) => {
              openContextMenuFromEvent(e, [
                {
                  type: 'item',
                  id: 'empty-new-project',
                  label: tr('emptyWorkspace.createProject'),
                  icon: <Plus className="w-3.5 h-3.5" />,
                  onSelect: () => void runNewProjectFlow(),
                },
                {
                  type: 'item',
                  id: 'empty-open-folder',
                  label: tr('emptyWorkspace.openFolder'),
                  icon: <FolderOpen className="w-3.5 h-3.5" />,
                  onSelect: () => void runOpenProjectFolderFlow(),
                },
                {
                  type: 'item',
                  id: 'empty-open-file',
                  label: tr('topBar.openProjectFile'),
                  icon: <FileJson className="w-3.5 h-3.5" />,
                  onSelect: () => void runOpenProjectFileFlow(),
                },
                { type: 'separator', id: 'sep-empty-1' },
                {
                  type: 'item',
                  id: 'empty-change-root',
                  label: tr('topBar.changeRootFolder'),
                  icon: <FolderOpen className="w-3.5 h-3.5" />,
                  onSelect: () => setWorkspaceModalOpen(true),
                },
                {
                  type: 'item',
                  id: 'empty-settings',
                  label: tr('settings.title'),
                  icon: <Settings className="w-3.5 h-3.5" />,
                  onSelect: () => openSettingsModal('general'),
                },
              ]);
            }}
            className="flex-1 flex items-center justify-center p-6 bg-[#14151a]"
          >
            <div className="max-w-md w-full rounded-xl bg-[#1c1d23] border border-zinc-800 shadow-2xl p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-blue-500 to-purple-600 flex items-center justify-center font-bold text-lg text-white mx-auto shadow">
                UI
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-semibold text-zinc-100">
                  {tr('emptyWorkspace.title')}
                </h2>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  {tr('emptyWorkspace.subtitle')}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-2">
                <button
                  type="button"
                  data-testid="empty-create-project-btn"
                  onClick={() => void runNewProjectFlow()}
                  className="w-full sm:w-auto px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {tr('emptyWorkspace.createProject')}
                </button>
                <button
                  type="button"
                  data-testid="empty-open-folder-btn"
                  onClick={() => void runOpenProjectFolderFlow()}
                  className="w-full sm:w-auto px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-200 flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4 text-blue-400" />
                  {tr('emptyWorkspace.openFolder')}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <>
            {mode === 'design' && (
              <>
                {showLeftSidebar && (
                  <>
                    <LeftSidebar />
                    <ResizeHandleBar
                      side="left"
                      width={leftPanelWidth}
                      minWidth={220}
                      maxWidth={580}
                      onResize={setLeftPanelWidth}
                      onResetWidth={() => setLeftPanelWidth(292)}
                      onHidePanel={() => setShowLeftSidebar(false)}
                    />
                  </>
                )}
                <ViewportStage />
                {showRightInspector && (
                  <>
                    <ResizeHandleBar
                      side="right"
                      width={rightPanelWidth}
                      minWidth={250}
                      maxWidth={520}
                      onResize={setRightPanelWidth}
                      onResetWidth={() => setRightPanelWidth(312)}
                      onHidePanel={() => setShowRightInspector(false)}
                    />
                    <RightInspector />
                  </>
                )}
              </>
            )}

            {mode === 'flow' && <FlowMapView />}

            {mode === 'play' && <PrototypePlayer />}
          </>
        )}
      </main>

      {/* Modals */}
      <WorkspaceRootModal />
      <FolderProjectsPickerModal />
      <SettingsModal />
      <KeyboardShortcutsModal />
      <NineSliceEditorModal />
      <UnitySyncModal />
      <AgentPluginModal />
      <ImportUnityPrefabModal />
      <ExportModal />
      <ExportImageModal />
      <StudioDialogModal />
      <UpdateModal />
      <WhatsNewModal manualTriggerCount={whatsNewTrigger} />
      <ProjectLoadingOverlay />

      {/* Global Context Menu Portal */}
      <ContextMenuHost />

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-zinc-900 border border-blue-500/50 text-xs font-medium text-zinc-100 shadow-2xl">
          {toastMessage}
        </div>
      )}
    </div>
  );
};
