import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Sparkles,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useStudioStore } from '../../store/useStudioStore';
import {
  bridgeApi,
  type AgentInstallStatus,
  type AgentPluginStatusReport,
  type AgentTargetId,
} from '../../services/bridgeApi';
import { useI18n } from '../../i18n';
import { copyTextToClipboard } from '../../utils/clipboard';
import { openContextMenuFromEvent } from '../../store/useContextMenuStore';

export const AgentPluginModal: React.FC = () => {
  const { t } = useI18n();
  const open = useStudioStore((s) => s.agentPluginModalOpen);
  const setOpen = useStudioStore((s) => s.setAgentPluginModalOpen);
  const bridgeOnline = useStudioStore((s) => s.bridgeOnline);
  const showToast = useStudioStore((s) => s.showToast);

  const [report, setReport] = useState<AgentPluginStatusReport | null>(null);
  const [selected, setSelected] = useState<Record<AgentTargetId, boolean>>({
    antigravity: false,
    claude: false,
    codex: false,
  });
  const [loading, setLoading] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [lastNotes, setLastNotes] = useState<string[]>([]);

  const applyReportSelection = useCallback((next: AgentPluginStatusReport) => {
    setReport(next);
    setSelected({
      antigravity: Boolean(
        next.agents.find((a) => a.id === 'antigravity')?.detected
      ),
      claude: Boolean(next.agents.find((a) => a.id === 'claude')?.detected),
      codex: Boolean(next.agents.find((a) => a.id === 'codex')?.detected),
    });
  }, []);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const next = await bridgeApi.getAgentPluginStatus();
      applyReportSelection(next);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [applyReportSelection]);

  useEffect(() => {
    if (open) {
      setLastNotes([]);
      void loadStatus();
    }
  }, [open, loadStatus]);

  if (!open) return null;

  const selectedTargets = (
    ['antigravity', 'claude', 'codex'] as AgentTargetId[]
  ).filter((id) => selected[id]);

  const handleInstall = async (targets: AgentTargetId[], key: string) => {
    if (targets.length === 0) return;
    setBusyKey(key);
    setErrorMsg(null);
    try {
      const res = await bridgeApi.installAgentPlugins({ targets });
      setReport(res.status);
      const notes = res.results
        .map((r) => (r.note ? `${r.displayName}: ${r.note}` : null))
        .filter((n): n is string => Boolean(n));
      setLastNotes(notes);
      showToast(
        t('agentPlugin.modal.toastInstalled', { count: res.results.length })
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleUninstall = async (agent: AgentInstallStatus) => {
    setBusyKey(`remove:${agent.id}`);
    setErrorMsg(null);
    try {
      const res = await bridgeApi.uninstallAgentPlugins({
        targets: [agent.id],
      });
      setReport(res.status);
      setLastNotes([]);
      showToast(
        t('agentPlugin.modal.toastUninstalled', { name: agent.displayName })
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedId(id);
      setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1800);
    }
  };

  const toggleTarget = (id: AgentTargetId) => {
    setSelected((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const skillCount = report?.availableSkills.length ?? 5;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={() => setOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('agentPlugin.modal.title')}
        data-testid="agent-plugin-modal"
        className="w-full max-w-2xl bg-[#1c1d23] border border-zinc-700/80 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-zinc-800 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-blue-500/25 to-purple-500/25 border border-blue-400/30 flex items-center justify-center shrink-0">
              <Sparkles className="w-4.5 h-4.5 text-blue-300" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-semibold text-zinc-100">
                  {t('agentPlugin.modal.title')}
                </h2>
                {report?.pluginVersion && (
                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-zinc-300 font-mono">
                    v{report.pluginVersion}
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400 mt-0.5">
                {t('agentPlugin.modal.subtitle')}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void loadStatus()}
              disabled={loading || busyKey !== null}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs text-zinc-200 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`}
              />
              <span>{t('agentPlugin.modal.rescan')}</span>
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {!bridgeOnline && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>{t('agentPlugin.modal.bridgeOffline')}</span>
            </div>
          )}

          {errorMsg && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span className="break-all">{errorMsg}</span>
            </div>
          )}

          {report && !report.pluginSourceAvailable && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
              {t('agentPlugin.modal.pluginSourceMissing')}
            </div>
          )}

          {/* Detection & CLI Status Strip */}
          {report && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-zinc-900/70 border border-zinc-800 text-xs">
              <span className="text-zinc-200 font-medium">
                {report.detectedCount > 0
                  ? t('agentPlugin.modal.detectedSummary', {
                      detected: report.detectedCount,
                      total: report.agents.length,
                    })
                  : t('agentPlugin.modal.noneDetected')}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-medium ${
                  report.cliAvailable
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
                    : 'bg-amber-500/15 text-amber-300 border border-amber-500/25'
                }`}
                title={report.cliCommand ?? undefined}
              >
                <Terminal className="w-3 h-3" />
                {report.cliAvailable
                  ? t('agentPlugin.modal.cliReady', {
                      source: report.cliSource ?? 'cli',
                    })
                  : t('agentPlugin.modal.cliMissing')}
              </span>
            </div>
          )}

          {/* Agent Cards */}
          {loading && !report ? (
            <div className="py-10 flex items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>{t('agentPlugin.modal.rescan')}...</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {(report?.agents ?? []).map((agent) => {
                const isChecked = selected[agent.id];
                const isBusyInstall = busyKey === `install:${agent.id}`;
                const isBusyRemove = busyKey === `remove:${agent.id}`;
                const anyBusy = busyKey !== null;

                return (
                  <div
                    key={agent.id}
                    data-testid={`agent-card-${agent.id}`}
                    onContextMenu={(e) => {
                      const canReveal = Boolean(
                        agent.installPath && window.uistudioDesktop?.revealPath
                      );
                      const installLabel = agent.installed
                        ? agent.updateAvailable
                          ? t('agentPlugin.modal.updateOne')
                          : t('agentPlugin.modal.reinstallOne')
                        : t('agentPlugin.modal.installOne');
                      openContextMenuFromEvent(e, [
                        {
                          type: 'item',
                          id: 'install-agent',
                          label: installLabel,
                          icon: <Download className="w-3.5 h-3.5" />,
                          disabled:
                            anyBusy ||
                            !report?.pluginSourceAvailable ||
                            !bridgeOnline,
                          onSelect: () =>
                            void handleInstall([agent.id], `install:${agent.id}`),
                        },
                        {
                          type: 'item',
                          id: 'uninstall-agent',
                          label: t('agentPlugin.modal.uninstallOne'),
                          icon: <Trash2 className="w-3.5 h-3.5" />,
                          danger: true,
                          hidden: !agent.installed,
                          disabled: anyBusy || !bridgeOnline,
                          onSelect: () => void handleUninstall(agent),
                        },
                        { type: 'separator', id: 'sep-agent-1' },
                        {
                          type: 'item',
                          id: 'reveal-agent-path',
                          label: t('contextMenu.revealInOs'),
                          icon: <ExternalLink className="w-3.5 h-3.5" />,
                          hidden: !canReveal,
                          onSelect: () => {
                            if (agent.installPath) {
                              void window.uistudioDesktop?.revealPath?.(
                                agent.installPath
                              );
                            }
                          },
                        },
                        {
                          type: 'item',
                          id: 'copy-agent-path',
                          label: t('contextMenu.copyInstallPath'),
                          icon: <Copy className="w-3.5 h-3.5" />,
                          hidden: !agent.installPath,
                          onSelect: () => {
                            if (!agent.installPath) return;
                            void copyTextToClipboard(agent.installPath);
                            showToast(t('contextMenu.toastCopied'));
                          },
                        },
                        {
                          type: 'item',
                          id: 'copy-agent-cmd',
                          label: t('contextMenu.copyMarketplaceCmd'),
                          icon: <Terminal className="w-3.5 h-3.5" />,
                          hidden: !agent.marketplaceCommand,
                          onSelect: () => {
                            if (!agent.marketplaceCommand) return;
                            void copyTextToClipboard(agent.marketplaceCommand);
                            showToast(t('contextMenu.toastCopied'));
                          },
                        },
                      ]);
                    }}
                    className={`rounded-lg border p-3.5 transition ${
                      isChecked
                        ? 'bg-zinc-900/90 border-blue-500/40'
                        : 'bg-zinc-900/45 border-zinc-800'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <label className="flex items-start gap-2.5 cursor-pointer flex-1 min-w-0">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleTarget(agent.id)}
                          disabled={anyBusy}
                          className="mt-1 accent-blue-500 cursor-pointer"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-xs font-semibold text-zinc-100">
                              {agent.displayName}
                            </span>

                            <span
                              className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                                agent.detected
                                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                  : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                              }`}
                            >
                              {agent.detected
                                ? t('agentPlugin.modal.badgeDetected')
                                : t('agentPlugin.modal.badgeNotDetected')}
                            </span>

                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800/80 text-zinc-300 border border-zinc-700/70">
                              {agent.installKind === 'plugin'
                                ? t('agentPlugin.modal.kindPlugin')
                                : t('agentPlugin.modal.kindSkills', {
                                    count: skillCount,
                                  })}
                            </span>

                            {agent.installed ? (
                              agent.updateAvailable && report?.pluginVersion ? (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-medium">
                                  {t('agentPlugin.modal.badgeUpdateAvailable', {
                                    version: report.pluginVersion,
                                  })}
                                </span>
                              ) : (
                                <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 font-medium inline-flex items-center gap-1">
                                  <CheckCircle2 className="w-2.5 h-2.5" />
                                  {agent.installedVersion
                                    ? t('agentPlugin.modal.badgeInstalled', {
                                        version: agent.installedVersion,
                                      })
                                    : t('agentPlugin.modal.badgeInstalledUnknown')}
                                </span>
                              )
                            ) : (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800/50 text-zinc-500">
                                {t('agentPlugin.modal.badgeNotInstalled')}
                              </span>
                            )}
                          </div>

                          <div className="mt-1.5 space-y-0.5 text-[11px] text-zinc-400">
                            {agent.detectionReasons.length > 0 && (
                              <div className="truncate">
                                <span className="text-zinc-500">
                                  {t('agentPlugin.modal.detectedVia')}:{' '}
                                </span>
                                <span className="font-mono text-zinc-300">
                                  {agent.detectionReasons.join(', ')}
                                </span>
                              </div>
                            )}
                            <div className="truncate">
                              <span className="text-zinc-500">
                                {t('agentPlugin.modal.installPath')}:{' '}
                              </span>
                              <span
                                className="font-mono text-zinc-300"
                                title={agent.installPath}
                              >
                                {agent.installPath}
                              </span>
                            </div>
                          </div>
                        </div>
                      </label>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={
                            anyBusy || !report?.pluginSourceAvailable || !bridgeOnline
                          }
                          onClick={() =>
                            void handleInstall([agent.id], `install:${agent.id}`)
                          }
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-medium text-zinc-100 cursor-pointer disabled:opacity-50"
                        >
                          {isBusyInstall ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Download className="w-3.5 h-3.5 text-blue-300" />
                          )}
                          <span>
                            {agent.installed
                              ? agent.updateAvailable
                                ? t('agentPlugin.modal.updateOne')
                                : t('agentPlugin.modal.reinstallOne')
                              : t('agentPlugin.modal.installOne')}
                          </span>
                        </button>

                        {agent.installed && (
                          <button
                            type="button"
                            disabled={anyBusy || !bridgeOnline}
                            onClick={() => void handleUninstall(agent)}
                            title={t('agentPlugin.modal.uninstallOne')}
                            className="p-1.5 rounded-lg bg-zinc-800/80 hover:bg-red-500/20 border border-zinc-700 hover:border-red-500/40 text-zinc-400 hover:text-red-300 cursor-pointer disabled:opacity-50"
                          >
                            {isBusyRemove ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Trash2 className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Post-install Notes */}
          {lastNotes.length > 0 && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 space-y-1 text-xs text-emerald-200">
              {lastNotes.map((note, idx) => (
                <div key={idx} className="flex items-start gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-400" />
                  <span>{note}</span>
                </div>
              ))}
            </div>
          )}

          {/* Optional GitHub Marketplace Commands */}
          {report && (
            <details className="rounded-lg bg-zinc-900/50 border border-zinc-800 px-3.5 py-2.5 text-xs">
              <summary className="cursor-pointer font-medium text-zinc-300 select-none">
                {t('agentPlugin.modal.marketplaceSection')}
              </summary>
              <div className="mt-2.5 space-y-2">
                {report.agents
                  .filter((a) => Boolean(a.marketplaceCommand))
                  .map((a) => (
                    <div
                      key={a.id}
                      className="flex items-center justify-between gap-2 rounded bg-zinc-950/70 border border-zinc-800 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="text-[10px] font-semibold text-zinc-400 uppercase">
                          {a.displayName}
                        </div>
                        <code className="text-[11px] text-zinc-200 break-all">
                          {a.marketplaceCommand}
                        </code>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(a.id, a.marketplaceCommand!)
                        }
                        className="shrink-0 flex items-center gap-1 px-2 py-1 rounded bg-zinc-800 hover:bg-zinc-700 text-[11px] text-zinc-200 cursor-pointer"
                      >
                        {copiedId === a.id ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-400" />
                            <span>{t('agentPlugin.modal.copied')}</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>{t('agentPlugin.modal.copy')}</span>
                          </>
                        )}
                      </button>
                    </div>
                  ))}
              </div>
            </details>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-zinc-800 bg-[#18191f] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-zinc-200 cursor-pointer"
          >
            {t('agentPlugin.modal.close')}
          </button>

          <button
            type="button"
            data-testid="install-selected-agents-btn"
            disabled={
              selectedTargets.length === 0 ||
              busyKey !== null ||
              !report?.pluginSourceAvailable ||
              !bridgeOnline
            }
            onClick={() => void handleInstall(selectedTargets, 'install:batch')}
            className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white shadow cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {busyKey === 'install:batch' ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>{t('agentPlugin.modal.installing')}</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {t('agentPlugin.modal.installSelected', {
                    count: selectedTargets.length,
                  })}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
