using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Networking;
using UnityUIStudio.Editor.Schema;
using Debug = UnityEngine.Debug;

namespace UnityUIStudio.Editor.Sync
{
    /// <summary>
    /// Non-blocking, frame-sliced incremental sync runner for interactive Unity Editor sessions.
    /// Processes assets in ~14 ms slices per EditorApplication.update tick and uploads raster PNGs
    /// and chunked deltas via asynchronous UnityWebRequests (zero Thread.Sleep, zero Editor freeze).
    /// Also persists its pending job descriptor in SessionState so an explicit AssetDatabase.Refresh()
    /// that triggers script recompilation / domain reload automatically resumes once Unity finishes reloading.
    /// </summary>
    [InitializeOnLoad]
    public static class UIStudioAsyncSyncRunner
    {
        private const string SessionStateKey = "UnityUIStudio.PendingAsyncSyncJob.v1";
        private const string LastResultSessionKey = "UnityUIStudio.LastAsyncSyncResult.v1";
        private const double FrameBudgetMs = 14.0;
        private const double ProgressThrottleMs = 300.0;
        private const string DefaultBridgeUrl = "http://127.0.0.1:4173";

        private enum RunnerPhase
        {
            Idle,
            WaitBeforeRefresh,
            LoadRequest,
            FetchingRemoteState,
            Scanning,
            UploadRasters,
            UploadDeltaBegin,
            UploadDeltaChunks,
            UploadDeltaCommit,
            UploadDeltaMonolithicFallback
        }

        [Serializable]
        private class PersistedJobDescriptor
        {
            public string jobId;
            public string requestFile;
            public string bridgeUrl;
            public bool refreshAssets;
            public bool refreshed;
            public string[] overrideScanFolders;
            public bool forceFull;
            public bool fetchStateFromBridge;
        }

        [Serializable]
        public class CompletedJobResult
        {
            public bool ok;
            public bool cancelled;
            public string message;
            public double elapsedSeconds;
        }

        public struct RunnerStatus
        {
            public bool IsRunning;
            public string JobId;
            public float Progress;
            public string StageLabel;
            public double ElapsedSeconds;
        }

        private static PersistedJobDescriptor _currentJob;
        private static RunnerPhase _phase = RunnerPhase.Idle;
        private static Stopwatch _totalTimer;
        private static double _lastProgressReportAt;

        private static UIStudioPrefabExporter.IncrementalDeltaSession _scanSession;
        private static UIStudioPrefabExporter.IncrementalBuildResult _built;
        private static List<string> _rasterList;
        private static int _rasterIndex;
        private static int _rasterUploaded;

        private static string _deltaSessionId;
        private static List<object> _deltaChunks;
        private static int _chunkIndex;
        private static long _totalRawBytes;
        private static long _totalSentBytes;
        private static bool _usedGzip;

        private static UnityWebRequest _inFlightReq;
        private static UnityWebRequestAsyncOperation _inFlightOp;

        private static float _progress;
        private static string _stageLabel = "Ready.";

        // Optional local UI callbacks (e.g. UIStudioEditorWindow)
        private static Action<float, string> _onLocalProgress;
        private static Action<bool, bool, string, List<string>> _onLocalDone;

        public static bool IsRunning => _phase != RunnerPhase.Idle && _currentJob != null;
        public static string ActiveJobId => _currentJob?.jobId;

        static UIStudioAsyncSyncRunner()
        {
            if (Application.isBatchMode) return;
            EditorApplication.update -= Tick;
            EditorApplication.update += Tick;

            // Resume any job that was interrupted by a domain reload after AssetDatabase.Refresh()
            try
            {
                var savedJson = SessionState.GetString(SessionStateKey, "");
                if (!string.IsNullOrWhiteSpace(savedJson))
                {
                    var restored = JsonConvert.DeserializeObject<PersistedJobDescriptor>(savedJson);
                    if (restored != null && !string.IsNullOrEmpty(restored.bridgeUrl))
                    {
                        _currentJob = restored;
                        _totalTimer = Stopwatch.StartNew();
                        _phase = RunnerPhase.WaitBeforeRefresh;
                        _progress = 0.05f;
                        _stageLabel = "Resuming sync after Unity domain reload...";
                    }
                    else
                    {
                        SessionState.EraseString(SessionStateKey);
                    }
                }
            }
            catch
            {
                SessionState.EraseString(SessionStateKey);
            }
        }

