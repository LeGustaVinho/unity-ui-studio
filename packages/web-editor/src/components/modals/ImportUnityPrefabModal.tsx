import React, { useEffect, useMemo, useState } from 'react';
import { ScreenKind, UnityPrefabImportMode } from '@unity-ui-studio/schema';
import { useStudioStore } from '../../store/useStudioStore';
import { useI18n } from '../../i18n';
import { copyTextToClipboard } from '../../utils/clipboard';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';
import {
  AlertTriangle,
  Check,
  Copy,
  GitBranch,
  Info,
  Link2,
  Loader2,
  Package,
  RefreshCw,
  Search,
  Smartphone,
  SquareStack,
  X,
} from 'lucide-react';

interface UnityPrefabChoice {
  id: string;
  name: string;
  unityPrefabGuid: string;
  unityAssetPath?: string;
  category: string;
  nodeCount: number;
}

export const ImportUnityPrefabModal: React.FC = () => {
  const { t } = useI18n();
  const modal = useStudioStore((s) => s.importUnityPrefabModal);
  const project = useStudioStore((s) => s.project);
  const activeFeatureId = useStudioStore((s) => s.activeFeatureId);
  const unityCatalogPrefabs = useStudioStore((s) => s.unityCatalogPrefabs);
  const closeModal = useStudioStore((s) => s.closeImportUnityPrefabModal);
  const importPrefabAsScreen = useStudioStore((s) => s.importPrefabAsScreen);
  const setUnitySyncModalOpen = useStudioStore((s) => s.setUnitySyncModalOpen);
  const showToast = useStudioStore((s) => s.showToast);

  const [search, setSearch] = useState('');
  const [selectedPrefabId, setSelectedPrefabId] = useState<string>('');
  const [featureId, setFeatureId] = useState<string>('');
  const [kind, setKind] = useState<ScreenKind>('screen');
  const [mode, setMode] = useState<UnityPrefabImportMode>('variant');
  const [screenName, setScreenName] = useState('');
  const [nameTouched, setNameTouched] = useState(false);
  const [directConfirmed, setDirectConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const unityPrefabs = useMemo<UnityPrefabChoice[]>(() => {
    const map = new Map<string, UnityPrefabChoice>();
    for (const p of Object.values(project.prefabs)) {
      if (!p.unityPrefabGuid) continue;
      map.set(p.id, {
        id: p.id,
        name: p.name,
        unityPrefabGuid: p.unityPrefabGuid,
        unityAssetPath: p.unityAssetPath,
        category: p.category,
        nodeCount: Object.keys(p.nodes).length,
      });
    }
    for (const up of unityCatalogPrefabs) {
      if (!up.unityPrefabGuid || map.has(up.id)) continue;
      map.set(up.id, {
        id: up.id,
        name: up.name,
        unityPrefabGuid: up.unityPrefabGuid,
        unityAssetPath: up.unityAssetPath,
        category: up.category,
        nodeCount: up.nodeCount,
      });
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [project.prefabs, unityCatalogPrefabs]);

  const filteredPrefabs = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return unityPrefabs;
    return unityPrefabs.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        (p.unityAssetPath?.toLowerCase().includes(q) ?? false) ||
        p.unityPrefabGuid.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
    );
  }, [unityPrefabs, search]);

  const selectedPrefab = useMemo(
    () => unityPrefabs.find((p) => p.id === selectedPrefabId) ?? null,
    [unityPrefabs, selectedPrefabId]
  );

  // Initialize fields whenever the modal opens
  useEffect(() => {
    if (!modal.open) return;
    setSearch('');
    setErrorMsg(null);
    setDirectConfirmed(false);
    setNameTouched(false);
    setBusy(false);

    const initialFeature =
      modal.preselectedFeatureId && project.features[modal.preselectedFeatureId]
        ? modal.preselectedFeatureId
        : activeFeatureId && project.features[activeFeatureId]
          ? activeFeatureId
          : project.featureOrder[0] ?? '';
    setFeatureId(initialFeature);

    const initialPrefab =
      modal.preselectedPrefabId &&
      unityPrefabs.some((p) => p.id === modal.preselectedPrefabId)
        ? modal.preselectedPrefabId
        : unityPrefabs[0]?.id ?? '';
    setSelectedPrefabId(initialPrefab);
    setMode('variant');

    const picked = unityPrefabs.find((p) => p.id === initialPrefab);
    if (picked) {
      setKind(/popup|modal|dialog/i.test(picked.name) ? 'popup' : 'screen');
      setScreenName(`${picked.name}_Variant`);
    } else {
      setKind('screen');
      setScreenName('');
    }
  }, [
    modal.open,
    modal.preselectedFeatureId,
    modal.preselectedPrefabId,
    activeFeatureId,
    project.featureOrder,
    project.features,
    unityPrefabs,
  ]);

  // Reset confirmation and update suggested name/kind when prefab or mode changes
  const handleSelectPrefab = (prefab: UnityPrefabChoice) => {
    setSelectedPrefabId(prefab.id);
    setDirectConfirmed(false);
    setErrorMsg(null);
    setKind(/popup|modal|dialog/i.test(prefab.name) ? 'popup' : 'screen');
    if (!nameTouched) {
      setScreenName(mode === 'variant' ? `${prefab.name}_Variant` : prefab.name);
    }
  };

  const handleChangeMode = (nextMode: UnityPrefabImportMode) => {
    setMode(nextMode);
    setDirectConfirmed(false);
    setErrorMsg(null);
    if (selectedPrefab && !nameTouched) {
      setScreenName(
        nextMode === 'variant'
          ? `${selectedPrefab.name}_Variant`
          : selectedPrefab.name
      );
    }
  };

  // Detect if another screen in the project already directly targets this same Unity Prefab GUID
  const existingDirectConflicts = useMemo(() => {
    if (!selectedPrefab) return [];
    return Object.values(project.screens)
      .filter(
        (sc) =>
          sc.unityPrefabLink?.mode === 'direct' &&
          sc.unityPrefabLink.unityPrefabGuid === selectedPrefab.unityPrefabGuid
      )
      .map((sc) => ({
        screenName: sc.name,
        featureName: project.features[sc.featureId]?.name ?? sc.featureId,
      }));
  }, [project.screens, project.features, selectedPrefab]);

  if (!modal.open) return null;

  const targetFeature = project.features[featureId];
  const canConfirm =
    !busy &&
    Boolean(selectedPrefab) &&
    Boolean(targetFeature) &&
    screenName.trim().length > 0 &&
    (mode !== 'direct' || directConfirmed);

  const handleConfirmImport = async () => {
    if (!selectedPrefab || !targetFeature || !canConfirm) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const createdId = await importPrefabAsScreen(selectedPrefab.id, {
        featureId: targetFeature.id,
        kind,
        mode,
        name: screenName.trim(),
      });
      if (createdId) {
        closeModal();
      } else {
        setErrorMsg(t('modal.importUnity.loadError'));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      data-testid="import-unity-prefab-modal"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl bg-[#1e2028] border border-zinc-700 rounded-xl shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 shrink-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Link2 className="w-4 h-4 text-blue-400" />
            <span>{t('modal.importUnity.title')}</span>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={closeModal}
            title={t('common.close')}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 text-xs overflow-y-auto">
          {unityPrefabs.length === 0 ? (
            <div className="p-5 rounded-lg bg-zinc-900 border border-zinc-800 text-center space-y-3">
              <Package className="w-8 h-8 text-zinc-500 mx-auto" />
              <div className="space-y-1">
                <div className="text-sm font-semibold text-zinc-200">
                  {t('modal.importUnity.emptyTitle')}
                </div>
                <p className="text-zinc-400 text-[11px]">
                  {t('modal.importUnity.emptyDesc')}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  closeModal();
                  setUnitySyncModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white font-medium cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {t('modal.importUnity.openSync')}
              </button>
            </div>
          ) : (
            <>
              {/* Step 1: Select Unity Prefab */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    {t('modal.importUnity.step1', { count: unityPrefabs.length })}
                  </label>
                  {selectedPrefab && (
                    <span
                      className="text-[10px] font-mono text-zinc-400 truncate max-w-[300px]"
                      title={`GUID: ${selectedPrefab.unityPrefabGuid}`}
                    >
                      GUID: {selectedPrefab.unityPrefabGuid}
                    </span>
                  )}
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t('modal.importUnity.searchPlaceholder')}
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700/80 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div className="max-h-36 overflow-y-auto rounded-lg bg-zinc-950/70 border border-zinc-800 divide-y divide-zinc-800/70">
                  {filteredPrefabs.length === 0 ? (
                    <div className="p-3 text-center text-zinc-500">
                      {t('modal.importUnity.noMatches', { query: search })}
                    </div>
                  ) : (
                    filteredPrefabs.map((p) => {
                      const active = p.id === selectedPrefabId;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => handleSelectPrefab(p)}
                          onContextMenu={(e) => {
                            openContextMenuFromEvent(e, [
                              {
                                type: 'item',
                                id: 'select-prefab',
                                label: t('common.use'),
                                icon: <Check className="w-3.5 h-3.5" />,
                                checked: active,
                                onSelect: () => handleSelectPrefab(p),
                              },
                              { type: 'separator', id: 'sep-imp' },
                              ...(p.unityAssetPath
                                ? [
                                    {
                                      type: 'item' as const,
                                      id: 'copy-asset-path',
                                      label: t('contextMenu.copyAssetPath'),
                                      icon: <Copy className="w-3.5 h-3.5" />,
                                      onSelect: () => {
                                        void copyTextToClipboard(
                                          p.unityAssetPath!
                                        );
                                        showToast(t('contextMenu.toastCopied'));
                                      },
                                    },
                                  ]
                                : []),
                              {
                                type: 'item',
                                id: 'copy-guid',
                                label: t('contextMenu.copyGuid'),
                                icon: <Copy className="w-3.5 h-3.5" />,
                                onSelect: () => {
                                  void copyTextToClipboard(
                                    p.unityPrefabGuid
                                  );
                                  showToast(t('contextMenu.toastCopied'));
                                },
                              },
                            ]);
                          }}
                          className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 cursor-pointer transition ${
                            active
                              ? 'bg-blue-600/20 text-white'
                              : 'hover:bg-zinc-900 text-zinc-300'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-medium truncate flex items-center gap-1.5">
                              <Package className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                              <span className="truncate">{p.name}</span>
                            </div>
                            <div
                              className="text-[10px] font-mono text-zinc-500 truncate mt-0.5"
                              title={p.unityAssetPath ?? p.unityPrefabGuid}
                            >
                              {p.unityAssetPath ?? `GUID: ${p.unityPrefabGuid}`}
                            </div>
                          </div>
                          <span className="text-[10px] text-zinc-400 shrink-0">
                            {t('assets.templates.objsCount', {
                              count: p.nodeCount,
                            })}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Step 2: Feature, Kind, Name */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[10px] font-semibold uppercase text-zinc-400">
                    {t('modal.importUnity.step2Feature')}
                  </label>
                  <select
                    value={featureId}
                    onChange={(e) => setFeatureId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700/80 text-xs text-zinc-100 focus:outline-none focus:border-blue-500"
                  >
                    {project.featureOrder.map((fid) => {
                      const f = project.features[fid];
                      if (!f) return null;
                      return (
                        <option key={fid} value={fid}>
                          {f.name}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-semibold uppercase text-zinc-400">
                    {t('modal.importUnity.kindLabel')}
                  </label>
                  <div className="grid grid-cols-2 gap-1 bg-zinc-900 p-0.5 rounded-lg border border-zinc-800">
                    <button
                      type="button"
                      onClick={() => setKind('screen')}
                      className={`flex items-center justify-center gap-1 py-1 rounded-md text-[11px] font-medium cursor-pointer transition ${
                        kind === 'screen'
                          ? 'bg-blue-600 text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <Smartphone className="w-3 h-3" /> {t('common.screen')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setKind('popup')}
                      className={`flex items-center justify-center gap-1 py-1 rounded-md text-[11px] font-medium cursor-pointer transition ${
                        kind === 'popup'
                          ? 'bg-amber-600 text-white'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      <SquareStack className="w-3 h-3" /> {t('common.popup')}
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-semibold uppercase text-zinc-400">
                    {t('modal.importUnity.nameLabel')}
                  </label>
                  <input
                    type="text"
                    value={screenName}
                    onChange={(e) => {
                      setScreenName(e.target.value);
                      setNameTouched(true);
                    }}
                    placeholder={t('modal.importUnity.namePlaceholder')}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700/80 text-xs text-zinc-100 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {/* Step 3: Import Mode (Direct vs Variant) */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                  {t('modal.importUnity.step3Mode')}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    data-testid="import-mode-variant"
                    onClick={() => handleChangeMode('variant')}
                    className={`text-left p-3 rounded-lg border transition cursor-pointer space-y-1 ${
                      mode === 'variant'
                        ? 'bg-cyan-950/45 border-cyan-400/70 text-cyan-50 shadow-inner'
                        : 'bg-zinc-900/80 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold flex items-center gap-1.5 text-cyan-300">
                        <GitBranch className="w-4 h-4 shrink-0" />
                        {t('modal.importUnity.variantTitle')}
                      </span>
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/20 text-cyan-200 font-semibold uppercase">
                        {t('modal.importUnity.variantBadge')}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-300/90 leading-snug">
                      {t('modal.importUnity.variantDescPrefix')}{' '}
                      <strong>{t('modal.importUnity.variantTitle')}</strong>{' '}
                      {t('modal.importUnity.variantDescMiddle')}{' '}
                      <strong>{t('modal.importUnity.variantDescStrong')}</strong>.
                    </p>
                  </button>

                  <button
                    type="button"
                    data-testid="import-mode-direct"
                    onClick={() => handleChangeMode('direct')}
                    className={`text-left p-3 rounded-lg border transition cursor-pointer space-y-1 ${
                      mode === 'direct'
                        ? 'bg-amber-950/50 border-amber-500/80 text-amber-50 shadow-inner'
                        : 'bg-zinc-900/80 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold flex items-center gap-1.5 text-amber-300">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        {t('modal.importUnity.directTitle')}
                      </span>
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-red-500/25 text-red-200 font-semibold uppercase">
                        {t('modal.importUnity.directBadge')}
                      </span>
                    </div>
                    <p className="text-[11px] text-zinc-300/90 leading-snug">
                      {t('modal.importUnity.directDescPrefix')}{' '}
                      <strong>{t('modal.importUnity.directDescStrong')}</strong>{' '}
                      {t('modal.importUnity.directDescSuffix')}
                    </p>
                  </button>
                </div>
              </div>

              {/* Impact Alert Box */}
              {selectedPrefab && mode === 'direct' && (
                <div
                  data-testid="import-direct-warning"
                  className="p-3 rounded-lg bg-red-950/45 border border-red-500/50 text-red-100 space-y-2.5"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <div className="font-semibold text-red-200">
                        {t('modal.importUnity.directWarnTitle')}
                      </div>
                      <p className="text-[11px] text-red-100/90 leading-relaxed">
                        {t('modal.importUnity.directWarnBodyPrefix')}{' '}
                        <strong>
                          {targetFeature?.name ??
                            t('modal.importUnity.selectedFeatureFallback')}
                        </strong>{' '}
                        {t('modal.importUnity.directWarnBodyMiddle')}{' '}
                        <strong>in-place</strong>{' '}
                        {t('modal.importUnity.directWarnBodySuffix')}
                      </p>
                      <div className="p-2 rounded bg-black/35 border border-red-500/30 font-mono text-[10px] space-y-0.5 break-all">
                        <div>
                          <span className="text-red-300">
                            {t('modal.importUnity.assetLabel')}
                          </span>{' '}
                          {selectedPrefab.unityAssetPath ?? selectedPrefab.name}
                        </div>
                        <div>
                          <span className="text-red-300">GUID:</span>{' '}
                          {selectedPrefab.unityPrefabGuid}
                        </div>
                      </div>
                    </div>
                  </div>

                  {existingDirectConflicts.length > 0 && (
                    <div className="p-2 rounded bg-amber-950/60 border border-amber-500/50 text-amber-100 text-[11px]">
                      <strong>{t('modal.importUnity.conflictPrefix')}</strong>{' '}
                      {t('modal.importUnity.conflictMiddle')}{' '}
                      <strong>{t('modal.importUnity.directTitle')}</strong>{' '}
                      {t('modal.importUnity.conflictIn')}{' '}
                      {existingDirectConflicts
                        .map((c) => `${c.featureName}/${c.screenName}`)
                        .join(', ')}
                      . {t('modal.importUnity.conflictRecommend')}{' '}
                      <strong>{t('modal.importUnity.variantTitle')}</strong>{' '}
                      {t('modal.importUnity.conflictRecommendSuffix')}
                    </div>
                  )}

                  <label className="flex items-start gap-2 pt-1 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      data-testid="confirm-direct-import-checkbox"
                      checked={directConfirmed}
                      onChange={(e) => setDirectConfirmed(e.target.checked)}
                      className="mt-0.5 accent-red-500"
                    />
                    <span className="text-[11px] font-medium text-red-100">
                      {t('modal.importUnity.directConfirmLabel')}
                    </span>
                  </label>
                </div>
              )}

              {selectedPrefab && mode === 'variant' && (
                <div
                  data-testid="import-variant-warning"
                  className="p-3 rounded-lg bg-cyan-950/40 border border-cyan-500/40 text-cyan-100 space-y-1.5"
                >
                  <div className="flex items-start gap-2">
                    <Info className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <div className="font-semibold text-cyan-200">
                        {t('modal.importUnity.variantInfoTitle')}
                      </div>
                      <p className="text-[11px] text-cyan-100/90 leading-relaxed">
                        {t('modal.importUnity.variantInfoPrefix')}{' '}
                        <code className="px-1 py-0.5 rounded bg-black/30">
                          {selectedPrefab.unityAssetPath ?? selectedPrefab.name}
                        </code>{' '}
                        (GUID:{' '}
                        <code className="px-1 py-0.5 rounded bg-black/30">
                          {selectedPrefab.unityPrefabGuid}
                        </code>
                        ) {t('modal.importUnity.variantInfoIntact')}{' '}
                        <code className="px-1 py-0.5 rounded bg-black/30">
                          Assets/UIStudioGenerated/.../Features/
                          {targetFeature?.name ?? t('common.feature')}/
                          {screenName.trim() || selectedPrefab.name}.prefab
                        </code>
                        . {t('modal.importUnity.variantInfoRemovedNote')}
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {errorMsg && (
                <div className="p-2.5 rounded-lg bg-red-950/60 border border-red-500/50 text-red-200 text-[11px]">
                  {errorMsg}
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-zinc-800 bg-[#181a21] flex items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={busy}
            onClick={closeModal}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-medium cursor-pointer disabled:opacity-40"
          >
            {t('common.cancel')}
          </button>
          {unityPrefabs.length > 0 && (
            <button
              type="button"
              data-testid="confirm-import-unity-prefab-btn"
              disabled={!canConfirm}
              onClick={handleConfirmImport}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition ${
                mode === 'direct'
                  ? 'bg-red-600 hover:bg-red-500'
                  : 'bg-cyan-600 hover:bg-cyan-500'
              }`}
            >
              {busy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : mode === 'direct' ? (
                <AlertTriangle className="w-3.5 h-3.5" />
              ) : (
                <GitBranch className="w-3.5 h-3.5" />
              )}
              {mode === 'direct'
                ? t('modal.importUnity.confirmDirect')
                : t('modal.importUnity.confirmVariant')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
