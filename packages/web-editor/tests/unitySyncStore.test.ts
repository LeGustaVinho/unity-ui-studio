import { describe, expect, it } from 'vitest';
import {
  createRectTransform,
  createStarterProject,
  type UnitySyncCatalogSummary,
} from '@unity-ui-studio/schema';
import { applyUnityCatalogSummaryToDraft } from '../src/store/useStudioStore';

describe('applyUnityCatalogSummaryToDraft (incremental merge & pruning)', () => {
  it('prunes removed unity-sync assets, preserves local uploads, and invalidates modified cached prefabs', () => {
    const draft = createStarterProject('Incremental Store Test');

    // Seed 1 local sprite + 2 unity-sync sprites
    draft.assets.sprites['local_spr_1'] = {
      id: 'local_spr_1',
      name: 'LocalLogo',
      path: 'assets/sprites/logo.png',
      width: 128,
      height: 128,
      pixelsPerUnit: 100,
      border: { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'local',
    };
    draft.assets.sprites['unity_spr_keep'] = {
      id: 'unity_spr_keep',
      name: 'KeepBtn',
      path: 'Assets/UI/KeepBtn.png',
      unityGuid: 'aaaa',
      width: 64,
      height: 64,
      pixelsPerUnit: 100,
      border: { left: 8, bottom: 8, right: 8, top: 8 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'unity-sync',
    };
    draft.assets.sprites['unity_spr_deleted'] = {
      id: 'unity_spr_deleted',
      name: 'DeletedIcon',
      path: 'Assets/UI/DeletedIcon.png',
      unityGuid: 'bbbb',
      width: 32,
      height: 32,
      pixelsPerUnit: 100,
      border: { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'unity-sync',
    };

    // Seed cached unity-sync prefabs (1 unchanged, 1 modified, 1 deleted) + 1 local template
    const makePrefab = (id: string, source: 'local' | 'unity-sync') => ({
      id,
      name: id,
      category: 'Test',
      source,
      rootNodeId: 'root',
      nodes: {
        root: {
          id: 'root',
          name: id,
          active: true,
          parentId: null,
          childrenIds: [],
          rectTransform: createRectTransform(),
          components: [],
        },
      },
    });
    draft.prefabs['local_tpl'] = makePrefab('local_tpl', 'local');
    draft.prefabs['unity_prefab_unchanged'] = makePrefab(
      'unity_prefab_unchanged',
      'unity-sync'
    );
    draft.prefabs['unity_prefab_modified'] = makePrefab(
      'unity_prefab_modified',
      'unity-sync'
    );
    draft.prefabs['unity_prefab_deleted'] = makePrefab(
      'unity_prefab_deleted',
      'unity-sync'
    );

    const prevHashes = {
      unity_prefab_unchanged: 'hash-same',
      unity_prefab_modified: 'hash-old',
      unity_prefab_deleted: 'hash-gone',
    };

    const summary: UnitySyncCatalogSummary = {
      projectPath: 'D:/Games/MyGame',
      syncedAt: new Date().toISOString(),
      source: 'unity-editor',
      sprites: [
        draft.assets.sprites['unity_spr_keep'],
        {
          id: 'unity_spr_added',
          name: 'NewBadge',
          path: 'Assets/UI/NewBadge.png',
          unityGuid: 'cccc',
          width: 40,
          height: 40,
          pixelsPerUnit: 100,
          border: { left: 0, bottom: 0, right: 0, top: 0 },
          pivot: { x: 0.5, y: 0.5 },
          source: 'unity-sync',
        },
      ],
      fonts: [],
      spriteAtlases: [],
      prefabs: [
        {
          id: 'unity_prefab_unchanged',
          name: 'unity_prefab_unchanged',
          category: 'Unity Prefabs',
          source: 'unity-sync',
          nodeCount: 1,
          contentHash: 'hash-same',
        },
        {
          id: 'unity_prefab_modified',
          name: 'unity_prefab_modified',
          category: 'Unity Prefabs',
          source: 'unity-sync',
          nodeCount: 2,
          contentHash: 'hash-new',
        },
      ],
      warnings: [],
    };

    const nextHashes = applyUnityCatalogSummaryToDraft(draft, summary, prevHashes);

    // Local sprite preserved; deleted unity sprite pruned; new unity sprite added
    expect(draft.assets.sprites['local_spr_1']).toBeDefined();
    expect(draft.assets.sprites['unity_spr_keep']).toBeDefined();
    expect(draft.assets.sprites['unity_spr_added']).toBeDefined();
    expect(draft.assets.sprites['unity_spr_deleted']).toBeUndefined();

    // Local & unchanged cached prefabs kept; deleted & modified cached prefabs evicted so fresh copy loads
    expect(draft.prefabs['local_tpl']).toBeDefined();
    expect(draft.prefabs['unity_prefab_unchanged']).toBeDefined();
    expect(draft.prefabs['unity_prefab_modified']).toBeUndefined();
    expect(draft.prefabs['unity_prefab_deleted']).toBeUndefined();
    expect(nextHashes).toEqual({
      unity_prefab_unchanged: 'hash-same',
      unity_prefab_modified: 'hash-new',
    });
  });
});
