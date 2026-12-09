using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityUIStudio.Editor.Import;
using UnityUIStudio.Editor.Sync;

namespace UnityUIStudio.Editor.UI
{
    public class UIStudioEditorWindow : EditorWindow
    {
        private enum OperationState
        {
            Idle,
            Running,
            Success,
            Warning,
            Error
        }

        private int _selectedTab;
        private string _bridgeUrl = "http://localhost:4173";
        private string _webStudioUrl = "http://localhost:5173";
        private string _syncFoldersText = "Assets";
        private bool _forceFullSync = false;
        private string _importFilePath = "";
        private string _outputFolder = "Assets/UIStudioGenerated";
        private bool _generatePreviewScene = true;

        // Live progress & structured feedback state
        private OperationState _opState = OperationState.Idle;
        private float _progress;
        private string _progressLabel = "";
        private string _statusHeadline = "Ready.";
        private string _statusDetails = "";
        private string _errorTechnicalDetails = "";
        private bool _showTechnicalDetails;
        private bool _showWarnings = true;
        private readonly List<string> _warnings = new List<string>();
        private Vector2 _scroll;

        // Active async upload tracking
        private UIStudioPrefabExporter.PushOperationHandle _activePush;
        private Stopwatch _activeTimer;

        // Last import quick-action targets
        private string _lastManifestAssetPath;
        private string _lastPreviewScenePath;

        // Cached pre-flight import impact preview
        private string _inspectedFilePath = "";
        private string _inspectedOutputFolder = "";
        private UIStudioImportImpactReport _cachedImpact;
        private string _impactInspectError = "";

        [MenuItem("Tools/Unity UI Studio")]
        public static void ShowWindow()
        {
            var win = GetWindow<UIStudioEditorWindow>("Unity UI Studio");
            win.minSize = new Vector2(500, 480);
        }

        private void OnDisable()
        {
            EditorUtility.ClearProgressBar();
            if (_activePush != null && !_activePush.IsDone)
            {
                _activePush.Cancel();
            }
        }

        private void OnInspectorUpdate()
        {
            if (UIStudioAsyncSyncRunner.IsRunning)
            {
                var status = UIStudioAsyncSyncRunner.GetStatus();
                _opState = OperationState.Running;
                _progress = status.Progress;
                _progressLabel = $"{status.StageLabel} ({status.ElapsedSeconds:F1}s)";
                Repaint();
                return;
            }
            if (_opState == OperationState.Running && UIStudioAsyncSyncRunner.TryConsumeLastResult(out var lastRes))
            {
                _activeTimer?.Stop();
                if (lastRes.cancelled)
                {
                    _progress = 0f;
                    _progressLabel = "Sync cancelled";
                    SetWarning("Sync cancelled by user.", "No changes were committed to the Bridge Server.");
                }
                else if (lastRes.ok)
                {
                    _progress = 1f;
                    _progressLabel = $"Completed in {lastRes.elapsedSeconds:F1}s";
                    SetSuccess($"Sync completed in {lastRes.elapsedSeconds:F1}s!", lastRes.message + "\nUnity UI Studio updates automatically.");
                }
                else
                {
                    _progress = 0f;
                    _progressLabel = "Sync failed";
                    SetError("Sync to Unity UI Studio failed.", lastRes.message);
                }
                Repaint();
                return;
            }
            if (_activePush != null && !_activePush.IsDone)
            {
                var p = 0.70f + 0.28f * _activePush.UploadProgress;
                _progress = p;
                var secs = _activeTimer != null ? _activeTimer.Elapsed.TotalSeconds : 0;
                _progressLabel = $"Uploading gzipped catalog ({_activePush.CompressedMegabytes:F1} MB)... {Mathf.RoundToInt(_activePush.UploadProgress * 100f)}% ({secs:F1}s)";
                Repaint();
            }
        }