        public static RunnerStatus GetStatus()
        {
            return new RunnerStatus
            {
                IsRunning = IsRunning,
                JobId = _currentJob?.jobId ?? "",
                Progress = _progress,
                StageLabel = _stageLabel,
                ElapsedSeconds = _totalTimer != null ? _totalTimer.Elapsed.TotalSeconds : 0.0
            };
        }

        public static bool TryConsumeLastResult(out CompletedJobResult result)
        {
            result = null;
            try
            {
                var raw = SessionState.GetString(LastResultSessionKey, "");
                if (string.IsNullOrWhiteSpace(raw)) return false;
                SessionState.EraseString(LastResultSessionKey);
                result = JsonConvert.DeserializeObject<CompletedJobResult>(raw);
                return result != null;
            }
            catch
            {
                SessionState.EraseString(LastResultSessionKey);
                return false;
            }
        }

        private static void RecordLastResult(bool ok, bool cancelled, string message, double elapsedSeconds)
        {
            try
            {
                SessionState.SetString(LastResultSessionKey, JsonConvert.SerializeObject(new CompletedJobResult
                {
                    ok = ok,
                    cancelled = cancelled,
                    message = message ?? "",
                    elapsedSeconds = elapsedSeconds
                }));
            }
            catch { /* ignore */ }
        }

        /// <summary>
        /// Enqueues a non-blocking incremental sync job (used by Pipeline `uistudio_sync` and Live Bridge).
        /// Returns immediately so Pipeline RPC calls never time out and Unity never freezes.
        /// If a stale job with a different jobId is still running, replaces it cleanly.
        /// </summary>
        public static (bool accepted, bool alreadyRunning, string message) TryEnqueueJob(
            string requestFile,
            string bridgeUrl,
            string jobId,
            bool refreshAssets = true)
        {
            var resolvedBridge = string.IsNullOrWhiteSpace(bridgeUrl)
                ? DefaultBridgeUrl
                : bridgeUrl.TrimEnd('/');

            if (IsRunning)
            {
                if (!string.IsNullOrEmpty(jobId) &&
                    string.Equals(_currentJob.jobId, jobId, StringComparison.Ordinal))
                {
                    return (true, true, $"Sync job '{jobId}' is already running.");
                }
                if (!string.IsNullOrEmpty(jobId))
                {
                    Debug.Log($"[Unity UI Studio] Replacing previous sync job '{_currentJob.jobId}' with new job '{jobId}'.");
                    CleanupState(clearSessionState: true);
                }
                else
                {
                    return (false, true, $"Another Unity UI Studio sync job ('{_currentJob.jobId}') is currently in progress.");
                }
            }

            StartInternal(new PersistedJobDescriptor
            {
                jobId = jobId ?? "",
                requestFile = requestFile ?? "",
                bridgeUrl = resolvedBridge,
                refreshAssets = refreshAssets,
                refreshed = false,
                fetchStateFromBridge = false
            }, null, null);

            return (true, false, $"Queued non-blocking incremental sync (jobId={jobId}).");
        }

        /// <summary>
        /// Starts a non-blocking incremental sync triggered from the Unity Editor Window.
        /// </summary>
        public static bool StartFromEditorWindow(
            string bridgeUrl,
            string[] scanFolders,
            bool forceFull,
            bool refreshAssets,
            Action<float, string> onProgress,
            Action<bool, bool, string, List<string>> onDone)
        {
            if (IsRunning) return false;
            var resolvedBridge = string.IsNullOrWhiteSpace(bridgeUrl)
                ? DefaultBridgeUrl
                : bridgeUrl.TrimEnd('/');

            StartInternal(new PersistedJobDescriptor
            {
                jobId = "",
                requestFile = "",
                bridgeUrl = resolvedBridge,
                refreshAssets = refreshAssets,
                refreshed = false,
                overrideScanFolders = scanFolders ?? new[] { "Assets" },
                forceFull = forceFull,
                fetchStateFromBridge = !forceFull
            }, onProgress, onDone);

            return true;
        }

