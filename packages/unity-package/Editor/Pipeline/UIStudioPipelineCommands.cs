#if UISTUDIO_HAS_UNITY_PIPELINE
using Newtonsoft.Json;
using Unity.Pipeline.Commands;
using UnityUIStudio.Editor.Sync;

namespace UnityUIStudio.Editor.Pipeline
{
    /// <summary>
    /// Exposes `unity command uistudio_sync` when the project includes com.unity.pipeline,
    /// allowing Unity UI Studio Bridge Server to trigger instant incremental sync inside
    /// an already-open Unity Editor without restarting it.
    /// </summary>
    public static class UIStudioPipelineCommands
    {
        [CliCommand("uistudio_sync", "Queue non-blocking incremental Unity UI Studio asset & prefab sync", MainThreadRequired = true)]
        public static string Sync(
            [CliArg("request_file", "Path to incremental sync request JSON")] string requestFile = "",
            [CliArg("bridge_url", "Unity UI Studio Bridge base URL")] string bridgeUrl = "http://127.0.0.1:4173",
            [CliArg("job_id", "Active sync job ID")] string jobId = "")
        {
            var (accepted, alreadyRunning, message) = UIStudioAsyncSyncRunner.TryEnqueueJob(
                requestFile,
                bridgeUrl,
                jobId,
                refreshAssets: true);

            return JsonConvert.SerializeObject(new
            {
                ok = accepted,
                queued = accepted,
                alreadyRunning = alreadyRunning,
                jobId = jobId,
                message = message
            });
        }

        [CliCommand("uistudio_sync_status", "Inspect active Unity UI Studio async sync progress", MainThreadRequired = true)]
        public static string SyncStatus()
        {
            var status = UIStudioAsyncSyncRunner.GetStatus();
            return JsonConvert.SerializeObject(new
            {
                isRunning = status.IsRunning,
                jobId = status.JobId,
                progress = status.Progress,
                stageLabel = status.StageLabel,
                elapsedSeconds = status.ElapsedSeconds
            });
        }

        [CliCommand("uistudio_sync_cancel", "Cancel the active Unity UI Studio async sync job", MainThreadRequired = true)]
        public static string SyncCancel()
        {
            bool wasRunning = UIStudioAsyncSyncRunner.IsRunning;
            UIStudioAsyncSyncRunner.CancelCurrentJob(notifyBridge: false);
            return JsonConvert.SerializeObject(new
            {
                ok = true,
                cancelled = wasRunning
            });
        }
    }
}
#endif