        private void OnGUI()
        {
            EditorGUILayout.Space(6);
            _selectedTab = GUILayout.Toolbar(_selectedTab, new[] { "Sync to Web Studio", "Import from Web Studio" });
            EditorGUILayout.Space(8);

            var isSyncing = UIStudioAsyncSyncRunner.IsRunning || (_activePush != null && !_activePush.IsDone);
            using (new EditorGUI.DisabledScope(isSyncing))
            {
                if (_selectedTab == 0)
                {
                    DrawSyncTab();
                }
                else
                {
                    DrawImportTab();
                }
            }

            EditorGUILayout.Space(10);
            DrawProgressAndStatusPanel(isSyncing);
        }

        private void DrawSyncTab()
        {
            EditorGUILayout.LabelField("Companion Bridge Server", EditorStyles.boldLabel);
            EditorGUILayout.BeginHorizontal();
            _bridgeUrl = EditorGUILayout.TextField("Bridge URL", _bridgeUrl);
            if (GUILayout.Button("Open Web Studio", GUILayout.Width(120)))
            {
                Application.OpenURL(_webStudioUrl);
            }
            EditorGUILayout.EndHorizontal();

            EditorGUILayout.Space(6);
            EditorGUILayout.LabelField("Unity Asset Folders to Sync (one per line)", EditorStyles.boldLabel);
            _syncFoldersText = EditorGUILayout.TextArea(_syncFoldersText, GUILayout.Height(72));
            _forceFullSync = EditorGUILayout.ToggleLeft("Force Full Resync (ignore incremental cache)", _forceFullSync);
            EditorGUILayout.HelpBox(
                "Tip: You no longer need to open Unity manually to sync — clicking 'Sync with Unity' inside Unity UI Studio runs this exact incremental sync automatically!",
                MessageType.Info);

            EditorGUILayout.Space(8);
            if (GUILayout.Button("Sync with Unity UI Studio (Incremental)", GUILayout.Height(34)))
            {
                RunSyncToWebStudio();
            }
        }

        private void RunSyncToWebStudio()
        {
            ResetStatus();

            if (string.IsNullOrWhiteSpace(_bridgeUrl) ||
                (!_bridgeUrl.StartsWith("http://", StringComparison.OrdinalIgnoreCase) &&
                 !_bridgeUrl.StartsWith("https://", StringComparison.OrdinalIgnoreCase)))
            {
                SetError(
                    "Invalid Bridge URL.",
                    "Please enter a valid http:// or https:// URL (default: http://localhost:4173).");
                return;
            }

            var folders = _syncFoldersText
                .Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)
                .Select(s => s.Trim())
                .ToArray();

            _opState = OperationState.Running;
            _progress = 0.02f;
            _progressLabel = "Starting non-blocking incremental sync...";
            _statusHeadline = "Syncing Unity assets to Unity UI Studio...";
            _activeTimer = Stopwatch.StartNew();
            Repaint();

            bool started = UIStudioAsyncSyncRunner.StartFromEditorWindow(
                _bridgeUrl,
                folders,
                _forceFullSync,
                refreshAssets: true,
                onProgress: (p, msg) =>
                {
                    _progress = p;
                    _progressLabel = msg;
                    Repaint();
                },
                onDone: (ok, cancelled, msg, warnings) =>
                {
                    _activeTimer?.Stop();
                    var elapsed = _activeTimer != null ? _activeTimer.Elapsed.TotalSeconds : 0;
                    if (warnings != null && warnings.Count > 0)
                    {
                        _warnings.AddRange(warnings);
                    }

                    if (cancelled)
                    {
                        _progress = 0f;
                        _progressLabel = "Sync cancelled";
                        SetWarning("Sync cancelled by user.", "No changes were committed to the Bridge Server.");
                    }
                    else if (ok)
                    {
                        _progress = 1f;
                        _progressLabel = $"Completed in {elapsed:F1}s";
                        if (_warnings.Count > 0)
                        {
                            SetWarning(
                                $"Sync completed with {_warnings.Count} warning(s) in {elapsed:F1}s.",
                                msg + "\nUnity UI Studio updates automatically.");
                        }
                        else
                        {
                            SetSuccess(
                                $"Sync completed in {elapsed:F1}s!",
                                msg + "\nUnity UI Studio updates automatically.");
                        }
                    }
                    else
                    {
                        _progress = 0f;
                        _progressLabel = "Sync failed";
                        SetError("Sync to Unity UI Studio failed.", msg);
                    }
                    Repaint();
                });