        public static void CancelCurrentJob(bool notifyBridge = true)
        {
            if (!IsRunning) return;
            var doneCb = _onLocalDone;
            var jobId = _currentJob?.jobId;
            var bridgeUrl = _currentJob?.bridgeUrl;
            var elapsed = _totalTimer != null ? _totalTimer.Elapsed.TotalSeconds : 0.0;

            CleanupState(clearSessionState: true);
            RecordLastResult(false, true, "Sync cancelled by user.", elapsed);
            if (notifyBridge && !string.IsNullOrEmpty(jobId) && !string.IsNullOrEmpty(bridgeUrl))
            {
                UIStudioPrefabExporter.ReportProgressToBridgeAsync(
                    bridgeUrl, jobId, 0f, "Sync cancelled", "Sync cancelled in Unity Editor.");
            }
            doneCb?.Invoke(false, true, "Sync cancelled by user.", null);
        }

        private static void StartInternal(
            PersistedJobDescriptor job,
            Action<float, string> onProgress,
            Action<bool, bool, string, List<string>> onDone)
        {
            CleanupState(clearSessionState: false);
            _currentJob = job;
            _onLocalProgress = onProgress;
            _onLocalDone = onDone;
            _totalTimer = Stopwatch.StartNew();
            _progress = 0.02f;
            _stageLabel = "Starting incremental sync...";
            _lastProgressReportAt = 0;
            _phase = RunnerPhase.WaitBeforeRefresh;

            PersistJobToSessionState();
            ReportProgress(0.02f, _stageLabel, force: true);
        }

        private static void PersistJobToSessionState()
        {
            try
            {
                if (_currentJob != null)
                {
                    SessionState.SetString(SessionStateKey, JsonConvert.SerializeObject(_currentJob));
                }
                else
                {
                    SessionState.EraseString(SessionStateKey);
                }
            }
            catch
            {
                // ignore SessionState errors
            }
        }

        private static void ReportProgress(float p, string label, bool force = false)
        {
            _progress = Mathf.Clamp01(p);
            _stageLabel = label ?? "";
            _onLocalProgress?.Invoke(_progress, _stageLabel);

            if (_currentJob == null || string.IsNullOrEmpty(_currentJob.jobId)) return;
            var now = EditorApplication.timeSinceStartup * 1000.0;
            if (!force && (now - _lastProgressReportAt) < ProgressThrottleMs) return;
            _lastProgressReportAt = now;

            var activeJobId = _currentJob.jobId;
            UIStudioPrefabExporter.ReportProgressToBridgeAsync(
                _currentJob.bridgeUrl,
                activeJobId,
                _progress,
                _stageLabel,
                errorMessage: null,
                onCancelled: () =>
                {
                    if (IsRunning && string.Equals(_currentJob?.jobId, activeJobId, StringComparison.Ordinal))
                    {
                        Debug.Log($"[Unity UI Studio] Sync job '{activeJobId}' was cancelled in Unity UI Studio — stopping runner.");
                        CancelCurrentJob(notifyBridge: false);
                    }
                });
        }

        private static void Tick()
        {
            if (Application.isBatchMode || _phase == RunnerPhase.Idle || _currentJob == null) return;
            if (EditorApplication.isCompiling || EditorApplication.isUpdating) return;

            try
            {
                switch (_phase)
                {
                    case RunnerPhase.WaitBeforeRefresh:
                        StepRefreshOrLoad();
                        break;
                    case RunnerPhase.LoadRequest:
                        StepLoadRequest();
                        break;
                    case RunnerPhase.FetchingRemoteState:
                        StepFetchingRemoteState();
                        break;
                    case RunnerPhase.Scanning:
                        StepScanning();
                        break;
                    case RunnerPhase.UploadRasters:
                        StepUploadRasters();
                        break;
                    case RunnerPhase.UploadDeltaBegin:
                        StepUploadDeltaBegin();
                        break;
                    case RunnerPhase.UploadDeltaChunks:
                        StepUploadDeltaChunks();
                        break;
                    case RunnerPhase.UploadDeltaCommit:
                        StepUploadDeltaCommit();
                        break;
                    case RunnerPhase.UploadDeltaMonolithicFallback:
                        StepUploadDeltaMonolithicFallback();
                        break;
                }
            }
            catch (OperationCanceledException)
            {
                CancelCurrentJob();
            }
            catch (Exception ex)
            {
                Debug.LogException(ex);
                FailCurrentJob(ex.Message);
            }
        }

