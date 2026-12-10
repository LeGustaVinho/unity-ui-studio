import React, { useEffect, useState } from 'react';
import { useStudioStore } from './store/useStudioStore';
import {
  setLocale,
  syncInitialDocumentLocale,
  t,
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
import { ImportUnityPrefabModal } from './components/modals/ImportUnityPrefabModal';
import { WorkspaceRootModal } from './components/modals/WorkspaceRootModal';
import { StudioDialogModal } from './components/modals/StudioDialogModal';
import { UpdateModal } from './components/modals/UpdateModal';
import { WhatsNewModal } from './components/modals/WhatsNewModal';
import { useDialogStore } from './store/useDialogStore';
import { useUpdateStore } from './store/useUpdateStore';

export const App: React.FC = () => {
  const mode = useStudioStore((s) => s.mode);
  const leftPanelWidth = useStudioStore((s) => s.leftPanelWidth);
  const rightPanelWidth = useStudioStore((s) => s.rightPanelWidth);
  const setLeftPanelWidth = useStudioStore((s) => s.setLeftPanelWidth);
  const setRightPanelWidth = useStudioStore((s) => s.setRightPanelWidth);
  const toastMessage = useStudioStore((s) => s.toastMessage);
  const bootstrap = useStudioStore((s) => s.bootstrap);
  const [whatsNewTrigger, setWhatsNewTrigger] = useState(0);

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
    return () => {
      delete window.__uistudioI18n;
      delete window.__uistudioModals;
    };
  }, []);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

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
    const win = window as unknown as {
      __uistudioHistory?: { undo: () => void; redo: () => void };
    };
    win.__uistudioHistory = {
      undo: () => useStudioStore.getState().undo(),
      redo: () => useStudioStore.getState().redo(),
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (useDialogStore.getState().activeDialog) return;
      const target = e.target as HTMLElement | null;
      const inInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        target?.isContentEditable;

      const mod = (e.ctrlKey || e.metaKey) && !e.altKey;
      const state = useStudioStore.getState();
      const keyLower = e.key.toLowerCase();

      if (mod && (keyLower === 'z' || e.code === 'KeyZ')) {
        e.preventDefault();
        if (e.shiftKey) state.redo();
        else state.undo();
        return;
      }
      if (mod && (keyLower === 'y' || e.code === 'KeyY')) {
        e.preventDefault();
        state.redo();
        return;
      }
      if (mod && (keyLower === 's' || e.code === 'KeyS')) {
        e.preventDefault();
        void state.saveNow();
        state.showToast(t('toast.projectSaved'));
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

      if (state.mode !== 'design') return;

      if (e.key === 'Escape') {
        if (state.activeCommentId) {
          state.setActiveCommentId(null);
          return;
        }
        if (state.activeTool === 'comment') {
          state.setActiveTool('select');
          return;
        }
      }

      if (mod && (keyLower === 'd' || e.code === 'KeyD')) {
        e.preventDefault();
        state.duplicateSelectedNode();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (state.activeTool === 'comment' || state.activeCommentId) return;
        e.preventDefault();
        state.deleteNodes(state.selectedNodeIds);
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
      } else if (k === 'v') state.setActiveTool('select');
      else if (k === 'h') state.setActiveTool('hand');
      else if (k === 'f') state.setActiveTool('Empty');
      else if (k === 'r') state.setActiveTool('Image');
      else if (k === 't') state.setActiveTool('TMP_Text');
      else if (k === 'b') state.setActiveTool('Button');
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

      <main className="flex-1 flex overflow-hidden min-h-0">
        {mode === 'design' && (
          <>
            <LeftSidebar />
            <ResizeHandleBar
              side="left"
              width={leftPanelWidth}
              minWidth={220}
              maxWidth={580}
              onResize={setLeftPanelWidth}
            />
            <ViewportStage />
            <ResizeHandleBar
              side="right"
              width={rightPanelWidth}
              minWidth={250}
              maxWidth={520}
              onResize={setRightPanelWidth}
            />
            <RightInspector />
          </>
        )}

        {mode === 'flow' && <FlowMapView />}

        {mode === 'play' && <PrototypePlayer />}
      </main>

      {/* Modals */}
      <WorkspaceRootModal />
      <NineSliceEditorModal />
      <UnitySyncModal />
      <AgentPluginModal />
      <ImportUnityPrefabModal />
      <ExportModal />
      <StudioDialogModal />
      <UpdateModal />
      <WhatsNewModal manualTriggerCount={whatsNewTrigger} />

      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-lg bg-zinc-900 border border-blue-500/50 text-xs font-medium text-zinc-100 shadow-2xl">
          {toastMessage}
        </div>
      )}
    </div>
  );
};
