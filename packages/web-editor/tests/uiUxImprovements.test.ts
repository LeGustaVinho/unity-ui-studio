import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBlankProject, DEFAULT_DEVICE_PRESETS } from '@unity-ui-studio/schema';
import { bridgeApi } from '../src/services/bridgeApi';
import { useStudioStore } from '../src/store/useStudioStore';

describe('UI/UX improvements: device presets, panels, settings, and clean blank defaults', () => {
  beforeEach(() => {
    const project = createBlankProject('UX Test');
    const featId = project.featureOrder[0];
    const scrId = project.features[featId].screenIds[0];
    useStudioStore.setState({
      project,
      past: [],
      future: [],
      activeFeatureId: featId,
      activeScreenId: scrId,
      activeAlternativeId: null,
      editingPrefabId: null,
      selectedNodeIds: [project.screens[scrId].rootNodeId],
      showLeftSidebar: true,
      showRightInspector: true,
      leftPanelWidth: 292,
      rightPanelWidth: 312,
      settingsModal: { open: false, initialTab: 'general' },
      shortcutsModalOpen: false,
      projectLoading: null,
      bridgeOnline: false,
    });
  });

  it('uses a clean blank project with no Monster Market content', () => {
    const { project } = useStudioStore.getState();
    expect(Object.keys(project.features)).toHaveLength(1);
    expect(Object.keys(project.screens)).toHaveLength(1);
    expect(Object.keys(project.prefabs)).toHaveLength(0);
    expect(JSON.stringify(project)).not.toContain('Monster Market');
    expect(JSON.stringify(project)).not.toContain('MONSTER MARKET');
  });

  it('adds, updates, rotates, removes, and resets custom device presets and aspect ratios', () => {
    const store = useStudioStore.getState();
    const added = store.addDevicePreset(
      {
        name: 'Ultrawide 21:9',
        width: 2560,
        height: 1080,
        dpi: 96,
        category: 'desktop',
      },
      { setActive: true }
    );
    expect(useStudioStore.getState().project.activeDevicePresetId).toBe(added.id);
    expect(
      useStudioStore.getState().project.devicePresets.some((p) => p.id === added.id)
    ).toBe(true);

    // Update dimensions & name
    useStudioStore.getState().updateDevicePreset(added.id, {
      name: 'UWQHD 21:9',
      width: 3440,
      height: 1440,
    });
    const updated = useStudioStore
      .getState()
      .project.devicePresets.find((p) => p.id === added.id)!;
    expect(updated.name).toBe('UWQHD 21:9');
    expect(updated.width).toBe(3440);
    expect(updated.height).toBe(1440);

    // Flip orientation (Landscape -> Portrait -> Landscape)
    useStudioStore.getState().flipActiveDeviceOrientation();
    const afterFlip = useStudioStore.getState().project;
    const rotated = afterFlip.devicePresets.find(
      (p) => p.id === afterFlip.activeDevicePresetId
    )!;
    expect(rotated.width).toBe(1440);
    expect(rotated.height).toBe(3440);

    useStudioStore.getState().flipActiveDeviceOrientation();
    expect(useStudioStore.getState().project.activeDevicePresetId).toBe(added.id);

    // Removing all presets down to 1 succeeds, then removing the last one is blocked
    while (useStudioStore.getState().project.devicePresets.length > 1) {
      const firstId = useStudioStore.getState().project.devicePresets[0].id;
      expect(useStudioStore.getState().removeDevicePreset(firstId)).toBe(true);
    }
    const lastId = useStudioStore.getState().project.devicePresets[0].id;
    expect(useStudioStore.getState().removeDevicePreset(lastId)).toBe(false);
    expect(useStudioStore.getState().project.devicePresets).toHaveLength(1);

    // Reset back to defaults
    useStudioStore.getState().resetDevicePresetsToDefault();
    expect(useStudioStore.getState().project.devicePresets).toHaveLength(
      DEFAULT_DEVICE_PRESETS.length
    );
  });

  it('toggles panel visibility, resets panel layout, and opens Settings to specific tabs', () => {
    const store = useStudioStore.getState();
    store.setShowLeftSidebar(false);
    store.setShowRightInspector(false);
    store.setLeftPanelWidth(420);
    store.setRightPanelWidth(400);

    let state = useStudioStore.getState();
    expect(state.showLeftSidebar).toBe(false);
    expect(state.showRightInspector).toBe(false);
    expect(state.leftPanelWidth).toBe(420);
    expect(state.rightPanelWidth).toBe(400);

    state.resetPanelLayout();
    state = useStudioStore.getState();
    expect(state.showLeftSidebar).toBe(true);
    expect(state.showRightInspector).toBe(true);
    expect(state.leftPanelWidth).toBe(292);
    expect(state.rightPanelWidth).toBe(312);

    state.openSettingsModal('screens');
    expect(useStudioStore.getState().settingsModal).toEqual({
      open: true,
      initialTab: 'screens',
    });
    state.closeSettingsModal();
    expect(useStudioStore.getState().settingsModal.open).toBe(false);
  });

  it('renames the active project and updates projectList and recentProjects', async () => {
    const activeId = useStudioStore.getState().project.id;
    useStudioStore.setState({
      projectList: [
        {
          id: activeId,
          name: 'UX Test',
          updatedAt: new Date().toISOString(),
          featureCount: 1,
          screenCount: 1,
          prefabCount: 0,
        },
      ],
      recentProjects: [
        {
          id: activeId,
          name: 'UX Test',
          dirPath: 'C:/Temp/UXTest',
          lastOpenedAt: new Date().toISOString(),
        },
      ],
    });

    await useStudioStore.getState().renameProject('My Renamed Game UI');
    const after = useStudioStore.getState();
    expect(after.project.name).toBe('My Renamed Game UI');
    expect(after.projectList[0].name).toBe('My Renamed Game UI');
    expect(after.recentProjects[0].name).toBe('My Renamed Game UI');
  });

  it('shows immediate visual loading feedback as soon as bootstrap starts and clears it when workspace is not configured', async () => {
    let resolveHealth: ((val: Awaited<ReturnType<typeof bridgeApi.checkHealth>>) => void) | null = null;
    const healthSpy = vi.spyOn(bridgeApi, 'checkHealth').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveHealth = resolve;
        })
    );
    try {
      const bootPromise = useStudioStore.getState().bootstrap();

      // Loading overlay must be active immediately BEFORE /api/health returns
      const loadingDuringBoot = useStudioStore.getState().projectLoading;
      expect(loadingDuringBoot?.active).toBe(true);
      expect(loadingDuringBoot?.percent).toBeGreaterThan(0);

      resolveHealth!({
        ok: true,
        service: 'unity-ui-studio-bridge',
        workspaceConfigured: false,
        projectsRoot: null,
        unityEditorConnected: false,
        defaultUnityProjectPath: null,
      });
      await bootPromise;

      expect(useStudioStore.getState().projectLoading).toBeNull();
      expect(useStudioStore.getState().workspaceModalOpen).toBe(true);
    } finally {
      healthSpy.mockRestore();
    }
  });
});