        private static void StepRefreshOrLoad()
        {
            if (_currentJob.refreshAssets && !_currentJob.refreshed)
            {
                _currentJob.refreshed = true;
                PersistJobToSessionState();
                ReportProgress(0.04f, "Refreshing Unity AssetDatabase...", force: true);
                AssetDatabase.Refresh(ImportAssetOptions.Default);
                // Yield one frame so any triggered import/compilation begins before we scan
                _phase = RunnerPhase.LoadRequest;
                return;
            }
            _phase = RunnerPhase.LoadRequest;
        }

        private static void StepLoadRequest()
        {
            if (_currentJob.fetchStateFromBridge)
            {
                var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."))
                    .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                var url = $"{_currentJob.bridgeUrl}/api/unity/sync/state?projectPath={Uri.EscapeDataString(projectRoot)}";
                ReportProgress(0.06f, "Fetching incremental sync state from Bridge...", force: true);
                var req = UnityWebRequest.Get(url);
                req.timeout = 15;
                _inFlightReq = req;
                _inFlightOp = req.SendWebRequest();
                _phase = RunnerPhase.FetchingRemoteState;
                return;
            }

            IncrementalSyncRequestDto request = null;
            if (!string.IsNullOrWhiteSpace(_currentJob.requestFile) && File.Exists(_currentJob.requestFile))
            {
                var raw = File.ReadAllText(_currentJob.requestFile);
                request = JsonConvert.DeserializeObject<IncrementalSyncRequestDto>(raw);
            }

            if (request == null)
            {
                request = new IncrementalSyncRequestDto
                {
                    jobId = _currentJob.jobId,
                    bridgeUrl = _currentJob.bridgeUrl,
                    scanFolders = (_currentJob.overrideScanFolders ?? new[] { "Assets" }).ToList(),
                    forceFull = _currentJob.forceFull
                };
            }
            else
            {
                if (string.IsNullOrEmpty(request.jobId)) request.jobId = _currentJob.jobId;
                if (string.IsNullOrEmpty(request.bridgeUrl)) request.bridgeUrl = _currentJob.bridgeUrl;
            }

            BeginScanning(request);
        }

        private static void StepFetchingRemoteState()
        {
            if (_inFlightOp != null && !_inFlightOp.isDone) return;

            IncrementalSyncRequestDto request = null;
            try
            {
                if (_inFlightReq != null &&
                    _inFlightReq.result == UnityWebRequest.Result.Success &&
                    !string.IsNullOrWhiteSpace(_inFlightReq.downloadHandler?.text))
                {
                    request = JsonConvert.DeserializeObject<IncrementalSyncRequestDto>(_inFlightReq.downloadHandler.text);
                }
            }
            catch
            {
                // Fallback to fresh full sync request
            }
            finally
            {
                DisposeInFlight();
            }

            if (request == null)
            {
                request = new IncrementalSyncRequestDto();
            }
            request.jobId = _currentJob.jobId;
            request.bridgeUrl = _currentJob.bridgeUrl;
            request.scanFolders = (_currentJob.overrideScanFolders ?? new[] { "Assets" }).ToList();
            request.forceFull = _currentJob.forceFull;

            BeginScanning(request);
        }

        private static void BeginScanning(IncrementalSyncRequestDto request)
        {
            _scanSession = new UIStudioPrefabExporter.IncrementalDeltaSession(request);
            _phase = RunnerPhase.Scanning;
            ReportProgress(0.08f, "Scanning Unity assets & dependency hashes...", force: true);
        }