            if (!started)
            {
                _activeTimer?.Stop();
                SetWarning("A sync job is already running.", "Wait for the active sync to finish or cancel it first.");
            }
        }

        private void RefreshImportImpactPreview(bool force = false)
        {
            var trimmedFile = (_importFilePath ?? "").Trim();
            var trimmedOut = (_outputFolder ?? "").Trim();

            if (!force &&
                string.Equals(trimmedFile, _inspectedFilePath, StringComparison.Ordinal) &&
                string.Equals(trimmedOut, _inspectedOutputFolder, StringComparison.Ordinal))
            {
                return;
            }

            _inspectedFilePath = trimmedFile;
            _inspectedOutputFolder = trimmedOut;
            _cachedImpact = null;
            _impactInspectError = "";

            if (string.IsNullOrEmpty(trimmedFile) || !File.Exists(trimmedFile))
            {
                return;
            }

            try
            {
                _cachedImpact = UIStudioPrefabBuilder.InspectImportImpact(trimmedFile, trimmedOut);
            }
            catch (Exception ex)
            {
                _impactInspectError = ex.Message;
            }
        }

        private void DrawImportTab()
        {
            EditorGUILayout.LabelField("Deterministic Importer (.uistudio.json / .uistudio.zip)", EditorStyles.boldLabel);

            EditorGUILayout.BeginHorizontal();
            _importFilePath = EditorGUILayout.TextField("Export File", _importFilePath);
            if (GUILayout.Button("Browse...", GUILayout.Width(80)))
            {
                var picked = EditorUtility.OpenFilePanel("Select Unity UI Studio Export", "", "zip,json");
                if (!string.IsNullOrEmpty(picked)) _importFilePath = picked;
            }
            if (GUILayout.Button("Inspect", GUILayout.Width(62)))
            {
                RefreshImportImpactPreview(force: true);
            }
            EditorGUILayout.EndHorizontal();

            _outputFolder = EditorGUILayout.TextField("Target Assets Folder", _outputFolder);
            _generatePreviewScene = EditorGUILayout.Toggle("Generate Playable Preview Scene", _generatePreviewScene);

            RefreshImportImpactPreview();

            if (!string.IsNullOrEmpty(_impactInspectError))
            {
                EditorGUILayout.Space(4);
                EditorGUILayout.HelpBox($"Could not inspect export manifest: {_impactInspectError}", MessageType.Warning);
            }
            else if (_cachedImpact != null && _cachedImpact.LinkedScreens.Count > 0)
            {
                var directItems = _cachedImpact.LinkedScreens
                    .Where(s => string.Equals(s.Mode, "direct", StringComparison.OrdinalIgnoreCase))
                    .ToList();
                var variantItems = _cachedImpact.LinkedScreens
                    .Where(s => !string.Equals(s.Mode, "direct", StringComparison.OrdinalIgnoreCase))
                    .ToList();

                if (directItems.Count > 0)
                {
                    EditorGUILayout.Space(6);
                    var lines = directItems.Select(item =>
                        item.AssetExistsInProject
                            ? $"• {item.FeatureName}/{item.ScreenName} → {item.ResolvedAssetPath} (GUID: {item.UnityPrefabGuid})"
                            : $"• {item.FeatureName}/{item.ScreenName} → [GUID NOT FOUND: {item.UnityPrefabGuid} / {item.RecordedAssetPath}] (will fallback to standalone prefab)");
                    var body =
                        $"WARNING — DIRECT UNITY PREFAB MODIFICATION ({directItems.Count}):\n" +
                        "Importing this package will modify the following existing Unity prefab(s) in-place (retaining their GUIDs):\n" +
                        string.Join("\n", lines);
                    if (_cachedImpact.DuplicateDirectGuids.Count > 0)
                    {
                        body += $"\n\nCONFLICT: Multiple screens target the same GUID in Direct mode ({string.Join(", ", _cachedImpact.DuplicateDirectGuids)}).";
                    }
                    EditorGUILayout.HelpBox(body, MessageType.Warning);
                }

                if (variantItems.Count > 0)
                {
                    EditorGUILayout.Space(4);
                    var lines = variantItems.Select(item =>
                        item.AssetExistsInProject
                            ? $"• {item.FeatureName}/{item.ScreenName} → Variant of {item.ResolvedAssetPath} (base untouched)"
                            : $"• {item.FeatureName}/{item.ScreenName} → [BASE GUID NOT FOUND: {item.UnityPrefabGuid}] (will fallback to standalone prefab)");
                    var body =
                        $"Unity Prefab Variants ({variantItems.Count}):\n" +
                        "Will create/update Prefab Variant(s) inside the Target Assets Folder inheriting from:\n" +
                        string.Join("\n", lines);
                    EditorGUILayout.HelpBox(body, MessageType.Info);
                }
            }

            EditorGUILayout.Space(8);
            var btnLabel = _cachedImpact != null && _cachedImpact.DirectOverwriteCount > 0
                ? $"Import Package & Modify {_cachedImpact.DirectOverwriteCount} Existing Prefab(s)"
                : "Import UI Package Deterministically";
            if (GUILayout.Button(btnLabel, GUILayout.Height(34)))
            {
                RunDeterministicImport();
            }
        }

