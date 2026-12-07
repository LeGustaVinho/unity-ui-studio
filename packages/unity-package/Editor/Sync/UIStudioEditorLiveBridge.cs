using System;
using System.IO;
using System.Text;
using Newtonsoft.Json;
using UnityEditor;
using UnityEngine;
using UnityEngine.Networking;

namespace UnityUIStudio.Editor.Sync
{
    /// <summary>
    /// Lightweight Editor live channel (active ONLY in interactive Unity Editor sessions,
    /// disabled in batchmode). Allows Unity UI Studio to trigger incremental sync directly
    /// inside an already-open Unity Editor even when com.unity.pipeline is not installed.
    /// </summary>
    [InitializeOnLoad]
    public static class UIStudioEditorLiveBridge
    {
        private const string DefaultBridgeUrl = "http://127.0.0.1:4173";
        private const double ActivePollIntervalSec = 2.0;
        private const double IdlePollIntervalSec = 6.0;

        private static double _nextPollAt;
        private static UnityWebRequest _inFlightReq;
        private static UnityWebRequestAsyncOperation _inFlightOp;
        private static bool _isExecutingJob;
        private static bool _bridgeWasReachable;

        [Serializable]
        private class EditorPollResponse
        {
            public bool ok;
            public PendingJobDto pendingJob;
        }

        [Serializable]
        private class PendingJobDto
        {
            public string jobId;
            public string requestFile;
            public string bridgeUrl;
        }

        static UIStudioEditorLiveBridge()
        {
            if (Application.isBatchMode) return;
            _nextPollAt = EditorApplication.timeSinceStartup + 1.0;
            EditorApplication.update -= Tick;
            EditorApplication.update += Tick;
        }

        private static void Tick()
        {
            if (Application.isBatchMode || _isExecutingJob) return;
            if (EditorApplication.isCompiling || EditorApplication.isUpdating) return;

            if (_inFlightOp != null)
            {
                if (!_inFlightOp.isDone) return;

                PendingJobDto jobToRun = null;
                try
                {
                    if (_inFlightReq.result == UnityWebRequest.Result.Success)
                    {
                        _bridgeWasReachable = true;
                        var text = _inFlightReq.downloadHandler?.text;
                        if (!string.IsNullOrWhiteSpace(text))
                        {
                            var parsed = JsonConvert.DeserializeObject<EditorPollResponse>(text);
                            if (parsed != null && parsed.pendingJob != null && !string.IsNullOrEmpty(parsed.pendingJob.jobId))
                            {
                                jobToRun = parsed.pendingJob;
                            }
                        }
                    }
                    else
                    {
                        _bridgeWasReachable = false;
                    }
                }
                catch
                {
                    _bridgeWasReachable = false;
                }
                finally
                {
                    _inFlightReq?.Dispose();
                    _inFlightReq = null;
                    _inFlightOp = null;
                    _nextPollAt = EditorApplication.timeSinceStartup +
                        (_bridgeWasReachable ? ActivePollIntervalSec : IdlePollIntervalSec);
                }

                if (jobToRun != null)
                {
                    ExecutePendingJob(jobToRun);
                }
                return;
            }

            if (EditorApplication.timeSinceStartup < _nextPollAt) return;

            try
            {
                var projectPath = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
                var payload = JsonConvert.SerializeObject(new
                {
                    projectPath = projectPath,
                    pid = System.Diagnostics.Process.GetCurrentProcess().Id,
                    editorVersion = Application.unityVersion,
                    packageVersion = UIStudioPrefabExporter.ExporterVersion
                });
                var body = Encoding.UTF8.GetBytes(payload);
                var req = new UnityWebRequest($"{DefaultBridgeUrl}/api/unity/editor/poll", "POST");
                req.timeout = 2;
                req.uploadHandler = new UploadHandlerRaw(body);
                req.downloadHandler = new DownloadHandlerBuffer();
                req.SetRequestHeader("Content-Type", "application/json");
                _inFlightReq = req;
                _inFlightOp = req.SendWebRequest();
            }
            catch
            {
                _nextPollAt = EditorApplication.timeSinceStartup + IdlePollIntervalSec;
            }
        }

        private static void ExecutePendingJob(PendingJobDto job)
        {
            _isExecutingJob = true;
            try
            {
                var bridgeUrl = string.IsNullOrWhiteSpace(job.bridgeUrl) ? DefaultBridgeUrl : job.bridgeUrl;
                var result = UIStudioCliSync.ExecuteIncrementalSync(
                    job.requestFile,
                    bridgeUrl,
                    job.jobId,
                    refreshAssets: true);
                if (!result.Ok)
                {
                    Debug.LogWarning($"[Unity UI Studio] Live sync job {job.jobId} failed: {result.Message}");
                }
                else
                {
                    Debug.Log($"[Unity UI Studio] Live sync job {job.jobId} completed: {result.Message}");
                }
            }
            finally
            {
                _isExecutingJob = false;
                _nextPollAt = EditorApplication.timeSinceStartup + 0.5;
            }
        }
    }
}