        private static void StepScanning()
        {
            if (_scanSession == null)
            {
                FailCurrentJob("Incremental scan session was lost.");
                return;
            }

            bool done = _scanSession.Step(FrameBudgetMs, (p, msg) =>
            {
                ReportProgress(0.08f + p * 0.64f, msg);
                return false;
            });

            if (!done) return;

            _built = _scanSession.Result;
            _scanSession = null;

            _rasterList = _built?.RasterAssetPaths != null
                ? _built.RasterAssetPaths.Where(p => !string.IsNullOrEmpty(p)).Distinct(StringComparer.OrdinalIgnoreCase).ToList()
                : new List<string>();
            _rasterIndex = 0;
            _rasterUploaded = 0;
            _totalRawBytes = 0;
            _totalSentBytes = 0;
            _usedGzip = false;

            if (_rasterList.Count > 0)
            {
                ReportProgress(0.73f, $"Rasterizing {_rasterList.Count} non-browser texture(s)...", force: true);
                _phase = RunnerPhase.UploadRasters;
            }
            else
            {
                StartDeltaBeginUpload();
            }
        }

        private static void StepUploadRasters()
        {
            if (_inFlightOp != null)
            {
                if (!_inFlightOp.isDone) return;
                if (_inFlightReq != null && _inFlightReq.result == UnityWebRequest.Result.Success)
                {
                    _rasterUploaded++;
                }
                else if (_inFlightReq != null)
                {
                    Debug.LogWarning($"[Unity UI Studio] Failed to upload raster cache: {_inFlightReq.error}");
                }
                DisposeInFlight();
            }

            while (_rasterIndex < _rasterList.Count)
            {
                int idx = _rasterIndex++;
                var assetPath = _rasterList[idx];
                var guid = AssetDatabase.AssetPathToGUID(assetPath);
                if (string.IsNullOrEmpty(guid)) continue;

                var p = 0.73f + 0.09f * ((float)(idx + 1) / Math.Max(1, _rasterList.Count));
                ReportProgress(p, $"Rasterizing texture ({idx + 1}/{_rasterList.Count}): {Path.GetFileName(assetPath)}");

                try
                {
                    var tex = UIStudioPrefabExporter.LoadSourceTextureForAssetPath(assetPath);
                    var pngBytes = UIStudioPrefabExporter.EncodeTextureToPngBytes(tex);
                    if (pngBytes == null || pngBytes.Length < 24) continue;

                    var putUrl = $"{_currentJob.bridgeUrl}/api/unity/asset-cache/{guid}";
                    var req = new UnityWebRequest(putUrl, "PUT");
                    req.timeout = 60;
                    req.uploadHandler = new UploadHandlerRaw(pngBytes);
                    req.downloadHandler = new DownloadHandlerBuffer();
                    req.SetRequestHeader("Content-Type", "image/png");
                    _inFlightReq = req;
                    _inFlightOp = req.SendWebRequest();
                    return; // Wait for completion on subsequent frames
                }
                catch (Exception ex)
                {
                    Debug.LogWarning($"[Unity UI Studio] Could not rasterize {assetPath}: {ex.Message}");
                }
            }

            StartDeltaBeginUpload();
        }

        private static void StartDeltaBeginUpload()
        {
            if (_built?.Delta?.stats != null)
            {
                _built.Delta.stats.rasterized = _rasterUploaded;
            }

            ReportProgress(0.83f, "Starting chunked delta upload to Studio...", force: true);
            var delta = _built.Delta;
            var beginPayload = new
            {
                jobId = delta.jobId,
                projectPath = delta.projectPath,
                syncedAt = delta.syncedAt,
                exporterVersion = delta.exporterVersion,
                scanFolders = delta.scanFolders,
                fullReplace = delta.fullReplace,
                upsertedTmpStyles = delta.upsertedTmpStyles,
                removedGuids = delta.removedGuids,
                stats = delta.stats,
                warnings = delta.warnings
            };

            _inFlightReq = UIStudioPrefabExporter.CreateJsonPostRequest(
                $"{_currentJob.bridgeUrl}/api/unity/sync/delta/begin",
                beginPayload,
                60,
                out var rawLen,
                out var sentLen,
                out var gz);
            _totalRawBytes += rawLen;
            _totalSentBytes += sentLen;
            _usedGzip |= gz;
            _inFlightOp = _inFlightReq.SendWebRequest();
            _phase = RunnerPhase.UploadDeltaBegin;
        }