        private void RunDeterministicImport()
        {
            ResetStatus();
            _lastManifestAssetPath = null;
            _lastPreviewScenePath = null;

            if (string.IsNullOrWhiteSpace(_importFilePath))
            {
                SetError(
                    "No export file selected.",
                    "Click 'Browse...' and choose a '.uistudio.zip' bundle or '.uistudio.json' manifest exported from Unity UI Studio.");
                return;
            }
            if (!File.Exists(_importFilePath))
            {
                SetError(
                    "Export file not found.",
                    $"The file does not exist on disk:\n{_importFilePath}");
                return;
            }
            if (string.IsNullOrWhiteSpace(_outputFolder) || !_outputFolder.Trim().StartsWith("Assets", StringComparison.Ordinal))
            {
                SetError(
                    "Invalid Target Assets Folder.",
                    "Target folder must be inside 'Assets/' (for example: Assets/UIStudioGenerated).");
                return;
            }

            // Pre-flight check: require explicit confirmation before overwriting existing Unity prefabs in Direct mode
            RefreshImportImpactPreview(force: true);
            if (_cachedImpact != null && _cachedImpact.DirectOverwriteCount > 0)
            {
                var directExisting = _cachedImpact.LinkedScreens
                    .Where(s => string.Equals(s.Mode, "direct", StringComparison.OrdinalIgnoreCase) && s.AssetExistsInProject)
                    .ToList();
                if (directExisting.Count > 0)
                {
                    var affectedList = string.Join("\n", directExisting.Take(12).Select(s => $"• {s.ResolvedAssetPath} ({s.FeatureName}/{s.ScreenName})"));
                    if (directExisting.Count > 12)
                    {
                        affectedList += $"\n• ... and {directExisting.Count - 12} more prefab(s).";
                    }
                    bool confirmed = EditorUtility.DisplayDialog(
                        "Confirm Direct Prefab Overwrite",
                        $"This Unity UI Studio export will directly modify {directExisting.Count} existing Unity prefab(s) in-place (retaining their GUIDs):\n\n{affectedList}\n\nMake sure your Unity project is backed up or committed in version control before continuing.",
                        "Modify Existing Prefabs",
                        "Cancel");
                    if (!confirmed)
                    {
                        SetWarning(
                            "Import cancelled by user.",
                            "No existing Unity prefabs were modified.");
                        return;
                    }
                }
            }

            _opState = OperationState.Running;
            _progress = 0.02f;
            _progressLabel = "Starting deterministic import...";
            _statusHeadline = "Importing UI package into Unity...";
            Repaint();

            try
            {
                var res = UIStudioPrefabBuilder.ImportFromFile(
                    _importFilePath,
                    new UIStudioImportOptions
                    {
                        OutputAssetFolder = _outputFolder.Trim(),
                        GeneratePreviewScene = _generatePreviewScene
                    },
                    (p, msg) =>
                    {
                        _progress = p;
                        _progressLabel = msg;
                        EditorUtility.DisplayProgressBar("Unity UI Studio — Deterministic Import", msg, p);
                    });

                _lastManifestAssetPath = res.ManifestAssetPath;
                _lastPreviewScenePath = res.PreviewScenePath;
                if (res.Warnings != null && res.Warnings.Count > 0)
                {
                    _warnings.AddRange(res.Warnings);
                }

                var summary =
                    $"• Reusable Templates/Prefabs created: {res.PrefabsGenerated}\n" +
                    $"• Screens created/updated: {res.ScreensGenerated}\n" +
                    $"• Popups created/updated: {res.PopupsGenerated}\n" +
                    (res.DirectPrefabsUpdated > 0
                        ? $"• Existing Unity Prefabs modified directly (GUID retained): {res.DirectPrefabsUpdated}\n"
                        : "") +
                    (res.VariantsGenerated > 0
                        ? $"• Unity Prefab Variants created/updated: {res.VariantsGenerated}\n"
                        : "") +
                    $"• Alternatives / States created: {res.AlternativesGenerated}\n" +
                    $"• Button transitions wired: {res.TransitionsWired}\n" +
                    $"• Flow Manifest: {res.ManifestAssetPath}" +
                    (!string.IsNullOrEmpty(res.PreviewScenePath) ? $"\n• Preview Scene: {res.PreviewScenePath}" : "");

                _progress = 1f;
                _progressLabel = $"Completed in {res.ElapsedSeconds:F1}s";

                if (_warnings.Count > 0)
                {
                    SetWarning($"Import finished with {_warnings.Count} warning(s) in {res.ElapsedSeconds:F1}s.", summary);
                }
                else
                {
                    SetSuccess($"Import succeeded in {res.ElapsedSeconds:F1}s!", summary);
                }

                if (!string.IsNullOrEmpty(res.PreviewScenePath) &&
                    EditorUtility.DisplayDialog(
                        "Unity UI Studio Import Complete",
                        $"Import succeeded in {res.ElapsedSeconds:F1}s ({res.ScreensGenerated} screens, {res.PopupsGenerated} popups, {res.PrefabsGenerated} templates).\n\nOpen the generated Playable Preview Scene now?",
                        "Open Preview Scene",
                        "Stay Here"))
                {
                    EditorSceneManager.OpenScene(res.PreviewScenePath, OpenSceneMode.Single);
                }
            }
            catch (Exception ex)
            {
                _progress = 0f;
                _progressLabel = "Import failed";
                SetError("Deterministic import failed.", ex.Message, ex.ToString());
                UnityEngine.Debug.LogException(ex);
            }
            finally
            {
                EditorUtility.ClearProgressBar();
                Repaint();
            }
        }

