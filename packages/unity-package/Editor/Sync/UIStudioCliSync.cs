using System;
using System.Diagnostics;
using System.IO;
using Newtonsoft.Json;
using UnityEditor;
using UnityEngine;
using UnityUIStudio.Editor.Schema;
using Debug = UnityEngine.Debug;

namespace UnityUIStudio.Editor.Sync
{
    /// <summary>
    /// Headless Unity CLI (-executeMethod) and warm-Editor entry point for unified incremental sync.
    /// Invoked automatically by Unity UI Studio Bridge Server via:
    ///   unity run &lt;project&gt; -- -executeMethod UnityUIStudio.Editor.Sync.UIStudioCliSync.RunIncrementalSync
    ///     -uiStudioRequestFile &lt;path&gt; -uiStudioBridgeUrl &lt;url&gt; -uiStudioSyncJobId &lt;id&gt;
    /// </summary>
    public static class UIStudioCliSync
    {
        public struct SyncExecutionResult
        {
            public bool Ok;
            public string Message;
            public UnitySyncStatsDto Stats;
        }

        public static void RunIncrementalSync()
        {
            var args = Environment.GetCommandLineArgs();
            var requestFile = GetArgValue(args, "-uiStudioRequestFile");
            var bridgeUrl = GetArgValue(args, "-uiStudioBridgeUrl") ?? "http://127.0.0.1:4173";
            var jobId = GetArgValue(args, "-uiStudioSyncJobId") ?? "";

            Debug.Log($"[Unity UI Studio] Starting CLI incremental sync (jobId={jobId}, bridge={bridgeUrl})...");

            var result = ExecuteIncrementalSync(requestFile, bridgeUrl, jobId, refreshAssets: false);
            if (!result.Ok)
            {
                Debug.LogError($"[Unity UI Studio] CLI incremental sync failed: {result.Message}");
                if (Application.isBatchMode)
                {
                    EditorApplication.Exit(1);
                }
                return;
            }

            Debug.Log($"[Unity UI Studio] CLI incremental sync completed: {result.Message}");
            if (Application.isBatchMode)
            {
                EditorApplication.Exit(0);
            }
        }

        /// <summary>
        /// Shared execution kernel used by batchmode CLI, Unity Pipeline [CliCommand], and Live Editor Bridge.
        /// </summary>
        public static SyncExecutionResult ExecuteIncrementalSync(
            string requestFilePath,
            string bridgeUrl,
            string jobId,
            bool refreshAssets)
        {
            var resolvedBridgeUrl = string.IsNullOrWhiteSpace(bridgeUrl)
                ? "http://127.0.0.1:4173"
                : bridgeUrl.TrimEnd('/');

            var lastProgressSentAt = DateTime.MinValue;
            void ThrottledReport(float p, string label, bool force = false)
            {
                var now = DateTime.UtcNow;
                if (!force && (now - lastProgressSentAt).TotalMilliseconds < 220)
                {
                    return;
                }
                lastProgressSentAt = now;
                UIStudioPrefabExporter.ReportProgressToBridge(resolvedBridgeUrl, jobId, p, label);
            }

            try
            {
                IncrementalSyncRequestDto request = null;
                if (!string.IsNullOrWhiteSpace(requestFilePath) && File.Exists(requestFilePath))
                {
                    var raw = File.ReadAllText(requestFilePath);
                    request = JsonConvert.DeserializeObject<IncrementalSyncRequestDto>(raw);
                }

                if (request == null)
                {
                    request = new IncrementalSyncRequestDto
                    {
                        jobId = jobId,
                        bridgeUrl = resolvedBridgeUrl
                    };
                }
                else
                {
                    if (string.IsNullOrEmpty(request.jobId)) request.jobId = jobId;
                    if (string.IsNullOrEmpty(request.bridgeUrl)) request.bridgeUrl = resolvedBridgeUrl;
                }

                if (refreshAssets)
                {
                    ThrottledReport(0.05f, "Refreshing Unity AssetDatabase...", force: true);
                    AssetDatabase.Refresh(ImportAssetOptions.ForceSynchronousImport);
                }

                var sw = Stopwatch.StartNew();
                ThrottledReport(0.08f, "Scanning Unity assets & dependency hashes...", force: true);

                var built = UIStudioPrefabExporter.BuildIncrementalDelta(request, (p, msg) =>
                {
                    ThrottledReport(0.08f + p * 0.64f, msg);
                    return false;
                });

                var (ok, message) = UIStudioPrefabExporter.PushDeltaToBridgeSync(
                    resolvedBridgeUrl,
                    built.Delta,
                    built.RasterAssetPaths,
                    (p, msg) => ThrottledReport(p, msg, force: true));

                sw.Stop();
                if (!ok)
                {
                    UIStudioPrefabExporter.ReportProgressToBridge(resolvedBridgeUrl, jobId, 0f, "Upload failed", message);
                    return new SyncExecutionResult
                    {
                        Ok = false,
                        Message = message,
                        Stats = built.Delta?.stats
                    };
                }

                return new SyncExecutionResult
                {
                    Ok = true,
                    Message = $"{message} ({sw.Elapsed.TotalSeconds:F1}s)",
                    Stats = built.Delta?.stats
                };
            }
            catch (Exception ex)
            {
                var err = ex.Message;
                UIStudioPrefabExporter.ReportProgressToBridge(resolvedBridgeUrl, jobId, 0f, "Unity sync failed", err);
                return new SyncExecutionResult
                {
                    Ok = false,
                    Message = err
                };
            }
        }

        private static string GetArgValue(string[] args, string flagName)
        {
            if (args == null) return null;
            for (int i = 0; i < args.Length; i++)
            {
                if (string.Equals(args[i], flagName, StringComparison.OrdinalIgnoreCase) && i + 1 < args.Length)
                {
                    return args[i + 1];
                }
                var prefix = flagName + "=";
                if (args[i].StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                {
                    return args[i].Substring(prefix.Length);
                }
            }
            return null;
        }
    }
}