        private static void StepUploadDeltaBegin()
        {
            if (_inFlightOp != null && !_inFlightOp.isDone) return;

            var req = _inFlightReq;
            _inFlightReq = null;
            _inFlightOp = null;

            try
            {
                if (req == null)
                {
                    FailCurrentJob("Delta begin request missing.");
                    return;
                }

                if (req.responseCode == 404)
                {
                    // Legacy Bridge Server fallback
                    StartMonolithicFallback();
                    return;
                }

                if (req.result != UnityWebRequest.Result.Success)
                {
                    FailCurrentJob(UIStudioPrefabExporter.FormatBridgeUploadError(_currentJob.bridgeUrl, req));
                    return;
                }

                var parsed = JObject.Parse(req.downloadHandler?.text ?? "{}");
                _deltaSessionId = parsed.Value<string>("sessionId");
                if (string.IsNullOrEmpty(_deltaSessionId))
                {
                    FailCurrentJob("Bridge Server did not return a delta upload sessionId.");
                    return;
                }
            }
            finally
            {
                req?.Dispose();
            }

            _deltaChunks = UIStudioPrefabExporter.BuildDeltaChunkObjects(_deltaSessionId, _built.Delta);
            _chunkIndex = 0;
            _phase = RunnerPhase.UploadDeltaChunks;
            SendNextChunkOrCommit();
        }

        private static void StepUploadDeltaChunks()
        {
            if (_inFlightOp != null && !_inFlightOp.isDone) return;

            if (_inFlightReq != null)
            {
                var req = _inFlightReq;
                _inFlightReq = null;
                _inFlightOp = null;
                try
                {
                    if (req.result != UnityWebRequest.Result.Success)
                    {
                        FailCurrentJob(UIStudioPrefabExporter.FormatBridgeUploadError(_currentJob.bridgeUrl, req));
                        return;
                    }
                }
                finally
                {
                    req.Dispose();
                }
            }

            SendNextChunkOrCommit();
        }

        private static void SendNextChunkOrCommit()
        {
            if (_deltaChunks != null && _chunkIndex < _deltaChunks.Count)
            {
                int idx = _chunkIndex++;
                var p = 0.84f + 0.13f * ((float)(idx + 1) / Math.Max(1, _deltaChunks.Count));
                ReportProgress(p, $"Uploading delta chunk {idx + 1}/{_deltaChunks.Count}...", force: true);

                _inFlightReq = UIStudioPrefabExporter.CreateJsonPostRequest(
                    $"{_currentJob.bridgeUrl}/api/unity/sync/delta/chunk",
                    _deltaChunks[idx],
                    120,
                    out var rawLen,
                    out var sentLen,
                    out var gz);
                _totalRawBytes += rawLen;
                _totalSentBytes += sentLen;
                _usedGzip |= gz;
                _inFlightOp = _inFlightReq.SendWebRequest();
                return;
            }

            ReportProgress(0.98f, "Finalizing synced catalog in Studio...", force: true);
            _inFlightReq = UIStudioPrefabExporter.CreateJsonPostRequest(
                $"{_currentJob.bridgeUrl}/api/unity/sync/delta/commit",
                new { sessionId = _deltaSessionId, stats = _built.Delta.stats },
                180,
                out var fRaw,
                out var fSent,
                out var fGz);
            _totalRawBytes += fRaw;
            _totalSentBytes += fSent;
            _usedGzip |= fGz;
            _inFlightOp = _inFlightReq.SendWebRequest();
            _phase = RunnerPhase.UploadDeltaCommit;
        }

        private static void StepUploadDeltaCommit()
        {
            if (_inFlightOp != null && !_inFlightOp.isDone) return;

            var req = _inFlightReq;
            _inFlightReq = null;
            _inFlightOp = null;

            try
            {
                if (req == null || req.result != UnityWebRequest.Result.Success)
                {
                    var err = req != null
                        ? UIStudioPrefabExporter.FormatBridgeUploadError(_currentJob.bridgeUrl, req)
                        : "Delta commit request failed.";
                    FailCurrentJob(err);
                    return;
                }
            }
            finally
            {
                req?.Dispose();
            }

            FinishSuccessfully();
        }

