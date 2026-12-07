import React, { useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  collectUnityPrefabExportImpact,
  filterProjectByFeatures,
  validateProject,
} from '@unity-ui-studio/schema';
import { useStudioStore } from '../../store/useStudioStore';
import { BridgeApiError, bridgeApi } from '../../services/bridgeApi';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  FolderOpen,
  FolderOutput,
  GitBranch,
  Loader2,
  Package,
  Upload,
  X,
} from 'lucide-react';

function triggerDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface OperationFeedback {
  kind: 'success' | 'warning' | 'error';
  title: string;
  message: string;
  hint?: string;
  details?: string[];
  warnings?: string[];
}

export const ExportModal: React.FC = () => {
  const open = useStudioStore((s) => s.exportModalOpen);
  const preselectedFeatureIds = useStudioStore(
    (s) => s.exportPreselectedFeatureIds
  );
  const project = useStudioStore((s) => s.project);
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const defaultUnityProjectPath = useStudioStore(
    (s) => s.defaultUnityProjectPath
  );
  const setOpen = useStudioStore((s) => s.setExportModalOpen);
  const importProjectJson = useStudioStore((s) => s.importProjectJson);
  const showToast = useStudioStore((s) => s.showToast);

  const [exportScope, setExportScope] = useState<'all' | 'selected'>('all');
  const [selectedFeatureIds, setSelectedFeatureIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [stageLabel, setStageLabel] = useState('');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [feedback, setFeedback] = useState<OperationFeedback | null>(null);
  const [showWarnings, setShowWarnings] = useState(true);
  const [copiedError, setCopiedError] = useState(false);
  const [customUnityPath, setCustomUnityPath] = useState('');
  const [directOverwriteConfirmed, setDirectOverwriteConfirmed] =
    useState(false);

  const fileImportRef = useRef<HTMLInputElement>(null);
  const startTimeRef = useRef<number>(0);

  useEffect(() => {
    if (!busy) return;
    startTimeRef.current = performance.now();
    setElapsedMs(0);
    const id = window.setInterval(() => {
      setElapsedMs(performance.now() - startTimeRef.current);
    }, 100);
    return () => window.clearInterval(id);
  }, [busy]);

  useEffect(() => {
    if (!open) {
      setFeedback(null);
      setProgress(0);
      setStageLabel('');
      setCopiedError(false);
      setDirectOverwriteConfirmed(false);
      return;
    }
    setDirectOverwriteConfirmed(false);
    if (preselectedFeatureIds && preselectedFeatureIds.length > 0) {
      setExportScope('selected');
      setSelectedFeatureIds(
        preselectedFeatureIds.filter((id) => Boolean(project.features[id]))
      );
    } else {
      setExportScope('all');
      setSelectedFeatureIds([...project.featureOrder]);
    }
  }, [open, preselectedFeatureIds, project.featureOrder, project.features]);

  const exportProject = useMemo(() => {
    if (exportScope === 'all') return project;
    return filterProjectByFeatures(project, selectedFeatureIds);
  }, [exportScope, project, selectedFeatureIds]);

  const unityImpact = useMemo(
    () => collectUnityPrefabExportImpact(exportProject),
    [exportProject]
  );

  useEffect(() => {
    setDirectOverwriteConfirmed(false);
  }, [exportScope, selectedFeatureIds]);

  if (!open) return null;

  const baseSlug = project.name.replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeSlug = (() => {
    if (exportScope === 'all') return baseSlug;
    if (selectedFeatureIds.length === 1) {
      const f = project.features[selectedFeatureIds[0]];
      if (f) {
        const featSlug = f.name.replace(/[^a-zA-Z0-9_-]/g, '_');
        return `${baseSlug}__${featSlug}`;
      }
    }
    if (selectedFeatureIds.length > 1) {
      return `${baseSlug}__${selectedFeatureIds.length}_Features`;
    }
    return baseSlug;
  })();

  const hasDirectOverwrites = unityImpact.directScreens.length > 0;
  const hasLinkedUnityPrefabs =
    hasDirectOverwrites || unityImpact.variantScreens.length > 0;
  const canExport =
    (exportScope === 'all' || selectedFeatureIds.length > 0) &&
    (!hasDirectOverwrites || directOverwriteConfirmed);

  const buildImpactWarnings = (): string[] => {
    const out: string[] = [];
    for (const d of unityImpact.directScreens) {
      out.push(
        `Prefab Direto: "${d.featureName}/${d.screenName}" modificará "${d.link.unityAssetPath ?? d.link.sourcePrefabName}" (GUID: ${d.link.unityPrefabGuid}) ao importar na Unity.`
      );
    }
    for (const v of unityImpact.variantScreens) {
      out.push(
        `Prefab Variant: "${v.featureName}/${v.screenName}" gerará Variant de "${v.link.unityAssetPath ?? v.link.sourcePrefabName}" (GUID: ${v.link.unityPrefabGuid}).`
      );
    }
    return out;
  };
  const unityPath =
    customUnityPath ||
    project.unityLink?.projectPath ||
    defaultUnityProjectPath ||
    '';

  const featureCount = exportProject.featureOrder.length;
  const screenCount = Object.values(exportProject.screens).filter(
    (s) => s.kind === 'screen'
  ).length;
  const popupCount = Object.values(exportProject.screens).filter(
    (s) => s.kind === 'popup'
  ).length;
  const prefabCount = Object.keys(exportProject.prefabs).length;
  const transitionCount = Object.keys(exportProject.transitions).length;
  const spriteCount = Object.keys(exportProject.assets.sprites).length;
  const fontCount = Object.keys(exportProject.assets.fonts).length;

  const toggleFeatureSelection = (featId: string) => {
    setSelectedFeatureIds((prev) =>
      prev.includes(featId)
        ? prev.filter((id) => id !== featId)
        : [...prev, featId]
    );
  };

  const formatError = (err: unknown, context: string): OperationFeedback => {
    if (err instanceof BridgeApiError) {
      const hint =
        err.status === 0
          ? 'Start the local Companion Bridge (npm run dev) or use the offline .uistudio.zip / .uistudio.json download.'
          : err.status === 413
            ? 'Ensure the Bridge Server is running the latest version (512 MB limit).'
            : undefined;
      return {
        kind: 'error',
        title: `${context} failed`,
        message: err.message,
        hint,
        details: err.details,
      };
    }
    return {
      kind: 'error',
      title: `${context} failed`,
      message: err instanceof Error ? err.message : String(err),
    };
  };

  const handleDownloadJson = () => {
    if (!canExport) return;
    setFeedback(null);
    setBusy(true);
    setProgress(25);
    setStageLabel('Validating project schema...');
    const t0 = performance.now();
    try {
      const validation = validateProject(exportProject);
      if (!validation.success) {
        setProgress(0);
        setFeedback({
          kind: 'error',
          title: 'Manifest validation failed',
          message: `Found ${validation.error.issues.length} schema issue(s) before export.`,
          details: validation.error.issues
            .slice(0, 10)
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
        });
        return;
      }

      setProgress(65);
      setStageLabel('Serializing manifest JSON...');
      const clean = JSON.parse(JSON.stringify(exportProject));
      for (const s of Object.values(clean.assets.sprites) as { url?: string }[]) {
        delete s.url;
      }
      for (const f of Object.values(clean.assets.fonts) as { url?: string }[]) {
        delete f.url;
      }
      const blob = new Blob([JSON.stringify(clean, null, 2)], {
        type: 'application/json',
      });
      const filename = `${safeSlug}.uistudio.json`;
      setProgress(100);
      setStageLabel('Download started');
      triggerDownload(blob, filename);
      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      const impactWarnings = buildImpactWarnings();
      setFeedback({
        kind: hasDirectOverwrites ? 'warning' : 'success',
        title: hasDirectOverwrites
          ? `Exported ${filename} (includes ${unityImpact.directScreens.length} direct Unity prefab overwrite(s))`
          : `Exported ${filename}`,
        message: `Size: ${formatBytes(blob.size)} · ${featureCount} feature(s), ${screenCount} screens, ${popupCount} popups, ${prefabCount} templates (${secs}s).`,
        warnings: impactWarnings.length > 0 ? impactWarnings : undefined,
      });
      showToast(
        hasDirectOverwrites
          ? `⚠ Exported ${filename} — importing in Unity will modify ${unityImpact.directScreens.length} existing prefab(s)!`
          : `Exported ${filename} (${formatBytes(blob.size)})`
      );
    } catch (err) {
      setProgress(0);
      setFeedback(formatError(err, 'JSON export'));
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadZip = async () => {
    if (!canExport) return;
    setFeedback(null);
    setBusy(true);
    setProgress(10);
    setStageLabel('Validating project schema...');
    const t0 = performance.now();
    try {
      const validation = validateProject(exportProject);
      if (!validation.success) {
        setProgress(0);
        setFeedback({
          kind: 'error',
          title: 'Bundle export blocked by schema validation',
          message: `Found ${validation.error.issues.length} schema issue(s).`,
          details: validation.error.issues
            .slice(0, 10)
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
        });
        return;
      }

      let blob: Blob;
      if (bridgeOnline) {
        blob = await bridgeApi.downloadZipBundle(exportProject, (pct, stage) => {
          setProgress(pct);
          setStageLabel(stage);
        });
      } else {
        setProgress(25);
        setStageLabel('Packaging local sprites & fonts...');
        const zip = new JSZip();
        const clean = JSON.parse(JSON.stringify(exportProject));
        for (const s of Object.values(clean.assets.sprites) as {
          source: string;
          path: string;
          url?: string;
        }[]) {
          if (s.source === 'local' && s.url?.startsWith('data:')) {
            const base64 = s.url.split(',')[1];
            zip.file(s.path, base64, { base64: true });
          }
          delete s.url;
        }
        for (const f of Object.values(clean.assets.fonts) as {
          source: string;
          path: string;
          url?: string;
        }[]) {
          if (f.source === 'local' && f.url?.startsWith('data:')) {
            const base64 = f.url.split(',')[1];
            zip.file(f.path, base64, { base64: true });
          }
          delete f.url;
        }
        zip.file('manifest.uistudio.json', JSON.stringify(clean, null, 2));
        blob = await zip.generateAsync({ type: 'blob' }, (meta) => {
          const pct = Math.min(99, 30 + Math.round(meta.percent * 0.69));
          setProgress(pct);
          setStageLabel(`Compressing ZIP bundle (${Math.round(meta.percent)}%)...`);
        });
      }

      const filename = `${safeSlug}.uistudio.zip`;
      setProgress(100);
      setStageLabel('Download started');
      triggerDownload(blob, filename);
      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      const impactWarnings = buildImpactWarnings();
      setFeedback({
        kind: hasDirectOverwrites ? 'warning' : 'success',
        title: hasDirectOverwrites
          ? `Exported ${filename} (includes ${unityImpact.directScreens.length} direct Unity prefab overwrite(s))`
          : `Exported portable bundle ${filename}`,
        message: `Size: ${formatBytes(blob.size)} · ${featureCount} feature(s), ${screenCount} screens, ${popupCount} popups · Ready for Unity (${secs}s).`,
        warnings: impactWarnings.length > 0 ? impactWarnings : undefined,
      });
      showToast(
        hasDirectOverwrites
          ? `⚠ Exported ${filename} — importing in Unity will modify ${unityImpact.directScreens.length} existing prefab(s)!`
          : `Exported ${filename} (${formatBytes(blob.size)})`
      );
    } catch (err) {
      setProgress(0);
      setFeedback(formatError(err, 'ZIP bundle export'));
    } finally {
      setBusy(false);
    }
  };

  const handleDirectUnityExport = async () => {
    if (!unityPath || !canExport) return;
    setFeedback(null);
    setBusy(true);
    setProgress(18);
    setStageLabel('Validating & preparing assets for Unity...');
    const t0 = performance.now();
    try {
      const validation = validateProject(exportProject);
      if (!validation.success) {
        setProgress(0);
        setFeedback({
          kind: 'error',
          title: 'Direct export blocked by schema validation',
          message: `Found ${validation.error.issues.length} schema issue(s).`,
          details: validation.error.issues
            .slice(0, 10)
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
        });
        return;
      }

      setProgress(55);
      setStageLabel('Writing manifest & local assets to Unity folder...');
      const res = await bridgeApi.exportDirectToUnity(
        exportProject,
        unityPath,
        `Assets/UIStudioExports/${safeSlug}`
      );
      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      setProgress(100);
      setStageLabel(`Completed in ${secs}s`);

      const hasWarnings = (res.warnings?.length ?? 0) > 0;
      setFeedback({
        kind: hasWarnings || hasDirectOverwrites ? 'warning' : 'success',
        title: hasDirectOverwrites
          ? `Exported to Unity (${unityImpact.directScreens.length} direct Unity prefab overwrite(s) queued)`
          : hasWarnings
            ? `Exported to Unity with ${res.warnings.length} warning(s)`
            : 'Exported directly to Unity project!',
        message: `Manifest written to ${res.manifestPath} (${secs}s). Open Tools > Unity UI Studio > Import from Web Studio in Unity.`,
        warnings: res.warnings,
      });
      showToast(
        hasDirectOverwrites
          ? `⚠ Exported to Unity — importing will modify ${unityImpact.directScreens.length} existing prefab(s)!`
          : 'Exported directly to Unity project!'
      );
    } catch (err) {
      setProgress(0);
      setFeedback(formatError(err, 'Direct Unity export'));
    } finally {
      setBusy(false);
    }
  };

  const handleImportFile = async (file: File) => {
    setFeedback(null);
    setBusy(true);
    setProgress(15);
    setStageLabel(`Reading "${file.name}" (${formatBytes(file.size)})...`);
    const t0 = performance.now();
    try {
      const lower = file.name.toLowerCase();
      let jsonText: string;

      if (lower.endsWith('.zip')) {
        setProgress(35);
        setStageLabel('Extracting manifest from .uistudio.zip...');
        const zip = await JSZip.loadAsync(file);
        const manifestEntry =
          zip.file('manifest.uistudio.json') ??
          Object.values(zip.files).find((f) =>
            f.name.toLowerCase().endsWith('.uistudio.json')
          );
        if (!manifestEntry) {
          setProgress(0);
          setFeedback({
            kind: 'error',
            title: 'Invalid .uistudio.zip bundle',
            message: `No 'manifest.uistudio.json' file was found inside "${file.name}".`,
            hint: 'Make sure you selected a bundle exported from Unity UI Studio.',
          });
          return;
        }
        jsonText = await manifestEntry.async('string');
      } else if (lower.endsWith('.json')) {
        jsonText = await file.text();
      } else {
        setProgress(0);
        setFeedback({
          kind: 'error',
          title: 'Unsupported file format',
          message: `"${file.name}" is not a .uistudio.json or .uistudio.zip file.`,
        });
        return;
      }

      setProgress(75);
      setStageLabel('Validating project schema...');
      const res = importProjectJson(jsonText);
      if (!res.ok) {
        setProgress(0);
        setFeedback({
          kind: 'error',
          title: 'Project import failed',
          message: res.error,
          details: res.details,
          hint: 'Verify the file is a valid Unity UI Studio project export (schema v1.0.0).',
        });
        return;
      }

      const secs = ((performance.now() - t0) / 1000).toFixed(2);
      setProgress(100);
      setStageLabel(`Imported in ${secs}s`);
      setFeedback({
        kind: 'success',
        title: `Imported "${res.projectName}"`,
        message: `Loaded ${res.screenCount} screens/popups and ${res.prefabCount} templates (${secs}s).`,
      });
    } catch (err) {
      setProgress(0);
      setFeedback(formatError(err, 'Project import'));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyError = () => {
    if (!feedback) return;
    const text = [
      feedback.title,
      feedback.message,
      feedback.hint ? `Hint: ${feedback.hint}` : '',
      ...(feedback.details ?? []),
    ]
      .filter(Boolean)
      .join('\n');
    void navigator.clipboard?.writeText(text);
    setCopiedError(true);
    window.setTimeout(() => setCopiedError(false), 1800);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="w-full max-w-lg bg-[#1e2028] border border-zinc-700 rounded-xl shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800 shrink-0">
          <div className="flex items-center gap-2 text-sm font-semibold text-zinc-100">
            <Download className="w-4 h-4 text-blue-400" />
            <span>Export / Import Unity UI Package</span>
          </div>
          <button
            disabled={busy}
            onClick={() => setOpen(false)}
            className="p-1 rounded hover:bg-zinc-800 text-zinc-400 disabled:opacity-40 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4 text-xs overflow-y-auto">
          {/* Export Scope Selector */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                Export Scope
              </span>
              <div className="inline-flex bg-zinc-900 border border-zinc-800 rounded-lg p-0.5 text-[11px]">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setExportScope('all')}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
                    exportScope === 'all'
                      ? 'bg-blue-600 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Entire Project
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setExportScope('selected');
                    if (selectedFeatureIds.length === 0 && project.featureOrder.length > 0) {
                      setSelectedFeatureIds([project.featureOrder[0]]);
                    }
                  }}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer transition ${
                    exportScope === 'selected'
                      ? 'bg-blue-600 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Selected Features
                </button>
              </div>
            </div>

            {exportScope === 'selected' && (
              <div className="p-2.5 rounded-lg bg-zinc-900/90 border border-zinc-800 space-y-2">
                <div className="flex items-center justify-between text-[10px] text-zinc-400">
                  <span>
                    Choose features to export (auto-includes only referenced
                    templates, sprites &amp; fonts):
                  </span>
                  <div className="flex items-center gap-2 shrink-0 ml-2">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedFeatureIds([...project.featureOrder])
                      }
                      className="text-blue-400 hover:text-blue-300 underline cursor-pointer"
                    >
                      All
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedFeatureIds([])}
                      className="text-zinc-400 hover:text-zinc-200 underline cursor-pointer"
                    >
                      None
                    </button>
                  </div>
                </div>

                <div className="max-h-32 overflow-y-auto space-y-1 pr-0.5">
                  {project.featureOrder.map((fid) => {
                    const feat = project.features[fid];
                    if (!feat) return null;
                    const checked = selectedFeatureIds.includes(fid);
                    const scs = feat.screenIds
                      .map((id) => project.screens[id])
                      .filter(Boolean);
                    const sCount = scs.filter((s) => s.kind === 'screen').length;
                    const pCount = scs.filter((s) => s.kind === 'popup').length;
                    return (
                      <label
                        key={fid}
                        className={`flex items-center justify-between px-2 py-1.5 rounded-md border cursor-pointer transition ${
                          checked
                            ? 'bg-blue-600/15 border-blue-500/40 text-zinc-100'
                            : 'bg-zinc-950/40 border-zinc-800/80 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFeatureSelection(fid)}
                            className="accent-blue-500"
                          />
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: feat.color }}
                          />
                          <span className="font-medium truncate">
                            {feat.name}
                          </span>
                        </div>
                        <span className="text-[10px] text-zinc-400 shrink-0 ml-2">
                          {sCount} screen{sCount === 1 ? '' : 's'} · {pCount}{' '}
                          popup{pCount === 1 ? '' : 's'}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {selectedFeatureIds.length === 0 && (
                  <div className="text-[11px] text-amber-300">
                    Select at least one Feature to enable export.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Deterministic Summary */}
          <div className="grid grid-cols-3 gap-2">
            {[
              ['Features', featureCount],
              ['Screens', screenCount],
              ['Popups', popupCount],
              ['Templates', prefabCount],
              ['Transitions', transitionCount],
              ['Sprites / Fonts', `${spriteCount} / ${fontCount}`],
            ].map(([label, val]) => (
              <div
                key={String(label)}
                className="p-2.5 rounded-lg bg-zinc-900 border border-zinc-800"
              >
                <div className="text-[10px] text-zinc-400">{label}</div>
                <div className="text-sm font-bold text-zinc-100 mt-0.5">
                  {val}
                </div>
              </div>
            ))}
          </div>

          {/* Unity Linked Prefabs Impact Alerts */}
          {hasLinkedUnityPrefabs && (
            <div className="space-y-2">
              {hasDirectOverwrites && (
                <div
                  data-testid="export-direct-prefab-warning"
                  className="p-3 rounded-lg bg-red-950/50 border border-red-500/55 text-red-100 space-y-2"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <div className="font-semibold text-red-200">
                        ATENÇÃO: {unityImpact.directScreens.length} prefab(s)
                        original(is) da Unity serão alterados ao importar este
                        export!
                      </div>
                      <p className="text-[11px] text-red-100/90">
                        As telas abaixo estão vinculadas como{' '}
                        <strong>Prefab Direto</strong> e modificarão os prefabs
                        originais na Unity (retendo suas GUIDs):
                      </p>
                      <ul className="space-y-1 pt-0.5 max-h-28 overflow-y-auto">
                        {unityImpact.directScreens.map((entry) => (
                          <li
                            key={entry.screenId}
                            className="p-1.5 rounded bg-black/35 border border-red-500/30 text-[10px] space-y-0.5"
                          >
                            <div className="font-semibold text-red-100">
                              {entry.featureName} / {entry.screenName} (
                              {entry.kind})
                            </div>
                            <div className="font-mono text-red-200/85 break-all">
                              {entry.link.unityAssetPath ??
                                entry.link.sourcePrefabName}{' '}
                              · GUID: {entry.link.unityPrefabGuid}
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {unityImpact.duplicateDirectGuids.length > 0 && (
                    <div className="p-2 rounded bg-amber-950/70 border border-amber-500/50 text-amber-100 text-[10px]">
                      <strong>Conflito de GUID:</strong> mais de uma tela neste
                      export aponta para a mesma GUID em modo Direto (
                      {unityImpact.duplicateDirectGuids.join(', ')}). A última
                      tela processada prevalecerá.
                    </div>
                  )}

                  <label className="flex items-start gap-2 pt-1 border-t border-red-500/30 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      data-testid="confirm-direct-export-checkbox"
                      checked={directOverwriteConfirmed}
                      onChange={(e) =>
                        setDirectOverwriteConfirmed(e.target.checked)
                      }
                      className="mt-0.5 accent-red-500"
                    />
                    <span className="text-[11px] font-medium text-red-100">
                      Confirmo que estou ciente de que este export modificará
                      diretamente o(s) prefab(s) original(is) listado(s) na
                      Unity.
                    </span>
                  </label>
                </div>
              )}

              {unityImpact.variantScreens.length > 0 && (
                <div
                  data-testid="export-variant-prefab-warning"
                  className="p-2.5 rounded-lg bg-cyan-950/40 border border-cyan-500/40 text-cyan-100 space-y-1.5"
                >
                  <div className="flex items-start gap-2">
                    <GitBranch className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                    <div className="space-y-1 min-w-0">
                      <div className="font-semibold text-cyan-200">
                        {unityImpact.variantScreens.length} tela(s) serão
                        geradas como Unity Prefab Variants
                      </div>
                      <p className="text-[10px] text-cyan-100/85">
                        Os prefabs base abaixo permanecerão intactos — os
                        Variants serão salvos na pasta da Feature herdando suas
                        GUIDs:
                      </p>
                      <ul className="space-y-0.5 font-mono text-[10px] text-cyan-100/90 max-h-20 overflow-y-auto">
                        {unityImpact.variantScreens.map((entry) => (
                          <li key={entry.screenId} className="break-all">
                            • {entry.featureName}/{entry.screenName} → base:{' '}
                            {entry.link.unityAssetPath ??
                              entry.link.sourcePrefabName}{' '}
                            ({entry.link.unityPrefabGuid.slice(0, 8)}…)
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <button
              disabled={busy || !canExport}
              onClick={handleDownloadZip}
              className="w-full flex items-center justify-between p-3 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                {busy ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  <Package className="w-5 h-5" />
                )}
                <div className="text-left">
                  <div className="font-semibold">
                    Download Portable Bundle (.uistudio.zip)
                  </div>
                  <div className="text-[11px] text-blue-100/80">
                    Manifest JSON + referenced local sprites &amp; fonts (
                    {safeSlug}.uistudio.zip)
                  </div>
                </div>
              </div>
            </button>

            <button
              disabled={busy || !canExport}
              onClick={handleDownloadJson}
              className="w-full flex items-center justify-between p-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 border border-zinc-700 text-zinc-100 cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <FileJson className="w-5 h-5 text-amber-400" />
                <div className="text-left">
                  <div className="font-semibold">
                    Download Manifest JSON (.uistudio.json)
                  </div>
                  <div className="text-[11px] text-zinc-400">
                    Git-diffable schema v1.0.0 ({safeSlug}.uistudio.json)
                  </div>
                </div>
              </div>
            </button>

            {bridgeOnline && (unityPath || window.uistudioDesktop?.isDesktop) && (
              <div className="flex items-stretch gap-1.5">
                <button
                  disabled={busy || !unityPath || !canExport}
                  onClick={handleDirectUnityExport}
                  className="flex-1 min-w-0 flex items-center justify-between p-3 rounded-lg bg-emerald-700/80 hover:bg-emerald-600/80 disabled:opacity-50 border border-emerald-500/40 text-white cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <FolderOutput className="w-5 h-5 shrink-0" />
                    <div className="text-left min-w-0">
                      <div className="font-semibold">
                        Send Directly to Local Unity Project
                      </div>
                      <div className="text-[10px] text-emerald-100/80 font-mono truncate max-w-[320px]">
                        {unityPath
                          ? `${unityPath}\\Assets\\UIStudioExports\\${safeSlug}`
                          : 'Click Browse to select a Unity project folder'}
                      </div>
                    </div>
                  </div>
                </button>
                {window.uistudioDesktop?.isDesktop && (
                  <button
                    type="button"
                    disabled={busy}
                    title="Choose Unity Project Folder"
                    onClick={async () => {
                      const picked = await window.uistudioDesktop?.pickFolder(
                        unityPath || undefined
                      );
                      if (picked) setCustomUnityPath(picked);
                    }}
                    className="px-3 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <FolderOpen className="w-4 h-4 text-amber-400" />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Live Progress Bar */}
          {(busy || progress > 0) && (
            <div className="p-3 rounded-lg bg-zinc-900/90 border border-zinc-800 space-y-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-200 font-medium flex items-center gap-1.5 truncate">
                  {busy && (
                    <Loader2 className="w-3.5 h-3.5 text-blue-400 animate-spin shrink-0" />
                  )}
                  <span className="truncate">{stageLabel || 'Working...'}</span>
                </span>
                <span className="font-mono text-zinc-400 shrink-0 ml-2">
                  {progress}%{busy ? ` · ${(elapsedMs / 1000).toFixed(1)}s` : ''}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-zinc-800 overflow-hidden">
                <div
                  className={`h-full transition-all duration-200 ${
                    feedback?.kind === 'error'
                      ? 'bg-red-500'
                      : feedback?.kind === 'warning'
                        ? 'bg-amber-500'
                        : progress >= 100
                          ? 'bg-emerald-500'
                          : 'bg-blue-500'
                  }`}
                  style={{ width: `${Math.max(4, Math.min(100, progress))}%` }}
                />
              </div>
            </div>
          )}

          {/* Structured Feedback (Success / Warning / Error) */}
          {feedback && (
            <div
              className={`p-3 rounded-lg border space-y-2 text-[11px] ${
                feedback.kind === 'error'
                  ? 'bg-red-950/50 border-red-500/40 text-red-100'
                  : feedback.kind === 'warning'
                    ? 'bg-amber-950/40 border-amber-500/40 text-amber-100'
                    : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-100'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  {feedback.kind === 'error' ? (
                    <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  ) : feedback.kind === 'warning' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  )}
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-semibold">{feedback.title}</div>
                    <div className="opacity-90 break-words">
                      {feedback.message}
                    </div>
                    {feedback.hint && (
                      <div className="text-[10px] opacity-75 pt-0.5">
                        {feedback.hint}
                      </div>
                    )}
                  </div>
                </div>
                {feedback.kind === 'error' && (
                  <button
                    onClick={handleCopyError}
                    className="flex items-center gap-1 px-2 py-1 rounded bg-red-900/60 hover:bg-red-800/70 text-[10px] text-red-100 shrink-0 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" />
                    {copiedError ? 'Copied' : 'Copy'}
                  </button>
                )}
              </div>

              {feedback.details && feedback.details.length > 0 && (
                <ul className="list-disc pl-5 space-y-0.5 font-mono text-[10px] opacity-90 max-h-28 overflow-y-auto">
                  {feedback.details.map((d, idx) => (
                    <li key={idx} className="break-all">
                      {d}
                    </li>
                  ))}
                </ul>
              )}

              {feedback.warnings && feedback.warnings.length > 0 && (
                <div className="pt-1 border-t border-amber-500/20">
                  <button
                    onClick={() => setShowWarnings((w) => !w)}
                    className="text-[10px] font-semibold underline cursor-pointer"
                  >
                    {showWarnings ? 'Hide' : 'Show'} Warnings (
                    {feedback.warnings.length})
                  </button>
                  {showWarnings && (
                    <ul className="list-disc pl-5 mt-1 space-y-0.5 text-[10px] max-h-28 overflow-y-auto">
                      {feedback.warnings.map((w, idx) => (
                        <li key={idx}>{w}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Import existing .uistudio.json or .uistudio.zip */}
          <div className="pt-2 border-t border-zinc-800 flex items-center justify-between gap-2">
            <span className="text-zinc-400">
              Load an existing <code>.uistudio.json</code> or{' '}
              <code>.uistudio.zip</code>:
            </span>
            <input
              ref={fileImportRef}
              type="file"
              accept=".json,.zip"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                await handleImportFile(f);
              }}
            />
            <button
              disabled={busy}
              onClick={() => fileImportRef.current?.click()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-zinc-800 hover:bg-zinc-700 disabled:opacity-40 text-zinc-200 cursor-pointer shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Import Package
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
