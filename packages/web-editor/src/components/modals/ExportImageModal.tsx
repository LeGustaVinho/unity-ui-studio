import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  FlowViewMode,
  getEditorVisibilityViewKey,
  getScreenVariantView,
  useStudioStore,
} from '../../store/useStudioStore';
import {
  bridgeApi,
  type ImageRenderApiRequest,
} from '../../services/bridgeApi';
import { copyImageBlobToClipboard } from '../../utils/clipboard';
import { useI18n } from '../../i18n';

function sanitizeFilename(raw: string): string {
  return (
    raw
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^[._-]+|[._-]+$/g, '') || 'export'
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export const ExportImageModal: React.FC = () => {
  const { t } = useI18n();
  const target = useStudioStore((s) => s.exportImageTarget);
  const closeModal = useStudioStore((s) => s.closeExportImageModal);
  const project = useStudioStore((s) => s.project);
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const saveStatus = useStudioStore((s) => s.saveStatus);
  const activeProjectDir = useStudioStore((s) => s.activeProjectDir);
  const editorHiddenNodesByView = useStudioStore(
    (s) => s.editorHiddenNodesByView
  );
  const showToast = useStudioStore((s) => s.showToast);

  const [format, setFormat] = useState<'png' | 'webp' | 'jpeg'>('png');
  const [quality, setQuality] = useState<number>(92);
  const [transparent, setTransparent] = useState<boolean>(true);
  const [bgColor, setBgColor] = useState<string>('#0f1219');
  const [scale, setScale] = useState<number>(2);
  const [padding, setPadding] = useState<number>(0);
  const [deviceId, setDeviceId] = useState<string>('');
  const [alternativeId, setAlternativeId] = useState<string | null>(null);
  const [hideBackdrop, setHideBackdrop] = useState<boolean>(true);
  const [cropToContent, setCropToContent] = useState<boolean>(false);
  const [includeComments, setIncludeComments] = useState<boolean>(false);
  const [respectEditorHidden, setRespectEditorHidden] = useState<boolean>(true);
  const [flowScope, setFlowScope] = useState<string>('all'); // 'all' | 'selected' | featureId
  const [flowMode, setFlowMode] = useState<FlowViewMode>('view');
  const [showFlowGrid, setShowFlowGrid] = useState<boolean>(false);

  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<boolean>(false);
  const [preview, setPreview] = useState<{
    blob: Blob;
    url: string;
    width: number;
    height: number;
    nodeCount: number;
  } | null>(null);
  const [renderNonce, setRenderNonce] = useState<number>(0);

  const previewUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const revokePreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, []);

  // Reset smart defaults whenever a new target opens
  useEffect(() => {
    if (!target) {
      abortRef.current?.abort();
      revokePreviewUrl();
      setPreview(null);
      setError(null);
      setCopied(false);
      return;
    }

    setFormat('png');
    setQuality(92);
    setTransparent(true);
    setScale(2);
    setDeviceId(project.activeDevicePresetId || project.devicePresets[0]?.id || '');
    setIncludeComments(false);
    setRespectEditorHidden(true);
    setCopied(false);
    setError(null);

    if (target.kind === 'screen') {
      const sc = project.screens[target.screenId];
      setAlternativeId(target.alternativeId ?? null);
      setHideBackdrop(sc?.kind === 'popup');
      setCropToContent(false);
      setPadding(0);
      setBgColor('#0f1219');
    } else if (target.kind === 'nodes') {
      setAlternativeId(target.alternativeId ?? null);
      setHideBackdrop(true);
      setCropToContent(true);
      setPadding(16);
      setBgColor('#0f1219');
    } else if (target.kind === 'template') {
      setAlternativeId(null);
      setHideBackdrop(true);
      setCropToContent(true);
      setPadding(16);
      setBgColor('#0f1219');
    } else if (target.kind === 'flow') {
      setFlowMode(target.flowViewMode ?? 'view');
      if (target.screenIds && target.screenIds.length > 0) {
        setFlowScope('selected');
      } else if (target.featureId) {
        setFlowScope(target.featureId);
      } else {
        setFlowScope('all');
      }
      setPadding(48);
      setBgColor('#121316');
      setShowFlowGrid(false);
    }
  }, [target, project.activeDevicePresetId, project.devicePresets, project.screens, revokePreviewUrl]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      revokePreviewUrl();
    };
  }, [revokePreviewUrl]);

  const targetScreen = useMemo(() => {
    if (!target) return null;
    if (target.kind === 'screen') return project.screens[target.screenId] ?? null;
    if (target.kind === 'nodes' && target.screenId) {
      return project.screens[target.screenId] ?? null;
    }
    return null;
  }, [target, project.screens]);

  const targetTemplate = useMemo(() => {
    if (!target) return null;
    if (target.kind === 'template') return project.prefabs[target.templateId] ?? null;
    if (target.kind === 'nodes' && target.templateId) {
      return project.prefabs[target.templateId] ?? null;
    }
    return null;
  }, [target, project.prefabs]);

  const screenAlternatives = useMemo(() => {
    if (!targetScreen?.alternatives) return [];
    const order =
      targetScreen.alternativeOrder ?? Object.keys(targetScreen.alternatives);
    return order
      .map((id) => targetScreen.alternatives?.[id])
      .filter((a): a is NonNullable<typeof a> => Boolean(a));
  }, [targetScreen]);

  const effectiveTransparent = transparent && format !== 'jpeg';

  const subtitle = useMemo(() => {
    if (!target) return '';
    if (target.kind === 'screen') {
      const name = targetScreen?.name ?? target.screenId;
      return targetScreen?.kind === 'popup'
        ? t('modal.exportImage.subtitlePopup', { name })
        : t('modal.exportImage.subtitleScreen', { name });
    }
    if (target.kind === 'template') {
      return t('modal.exportImage.subtitleTemplate', {
        name: targetTemplate?.name ?? target.templateId,
      });
    }
    if (target.kind === 'nodes') {
      if (target.nodeIds.length === 1) {
        const view = targetScreen
          ? getScreenVariantView(targetScreen, alternativeId)
          : null;
        const nName =
          target.label ||
          view?.nodes[target.nodeIds[0]]?.name ||
          targetTemplate?.nodes[target.nodeIds[0]]?.name ||
          target.nodeIds[0];
        return t('modal.exportImage.subtitleNodesSingle', { name: nName });
      }
      return t('modal.exportImage.subtitleNodesMulti', {
        count: target.nodeIds.length,
      });
    }
    const allScreens = Object.values(project.screens);
    if (flowScope === 'selected' && target.screenIds?.length) {
      return t('modal.exportImage.subtitleFlowSelected', {
        count: target.screenIds.length,
      });
    }
    if (flowScope !== 'all' && project.features[flowScope]) {
      const count = allScreens.filter((s) => s.featureId === flowScope).length;
      return t('modal.exportImage.subtitleFlowFeature', {
        feature: project.features[flowScope].name,
        count,
      });
    }
    return t('modal.exportImage.subtitleFlowAll', {
      count: allScreens.length,
    });
  }, [
    target,
    targetScreen,
    targetTemplate,
    alternativeId,
    project.screens,
    project.features,
    flowScope,
    t,
  ]);

  const suggestedFilename = useMemo(() => {
    const ext = format === 'jpeg' ? 'jpg' : format;
    if (!target) return `export.${ext}`;
    if (target.kind === 'screen') {
      const base = targetScreen?.name ?? 'Screen';
      const altName =
        alternativeId && targetScreen?.alternatives?.[alternativeId]?.name;
      return `${sanitizeFilename(altName ? `${base}_${altName}` : base)}.${ext}`;
    }
    if (target.kind === 'template') {
      return `${sanitizeFilename(targetTemplate?.name ?? 'Template')}.${ext}`;
    }
    if (target.kind === 'nodes') {
      const owner = targetScreen?.name ?? targetTemplate?.name ?? 'UI';
      const view = targetScreen
        ? getScreenVariantView(targetScreen, alternativeId)
        : null;
      const firstNodeName =
        target.label ||
        view?.nodes[target.nodeIds[0]]?.name ||
        targetTemplate?.nodes[target.nodeIds[0]]?.name ||
        'Group';
      const suffix =
        target.nodeIds.length > 1
          ? `${firstNodeName}_${target.nodeIds.length}_items`
          : firstNodeName;
      return `${sanitizeFilename(`${owner}_${suffix}`)}.${ext}`;
    }
    if (flowScope === 'selected') {
      return `${sanitizeFilename(`${project.name}_Flow_Selection`)}.${ext}`;
    }
    if (flowScope !== 'all' && project.features[flowScope]) {
      return `${sanitizeFilename(`Flow_${project.features[flowScope].name}`)}.${ext}`;
    }
    return `${sanitizeFilename(`${project.name}_Flow`)}.${ext}`;
  }, [
    target,
    format,
    targetScreen,
    targetTemplate,
    alternativeId,
    flowScope,
    project.name,
    project.features,
  ]);

  const buildRequest = useCallback((): ImageRenderApiRequest | null => {
    if (!target) return null;
    const st = useStudioStore.getState();
    // Send in-memory project snapshot if there are unsaved changes or no saved project dir
    const needsSnapshot =
      !activeProjectDir ||
      saveStatus === 'saving' ||
      saveStatus === 'error' ||
      saveStatus === 'offline-saved';

    const viewKey = getEditorVisibilityViewKey({
      project: { id: project.id },
      editingPrefabId:
        target.kind === 'template'
          ? target.templateId
          : target.kind === 'nodes'
            ? target.templateId ?? null
            : null,
      activeScreenId:
        target.kind === 'screen'
          ? target.screenId
          : target.kind === 'nodes'
            ? target.screenId ?? null
            : null,
      activeAlternativeId: alternativeId,
    });
    const hiddenMap = editorHiddenNodesByView[viewKey];
    const editorHiddenNodeIds =
      respectEditorHidden && hiddenMap ? Object.keys(hiddenMap) : undefined;

    const base: ImageRenderApiRequest = {
      target: target.kind,
      projectId: project.id,
      ...(needsSnapshot ? { project: st.project } : {}),
      format,
      quality: format === 'png' ? undefined : quality,
      scale,
      transparent: effectiveTransparent,
      bg: effectiveTransparent ? undefined : bgColor,
      padding,
    };

    if (target.kind === 'screen') {
      return {
        ...base,
        screenId: target.screenId,
        alternativeId,
        device: deviceId || undefined,
        backdrop: !hideBackdrop,
        crop: cropToContent,
        comments: includeComments,
        editorHiddenNodeIds,
      };
    }

    if (target.kind === 'nodes') {
      return {
        ...base,
        screenId: target.screenId,
        alternativeId,
        templateId: target.templateId,
        nodeIds: target.nodeIds,
        device: deviceId || undefined,
        backdrop: false,
        crop: cropToContent,
        editorHiddenNodeIds,
      };
    }

    if (target.kind === 'template') {
      return {
        ...base,
        templateId: target.templateId,
        device: deviceId || undefined,
        backdrop: false,
        crop: cropToContent,
        editorHiddenNodeIds,
      };
    }

    // Flow
    return {
      ...base,
      featureId:
        flowScope !== 'all' && flowScope !== 'selected' ? flowScope : null,
      screenIds:
        flowScope === 'selected' && target.screenIds?.length
          ? target.screenIds
          : undefined,
      flowViewMode: flowMode,
      previewAltByScreen: target.previewAltByScreen,
      showGrid: !effectiveTransparent && showFlowGrid,
    };
  }, [
    target,
    activeProjectDir,
    saveStatus,
    project.id,
    format,
    quality,
    scale,
    effectiveTransparent,
    bgColor,
    padding,
    deviceId,
    alternativeId,
    hideBackdrop,
    cropToContent,
    includeComments,
    respectEditorHidden,
    editorHiddenNodesByView,
    flowScope,
    flowMode,
    showFlowGrid,
  ]);

  // Debounced live preview render
  useEffect(() => {
    if (!target) return;
    if (!bridgeOnline) {
      setError(t('modal.exportImage.errorOffline'));
      return;
    }

    const req = buildRequest();
    if (!req) return;

    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      void (async () => {
        try {
          // Ensure pending debounced autosaves flush to disk when not sending full snapshot
          if (!req.project) {
            await useStudioStore.getState().saveNow().catch(() => undefined);
          }
          if (controller.signal.aborted) return;
          const res = await bridgeApi.renderImage(req, controller.signal);
          if (controller.signal.aborted) return;
          revokePreviewUrl();
          const url = URL.createObjectURL(res.blob);
          previewUrlRef.current = url;
          setPreview({
            blob: res.blob,
            url,
            width: res.width,
            height: res.height,
            nodeCount: res.nodeCount,
          });
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') return;
          setError(err instanceof Error ? err.message : String(err));
        } finally {
          if (!controller.signal.aborted) {
            setLoading(false);
          }
        }
      })();
    }, 220);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [target, bridgeOnline, buildRequest, renderNonce, revokePreviewUrl, t]);

  // Close on Escape
  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeModal();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, closeModal]);

  if (!target) return null;

  const handleDownload = () => {
    if (!preview) return;
    triggerBlobDownload(preview.blob, suggestedFilename);
    showToast(
      t('modal.exportImage.toastDownloaded', { filename: suggestedFilename })
    );
  };

  const handleCopy = async () => {
    if (!preview) return;
    const ok = await copyImageBlobToClipboard(preview.blob);
    if (ok) {
      setCopied(true);
      showToast(t('modal.exportImage.toastCopied'));
      window.setTimeout(() => setCopied(false), 1800);
    } else {
      showToast(t('modal.exportImage.toastCopyFailed'));
    }
  };

  const allFeatures = project.featureOrder
    .map((fid) => project.features[fid])
    .filter((f): f is NonNullable<typeof f> => Boolean(f));

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeModal();
      }}
      data-testid="export-image-modal"
    >
      <div className="w-full max-w-4xl max-h-[90vh] bg-[#1b1c22] border border-zinc-700/90 rounded-xl shadow-2xl flex flex-col overflow-hidden text-zinc-100">
        {/* Header */}
        <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between gap-3 bg-[#17181d]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
              <ImageIcon className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-zinc-100 leading-tight">
                {t('modal.exportImage.title')}
              </h2>
              <p className="text-[11px] text-zinc-400 truncate">{subtitle}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={closeModal}
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer"
            aria-label={t('common.close')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row overflow-hidden">
          {/* Left: Live Transparency Preview */}
          <div className="flex-1 min-h-[300px] md:min-h-[460px] flex flex-col bg-[#121318] border-b md:border-b-0 md:border-r border-zinc-800 overflow-hidden">
            <div className="flex-1 relative flex items-center justify-center p-5 overflow-hidden checkerboard-bg">
              {preview && (
                <img
                  src={preview.url}
                  alt={subtitle}
                  className={`max-w-full max-h-[56vh] object-contain rounded shadow-lg transition-opacity ${
                    loading ? 'opacity-50' : 'opacity-100'
                  }`}
                />
              )}

              {loading && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/35 backdrop-blur-[1px]">
                  <div className="px-3.5 py-2 rounded-lg bg-zinc-900/95 border border-zinc-700 text-xs text-zinc-200 flex items-center gap-2 shadow-xl">
                    <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                    <span>{t('modal.exportImage.previewLoading')}</span>
                  </div>
                </div>
              )}

              {!loading && !preview && !error && (
                <div className="text-xs text-zinc-500">
                  {t('modal.exportImage.previewEmpty')}
                </div>
              )}

              {error && !loading && (
                <div className="max-w-md px-4 py-3 rounded-lg bg-red-950/90 border border-red-700/70 text-red-200 text-xs flex items-start gap-2.5 shadow-xl">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <div className="break-words">{error}</div>
                </div>
              )}
            </div>

            {/* Preview Footer Metrics */}
            <div className="px-3.5 py-2 border-t border-zinc-800 bg-[#16171d] flex items-center justify-between gap-2 text-[11px] text-zinc-400">
              <div className="flex items-center gap-3">
                {preview ? (
                  <>
                    <span className="font-mono text-zinc-200">
                      {t('modal.exportImage.previewDimensions', {
                        width: preview.width,
                        height: preview.height,
                      })}
                    </span>
                    <span className="text-zinc-500">•</span>
                    <span>{formatBytes(preview.blob.size)}</span>
                    <span className="text-zinc-500">•</span>
                    <span className="uppercase font-semibold text-blue-300">
                      {format}
                    </span>
                  </>
                ) : (
                  <span>—</span>
                )}
              </div>
              <button
                type="button"
                disabled={loading}
                onClick={() => setRenderNonce((n) => n + 1)}
                className="flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-zinc-300 disabled:opacity-40 cursor-pointer"
                title={t('modal.exportImage.refreshPreview')}
              >
                <RefreshCw
                  className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`}
                />
                <span>{t('modal.exportImage.refreshPreview')}</span>
              </button>
            </div>
          </div>

          {/* Right: Settings Panel */}
          <div className="w-full md:w-80 shrink-0 p-4 overflow-y-auto space-y-4 bg-[#1b1c22]">
            {/* Format */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                {t('modal.exportImage.format')}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {(['png', 'webp', 'jpeg'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    type="button"
                    onClick={() => setFormat(fmt)}
                    className={`py-1.5 rounded-lg text-xs font-semibold uppercase border cursor-pointer transition ${
                      format === fmt
                        ? 'bg-blue-600/25 border-blue-500 text-blue-200'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    {fmt}
                  </button>
                ))}
              </div>
            </div>

            {/* Quality (WebP / JPEG) */}
            {format !== 'png' && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold uppercase tracking-wide text-zinc-400">
                    {t('modal.exportImage.quality')}
                  </span>
                  <span className="font-mono text-zinc-200">{quality}%</span>
                </div>
                <input
                  type="range"
                  min={40}
                  max={100}
                  value={quality}
                  onChange={(e) => setQuality(Number(e.target.value))}
                  className="w-full accent-blue-500"
                />
              </div>
            )}

            {/* Transparency & Background */}
            <div className="space-y-2 p-2.5 rounded-lg bg-zinc-900/70 border border-zinc-800">
              <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                <span className="font-medium text-zinc-200">
                  {t('modal.exportImage.transparentBg')}
                </span>
                <input
                  type="checkbox"
                  checked={effectiveTransparent}
                  disabled={format === 'jpeg'}
                  onChange={(e) => setTransparent(e.target.checked)}
                  className="accent-blue-500 w-4 h-4 cursor-pointer"
                />
              </label>
              {format === 'jpeg' && (
                <p className="text-[11px] text-amber-300/90 leading-snug">
                  {t('modal.exportImage.transparentJpegNote')}
                </p>
              )}
              {!effectiveTransparent && (
                <div className="flex items-center justify-between gap-2 pt-1 border-t border-zinc-800">
                  <span className="text-[11px] text-zinc-400">
                    {t('modal.exportImage.backgroundColor')}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="color"
                      value={bgColor}
                      onChange={(e) => setBgColor(e.target.value)}
                      className="w-6 h-6 rounded border border-zinc-700 bg-transparent cursor-pointer"
                    />
                    <input
                      type="text"
                      value={bgColor}
                      onChange={(e) => setBgColor(e.target.value)}
                      className="w-20 px-1.5 py-0.5 rounded bg-zinc-950 border border-zinc-700 text-[11px] font-mono text-zinc-200"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Scale */}
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                {t('modal.exportImage.scale')}
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                {[1, 2, 3].map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => setScale(s)}
                    className={`py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition ${
                      scale === s
                        ? 'bg-blue-600/25 border-blue-500 text-blue-200'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                    }`}
                  >
                    {s}x
                  </button>
                ))}
              </div>
            </div>

            {/* Target-Specific Controls */}
            {target.kind !== 'flow' && (
              <>
                {/* Device preset */}
                {project.devicePresets.length > 0 && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                      {t('modal.exportImage.device')}
                    </label>
                    <select
                      value={deviceId}
                      onChange={(e) => setDeviceId(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-200"
                    >
                      {project.devicePresets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.width}×{p.height})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Alternative / State (screen export only; nodeIds are specific to a single variant tree) */}
                {target.kind === 'screen' && targetScreen && screenAlternatives.length > 0 && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                      {t('modal.exportImage.variant')}
                    </label>
                    <select
                      value={alternativeId ?? ''}
                      onChange={(e) =>
                        setAlternativeId(e.target.value || null)
                      }
                      className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-200"
                    >
                      <option value="">
                        {t('modal.exportImage.variantDefault')}
                      </option>
                      {screenAlternatives.map((alt) => (
                        <option key={alt.id} value={alt.id}>
                          {alt.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Toggles */}
                <div className="space-y-2 p-2.5 rounded-lg bg-zinc-900/70 border border-zinc-800">
                  {target.kind === 'screen' && targetScreen?.kind === 'popup' && (
                    <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                      <span className="text-zinc-200">
                        {t('modal.exportImage.hidePopupBackdrop')}
                      </span>
                      <input
                        type="checkbox"
                        checked={hideBackdrop}
                        onChange={(e) => setHideBackdrop(e.target.checked)}
                        className="accent-blue-500 w-4 h-4 cursor-pointer"
                      />
                    </label>
                  )}

                  <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                    <span className="text-zinc-200">
                      {t('modal.exportImage.cropToContent')}
                    </span>
                    <input
                      type="checkbox"
                      checked={cropToContent}
                      onChange={(e) => setCropToContent(e.target.checked)}
                      className="accent-blue-500 w-4 h-4 cursor-pointer"
                    />
                  </label>

                  {target.kind === 'screen' && (
                    <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                      <span className="text-zinc-200">
                        {t('modal.exportImage.includeComments')}
                      </span>
                      <input
                        type="checkbox"
                        checked={includeComments}
                        onChange={(e) => setIncludeComments(e.target.checked)}
                        className="accent-blue-500 w-4 h-4 cursor-pointer"
                      />
                    </label>
                  )}

                  <label className="flex items-center justify-between gap-2 text-xs cursor-pointer">
                    <span className="text-zinc-200">
                      {t('modal.exportImage.respectEditorHidden')}
                    </span>
                    <input
                      type="checkbox"
                      checked={respectEditorHidden}
                      onChange={(e) => setRespectEditorHidden(e.target.checked)}
                      className="accent-blue-500 w-4 h-4 cursor-pointer"
                    />
                  </label>
                </div>
              </>
            )}

            {/* Flow-Specific Controls */}
            {target.kind === 'flow' && (
              <>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    {t('modal.exportImage.flowScope')}
                  </label>
                  <select
                    value={flowScope}
                    onChange={(e) => setFlowScope(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-200"
                  >
                    <option value="all">
                      {t('modal.exportImage.flowScopeAll')}
                    </option>
                    {target.screenIds && target.screenIds.length > 0 && (
                      <option value="selected">
                        {t('modal.exportImage.flowScopeSelected', {
                          count: target.screenIds.length,
                        })}
                      </option>
                    )}
                    {allFeatures.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">
                    {t('modal.exportImage.flowMode')}
                  </label>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(['view', 'edit'] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setFlowMode(m)}
                        className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border cursor-pointer transition ${
                          flowMode === m
                            ? 'bg-blue-600/25 border-blue-500 text-blue-200'
                            : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
                        }`}
                      >
                        {m === 'view'
                          ? t('modal.exportImage.flowModeView')
                          : t('modal.exportImage.flowModeEdit')}
                      </button>
                    ))}
                  </div>
                </div>

                {!effectiveTransparent && (
                  <label className="flex items-center justify-between gap-2 text-xs p-2.5 rounded-lg bg-zinc-900/70 border border-zinc-800 cursor-pointer">
                    <span className="text-zinc-200">
                      {t('modal.exportImage.showFlowGrid')}
                    </span>
                    <input
                      type="checkbox"
                      checked={showFlowGrid}
                      onChange={(e) => setShowFlowGrid(e.target.checked)}
                      className="accent-blue-500 w-4 h-4 cursor-pointer"
                    />
                  </label>
                )}
              </>
            )}

            {/* Padding (when cropping or Flow) */}
            {(target.kind === 'flow' || cropToContent) && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold uppercase tracking-wide text-zinc-400">
                    {t('modal.exportImage.padding')}
                  </span>
                  <span className="font-mono text-zinc-200">{padding} px</span>
                </div>
                <div className="flex items-center gap-1.5">
                  {[0, 16, 32, 48].map((p) => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPadding(p)}
                      className={`flex-1 py-1 rounded text-[11px] font-mono border cursor-pointer ${
                        padding === p
                          ? 'bg-blue-600/25 border-blue-500 text-blue-200'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                  <input
                    type="number"
                    min={0}
                    max={512}
                    value={padding}
                    onChange={(e) =>
                      setPadding(Math.max(0, Math.min(512, Number(e.target.value) || 0)))
                    }
                    className="w-14 px-1.5 py-1 rounded bg-zinc-950 border border-zinc-700 text-[11px] font-mono text-zinc-200 text-center"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 border-t border-zinc-800 bg-[#17181d] flex items-center justify-between gap-2">
          <div className="text-[11px] text-zinc-400 font-mono truncate">
            {suggestedFilename}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={!preview || loading}
              onClick={() => void handleCopy()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-medium disabled:opacity-40 cursor-pointer"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copied
                  ? t('modal.exportImage.copied')
                  : t('modal.exportImage.copyImage')}
              </span>
            </button>
            <button
              type="button"
              disabled={!preview || loading}
              onClick={handleDownload}
              data-testid="export-image-download-btn"
              className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow disabled:opacity-40 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>
                {t('modal.exportImage.download', {
                  format: format.toUpperCase(),
                })}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