        private static void StartMonolithicFallback()
        {
            ReportProgress(0.88f, "Compressing & uploading incremental delta to Studio...", force: true);
            _inFlightReq = UIStudioPrefabExporter.CreateJsonPostRequest(
                $"{_currentJob.bridgeUrl}/api/unity/sync/delta",
                _built.Delta,
                180,
                out var rawLen,
                out var sentLen,
                out var gz);
            _totalRawBytes = rawLen;
            _totalSentBytes = sentLen;
            _usedGzip = gz;
            _inFlightOp = _inFlightReq.SendWebRequest();
            _phase = RunnerPhase.UploadDeltaMonolithicFallback;
        }

        private static void StepUploadDeltaMonolithicFallback()
        {
            if (_inFlightOp != null && !_inFlightOp.isDone) return;

            var req = _inFlightReq;
            _inFlightReq = null;
            _inFlightOp = null;

            try
            {
                if (req == null || req.result != UnityWebRequest.Result.Success)
                {
                    var err = req != null
                        ? UIStudioPrefabExporter.FormatBridgeUploadError(_currentJob.bridgeUrl, req)
                        : "Delta upload failed.";
                    FailCurrentJob(err);
                    return;
                }
            }
            finally
            {
                req?.Dispose();
            }

            FinishSuccessfully();
        }

        private static void FinishSuccessfully()
        {
            var elapsed = _totalTimer != null ? _totalTimer.Elapsed.TotalSeconds : 0.0;
            var stats = _built?.Delta?.stats ?? new UnitySyncStatsDto();
            var warnings = _built?.Delta?.warnings;
            var rawMb = _totalRawBytes / (1024f * 1024f);
            var sentMb = _totalSentBytes / (1024f * 1024f);
            var rasterNote = _rasterUploaded > 0 ? $", {_rasterUploaded} raster texture(s)" : "";
            var chunkNote = _deltaChunks != null ? $", {_deltaChunks.Count} chunk(s)" : "";
            var msg = $"Synced +{stats.added} added, ~{stats.modified} modified, -{stats.removed} removed, {stats.unchanged} unchanged{rasterNote} ({rawMb:F2} MB -> {sentMb:F2} MB{(_usedGzip ? " gzip" : "")}{chunkNote}) in {elapsed:F1}s.";

            Debug.Log($"[Unity UI Studio] Non-blocking sync completed: {msg}");

            var doneCb = _onLocalDone;
            var progCb = _onLocalProgress;
            CleanupState(clearSessionState: true);
            RecordLastResult(true, false, msg, elapsed);

            progCb?.Invoke(1f, $"Completed in {elapsed:F1}s");
            doneCb?.Invoke(true, false, msg, warnings);
        }

        private static void FailCurrentJob(string errorMessage)
        {
            var jobId = _currentJob?.jobId;
            var bridgeUrl = _currentJob?.bridgeUrl;
            var doneCb = _onLocalDone;
            var elapsed = _totalTimer != null ? _totalTimer.Elapsed.TotalSeconds : 0.0;

            Debug.LogWarning($"[Unity UI Studio] Live sync job {jobId} failed: {errorMessage}");

            CleanupState(clearSessionState: true);
            RecordLastResult(false, false, errorMessage, elapsed);

            if (!string.IsNullOrEmpty(jobId) && !string.IsNullOrEmpty(bridgeUrl))
            {
                UIStudioPrefabExporter.ReportProgressToBridgeAsync(
                    bridgeUrl, jobId, 0f, "Unity sync failed", errorMessage);
            }
            doneCb?.Invoke(false, false, errorMessage, null);
        }

        private static void DisposeInFlight()
        {
            try { _inFlightReq?.Dispose(); } catch { /* ignore */ }
            _inFlightReq = null;
            _inFlightOp = null;
        }

        private static void CleanupState(bool clearSessionState)
        {
            DisposeInFlight();
            _phase = RunnerPhase.Idle;
            _currentJob = null;
            _scanSession = null;
            _built = null;
            _rasterList = null;
            _deltaChunks = null;
            _deltaSessionId = null;
            _totalTimer?.Stop();
            _totalTimer = null;
            _onLocalProgress = null;
            _onLocalDone = null;
            if (clearSessionState)
            {
                try { SessionState.EraseString(SessionStateKey); } catch { /* ignore */ }
            }
        }
    }
}