        private void DrawProgressAndStatusPanel(bool isUploading)
        {
            EditorGUILayout.LabelField("Progress & Diagnostics", EditorStyles.boldLabel);

            // Inline progress bar
            if (_opState == OperationState.Running || _progress > 0f)
            {
                var rect = GUILayoutUtility.GetRect(18, 20, GUILayout.ExpandWidth(true));
                EditorGUI.ProgressBar(rect, Mathf.Clamp01(_progress), string.IsNullOrEmpty(_progressLabel) ? $"{Mathf.RoundToInt(_progress * 100f)}%" : _progressLabel);

                if (isUploading)
                {
                    EditorGUILayout.Space(4);
                    if (GUILayout.Button("Cancel Sync", GUILayout.Height(24)))
                    {
                        UIStudioAsyncSyncRunner.CancelCurrentJob();
                        _activePush?.Cancel();
                    }
                }
                EditorGUILayout.Space(6);
            }

            // Status box with appropriate severity icon
            var msgType = _opState switch
            {
                OperationState.Error => MessageType.Error,
                OperationState.Warning => MessageType.Warning,
                OperationState.Success => MessageType.Info,
                OperationState.Running => MessageType.Info,
                _ => MessageType.None
            };

            _scroll = EditorGUILayout.BeginScrollView(_scroll, GUILayout.MinHeight(140));

            var combinedBody = string.IsNullOrEmpty(_statusDetails)
                ? _statusHeadline
                : $"{_statusHeadline}\n\n{_statusDetails}";
            EditorGUILayout.HelpBox(combinedBody, msgType);

            // Quick action buttons for last import or errors
            EditorGUILayout.BeginHorizontal();
            if (!string.IsNullOrEmpty(_lastManifestAssetPath))
            {
                if (GUILayout.Button("Select Flow Manifest"))
                {
                    var obj = AssetDatabase.LoadAssetAtPath<UnityEngine.Object>(_lastManifestAssetPath);
                    if (obj != null)
                    {
                        Selection.activeObject = obj;
                        EditorGUIUtility.PingObject(obj);
                    }
                }
            }
            if (!string.IsNullOrEmpty(_lastPreviewScenePath))
            {
                if (GUILayout.Button("Open Preview Scene"))
                {
                    EditorSceneManager.OpenScene(_lastPreviewScenePath, OpenSceneMode.Single);
                }
            }
            if (_opState == OperationState.Error)
            {
                if (GUILayout.Button("Copy Error Details"))
                {
                    var copyText = string.IsNullOrEmpty(_errorTechnicalDetails)
                        ? combinedBody
                        : $"{combinedBody}\n\n--- Technical Details ---\n{_errorTechnicalDetails}";
                    EditorGUIUtility.systemCopyBuffer = copyText;
                }
            }
            EditorGUILayout.EndHorizontal();

            // Expandable technical stack trace on errors
            if (_opState == OperationState.Error && !string.IsNullOrEmpty(_errorTechnicalDetails))
            {
                _showTechnicalDetails = EditorGUILayout.Foldout(_showTechnicalDetails, "Technical Details (Stack Trace)", true);
                if (_showTechnicalDetails)
                {
                    EditorGUILayout.TextArea(_errorTechnicalDetails, GUILayout.MinHeight(60));
                }
            }

            // Collapsible warnings drawer
            if (_warnings.Count > 0)
            {
                EditorGUILayout.Space(4);
                _showWarnings = EditorGUILayout.Foldout(_showWarnings, $"Warnings ({_warnings.Count})", true);
                if (_showWarnings)
                {
                    var maxShown = Math.Min(30, _warnings.Count);
                    var warnText = string.Join("\n", _warnings.Take(maxShown).Select(w => "• " + w));
                    if (_warnings.Count > maxShown)
                    {
                        warnText += $"\n• ... and {_warnings.Count - maxShown} more warning(s).";
                    }
                    EditorGUILayout.HelpBox(warnText, MessageType.Warning);
                }
            }

            EditorGUILayout.EndScrollView();
        }

        private void ResetStatus()
        {
            _warnings.Clear();
            _errorTechnicalDetails = "";
            _showTechnicalDetails = false;
            _progress = 0f;
            _progressLabel = "";
            _statusHeadline = "";
            _statusDetails = "";
        }

        private void SetSuccess(string headline, string details)
        {
            _opState = OperationState.Success;
            _statusHeadline = headline;
            _statusDetails = details;
        }

        private void SetWarning(string headline, string details)
        {
            _opState = OperationState.Warning;
            _statusHeadline = headline;
            _statusDetails = details;
        }

        private void SetError(string headline, string details, string technical = "")
        {
            _opState = OperationState.Error;
            _statusHeadline = headline;
            _statusDetails = details;
            _errorTechnicalDetails = technical ?? "";
        }
    }
}
