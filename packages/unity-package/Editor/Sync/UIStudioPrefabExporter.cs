using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using TMPro;
using UnityEditor;
using UnityEditor.U2D;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.U2D;
using UnityEngine.UI;
using UnityUIStudio.Editor.Schema;

namespace UnityUIStudio.Editor.Sync
{
    /// <summary>
    /// Walks configured Unity asset folders inside Unity Editor, resolves Prefab Variants
    /// and Nested Prefabs via PrefabUtility.LoadPrefabContents, captures exact RectTransform,
    /// all 22 uGUI/TMP UI components, AND lossless unityPreservedData (custom scripts,
    /// subclasses, Animator, Shadow/Outline, persistent UnityEvents, Materials, Navigation,
    /// Tag, Layer, 3D transforms, CanvasRenderer settings) for zero-loss round-trip.
    /// </summary>
    public static class UIStudioPrefabExporter
    {
        public const string ExporterVersion = "1.2.0";

        public class IncrementalBuildResult
        {
            public UnitySyncDeltaDto Delta;
            public List<string> RasterAssetPaths = new List<string>();
        }

        private static readonly HashSet<string> NonBrowserImageExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".psd",
            ".psb",
            ".tga",
            ".tif",
            ".tiff"
        };

        private static readonly HashSet<string> PsdImageExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".psd",
            ".psb"
        };

        private static readonly HashSet<string> SkippedSerializedRoots = new HashSet<string>(StringComparer.Ordinal)
        {
            "m_ObjectHideFlags",
            "m_CorrespondingSourceObject",
            "m_PrefabInstance",
            "m_PrefabAsset",
            "m_GameObject",
            "m_Script",
            "m_Father",
            "m_Children"
        };

        private static readonly string[] KnownUnityEventProperties =
        {
            "m_OnClick",
            "m_OnValueChanged",
            "onValueChanged",
            "m_OnEndEdit",
            "m_OnSelect",
            "m_OnDeselect",
            "m_OnSubmit"
        };

        public class PushOperationHandle
        {
            private readonly UnityWebRequest _request;
            public bool IsDone { get; internal set; }
            public bool IsCancelled { get; private set; }
            public float RawMegabytes { get; internal set; }
            public float CompressedMegabytes { get; internal set; }
            public float UploadProgress => _request != null && !IsDone ? Mathf.Clamp01(_request.uploadProgress) : (IsDone ? 1f : 0f);

            internal PushOperationHandle(UnityWebRequest request)
            {
                _request = request;
            }

            public void Cancel()
            {
                if (IsDone || IsCancelled) return;
                IsCancelled = true;
                try { _request?.Abort(); } catch { /* ignore */ }
            }
        }

        public static UnitySyncCatalogDto BuildCatalog(
            string[] assetFolders,
            Func<float, string, bool> onProgress = null)
        {
            var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."))
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var catalog = new UnitySyncCatalogDto
            {
                projectPath = projectRoot,
                syncedAt = DateTime.UtcNow.ToString("O"),
                source = "unity-editor"
            };

            var spriteIdByKey = new Dictionary<string, string>();
            var fontIdByTmpGuid = new Dictionary<string, string>();
            var validList = new List<string>();
            if (assetFolders != null)
            {
                foreach (var raw in assetFolders)
                {
                    var trimmed = (raw ?? "").Trim().Replace('\\', '/').TrimEnd('/');
                    if (string.IsNullOrEmpty(trimmed)) continue;
                    if (AssetDatabase.IsValidFolder(trimmed))
                    {
                        validList.Add(trimmed);
                    }
                    else
                    {
                        catalog.warnings.Add($"Folder not found in Unity project (skipped): '{trimmed}'");
                    }
                }
            }
            var validFolders = validList.Count > 0 ? validList.ToArray() : new[] { "Assets" };

            void ReportOrCancel(float progress, string status)
            {
                if (onProgress != null && onProgress(Mathf.Clamp01(progress), status))
                {
                    throw new OperationCanceledException("Sync cancelled by user.");
                }
            }

            // 1. Export Sprites with exact 9-slice spriteBorder & PPU (including multi-sprite sub-assets)
            ReportOrCancel(0.02f, "[1/3] Finding Sprites...");
            var texGuids = AssetDatabase.FindAssets("t:Sprite", validFolders).Distinct().ToArray();
            for (int i = 0; i < texGuids.Length; i++)
            {
                var guid = texGuids[i];
                var path = AssetDatabase.GUIDToAssetPath(guid);
                if (i == 0 || (i & 15) == 0 || i == texGuids.Length - 1)
                {
                    var p = 0.02f + 0.23f * ((float)(i + 1) / Math.Max(1, texGuids.Length));
                    ReportOrCancel(p, $"[1/3] Indexing Sprites ({i + 1}/{texGuids.Length}): {Path.GetFileName(path)}");
                }

                var importer = AssetImporter.GetAtPath(path) as TextureImporter;
                if (importer != null)
                {
                    if (importer.textureType != TextureImporterType.Sprite) continue;

                    if (importer.spriteImportMode == SpriteImportMode.Multiple)
                    {
                        foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(path))
                        {
                            if (obj is Sprite subSp)
                            {
                                RegisterOrResolveSprite(subSp, catalog, spriteIdByKey);
                            }
                        }
                    }
                    else
                    {
                        var sprite = AssetDatabase.LoadAssetAtPath<Sprite>(path);
                        if (sprite != null)
                        {
                            RegisterOrResolveSprite(sprite, catalog, spriteIdByKey);
                        }
                    }
                }
                else
                {
                    // Non-TextureImporter sprite sources (e.g. Unity 2D PSD Importer ScriptedImporter for .psd/.psb)
                    foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(path))
                    {
                        if (obj is Sprite subSp)
                        {
                            RegisterOrResolveSprite(subSp, catalog, spriteIdByKey);
                        }
                    }
                }
            }

            // 2. Export Fonts (.ttf/.otf + linked TMP_FontAsset GUID)
            ReportOrCancel(0.26f, "[2/3] Indexing Fonts & TMP Font Assets...");
            var tmpGuids = AssetDatabase.FindAssets("t:TMP_FontAsset", validFolders).Distinct().ToArray();
            var tmpAssetBySourceFontGuid = new Dictionary<string, string>();
            for (int i = 0; i < tmpGuids.Length; i++)
            {
                var tmpGuid = tmpGuids[i];
                var tmpPath = AssetDatabase.GUIDToAssetPath(tmpGuid);
                if ((i & 7) == 0)
                {
                    ReportOrCancel(0.26f + 0.04f * ((float)(i + 1) / Math.Max(1, tmpGuids.Length)),
                        $"[2/3] Linking TMP Fonts ({i + 1}/{tmpGuids.Length}): {Path.GetFileName(tmpPath)}");
                }
                var tmpAsset = AssetDatabase.LoadAssetAtPath<TMP_FontAsset>(tmpPath);
                if (tmpAsset != null && tmpAsset.sourceFontFile != null)
                {
                    var fontPath = AssetDatabase.GetAssetPath(tmpAsset.sourceFontFile);
                    var fontGuid = AssetDatabase.AssetPathToGUID(fontPath);
                    if (!string.IsNullOrEmpty(fontGuid))
                    {
                        tmpAssetBySourceFontGuid[fontGuid] = tmpGuid;
                    }
                }
            }

            var fontGuids = AssetDatabase.FindAssets("t:Font", validFolders).Distinct().ToArray();
            for (int i = 0; i < fontGuids.Length; i++)
            {
                var guid = fontGuids[i];
                var path = AssetDatabase.GUIDToAssetPath(guid);
                var ext = Path.GetExtension(path).ToLowerInvariant();
                if (ext != ".ttf" && ext != ".otf") continue;

                var id = $"unity_font_{guid}";
                tmpAssetBySourceFontGuid.TryGetValue(guid, out var tmpGuid);
                if (!string.IsNullOrEmpty(tmpGuid))
                {
                    fontIdByTmpGuid[tmpGuid] = id;
                }

                var baseName = Path.GetFileNameWithoutExtension(path);
                catalog.fonts.Add(new FontAssetDto
                {
                    id = id,
                    name = baseName,
                    familyName = SanitizeFamilyName(baseName),
                    path = path,
                    format = ext == ".otf" ? "otf" : "ttf",
                    unityFontGuid = guid,
                    unityTmpFontAssetGuid = tmpGuid,
                    unityAssetPath = path,
                    source = "unity-sync"
                });
            }

            // Also index any TMP_FontAsset inside validFolders even if its source TTF is elsewhere
            foreach (var tmpGuid in tmpGuids)
            {
                if (fontIdByTmpGuid.ContainsKey(tmpGuid)) continue;
                var tmpPath = AssetDatabase.GUIDToAssetPath(tmpGuid);
                var tmpAsset = AssetDatabase.LoadAssetAtPath<TMP_FontAsset>(tmpPath);
                if (tmpAsset != null)
                {
                    RegisterOrResolveFont(tmpAsset, catalog, fontIdByTmpGuid);
                }
            }

            // 2.5 Export SpriteAtlases (.spriteatlas / .spriteatlasv2) & resolve all packed source sprites
            ReportOrCancel(0.31f, "[2/3] Indexing SpriteAtlases...");
            var atlasGuids = AssetDatabase.FindAssets("t:SpriteAtlas", validFolders).Distinct().ToArray();
            for (int i = 0; i < atlasGuids.Length; i++)
            {
                var atlasGuid = atlasGuids[i];
                var atlasPath = AssetDatabase.GUIDToAssetPath(atlasGuid);
                if (string.IsNullOrEmpty(atlasPath)) continue;

                var atlas = AssetDatabase.LoadAssetAtPath<SpriteAtlas>(atlasPath);
                if (atlas == null) continue;

                var memberIds = new HashSet<string>(StringComparer.Ordinal);

                UnityEngine.Object[] packables = null;
                try
                {
                    packables = atlas.GetPackables();
                }
                catch
                {
                    // Fallback for SpriteAtlasV2 if GetPackables throws
                    try
                    {
                        var v2 = SpriteAtlasAsset.Load(atlasPath);
                        if (v2 != null)
                        {
                            // SpriteAtlasAsset has no direct public GetPackables in all Unity versions; handled below via SerializedObject
                        }
                    }
                    catch { /* ignore */ }
                }

                if (packables != null)
                {
                    foreach (var obj in packables)
                    {
                        CollectSpritesFromPackable(obj, catalog, spriteIdByKey, memberIds);
                    }
                }

                // Also inspect SerializedObject for m_PackedSprites & m_MasterAtlas (covers both v1 & v2 cleanly)
                string masterAtlasId = null;
                try
                {
                    var so = new SerializedObject(atlas);
                    var masterProp = so.FindProperty("m_MasterAtlas");
                    if (masterProp != null && masterProp.objectReferenceValue is SpriteAtlas masterAtlas)
                    {
                        var masterPath = AssetDatabase.GetAssetPath(masterAtlas);
                        var masterGuid = AssetDatabase.AssetPathToGUID(masterPath);
                        if (!string.IsNullOrEmpty(masterGuid))
                        {
                            masterAtlasId = $"unity_atlas_{masterGuid}";
                        }
                    }

                    var packedProp = so.FindProperty("m_PackedSprites");
                    if (packedProp != null && packedProp.isArray)
                    {
                        for (int k = 0; k < packedProp.arraySize; k++)
                        {
                            var elem = packedProp.GetArrayElementAtIndex(k);
                            if (elem?.objectReferenceValue is Sprite packedSp)
                            {
                                var sid = RegisterOrResolveSprite(packedSp, catalog, spriteIdByKey);
                                if (!string.IsNullOrEmpty(sid)) memberIds.Add(sid);
                            }
                        }
                    }
                }
                catch { /* ignore serialized fallback errors */ }

                var spriteNameLookup = catalog.sprites.ToDictionary(s => s.id, s => s.name);
                var sortedMembers = memberIds
                    .OrderBy(id => spriteNameLookup.TryGetValue(id, out var n) ? n : id, StringComparer.OrdinalIgnoreCase)
                    .ToList();

                catalog.spriteAtlases.Add(new SpriteAtlasAssetDto
                {
                    id = $"unity_atlas_{atlasGuid}",
                    name = !string.IsNullOrEmpty(atlas.name) ? atlas.name : Path.GetFileNameWithoutExtension(atlasPath),
                    path = atlasPath,
                    unityGuid = atlasGuid,
                    unityAssetPath = atlasPath,
                    spriteIds = sortedMembers,
                    isVariant = atlas.isVariant ? (bool?)true : null,
                    masterAtlasId = masterAtlasId,
                    source = "unity-sync"
                });
            }

            // 3. Export Resolved UI Prefabs (Variants & Nested Prefabs resolved by Unity!)
            ReportOrCancel(0.35f, "[3/3] Discovering UI Prefabs...");
            var prefabGuids = AssetDatabase.FindAssets("t:Prefab", validFolders).Distinct().ToArray();
            for (int i = 0; i < prefabGuids.Length; i++)
            {
                var guid = prefabGuids[i];
                var path = AssetDatabase.GUIDToAssetPath(guid);
                var p = 0.35f + 0.63f * ((float)(i + 1) / Math.Max(1, prefabGuids.Length));
                ReportOrCancel(p, $"[3/3] Exporting UI Prefabs ({i + 1}/{prefabGuids.Length} scanned, {catalog.prefabs.Count} UI): {Path.GetFileName(path)}");

                var prefabRoot = AssetDatabase.LoadAssetAtPath<GameObject>(path);
                if (prefabRoot == null) continue;
                bool hasUiRoot = prefabRoot.GetComponent<RectTransform>() != null ||
                                 prefabRoot.GetComponentInChildren<Canvas>(true) != null;
                if (!hasUiRoot) continue;

                GameObject loaded = null;
                try
                {
                    loaded = PrefabUtility.LoadPrefabContents(path);
                    var dto = SerializePrefab(loaded, guid, path, catalog, spriteIdByKey, fontIdByTmpGuid);
                    if (dto != null)
                    {
                        catalog.prefabs.Add(dto);
                    }
                }
                catch (Exception ex)
                {
                    catalog.warnings.Add($"Failed exporting prefab {path}: {ex.Message}");
                }
                finally
                {
                    if (loaded != null)
                    {
                        PrefabUtility.UnloadPrefabContents(loaded);
                    }
                }
            }

            // 3.5 Synthesize virtual SpriteAtlas entries for multi-layer .psd/.psb files so layers are browsable in Studio
            var existingAtlasIds = new HashSet<string>(catalog.spriteAtlases.Select(a => a.id), StringComparer.Ordinal);
            var psdGroups = catalog.sprites
                .Where(s => !string.IsNullOrEmpty(s.unityGuid) &&
                            !string.IsNullOrEmpty(s.unityAssetPath) &&
                            PsdImageExtensions.Contains(Path.GetExtension(s.unityAssetPath)))
                .GroupBy(s => s.unityGuid, StringComparer.OrdinalIgnoreCase);

            foreach (var grp in psdGroups)
            {
                var members = grp.ToList();
                if (members.Count <= 1) continue;
                var atlasId = $"unity_psd_{grp.Key}";
                if (existingAtlasIds.Contains(atlasId)) continue;
                var assetPath = members[0].unityAssetPath;
                catalog.spriteAtlases.Add(new SpriteAtlasAssetDto
                {
                    id = atlasId,
                    name = Path.GetFileNameWithoutExtension(assetPath),
                    path = assetPath,
                    unityGuid = grp.Key,
                    unityAssetPath = assetPath,
                    spriteIds = members
                        .OrderBy(m => m.name, StringComparer.OrdinalIgnoreCase)
                        .ThenBy(m => m.id, StringComparer.Ordinal)
                        .Select(m => m.id)
                        .ToList(),
                    source = "unity-sync"
                });
                existingAtlasIds.Add(atlasId);
            }

            catalog.tmpStyles = CollectTmpStyleSheets();
            ReportOrCancel(1f, $"Catalog ready: {catalog.sprites.Count} sprites, {catalog.spriteAtlases.Count} atlases, {catalog.fonts.Count} fonts, {catalog.prefabs.Count} UI prefabs.");
            return catalog;
        }

        /// <summary>
        /// Frame-sliced incremental delta builder. Calling <see cref="Step"/> with a small
        /// millisecond budget (e.g. 14 ms) from EditorApplication.update keeps Unity's Editor UI
        /// responsive, while passing <see cref="double.MaxValue"/> completes synchronously in batchmode.
        /// </summary>
        public sealed class IncrementalDeltaSession
        {
            private enum Phase
            {
                Init,
                Sprites,
                TmpFontsScan,
                Fonts,
                TmpFontsFallback,
                Atlases,
                Prefabs,
                Finalize,
                Done
            }

            private readonly IncrementalSyncRequestDto _request;
            private readonly string _projectRoot;
            private readonly Dictionary<string, string> _prevHashes;
            private readonly Dictionary<string, string> _prevPaths;
            private readonly HashSet<string> _existingRasterGuids;
            private readonly Dictionary<string, List<string>> _knownSpriteIdsByGuid;
            private readonly Dictionary<string, List<string>> _knownFontIdsByGuid;
            private readonly Dictionary<string, List<string>> _knownAtlasIdsByGuid;
            private readonly Dictionary<string, List<string>> _knownPrefabIdsByGuid;
            private readonly bool _forceFull;

            private readonly UnitySyncDeltaDto _delta;
            private readonly UnitySyncCatalogDto _tempCatalog;
            private readonly Dictionary<string, string> _spriteIdByKey = new Dictionary<string, string>(StringComparer.Ordinal);
            private readonly Dictionary<string, string> _fontIdByTmpGuid = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            private readonly HashSet<string> _currentScannedGuids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            private readonly HashSet<string> _changedGuids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            private readonly Dictionary<string, SyncedAssetRecordDto> _recordsByGuid = new Dictionary<string, SyncedAssetRecordDto>(StringComparer.OrdinalIgnoreCase);
            private readonly List<string> _rasterPaths = new List<string>();
            private readonly HashSet<string> _rasterPathSet = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            private readonly Dictionary<string, string> _tmpAssetBySourceFontGuid = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            private readonly HashSet<string> _dirtySourceFontGuids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            private string[] _validFolders;
            private string[] _texGuids;
            private string[] _tmpGuids;
            private string[] _fontGuids;
            private string[] _atlasGuids;
            private string[] _prefabGuids;

            private Phase _phase = Phase.Init;
            private int _index;

            public bool IsDone => _phase == Phase.Done;
            public float Progress { get; private set; }
            public string StatusLabel { get; private set; } = "Preparing incremental sync...";
            public IncrementalBuildResult Result { get; private set; }

            public IncrementalDeltaSession(IncrementalSyncRequestDto request)
            {
                _request = request;
                _projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."))
                    .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                _prevHashes = request?.previousHashesByGuid ?? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                _prevPaths = request?.previousPathsByGuid ?? new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                _existingRasterGuids = new HashSet<string>(
                    request?.existingRasterGuids ?? new List<string>(),
                    StringComparer.OrdinalIgnoreCase);
                _knownSpriteIdsByGuid = request?.knownSpriteIdsByGuid ?? new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
                _knownFontIdsByGuid = request?.knownFontIdsByGuid ?? new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
                _knownAtlasIdsByGuid = request?.knownAtlasIdsByGuid ?? new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
                _knownPrefabIdsByGuid = request?.knownPrefabIdsByGuid ?? new Dictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
                _forceFull = request == null || request.forceFull || _prevHashes.Count == 0;

                _delta = new UnitySyncDeltaDto
                {
                    jobId = request?.jobId,
                    projectPath = _projectRoot,
                    syncedAt = DateTime.UtcNow.ToString("O"),
                    exporterVersion = ExporterVersion,
                    fullReplace = _forceFull
                };

                _tempCatalog = new UnitySyncCatalogDto
                {
                    projectPath = _projectRoot,
                    syncedAt = _delta.syncedAt,
                    source = "unity-editor"
                };

                if (!_forceFull && request?.knownFontIdByTmpGuid != null)
                {
                    foreach (var kv in request.knownFontIdByTmpGuid)
                    {
                        if (!string.IsNullOrEmpty(kv.Key) && !string.IsNullOrEmpty(kv.Value))
                        {
                            _fontIdByTmpGuid[kv.Key] = kv.Value;
                        }
                    }
                }
            }

            private void TrackRasterPathIfNeeded(string assetPath, string guid, bool assetChanged)
            {
                if (string.IsNullOrEmpty(assetPath) || string.IsNullOrEmpty(guid)) return;
                var ext = Path.GetExtension(assetPath);
                if (!NonBrowserImageExtensions.Contains(ext)) return;
                if (assetChanged || !_existingRasterGuids.Contains(guid))
                {
                    if (_rasterPathSet.Add(assetPath))
                    {
                        _rasterPaths.Add(assetPath);
                    }
                }
            }

            private bool IsUnchanged(string guid, string assetPath, out string hash)
            {
                hash = AssetDatabase.GetAssetDependencyHash(assetPath).ToString();
                if (_forceFull) return false;
                if (!_prevHashes.TryGetValue(guid, out var prevHash) || !string.Equals(prevHash, hash, StringComparison.Ordinal))
                {
                    return false;
                }
                if (!_prevPaths.TryGetValue(guid, out var prevPath) || !string.Equals(prevPath, assetPath, StringComparison.Ordinal))
                {
                    return false;
                }
                return true;
            }

            private static List<string> CollectDirectDependencyGuids(string assetPath, string selfGuid)
            {
                var deps = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                try
                {
                    var paths = AssetDatabase.GetDependencies(assetPath, false);
                    if (paths != null)
                    {
                        foreach (var depPath in paths)
                        {
                            if (string.IsNullOrEmpty(depPath)) continue;
                            var depGuid = AssetDatabase.AssetPathToGUID(depPath);
                            if (!string.IsNullOrEmpty(depGuid) && !string.Equals(depGuid, selfGuid, StringComparison.OrdinalIgnoreCase))
                            {
                                deps.Add(depGuid);
                            }
                        }
                    }
                }
                catch { /* ignore */ }
                return deps.OrderBy(g => g, StringComparer.OrdinalIgnoreCase).ToList();
            }

            private void Report(float progress, string status, Func<float, string, bool> onProgress)
            {
                Progress = Mathf.Clamp01(progress);
                StatusLabel = status;
                if (onProgress != null && onProgress(Progress, StatusLabel))
                {
                    throw new OperationCanceledException("Sync cancelled by user.");
                }
            }

            /// <summary>
            /// Advances the incremental scan by up to <paramref name="budgetMs"/> milliseconds.
            /// Returns true when the entire delta is built and <see cref="Result"/> is populated.
            /// </summary>
            public bool Step(double budgetMs, Func<float, string, bool> onProgress = null)
            {
                if (_phase == Phase.Done) return true;

                var sw = System.Diagnostics.Stopwatch.StartNew();
                bool unbounded = double.IsPositiveInfinity(budgetMs) || budgetMs >= 1e9;

                while (_phase != Phase.Done)
                {
                    switch (_phase)
                    {
                        case Phase.Init:
                        {
                            var validList = new List<string>();
                            if (_request?.scanFolders != null)
                            {
                                foreach (var raw in _request.scanFolders)
                                {
                                    var trimmed = (raw ?? "").Trim().Replace('\\', '/').TrimEnd('/');
                                    if (string.IsNullOrEmpty(trimmed)) continue;
                                    if (AssetDatabase.IsValidFolder(trimmed))
                                    {
                                        validList.Add(trimmed);
                                    }
                                    else
                                    {
                                        _delta.warnings.Add($"Folder not found in Unity project (skipped): '{trimmed}'");
                                    }
                                }
                            }
                            _validFolders = validList.Count > 0 ? validList.ToArray() : new[] { "Assets" };
                            _delta.scanFolders.AddRange(_validFolders);

                            Report(0.02f, "[1/4] Finding Sprites...", onProgress);
                            _texGuids = AssetDatabase.FindAssets("t:Sprite", _validFolders).Distinct().ToArray();
                            _index = 0;
                            _phase = Phase.Sprites;
                            if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            break;
                        }

                        case Phase.Sprites:
                        {
                            while (_index < _texGuids.Length)
                            {
                                int i = _index++;
                                var guid = _texGuids[i];
                                var path = AssetDatabase.GUIDToAssetPath(guid);
                                if (string.IsNullOrEmpty(path)) continue;

                                if (i == 0 || (i & 15) == 0 || i == _texGuids.Length - 1)
                                {
                                    var p = 0.02f + 0.22f * ((float)(i + 1) / Math.Max(1, _texGuids.Length));
                                    Report(p, $"[1/4] Checking Sprites ({i + 1}/{_texGuids.Length}): {Path.GetFileName(path)}", onProgress);
                                }

                                _currentScannedGuids.Add(guid);
                                bool wasKnown = _prevHashes.ContainsKey(guid);
                                if (IsUnchanged(guid, path, out var hash) &&
                                    _knownSpriteIdsByGuid.TryGetValue(guid, out var knownIds) &&
                                    knownIds != null && knownIds.Count > 0)
                                {
                                    _delta.stats.unchanged++;
                                    if (knownIds.Count == 1 && knownIds[0] == $"unity_spr_{guid}")
                                    {
                                        _spriteIdByKey[guid] = knownIds[0];
                                    }
                                    _knownAtlasIdsByGuid.TryGetValue(guid, out var knownPsdAtlases);
                                    _recordsByGuid[guid] = new SyncedAssetRecordDto
                                    {
                                        guid = guid,
                                        assetPath = path,
                                        kind = "sprite",
                                        unityDependencyHash = hash,
                                        dependencyGuids = new List<string>(),
                                        producedSpriteIds = new List<string>(knownIds),
                                        producedAtlasIds = knownPsdAtlases != null && knownPsdAtlases.Count > 0 ? new List<string>(knownPsdAtlases) : null
                                    };
                                    TrackRasterPathIfNeeded(path, guid, false);
                                }
                                else
                                {
                                    int beforeCount = _tempCatalog.sprites.Count;
                                    var importer = AssetImporter.GetAtPath(path) as TextureImporter;
                                    if (importer != null)
                                    {
                                        if (importer.textureType != TextureImporterType.Sprite)
                                        {
                                            if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                                            continue;
                                        }
                                        if (importer.spriteImportMode == SpriteImportMode.Multiple)
                                        {
                                            foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(path))
                                            {
                                                if (obj is Sprite subSp) RegisterOrResolveSprite(subSp, _tempCatalog, _spriteIdByKey);
                                            }
                                        }
                                        else
                                        {
                                            var sprite = AssetDatabase.LoadAssetAtPath<Sprite>(path);
                                            if (sprite != null) RegisterOrResolveSprite(sprite, _tempCatalog, _spriteIdByKey);
                                        }
                                    }
                                    else
                                    {
                                        foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(path))
                                        {
                                            if (obj is Sprite subSp) RegisterOrResolveSprite(subSp, _tempCatalog, _spriteIdByKey);
                                        }
                                    }

                                    var produced = new List<string>();
                                    for (int k = beforeCount; k < _tempCatalog.sprites.Count; k++)
                                    {
                                        if (string.Equals(_tempCatalog.sprites[k].unityGuid, guid, StringComparison.OrdinalIgnoreCase))
                                        {
                                            produced.Add(_tempCatalog.sprites[k].id);
                                        }
                                    }

                                    _changedGuids.Add(guid);
                                    if (wasKnown) _delta.stats.modified++; else _delta.stats.added++;
                                    TrackRasterPathIfNeeded(path, guid, true);

                                    _recordsByGuid[guid] = new SyncedAssetRecordDto
                                    {
                                        guid = guid,
                                        assetPath = path,
                                        kind = "sprite",
                                        unityDependencyHash = hash,
                                        dependencyGuids = new List<string>(),
                                        producedSpriteIds = produced
                                    };
                                }

                                if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            }

                            Report(0.25f, "[2/4] Checking Fonts & TMP Font Assets...", onProgress);
                            _tmpGuids = AssetDatabase.FindAssets("t:TMP_FontAsset", _validFolders).Distinct().ToArray();
                            _index = 0;
                            _phase = Phase.TmpFontsScan;
                            if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            break;
                        }

                        case Phase.TmpFontsScan:
                        {
                            while (_index < _tmpGuids.Length)
                            {
                                int i = _index++;
                                var tmpGuid = _tmpGuids[i];
                                var tmpPath = AssetDatabase.GUIDToAssetPath(tmpGuid);
                                if (string.IsNullOrEmpty(tmpPath)) continue;
                                _currentScannedGuids.Add(tmpGuid);

                                bool tmpUnchanged = IsUnchanged(tmpGuid, tmpPath, out var tmpHash);
                                var tmpAsset = AssetDatabase.LoadAssetAtPath<TMP_FontAsset>(tmpPath);
                                string sourceFontGuid = null;
                                if (tmpAsset != null && tmpAsset.sourceFontFile != null)
                                {
                                    var fontPath = AssetDatabase.GetAssetPath(tmpAsset.sourceFontFile);
                                    sourceFontGuid = AssetDatabase.AssetPathToGUID(fontPath);
                                    if (!string.IsNullOrEmpty(sourceFontGuid))
                                    {
                                        _tmpAssetBySourceFontGuid[sourceFontGuid] = tmpGuid;
                                    }
                                }

                                if (!tmpUnchanged)
                                {
                                    _changedGuids.Add(tmpGuid);
                                    if (!string.IsNullOrEmpty(sourceFontGuid))
                                    {
                                        _dirtySourceFontGuids.Add(sourceFontGuid);
                                    }
                                }
                                else
                                {
                                    _recordsByGuid[tmpGuid] = new SyncedAssetRecordDto
                                    {
                                        guid = tmpGuid,
                                        assetPath = tmpPath,
                                        kind = "tmpFont",
                                        unityDependencyHash = tmpHash,
                                        dependencyGuids = !string.IsNullOrEmpty(sourceFontGuid) ? new List<string> { sourceFontGuid } : new List<string>(),
                                        producedFontIds = _knownFontIdsByGuid.TryGetValue(tmpGuid, out var kf) ? new List<string>(kf) : null
                                    };
                                }

                                if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            }

                            _fontGuids = AssetDatabase.FindAssets("t:Font", _validFolders).Distinct().ToArray();
                            _index = 0;
                            _phase = Phase.Fonts;
                            if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            break;
                        }

                        case Phase.Fonts:
                        {
                            while (_index < _fontGuids.Length)
                            {
                                int i = _index++;
                                var guid = _fontGuids[i];
                                var path = AssetDatabase.GUIDToAssetPath(guid);
                                var ext = Path.GetExtension(path).ToLowerInvariant();
                                if (ext != ".ttf" && ext != ".otf") continue;

                                _currentScannedGuids.Add(guid);
                                var id = $"unity_font_{guid}";
                                _tmpAssetBySourceFontGuid.TryGetValue(guid, out var tmpGuid);
                                if (!string.IsNullOrEmpty(tmpGuid))
                                {
                                    _fontIdByTmpGuid[tmpGuid] = id;
                                }

                                bool wasKnown = _prevHashes.ContainsKey(guid);
                                bool fontUnchanged = IsUnchanged(guid, path, out var hash);
                                if (!_dirtySourceFontGuids.Contains(guid) &&
                                    fontUnchanged &&
                                    _knownFontIdsByGuid.TryGetValue(guid, out var knownFonts) &&
                                    knownFonts != null && knownFonts.Count > 0)
                                {
                                    _delta.stats.unchanged++;
                                    _recordsByGuid[guid] = new SyncedAssetRecordDto
                                    {
                                        guid = guid,
                                        assetPath = path,
                                        kind = "font",
                                        unityDependencyHash = hash,
                                        dependencyGuids = !string.IsNullOrEmpty(tmpGuid) ? new List<string> { tmpGuid } : new List<string>(),
                                        producedFontIds = new List<string>(knownFonts)
                                    };
                                }
                                else
                                {
                                    var baseName = Path.GetFileNameWithoutExtension(path);
                                    _tempCatalog.fonts.Add(new FontAssetDto
                                    {
                                        id = id,
                                        name = baseName,
                                        familyName = SanitizeFamilyName(baseName),
                                        path = path,
                                        format = ext == ".otf" ? "otf" : "ttf",
                                        unityFontGuid = guid,
                                        unityTmpFontAssetGuid = tmpGuid,
                                        unityAssetPath = path,
                                        source = "unity-sync"
                                    });

                                    _changedGuids.Add(guid);
                                    if (wasKnown) _delta.stats.modified++; else _delta.stats.added++;
                                    _recordsByGuid[guid] = new SyncedAssetRecordDto
                                    {
                                        guid = guid,
                                        assetPath = path,
                                        kind = "font",
                                        unityDependencyHash = hash,
                                        dependencyGuids = !string.IsNullOrEmpty(tmpGuid) ? new List<string> { tmpGuid } : new List<string>(),
                                        producedFontIds = new List<string> { id }
                                    };
                                }

                                if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            }

                            _index = 0;
                            _phase = Phase.TmpFontsFallback;
                            if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            break;
                        }

                        case Phase.TmpFontsFallback:
                        {
                            while (_index < _tmpGuids.Length)
                            {
                                var tmpGuid = _tmpGuids[_index++];
                                var tmpPath = AssetDatabase.GUIDToAssetPath(tmpGuid);
                                if (string.IsNullOrEmpty(tmpPath)) continue;
                                var tmpHash = AssetDatabase.GetAssetDependencyHash(tmpPath).ToString();

                                if (_fontIdByTmpGuid.ContainsKey(tmpGuid))
                                {
                                    if (!_recordsByGuid.ContainsKey(tmpGuid))
                                    {
                                        _recordsByGuid[tmpGuid] = new SyncedAssetRecordDto
                                        {
                                            guid = tmpGuid,
                                            assetPath = tmpPath,
                                            kind = "tmpFont",
                                            unityDependencyHash = tmpHash,
                                            dependencyGuids = CollectDirectDependencyGuids(tmpPath, tmpGuid)
                                        };
                                    }
                                    continue;
                                }

                                bool wasKnown = _prevHashes.ContainsKey(tmpGuid);
                                if (IsUnchanged(tmpGuid, tmpPath, out _) &&
                                    _knownFontIdsByGuid.TryGetValue(tmpGuid, out var knownTmpFonts) &&
                                    knownTmpFonts != null && knownTmpFonts.Count > 0)
                                {
                                    _fontIdByTmpGuid[tmpGuid] = knownTmpFonts[0];
                                    _delta.stats.unchanged++;
                                    continue;
                                }

                                var tmpAsset = AssetDatabase.LoadAssetAtPath<TMP_FontAsset>(tmpPath);
                                if (tmpAsset != null)
                                {
                                    var fid = RegisterOrResolveFont(tmpAsset, _tempCatalog, _fontIdByTmpGuid);
                                    _changedGuids.Add(tmpGuid);
                                    if (wasKnown) _delta.stats.modified++; else _delta.stats.added++;
                                    _recordsByGuid[tmpGuid] = new SyncedAssetRecordDto
                                    {
                                        guid = tmpGuid,
                                        assetPath = tmpPath,
                                        kind = "tmpFont",
                                        unityDependencyHash = tmpHash,
                                        dependencyGuids = CollectDirectDependencyGuids(tmpPath, tmpGuid),
                                        producedFontIds = !string.IsNullOrEmpty(fid) ? new List<string> { fid } : null
                                    };
                                }

                                if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            }

                            Report(0.32f, "[3/4] Checking SpriteAtlases...", onProgress);
                            _atlasGuids = AssetDatabase.FindAssets("t:SpriteAtlas", _validFolders).Distinct().ToArray();
                            _index = 0;
                            _phase = Phase.Atlases;
                            if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            break;
                        }

                        case Phase.Atlases:
                        {
                            while (_index < _atlasGuids.Length)
                            {
                                var atlasGuid = _atlasGuids[_index++];
                                var atlasPath = AssetDatabase.GUIDToAssetPath(atlasGuid);
                                if (string.IsNullOrEmpty(atlasPath)) continue;
                                _currentScannedGuids.Add(atlasGuid);

                                var depGuids = CollectDirectDependencyGuids(atlasPath, atlasGuid);
                                bool anyDepChanged = depGuids.Any(d => _changedGuids.Contains(d));
                                bool wasKnown = _prevHashes.ContainsKey(atlasGuid);

                                bool atlasUnchanged = IsUnchanged(atlasGuid, atlasPath, out var hash);
                                if (!anyDepChanged &&
                                    atlasUnchanged &&
                                    _knownAtlasIdsByGuid.TryGetValue(atlasGuid, out var knownAtlases) &&
                                    knownAtlases != null && knownAtlases.Count > 0)
                                {
                                    _delta.stats.unchanged++;
                                    _recordsByGuid[atlasGuid] = new SyncedAssetRecordDto
                                    {
                                        guid = atlasGuid,
                                        assetPath = atlasPath,
                                        kind = "atlas",
                                        unityDependencyHash = hash,
                                        dependencyGuids = depGuids,
                                        producedAtlasIds = new List<string>(knownAtlases)
                                    };
                                }
                                else
                                {
                                    var atlas = AssetDatabase.LoadAssetAtPath<SpriteAtlas>(atlasPath);
                                    if (atlas != null)
                                    {
                                        var memberIds = new HashSet<string>(StringComparer.Ordinal);
                                        var packableFolderGuids = new HashSet<string>(depGuids, StringComparer.OrdinalIgnoreCase);

                                        UnityEngine.Object[] packables = null;
                                        try { packables = atlas.GetPackables(); } catch { /* ignore */ }
                                        if (packables != null)
                                        {
                                            foreach (var obj in packables)
                                            {
                                                if (obj != null)
                                                {
                                                    var pPath = AssetDatabase.GetAssetPath(obj);
                                                    var pGuid = !string.IsNullOrEmpty(pPath) ? AssetDatabase.AssetPathToGUID(pPath) : null;
                                                    if (!string.IsNullOrEmpty(pGuid) && !string.Equals(pGuid, atlasGuid, StringComparison.OrdinalIgnoreCase))
                                                    {
                                                        packableFolderGuids.Add(pGuid);
                                                    }
                                                }
                                                CollectSpritesFromPackable(obj, _tempCatalog, _spriteIdByKey, memberIds);
                                            }
                                        }

                                        string masterAtlasId = null;
                                        try
                                        {
                                            var so = new SerializedObject(atlas);
                                            var masterProp = so.FindProperty("m_MasterAtlas");
                                            if (masterProp != null && masterProp.objectReferenceValue is SpriteAtlas masterAtlas)
                                            {
                                                var masterPath = AssetDatabase.GetAssetPath(masterAtlas);
                                                var masterGuid = AssetDatabase.AssetPathToGUID(masterPath);
                                                if (!string.IsNullOrEmpty(masterGuid))
                                                {
                                                    masterAtlasId = $"unity_atlas_{masterGuid}";
                                                    packableFolderGuids.Add(masterGuid);
                                                }
                                            }

                                            var packedProp = so.FindProperty("m_PackedSprites");
                                            if (packedProp != null && packedProp.isArray)
                                            {
                                                for (int k = 0; k < packedProp.arraySize; k++)
                                                {
                                                    var elem = packedProp.GetArrayElementAtIndex(k);
                                                    if (elem?.objectReferenceValue is Sprite packedSp)
                                                    {
                                                        var sid = RegisterOrResolveSprite(packedSp, _tempCatalog, _spriteIdByKey);
                                                        if (!string.IsNullOrEmpty(sid)) memberIds.Add(sid);
                                                    }
                                                }
                                            }
                                        }
                                        catch { /* ignore */ }

                                        var spriteNameLookup = new Dictionary<string, string>(StringComparer.Ordinal);
                                        foreach (var s in _tempCatalog.sprites) spriteNameLookup[s.id] = s.name;
                                        var sortedMembers = memberIds
                                            .OrderBy(id => spriteNameLookup.TryGetValue(id, out var n) ? n : id, StringComparer.OrdinalIgnoreCase)
                                            .ToList();

                                        var atlasId = $"unity_atlas_{atlasGuid}";
                                        _tempCatalog.spriteAtlases.Add(new SpriteAtlasAssetDto
                                        {
                                            id = atlasId,
                                            name = !string.IsNullOrEmpty(atlas.name) ? atlas.name : Path.GetFileNameWithoutExtension(atlasPath),
                                            path = atlasPath,
                                            unityGuid = atlasGuid,
                                            unityAssetPath = atlasPath,
                                            spriteIds = sortedMembers,
                                            isVariant = atlas.isVariant ? (bool?)true : null,
                                            masterAtlasId = masterAtlasId,
                                            source = "unity-sync"
                                        });

                                        _changedGuids.Add(atlasGuid);
                                        if (wasKnown) _delta.stats.modified++; else _delta.stats.added++;
                                        _recordsByGuid[atlasGuid] = new SyncedAssetRecordDto
                                        {
                                            guid = atlasGuid,
                                            assetPath = atlasPath,
                                            kind = "atlas",
                                            unityDependencyHash = hash,
                                            dependencyGuids = packableFolderGuids.OrderBy(g => g, StringComparer.OrdinalIgnoreCase).ToList(),
                                            producedAtlasIds = new List<string> { atlasId }
                                        };
                                    }
                                }

                                if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            }

                            Report(0.36f, "[4/4] Checking UI Prefabs...", onProgress);
                            _prefabGuids = AssetDatabase.FindAssets("t:Prefab", _validFolders).Distinct().ToArray();
                            _index = 0;
                            _phase = Phase.Prefabs;
                            if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            break;
                        }

                        case Phase.Prefabs:
                        {
                            while (_index < _prefabGuids.Length)
                            {
                                int i = _index++;
                                var guid = _prefabGuids[i];
                                var path = AssetDatabase.GUIDToAssetPath(guid);
                                if (string.IsNullOrEmpty(path)) continue;

                                var p = 0.36f + 0.58f * ((float)(i + 1) / Math.Max(1, _prefabGuids.Length));
                                Report(p, $"[4/4] Syncing UI Prefabs ({i + 1}/{_prefabGuids.Length} checked, {_tempCatalog.prefabs.Count} updated): {Path.GetFileName(path)}", onProgress);

                                _currentScannedGuids.Add(guid);
                                bool wasKnown = _prevHashes.ContainsKey(guid);

                                if (IsUnchanged(guid, path, out var hash))
                                {
                                    _knownPrefabIdsByGuid.TryGetValue(guid, out var knownPrefabs);
                                    if (knownPrefabs != null && knownPrefabs.Count > 0)
                                    {
                                        _delta.stats.unchanged++;
                                        _recordsByGuid[guid] = new SyncedAssetRecordDto
                                        {
                                            guid = guid,
                                            assetPath = path,
                                            kind = "prefab",
                                            unityDependencyHash = hash,
                                            dependencyGuids = CollectDirectDependencyGuids(path, guid),
                                            producedPrefabIds = new List<string>(knownPrefabs)
                                        };
                                    }
                                    else
                                    {
                                        _recordsByGuid[guid] = new SyncedAssetRecordDto
                                        {
                                            guid = guid,
                                            assetPath = path,
                                            kind = "other",
                                            unityDependencyHash = hash,
                                            dependencyGuids = new List<string>()
                                        };
                                    }
                                }
                                else
                                {
                                    var prefabRoot = AssetDatabase.LoadAssetAtPath<GameObject>(path);
                                    if (prefabRoot != null)
                                    {
                                        bool hasUiRoot = prefabRoot.GetComponent<RectTransform>() != null ||
                                                         prefabRoot.GetComponentInChildren<Canvas>(true) != null;
                                        if (!hasUiRoot)
                                        {
                                            if (_knownPrefabIdsByGuid.TryGetValue(guid, out var oldPrefabIds) && oldPrefabIds != null && oldPrefabIds.Count > 0)
                                            {
                                                _delta.removedGuids.Add(guid);
                                                _delta.stats.removed++;
                                            }
                                            _recordsByGuid[guid] = new SyncedAssetRecordDto
                                            {
                                                guid = guid,
                                                assetPath = path,
                                                kind = "other",
                                                unityDependencyHash = hash,
                                                dependencyGuids = new List<string>()
                                            };
                                        }
                                        else
                                        {
                                            GameObject loaded = null;
                                            try
                                            {
                                                loaded = PrefabUtility.LoadPrefabContents(path);
                                                var dto = SerializePrefab(loaded, guid, path, _tempCatalog, _spriteIdByKey, _fontIdByTmpGuid);
                                                if (dto != null)
                                                {
                                                    _tempCatalog.prefabs.Add(dto);
                                                    _changedGuids.Add(guid);
                                                    if (wasKnown && _knownPrefabIdsByGuid.ContainsKey(guid)) _delta.stats.modified++;
                                                    else _delta.stats.added++;

                                                    _recordsByGuid[guid] = new SyncedAssetRecordDto
                                                    {
                                                        guid = guid,
                                                        assetPath = path,
                                                        kind = "prefab",
                                                        unityDependencyHash = hash,
                                                        dependencyGuids = CollectDirectDependencyGuids(path, guid),
                                                        producedPrefabIds = new List<string> { dto.id }
                                                    };
                                                }
                                            }
                                            catch (Exception ex)
                                            {
                                                _delta.warnings.Add($"Failed exporting prefab {path}: {ex.Message}");
                                            }
                                            finally
                                            {
                                                if (loaded != null)
                                                {
                                                    PrefabUtility.UnloadPrefabContents(loaded);
                                                }
                                            }
                                        }
                                    }
                                }

                                if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            }

                            _phase = Phase.Finalize;
                            if (!unbounded && sw.Elapsed.TotalMilliseconds >= budgetMs) return false;
                            break;
                        }

                        case Phase.Finalize:
                        {
                            // 3.5 Synthesize virtual SpriteAtlas entries for added/modified multi-layer .psd/.psb files
                            var existingAtlasIds = new HashSet<string>(_tempCatalog.spriteAtlases.Select(a => a.id), StringComparer.Ordinal);
                            var psdGroups = _tempCatalog.sprites
                                .Where(s => !string.IsNullOrEmpty(s.unityGuid) &&
                                            !string.IsNullOrEmpty(s.unityAssetPath) &&
                                            PsdImageExtensions.Contains(Path.GetExtension(s.unityAssetPath)))
                                .GroupBy(s => s.unityGuid, StringComparer.OrdinalIgnoreCase);

                            foreach (var grp in psdGroups)
                            {
                                var members = grp.ToList();
                                if (members.Count <= 1) continue;
                                var atlasId = $"unity_psd_{grp.Key}";
                                if (existingAtlasIds.Contains(atlasId)) continue;
                                var assetPath = members[0].unityAssetPath;
                                _tempCatalog.spriteAtlases.Add(new SpriteAtlasAssetDto
                                {
                                    id = atlasId,
                                    name = Path.GetFileNameWithoutExtension(assetPath),
                                    path = assetPath,
                                    unityGuid = grp.Key,
                                    unityAssetPath = assetPath,
                                    spriteIds = members
                                        .OrderBy(m => m.name, StringComparer.OrdinalIgnoreCase)
                                        .ThenBy(m => m.id, StringComparer.Ordinal)
                                        .Select(m => m.id)
                                        .ToList(),
                                    source = "unity-sync"
                                });
                                existingAtlasIds.Add(atlasId);
                                if (_recordsByGuid.TryGetValue(grp.Key, out var psdRec))
                                {
                                    if (psdRec.producedAtlasIds == null) psdRec.producedAtlasIds = new List<string>();
                                    if (!psdRec.producedAtlasIds.Contains(atlasId)) psdRec.producedAtlasIds.Add(atlasId);
                                }
                            }

                            // Track any externally referenced sprites/fonts pulled in by modified prefabs so they aren't lost
                            var externalReferencedGuids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                            foreach (var sp in _tempCatalog.sprites)
                            {
                                if (!string.IsNullOrEmpty(sp.unityGuid))
                                {
                                    externalReferencedGuids.Add(sp.unityGuid);
                                    TrackRasterPathIfNeeded(sp.unityAssetPath, sp.unityGuid, _changedGuids.Contains(sp.unityGuid));
                                    if (!_recordsByGuid.ContainsKey(sp.unityGuid) && !string.IsNullOrEmpty(sp.unityAssetPath))
                                    {
                                        _recordsByGuid[sp.unityGuid] = new SyncedAssetRecordDto
                                        {
                                            guid = sp.unityGuid,
                                            assetPath = sp.unityAssetPath,
                                            kind = "sprite",
                                            unityDependencyHash = AssetDatabase.GetAssetDependencyHash(sp.unityAssetPath).ToString(),
                                            dependencyGuids = new List<string>(),
                                            producedSpriteIds = new List<string> { sp.id }
                                        };
                                    }
                                    else if (_recordsByGuid.TryGetValue(sp.unityGuid, out var rec) && !_currentScannedGuids.Contains(sp.unityGuid))
                                    {
                                        if (rec.producedSpriteIds == null) rec.producedSpriteIds = new List<string>();
                                        if (!rec.producedSpriteIds.Contains(sp.id)) rec.producedSpriteIds.Add(sp.id);
                                    }
                                }
                            }
                            foreach (var fn in _tempCatalog.fonts)
                            {
                                if (!string.IsNullOrEmpty(fn.unityFontGuid)) externalReferencedGuids.Add(fn.unityFontGuid);
                                if (!string.IsNullOrEmpty(fn.unityTmpFontAssetGuid)) externalReferencedGuids.Add(fn.unityTmpFontAssetGuid);
                            }

                            // 4. Removed GUIDs (present in previous sync state, no longer in scanned folders or referenced)
                            if (!_forceFull)
                            {
                                var removedSet = new HashSet<string>(_delta.removedGuids, StringComparer.OrdinalIgnoreCase);
                                foreach (var prevGuid in _prevHashes.Keys)
                                {
                                    if (!_currentScannedGuids.Contains(prevGuid) &&
                                        !externalReferencedGuids.Contains(prevGuid) &&
                                        removedSet.Add(prevGuid))
                                    {
                                        _delta.removedGuids.Add(prevGuid);
                                        _delta.stats.removed++;
                                    }
                                }
                            }

                            _delta.upsertedSprites = _tempCatalog.sprites;
                            _delta.upsertedFonts = _tempCatalog.fonts;
                            _delta.upsertedSpriteAtlases = _tempCatalog.spriteAtlases;
                            _delta.upsertedTmpStyles = CollectTmpStyleSheets();
                            _delta.upsertedPrefabs = _tempCatalog.prefabs;
                            _delta.assetRecords = _recordsByGuid.Values.OrderBy(r => r.guid, StringComparer.OrdinalIgnoreCase).ToList();
                            if (_tempCatalog.warnings != null && _tempCatalog.warnings.Count > 0)
                            {
                                _delta.warnings.AddRange(_tempCatalog.warnings);
                            }

                            Report(1f, $"Delta ready: +{_delta.stats.added} added, ~{_delta.stats.modified} modified, -{_delta.stats.removed} removed, {_delta.stats.unchanged} unchanged.", onProgress);
                            Result = new IncrementalBuildResult
                            {
                                Delta = _delta,
                                RasterAssetPaths = _rasterPaths
                            };
                            _phase = Phase.Done;
                            return true;
                        }
                    }
                }

                return _phase == Phase.Done;
            }
        }

        /// <summary>
        /// Builds a true incremental sync delta using Unity's AssetDatabase.GetAssetDependencyHash,
        /// serializing only added or modified sprites, fonts, atlases, and UI prefabs while
        /// reporting removed GUIDs and collecting only changed/uncached non-browser textures.
        /// </summary>
        public static IncrementalBuildResult BuildIncrementalDelta(
            IncrementalSyncRequestDto request,
            Func<float, string, bool> onProgress = null)
        {
            var session = new IncrementalDeltaSession(request);
            while (!session.Step(double.PositiveInfinity, onProgress)) { }
            return session.Result;
        }

        private static void CollectSpritesFromPackable(
            UnityEngine.Object packable,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey,
            HashSet<string> memberIds)
        {
            if (packable == null) return;

            if (packable is Sprite directSp)
            {
                var sid = RegisterOrResolveSprite(directSp, catalog, spriteIdByKey);
                if (!string.IsNullOrEmpty(sid)) memberIds.Add(sid);
                return;
            }

            var path = AssetDatabase.GetAssetPath(packable);
            if (string.IsNullOrEmpty(path)) return;

            if (AssetDatabase.IsValidFolder(path))
            {
                var folderSpriteGuids = AssetDatabase.FindAssets("t:Sprite", new[] { path }).Distinct();
                foreach (var guid in folderSpriteGuids)
                {
                    var spPath = AssetDatabase.GUIDToAssetPath(guid);
                    if (string.IsNullOrEmpty(spPath)) continue;
                    RegisterAllSpritesAtPath(spPath, catalog, spriteIdByKey, memberIds);
                }
                return;
            }

            if (packable is Texture2D)
            {
                RegisterAllSpritesAtPath(path, catalog, spriteIdByKey, memberIds);
            }
        }

        private static void RegisterAllSpritesAtPath(
            string assetPath,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey,
            HashSet<string> memberIds)
        {
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            if (importer == null || importer.spriteImportMode == SpriteImportMode.Multiple)
            {
                foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(assetPath))
                {
                    if (obj is Sprite subSp)
                    {
                        var sid = RegisterOrResolveSprite(subSp, catalog, spriteIdByKey);
                        if (!string.IsNullOrEmpty(sid)) memberIds.Add(sid);
                    }
                }
            }
            else
            {
                var sp = AssetDatabase.LoadAssetAtPath<Sprite>(assetPath);
                if (sp != null)
                {
                    var sid = RegisterOrResolveSprite(sp, catalog, spriteIdByKey);
                    if (!string.IsNullOrEmpty(sid)) memberIds.Add(sid);
                }
            }
        }

        /// <summary>
        /// Exports a single Unity Prefab asset path into a self-contained catalog (useful for targeted sync or tests).
        /// </summary>
        public static UnitySyncCatalogDto ExportSinglePrefab(string prefabAssetPath)
        {
            var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."))
                .TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            var catalog = new UnitySyncCatalogDto
            {
                projectPath = projectRoot,
                syncedAt = DateTime.UtcNow.ToString("O"),
                source = "unity-editor"
            };
            var spriteIdByKey = new Dictionary<string, string>();
            var fontIdByTmpGuid = new Dictionary<string, string>();
            var guid = AssetDatabase.AssetPathToGUID(prefabAssetPath);
            if (string.IsNullOrEmpty(guid)) return catalog;

            GameObject loaded = null;
            try
            {
                loaded = PrefabUtility.LoadPrefabContents(prefabAssetPath);
                var dto = SerializePrefab(loaded, guid, prefabAssetPath, catalog, spriteIdByKey, fontIdByTmpGuid);
                if (dto != null) catalog.prefabs.Add(dto);
            }
            catch (Exception ex)
            {
                catalog.warnings.Add($"Failed exporting prefab {prefabAssetPath}: {ex.Message}");
            }
            finally
            {
                if (loaded != null) PrefabUtility.UnloadPrefabContents(loaded);
            }
            catalog.tmpStyles = CollectTmpStyleSheets();
            return catalog;
        }

        private static bool IsBuiltinAssetPath(string assetPath) =>
            !string.IsNullOrEmpty(assetPath) &&
            (assetPath.StartsWith("Resources/unity_builtin_extra", StringComparison.OrdinalIgnoreCase) ||
             assetPath.StartsWith("Library/unity default resources", StringComparison.OrdinalIgnoreCase));

        private static string RegisterOrResolveSprite(
            Sprite sp,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey)
        {
            if (sp == null) return null;

            var assetPath = AssetDatabase.GetAssetPath(sp) ?? "";
            var guid = AssetDatabase.AssetPathToGUID(assetPath) ?? "";
            var isBuiltin = IsBuiltinAssetPath(assetPath) || string.IsNullOrEmpty(guid);
            var importer = !isBuiltin ? AssetImporter.GetAtPath(assetPath) as TextureImporter : null;
            // Treat both TextureImporter Multi-Sprite sheets AND non-TextureImporter multi-subasset files (e.g. .psb/.psd) as multi-sprite!
            var isMulti = !isBuiltin && (importer == null || importer.spriteImportMode == SpriteImportMode.Multiple);

            long localId = 0;
            bool hasLocalId = !isBuiltin && AssetDatabase.TryGetGUIDAndLocalFileIdentifier(sp, out _, out localId) && localId != 0;

            var subName = isBuiltin
                ? sp.name
                : (isMulti ? (hasLocalId ? $"{sp.name}#{localId.ToString(CultureInfo.InvariantCulture)}" : sp.name) : null);

            var key = isBuiltin
                ? $"builtin::{sp.name}"
                : (isMulti ? (hasLocalId ? $"{guid}::{localId.ToString(CultureInfo.InvariantCulture)}" : $"{guid}::{sp.name}") : guid);

            if (spriteIdByKey.TryGetValue(key, out var existingId))
            {
                return existingId;
            }

            var id = isBuiltin
                ? $"unity_builtin_spr_{SanitizeFamilyName(sp.name)}"
                : (isMulti ? $"unity_spr_{guid}_{SanitizeFamilyName(sp.name)}_{(hasLocalId ? localId.ToString(CultureInfo.InvariantCulture) : "0")}" : $"unity_spr_{guid}");

            spriteIdByKey[key] = id;

            int width = sp.rect.width > 0 ? Mathf.RoundToInt(sp.rect.width) : (sp.texture != null ? sp.texture.width : 0);
            int height = sp.rect.height > 0 ? Mathf.RoundToInt(sp.rect.height) : (sp.texture != null ? sp.texture.height : 0);

            SpriteRectDto spriteRect = null;
            if (!isBuiltin && sp.texture != null && sp.rect.width > 0 && sp.rect.height > 0 &&
                (sp.rect.x > 0.5f || sp.rect.y > 0.5f ||
                 sp.rect.width < sp.texture.width - 0.5f ||
                 sp.rect.height < sp.texture.height - 0.5f))
            {
                // Convert Unity bottom-left rect to top-left CSS/SVG pixel coordinates
                float topY = Mathf.Max(0f, sp.texture.height - (sp.rect.y + sp.rect.height));
                spriteRect = new SpriteRectDto
                {
                    x = Vec2Dto.SafeFloat(sp.rect.x),
                    y = Vec2Dto.SafeFloat(topY),
                    width = Vec2Dto.SafeFloat(sp.rect.width),
                    height = Vec2Dto.SafeFloat(sp.rect.height),
                    textureWidth = sp.texture.width,
                    textureHeight = sp.texture.height
                };
            }

            catalog.sprites.Add(new SpriteAssetDto
            {
                id = id,
                name = !string.IsNullOrEmpty(sp.name) ? sp.name : Path.GetFileNameWithoutExtension(assetPath),
                path = assetPath,
                unityGuid = isBuiltin ? null : guid,
                unityAssetPath = assetPath,
                unitySpriteName = subName,
                spriteRect = spriteRect,
                width = width,
                height = height,
                pixelsPerUnit = sp.pixelsPerUnit > 0 ? sp.pixelsPerUnit : 100f,
                border = NineSliceBorderDto.From(sp.border),
                pivot = Vec2Dto.From(new Vector2(
                    sp.rect.width > 0 ? sp.pivot.x / sp.rect.width : 0.5f,
                    sp.rect.height > 0 ? sp.pivot.y / sp.rect.height : 0.5f)),
                source = "unity-sync"
            });

            return id;
        }

        private static string RegisterOrResolveTexture(
            Texture tex,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey)
        {
            if (tex == null) return null;

            var assetPath = AssetDatabase.GetAssetPath(tex) ?? "";
            var guid = AssetDatabase.AssetPathToGUID(assetPath) ?? "";
            var isBuiltin = IsBuiltinAssetPath(assetPath) || string.IsNullOrEmpty(guid);

            // Reuse existing sprite entry if this texture is already indexed by GUID as a Single sprite
            if (!isBuiltin && spriteIdByKey.TryGetValue(guid, out var existingSpriteId))
            {
                return existingSpriteId;
            }

            var key = isBuiltin ? $"builtin_tex::{tex.name}" : $"tex::{guid}";
            if (spriteIdByKey.TryGetValue(key, out var existingTexId))
            {
                return existingTexId;
            }

            var id = isBuiltin
                ? $"unity_builtin_tex_{SanitizeFamilyName(tex.name)}"
                : $"unity_tex_{guid}";
            spriteIdByKey[key] = id;

            catalog.sprites.Add(new SpriteAssetDto
            {
                id = id,
                name = !string.IsNullOrEmpty(tex.name) ? tex.name : Path.GetFileNameWithoutExtension(assetPath),
                path = assetPath,
                unityGuid = isBuiltin ? null : guid,
                unityAssetPath = assetPath,
                unitySpriteName = isBuiltin ? tex.name : null,
                width = tex.width,
                height = tex.height,
                pixelsPerUnit = 100f,
                border = new NineSliceBorderDto(),
                pivot = new Vec2Dto { x = 0.5f, y = 0.5f },
                source = "unity-sync"
            });

            return id;
        }

        private static string RegisterOrResolveFont(
            TMP_FontAsset tmpFont,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> fontIdByTmpGuid)
        {
            if (tmpFont == null) return null;

            var tmpPath = AssetDatabase.GetAssetPath(tmpFont) ?? "";
            var tmpGuid = AssetDatabase.AssetPathToGUID(tmpPath);
            if (string.IsNullOrEmpty(tmpGuid)) return null;

            if (fontIdByTmpGuid.TryGetValue(tmpGuid, out var existingId))
            {
                return existingId;
            }

            string sourceFontPath = null;
            string sourceFontGuid = null;
            string format = "ttf";
            if (tmpFont.sourceFontFile != null)
            {
                sourceFontPath = AssetDatabase.GetAssetPath(tmpFont.sourceFontFile);
            }

            // Static SDF TMP_FontAsset often clears m_SourceFontFile at runtime/build;
            // resolve via serialized creation settings GUID or sibling/project .ttf/.otf match.
            if (string.IsNullOrEmpty(sourceFontPath))
            {
                try
                {
                    var so = new SerializedObject(tmpFont);
                    var guidProp = so.FindProperty("m_CreationSettings.sourceFontFileGUID")
                        ?? so.FindProperty("m_SourceFontFileGUID");
                    var candidateGuid = guidProp?.stringValue;
                    if (!string.IsNullOrEmpty(candidateGuid))
                    {
                        var resolved = AssetDatabase.GUIDToAssetPath(candidateGuid);
                        if (!string.IsNullOrEmpty(resolved) && IsWebFontExtension(Path.GetExtension(resolved)))
                        {
                            sourceFontPath = resolved;
                        }
                    }
                }
                catch
                {
                    // Ignore SerializedObject access errors
                }
            }

            if (string.IsNullOrEmpty(sourceFontPath))
            {
                sourceFontPath = TryFindMatchingSourceFontPath(tmpPath, tmpFont.name);
            }

            if (!string.IsNullOrEmpty(sourceFontPath))
            {
                sourceFontGuid = AssetDatabase.AssetPathToGUID(sourceFontPath);
                var ext = Path.GetExtension(sourceFontPath).ToLowerInvariant();
                if (ext == ".otf") format = "otf";
            }

            var id = $"unity_font_tmp_{tmpGuid}";
            fontIdByTmpGuid[tmpGuid] = id;

            var displayName = !string.IsNullOrEmpty(tmpFont.name) ? tmpFont.name : Path.GetFileNameWithoutExtension(tmpPath);
            catalog.fonts.Add(new FontAssetDto
            {
                id = id,
                name = displayName,
                familyName = SanitizeFamilyName(displayName),
                path = !string.IsNullOrEmpty(sourceFontPath) ? sourceFontPath : tmpPath,
                format = format,
                unityFontGuid = string.IsNullOrEmpty(sourceFontGuid) ? null : sourceFontGuid,
                unityTmpFontAssetGuid = tmpGuid,
                unityAssetPath = !string.IsNullOrEmpty(sourceFontPath) ? sourceFontPath : tmpPath,
                source = "unity-sync"
            });

            return id;
        }

        private static PrefabAssetDto SerializePrefab(
            GameObject root,
            string prefabGuid,
            string assetPath,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey,
            Dictionary<string, string> fontIdByTmpGuid)
        {
            var warnings = new List<string>();
            var transformToId = new Dictionary<Transform, string>();
            int counter = 0;

            bool IsTransientEditorChild(Transform child) =>
                child == null || (child.gameObject.hideFlags & HideFlags.DontSaveInEditor) != 0;

            void AssignIds(Transform tr)
            {
                transformToId[tr] = $"up_{prefabGuid.Substring(0, Math.Min(8, prefabGuid.Length))}_{counter++}";
                for (int i = 0; i < tr.childCount; i++)
                {
                    var child = tr.GetChild(i);
                    if (IsTransientEditorChild(child)) continue;
                    AssignIds(child);
                }
            }
            AssignIds(root.transform);

            var inputTextComponents = new HashSet<TMP_Text>();
            foreach (var inp in root.GetComponentsInChildren<TMP_InputField>(true))
            {
                if (inp != null && inp.textComponent != null)
                {
                    inputTextComponents.Add(inp.textComponent);
                }
            }

            var nodes = new Dictionary<string, UINodeDto>();
            void Walk(Transform tr, string parentId, string hierarchyPath)
            {
                var nodeId = transformToId[tr];
                var rt = tr as RectTransform;
                var go = tr.gameObject;

                var preserved = new UnityPreservedNodeDataDto();
                bool hasPreserved = false;

                if (!string.Equals(go.tag, "Untagged", StringComparison.Ordinal))
                {
                    preserved.tag = go.tag;
                    hasPreserved = true;
                }
                if (go.layer != 5)
                {
                    preserved.layer = go.layer;
                    hasPreserved = true;
                }
                var staticFlags = (int)GameObjectUtility.GetStaticEditorFlags(go);
                if (staticFlags != 0)
                {
                    preserved.staticEditorFlags = staticFlags;
                    hasPreserved = true;
                }

                var cr = go.GetComponent<CanvasRenderer>();
                if (cr != null)
                {
                    preserved.hasCanvasRenderer = true;
                    preserved.cullTransparentMesh = cr.cullTransparentMesh;
                    hasPreserved = true;
                }

                RectTransformDto rtDto;
                if (rt != null)
                {
                    rtDto = new RectTransformDto
                    {
                        anchorMin = Vec2Dto.From(rt.anchorMin),
                        anchorMax = Vec2Dto.From(rt.anchorMax),
                        anchoredPosition = Vec2Dto.From(rt.anchoredPosition),
                        sizeDelta = Vec2Dto.From(rt.sizeDelta),
                        pivot = Vec2Dto.From(rt.pivot),
                        rotationZ = rt.localEulerAngles.z,
                        scale = new Vec2Dto { x = rt.localScale.x, y = rt.localScale.y }
                    };

                    if (Mathf.Abs(rt.localPosition.z) > 0.0001f)
                    {
                        preserved.localPositionZ = rt.localPosition.z;
                        hasPreserved = true;
                    }
                }
                else
                {
                    // Non-RectTransform node (e.g. root controller wrapping a Canvas, or ParticleSystem/Audio anchor).
                    // If it wraps RectTransform children, give it full-stretch web layout bounds so child UI renders
                    // at full canvas size in the Web Editor, while preserved.isNonRectTransform keeps Unity round-trip lossless.
                    bool wrapsUiChildren = tr.GetComponentInChildren<RectTransform>(true) != null;
                    rtDto = new RectTransformDto
                    {
                        anchorMin = wrapsUiChildren ? new Vec2Dto { x = 0f, y = 0f } : new Vec2Dto { x = 0.5f, y = 0.5f },
                        anchorMax = wrapsUiChildren ? new Vec2Dto { x = 1f, y = 1f } : new Vec2Dto { x = 0.5f, y = 0.5f },
                        anchoredPosition = wrapsUiChildren ? new Vec2Dto { x = 0f, y = 0f } : new Vec2Dto { x = tr.localPosition.x, y = tr.localPosition.y },
                        sizeDelta = new Vec2Dto { x = 0f, y = 0f },
                        pivot = new Vec2Dto { x = 0.5f, y = 0.5f },
                        rotationZ = tr.localEulerAngles.z,
                        scale = new Vec2Dto { x = tr.localScale.x, y = tr.localScale.y }
                    };
                    preserved.isNonRectTransform = true;
                    preserved.localPosition = Vec3Dto.From(tr.localPosition);
                    hasPreserved = true;
                }

                var euler = tr.localEulerAngles;
                if (Mathf.Abs(Mathf.DeltaAngle(0f, euler.x)) > 0.001f)
                {
                    preserved.localRotationX = euler.x;
                    hasPreserved = true;
                }
                if (Mathf.Abs(Mathf.DeltaAngle(0f, euler.y)) > 0.001f)
                {
                    preserved.localRotationY = euler.y;
                    hasPreserved = true;
                }
                if (Mathf.Abs(tr.localScale.z - 1f) > 0.0001f)
                {
                    preserved.localScaleZ = tr.localScale.z;
                    hasPreserved = true;
                }

                var nodeDto = new UINodeDto
                {
                    id = nodeId,
                    name = go.name,
                    active = go.activeSelf,
                    parentId = parentId,
                    rectTransform = rtDto
                };

                bool componentsAddedPreserved = ExtractComponents(
                    go,
                    nodeDto,
                    preserved,
                    transformToId,
                    catalog,
                    spriteIdByKey,
                    fontIdByTmpGuid,
                    inputTextComponents);

                if (hasPreserved || componentsAddedPreserved)
                {
                    preserved.unitySourcePath = hierarchyPath;
                    nodeDto.unityPreservedData = preserved;
                }

                for (int i = 0; i < tr.childCount; i++)
                {
                    var child = tr.GetChild(i);
                    if (IsTransientEditorChild(child)) continue;
                    nodeDto.childrenIds.Add(transformToId[child]);
                    Walk(child, nodeId, string.IsNullOrEmpty(hierarchyPath) ? child.name : $"{hierarchyPath}/{child.name}");
                }
                nodes[nodeId] = nodeDto;
            }

            Walk(root.transform, null, "");

            var parts = assetPath.Split('/');
            var category = parts.Length >= 3 ? parts[parts.Length - 3] : "Unity Prefabs";

            return new PrefabAssetDto
            {
                id = $"unity_prefab_{prefabGuid}",
                name = Path.GetFileNameWithoutExtension(assetPath),
                category = category,
                source = "unity-sync",
                unityPrefabGuid = prefabGuid,
                unityAssetPath = assetPath,
                rootNodeId = transformToId[root.transform],
                nodes = nodes,
                importWarnings = warnings.Count > 0 ? warnings : null
            };
        }

        private static bool ExtractComponents(
            GameObject go,
            UINodeDto nodeDto,
            UnityPreservedNodeDataDto preserved,
            Dictionary<Transform, string> transformToId,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey,
            Dictionary<string, string> fontIdByTmpGuid,
            HashSet<TMP_Text> inputTextComponents)
        {
            string ResolveNodeId(Component comp) =>
                comp != null && transformToId.TryGetValue(comp.transform, out var id) ? id : null;

            string ResolveSpriteId(Sprite sp) => RegisterOrResolveSprite(sp, catalog, spriteIdByKey);
            string ResolveTextureId(Texture tx) => RegisterOrResolveTexture(tx, catalog, spriteIdByKey);

            var handledComponents = new HashSet<Component>();
            bool hasPreserved = false;

            void RecordSupportedExtra(string studioType, Component comp, Type expectedBaseType)
            {
                if (comp == null) return;
                handledComponents.Add(comp);

                var json = EditorJsonUtility.ToJson(comp);
                var refs = ExtractObjectRefs(comp, transformToId);
                var actualType = comp.GetType();
                bool isSubclass = actualType != expectedBaseType;

                if (preserved.supportedComponentExtras == null)
                {
                    preserved.supportedComponentExtras = new Dictionary<string, UnitySupportedComponentExtraDto>();
                }
                preserved.supportedComponentExtras[studioType] = new UnitySupportedComponentExtraDto
                {
                    actualTypeName = isSubclass ? actualType.AssemblyQualifiedName : null,
                    scriptGuid = isSubclass ? GetScriptGuid(comp) : null,
                    serializedJson = json,
                    objectRefs = refs.Count > 0 ? refs : null
                };
                hasPreserved = true;

                // Record lightweight persistent UnityEvent summary for UI Studio Inspector visibility
                CollectUnityEventSummaries(studioType, comp, preserved);
            }

            // 1. Image
            var img = go.GetComponent<Image>();
            if (img != null)
            {
                var resolvedSpriteId = ResolveSpriteId(img.sprite);
                string resolvedAtlasId = null;
                if (!string.IsNullOrEmpty(resolvedSpriteId) && catalog.spriteAtlases != null)
                {
                    foreach (var atlasDto in catalog.spriteAtlases)
                    {
                        if (atlasDto.spriteIds != null && atlasDto.spriteIds.Contains(resolvedSpriteId))
                        {
                            resolvedAtlasId = atlasDto.id;
                            break;
                        }
                    }
                }
                var imgObj = JObject.FromObject(new
                {
                    type = "Image",
                    enabled = img.enabled,
                    spriteId = resolvedSpriteId,
                    color = RgbaDto.From(img.color),
                    imageType = img.type.ToString(),
                    preserveAspect = img.preserveAspect,
                    fillCenter = img.fillCenter,
                    pixelsPerUnitMultiplier = img.pixelsPerUnitMultiplier > 0 ? img.pixelsPerUnitMultiplier : 1f,
                    fillMethod = img.fillMethod.ToString(),
                    fillOrigin = img.fillOrigin,
                    fillAmount = img.fillAmount,
                    fillClockwise = img.fillClockwise,
                    raycastTarget = img.raycastTarget,
                    maskable = img.maskable
                });
                if (!string.IsNullOrEmpty(resolvedAtlasId))
                {
                    imgObj["spriteAtlasId"] = resolvedAtlasId;
                }
                nodeDto.components.Add(imgObj);
                RecordSupportedExtra("Image", img, typeof(Image));
            }

            // 2. RawImage
            var rawImg = go.GetComponent<RawImage>();
            if (rawImg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "RawImage",
                    enabled = rawImg.enabled,
                    textureId = ResolveTextureId(rawImg.texture),
                    color = RgbaDto.From(rawImg.color),
                    uvRect = new
                    {
                        x = rawImg.uvRect.x,
                        y = rawImg.uvRect.y,
                        width = rawImg.uvRect.width,
                        height = rawImg.uvRect.height
                    },
                    raycastTarget = rawImg.raycastTarget,
                    maskable = rawImg.maskable
                }));
                RecordSupportedExtra("RawImage", rawImg, typeof(RawImage));
            }

            // 3. TMP_Text
            var tmp = go.GetComponent<TMP_Text>();
            if (tmp != null)
            {
                string fontId = RegisterOrResolveFont(tmp.font, catalog, fontIdByTmpGuid);

                float outlineWidth = 0f;
                Color outlineColor = Color.black;
                var sharedMat = tmp.fontSharedMaterial;
                if (sharedMat != null && sharedMat.HasProperty(ShaderUtilities.ID_OutlineWidth))
                {
                    outlineWidth = sharedMat.GetFloat(ShaderUtilities.ID_OutlineWidth);
                    if (sharedMat.HasProperty(ShaderUtilities.ID_OutlineColor))
                    {
                        outlineColor = sharedMat.GetColor(ShaderUtilities.ID_OutlineColor);
                    }
                }

                var exportedText = tmp.text ?? "";
                if (inputTextComponents != null &&
                    inputTextComponents.Contains(tmp) &&
                    exportedText.EndsWith("\u200B", StringComparison.Ordinal))
                {
                    exportedText = exportedText.Substring(0, exportedText.Length - 1);
                }

                var tmpObj = JObject.FromObject(new
                {
                    type = "TMP_Text",
                    enabled = tmp.enabled,
                    text = exportedText,
                    fontId,
                    fontSize = tmp.fontSize > 0 ? tmp.fontSize : 36f,
                    fontStyle = new
                    {
                        bold = (tmp.fontStyle & FontStyles.Bold) != 0,
                        italic = (tmp.fontStyle & FontStyles.Italic) != 0,
                        underline = (tmp.fontStyle & FontStyles.Underline) != 0,
                        strikethrough = (tmp.fontStyle & FontStyles.Strikethrough) != 0,
                        upperCase = (tmp.fontStyle & FontStyles.UpperCase) != 0,
                        lowerCase = (tmp.fontStyle & FontStyles.LowerCase) != 0,
                        smallCaps = (tmp.fontStyle & FontStyles.SmallCaps) != 0
                    },
                    color = RgbaDto.From(tmp.color),
                    horizontalAlignment = MapTmpHAlign(tmp.horizontalAlignment),
                    verticalAlignment = MapTmpVAlign(tmp.verticalAlignment),
                    wordWrapping = tmp.textWrappingMode == TextWrappingModes.Normal || tmp.textWrappingMode == TextWrappingModes.PreserveWhitespace,
                    textWrappingMode = tmp.textWrappingMode.ToString(),
                    overflowMode = MapTmpOverflow(tmp.overflowMode),
                    characterSpacing = tmp.characterSpacing,
                    lineSpacing = tmp.lineSpacing,
                    autoSize = tmp.enableAutoSizing,
                    fontSizeMin = tmp.fontSizeMin >= 0 ? tmp.fontSizeMin : 18f,
                    fontSizeMax = tmp.fontSizeMax >= 0 ? tmp.fontSizeMax : 72f,
                    outlineWidth = Mathf.Clamp01(outlineWidth),
                    outlineColor = RgbaDto.From(outlineColor),
                    margin = new
                    {
                        left = Vec2Dto.SafeFloat(tmp.margin.x),
                        top = Vec2Dto.SafeFloat(tmp.margin.y),
                        right = Vec2Dto.SafeFloat(tmp.margin.z),
                        bottom = Vec2Dto.SafeFloat(tmp.margin.w)
                    },
                    richText = tmp.richText,
                    raycastTarget = tmp.raycastTarget
                });
                if (tmp.styleSheet != null && tmp.styleSheet != TMP_Settings.defaultStyleSheet)
                {
                    var localStyles = ExtractStylesFromTmpStyleSheet(tmp.styleSheet);
                    if (localStyles != null && localStyles.Count > 0)
                    {
                        tmpObj["styleSheetStyles"] = JObject.FromObject(localStyles);
                    }
                }
                nodeDto.components.Add(tmpObj);
                RecordSupportedExtra("TMP_Text", tmp, typeof(TextMeshProUGUI));
            }

            // 4. Button
            var btn = go.GetComponent<Button>();
            if (btn != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "Button",
                    enabled = btn.enabled,
                    interactable = btn.interactable,
                    transition = MapSelectableTransition(btn.transition),
                    targetGraphicNodeId = ResolveNodeId(btn.targetGraphic),
                    colors = SerializeColorBlock(btn.colors),
                    spriteState = SerializeSpriteState(btn.spriteState, ResolveSpriteId)
                }));
                RecordSupportedExtra("Button", btn, typeof(Button));
            }

            // 5. Toggle
            var toggle = go.GetComponent<Toggle>();
            if (toggle != null)
            {
                var tglObj = JObject.FromObject(new
                {
                    type = "Toggle",
                    enabled = toggle.enabled,
                    interactable = toggle.interactable,
                    isOn = toggle.isOn,
                    transition = MapSelectableTransition(toggle.transition),
                    targetGraphicNodeId = ResolveNodeId(toggle.targetGraphic),
                    graphicNodeId = ResolveNodeId(toggle.graphic),
                    toggleGroupNodeId = ResolveNodeId(toggle.group),
                    colors = SerializeColorBlock(toggle.colors),
                    spriteState = SerializeSpriteState(toggle.spriteState, ResolveSpriteId)
                });
                if (toggle.group != null)
                {
                    tglObj["toggleGroupName"] = toggle.group.name;
                }
                nodeDto.components.Add(tglObj);
                RecordSupportedExtra("Toggle", toggle, typeof(Toggle));
            }

            // 6. ToggleGroup
            var toggleGroup = go.GetComponent<ToggleGroup>();
            if (toggleGroup != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "ToggleGroup",
                    enabled = toggleGroup.enabled,
                    allowSwitchOff = toggleGroup.allowSwitchOff
                }));
                RecordSupportedExtra("ToggleGroup", toggleGroup, typeof(ToggleGroup));
            }

            // 7. Slider
            var slider = go.GetComponent<Slider>();
            if (slider != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "Slider",
                    enabled = slider.enabled,
                    interactable = slider.interactable,
                    direction = slider.direction.ToString(),
                    minValue = slider.minValue,
                    maxValue = slider.maxValue,
                    value = slider.value,
                    wholeNumbers = slider.wholeNumbers,
                    fillRectNodeId = ResolveNodeId(slider.fillRect),
                    handleRectNodeId = ResolveNodeId(slider.handleRect),
                    transition = MapSelectableTransition(slider.transition),
                    targetGraphicNodeId = ResolveNodeId(slider.targetGraphic),
                    colors = SerializeColorBlock(slider.colors),
                    spriteState = SerializeSpriteState(slider.spriteState, ResolveSpriteId)
                }));
                RecordSupportedExtra("Slider", slider, typeof(Slider));
            }

            // 8. TMP_InputField
            var input = go.GetComponent<TMP_InputField>();
            if (input != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "TMP_InputField",
                    enabled = input.enabled,
                    interactable = input.interactable,
                    text = input.text ?? "",
                    placeholderNodeId = ResolveNodeId(input.placeholder),
                    textComponentNodeId = ResolveNodeId(input.textComponent),
                    contentType = MapInputContentType(input.contentType),
                    lineType = input.lineType.ToString(),
                    characterLimit = input.characterLimit,
                    richText = input.richText,
                    customCaretColor = input.customCaretColor,
                    caretColor = RgbaDto.From(input.caretColor),
                    selectionColor = RgbaDto.From(input.selectionColor)
                }));
                RecordSupportedExtra("TMP_InputField", input, typeof(TMP_InputField));
            }

            // 9. TMP_Dropdown
            var dropdown = go.GetComponent<TMP_Dropdown>();
            if (dropdown != null)
            {
                var options = new List<object>();
                if (dropdown.options != null)
                {
                    foreach (var opt in dropdown.options)
                    {
                        options.Add(new
                        {
                            text = opt?.text ?? "",
                            imageId = ResolveSpriteId(opt?.image)
                        });
                    }
                }
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "TMP_Dropdown",
                    enabled = dropdown.enabled,
                    interactable = dropdown.interactable,
                    templateNodeId = ResolveNodeId(dropdown.template),
                    captionTextNodeId = ResolveNodeId(dropdown.captionText),
                    captionImageNodeId = ResolveNodeId(dropdown.captionImage),
                    itemTextNodeId = ResolveNodeId(dropdown.itemText),
                    itemImageNodeId = ResolveNodeId(dropdown.itemImage),
                    value = dropdown.value,
                    options,
                    alphaFadeSpeed = dropdown.alphaFadeSpeed >= 0f ? dropdown.alphaFadeSpeed : 0.15f,
                    transition = MapSelectableTransition(dropdown.transition),
                    targetGraphicNodeId = ResolveNodeId(dropdown.targetGraphic),
                    colors = SerializeColorBlock(dropdown.colors),
                    spriteState = SerializeSpriteState(dropdown.spriteState, ResolveSpriteId)
                }));
                RecordSupportedExtra("TMP_Dropdown", dropdown, typeof(TMP_Dropdown));
            }

            // 10. Scrollbar
            var scrollbar = go.GetComponent<Scrollbar>();
            if (scrollbar != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "Scrollbar",
                    enabled = scrollbar.enabled,
                    interactable = scrollbar.interactable,
                    handleRectNodeId = ResolveNodeId(scrollbar.handleRect),
                    direction = scrollbar.direction.ToString(),
                    value = scrollbar.value,
                    size = scrollbar.size,
                    numberOfSteps = scrollbar.numberOfSteps,
                    transition = MapSelectableTransition(scrollbar.transition),
                    targetGraphicNodeId = ResolveNodeId(scrollbar.targetGraphic),
                    colors = SerializeColorBlock(scrollbar.colors),
                    spriteState = SerializeSpriteState(scrollbar.spriteState, ResolveSpriteId)
                }));
                RecordSupportedExtra("Scrollbar", scrollbar, typeof(Scrollbar));
            }

            // 11. ScrollRect
            var scroll = go.GetComponent<ScrollRect>();
            if (scroll != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "ScrollRect",
                    enabled = scroll.enabled,
                    contentNodeId = ResolveNodeId(scroll.content),
                    viewportNodeId = ResolveNodeId(scroll.viewport),
                    horizontal = scroll.horizontal,
                    vertical = scroll.vertical,
                    movementType = scroll.movementType.ToString(),
                    elasticity = scroll.elasticity,
                    inertia = scroll.inertia,
                    decelerationRate = scroll.decelerationRate,
                    scrollSensitivity = scroll.scrollSensitivity,
                    horizontalScrollbarNodeId = ResolveNodeId(scroll.horizontalScrollbar),
                    verticalScrollbarNodeId = ResolveNodeId(scroll.verticalScrollbar)
                }));
                RecordSupportedExtra("ScrollRect", scroll, typeof(ScrollRect));
            }

            // 12. RectMask2D
            var rectMask = go.GetComponent<RectMask2D>();
            if (rectMask != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "RectMask2D",
                    enabled = rectMask.enabled,
                    padding = NineSliceBorderDto.From(rectMask.padding),
                    softness = new Vec2Dto { x = rectMask.softness.x, y = rectMask.softness.y }
                }));
                RecordSupportedExtra("RectMask2D", rectMask, typeof(RectMask2D));
            }

            // 13. Mask or Coffee.UISoftMask.SoftMask (SoftMask inherits from UnityEngine.UI.Mask)
            var mask = go.GetComponent<Mask>();
            if (mask != null)
            {
                if (IsCoffeeSoftMaskType(mask.GetType()))
                {
                    var smSo = new SerializedObject(mask);
                    int modeIdx = smSo.FindProperty("m_MaskingMode")?.enumValueIndex ?? 0;
                    int dsVal = smSo.FindProperty("m_DownSamplingRate")?.intValue ?? 1;
                    float softMin = smSo.FindProperty("m_SoftnessRange.m_Min")?.floatValue ?? 0f;
                    float softMax = smSo.FindProperty("m_SoftnessRange.m_Max")?.floatValue ?? 1f;
                    float aaThresh = smSo.FindProperty("m_AntiAliasingThreshold")?.floatValue ?? 0f;
                    bool alphaHit = smSo.FindProperty("m_AlphaHitTest")?.boolValue ?? false;

                    nodeDto.components.Add(JObject.FromObject(new
                    {
                        type = "SoftMask",
                        enabled = mask.enabled,
                        showMaskGraphic = mask.showMaskGraphic,
                        maskingMode = MapSoftMaskMode(modeIdx),
                        softnessRange = new
                        {
                            min = Mathf.Clamp01(softMin),
                            max = Mathf.Clamp01(softMax)
                        },
                        downSamplingRate = MapSoftMaskDownSampling(dsVal),
                        antiAliasingThreshold = Mathf.Clamp01(aaThresh),
                        alphaHitTest = alphaHit
                    }));
                    RecordSupportedExtra("SoftMask", mask, typeof(Mask));
                }
                else
                {
                    nodeDto.components.Add(JObject.FromObject(new
                    {
                        type = "Mask",
                        enabled = mask.enabled,
                        showMaskGraphic = mask.showMaskGraphic
                    }));
                    RecordSupportedExtra("Mask", mask, typeof(Mask));
                }
            }

            // 13a. Optional Coffee.UISoftMask.SoftMaskable & MaskingShape (reflection/SerializedObject-based, zero hard dependency)
            foreach (var comp in go.GetComponents<Component>())
            {
                if (comp == null || handledComponents.Contains(comp)) continue;
                var ct = comp.GetType();
                if (IsCoffeeSoftMaskableType(ct))
                {
                    var so = new SerializedObject(comp);
                    bool enabledVal = !(comp is Behaviour beh) || beh.enabled;
                    bool ignoreSelf = so.FindProperty("m_IgnoreSelf")?.boolValue ?? false;
                    bool ignoreChildren = so.FindProperty("m_IgnoreChildren")?.boolValue ?? false;
                    float power = so.FindProperty("m_Power")?.floatValue ?? 1f;
                    nodeDto.components.Add(JObject.FromObject(new
                    {
                        type = "SoftMaskable",
                        enabled = enabledVal,
                        ignoreSelf,
                        ignoreChildren,
                        power = Mathf.Clamp(power, 0.1f, 10f)
                    }));
                    RecordSupportedExtra("SoftMaskable", comp, typeof(MonoBehaviour));
                }
                else if (IsCoffeeMaskingShapeType(ct))
                {
                    var so = new SerializedObject(comp);
                    bool enabledVal = !(comp is Behaviour beh) || beh.enabled;
                    int methodIdx = so.FindProperty("m_MaskingMethod")?.enumValueIndex ?? 0;
                    bool showGraphic = so.FindProperty("m_ShowMaskGraphic")?.boolValue ?? false;
                    float softMin = so.FindProperty("m_SoftnessRange.m_Min")?.floatValue ?? 0f;
                    float softMax = so.FindProperty("m_SoftnessRange.m_Max")?.floatValue ?? 1f;
                    float aaThresh = so.FindProperty("m_AntiAliasingThreshold")?.floatValue ?? 0f;
                    bool alphaHit = so.FindProperty("m_AlphaHitTest")?.boolValue ?? false;
                    int raycastIdx = so.FindProperty("m_RaycastMethod")?.enumValueIndex ?? 0;
                    nodeDto.components.Add(JObject.FromObject(new
                    {
                        type = "MaskingShape",
                        enabled = enabledVal,
                        maskingMethod = methodIdx == 1 ? "Subtract" : "Additive",
                        showMaskGraphic = showGraphic,
                        softnessRange = new
                        {
                            min = Mathf.Clamp01(softMin),
                            max = Mathf.Clamp01(softMax)
                        },
                        antiAliasingThreshold = Mathf.Clamp01(aaThresh),
                        alphaHitTest = alphaHit,
                        raycastMethod = MapMaskingShapeRaycast(raycastIdx)
                    }));
                    RecordSupportedExtra("MaskingShape", comp, typeof(MonoBehaviour));
                }
            }

            // 13b. CanvasRenderer
            var cr = go.GetComponent<CanvasRenderer>();
            if (cr != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "CanvasRenderer",
                    enabled = true,
                    cullTransparentMesh = cr.cullTransparentMesh
                }));
            }

            // 14. CanvasGroup
            var cg = go.GetComponent<CanvasGroup>();
            if (cg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "CanvasGroup",
                    enabled = cg.enabled,
                    alpha = cg.alpha,
                    interactable = cg.interactable,
                    blocksRaycasts = cg.blocksRaycasts,
                    ignoreParentGroups = cg.ignoreParentGroups
                }));
                RecordSupportedExtra("CanvasGroup", cg, typeof(CanvasGroup));
            }

            // 15. Nested Canvas (Override Sorting - Advanced Mode)
            var canvas = go.GetComponent<Canvas>();
            if (canvas != null)
            {
                // Read raw serialized m_OverrideSorting & m_SortingOrder via SerializedObject because
                // Canvas.overrideSorting returns false when detached from a parent Canvas in Prefab isolation!
                var cvSo = new SerializedObject(canvas);
                bool overrideSorting = cvSo.FindProperty("m_OverrideSorting")?.boolValue ?? canvas.overrideSorting;
                int sortingOrder = cvSo.FindProperty("m_SortingOrder")?.intValue ?? canvas.sortingOrder;
                bool overridePixelPerfect = cvSo.FindProperty("m_OverridePixelPerfect")?.boolValue ?? canvas.overridePixelPerfect;
                bool pixelPerfect = cvSo.FindProperty("m_PixelPerfect")?.boolValue ?? canvas.pixelPerfect;
                int sortingLayerId = cvSo.FindProperty("m_SortingLayerID")?.intValue ?? canvas.sortingLayerID;
                string layerName = SortingLayer.IDToName(sortingLayerId);
                if (string.IsNullOrEmpty(layerName)) layerName = "Default";
                int additionalShaderChannels = cvSo.FindProperty("m_AdditionalShaderChannelsFlag")?.intValue ?? (int)canvas.additionalShaderChannels;

                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "Canvas",
                    enabled = canvas.enabled,
                    overrideSorting,
                    sortingOrder,
                    sortingLayerName = layerName,
                    overridePixelPerfect,
                    pixelPerfect,
                    additionalShaderChannels
                }));
                RecordSupportedExtra("Canvas", canvas, typeof(Canvas));
            }

            // 16. GraphicRaycaster (Advanced Mode)
            var raycaster = go.GetComponent<GraphicRaycaster>();
            if (raycaster != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "GraphicRaycaster",
                    enabled = raycaster.enabled,
                    ignoreReversedGraphics = raycaster.ignoreReversedGraphics,
                    blockingObjects = raycaster.blockingObjects.ToString(),
                    blockingMask = raycaster.blockingMask.value
                }));
                RecordSupportedExtra("GraphicRaycaster", raycaster, typeof(GraphicRaycaster));
            }

            // 17-22. Unity Layout Components (Advanced Mode)
            var hlg = go.GetComponent<HorizontalLayoutGroup>();
            if (hlg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "HorizontalLayoutGroup",
                    enabled = hlg.enabled,
                    padding = SerializePadding(hlg.padding),
                    spacing = hlg.spacing,
                    childAlignment = hlg.childAlignment.ToString(),
                    reverseArrangement = hlg.reverseArrangement,
                    childControlWidth = hlg.childControlWidth,
                    childControlHeight = hlg.childControlHeight,
                    childScaleWidth = hlg.childScaleWidth,
                    childScaleHeight = hlg.childScaleHeight,
                    childForceExpandWidth = hlg.childForceExpandWidth,
                    childForceExpandHeight = hlg.childForceExpandHeight
                }));
                RecordSupportedExtra("HorizontalLayoutGroup", hlg, typeof(HorizontalLayoutGroup));
            }

            var vlg = go.GetComponent<VerticalLayoutGroup>();
            if (vlg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "VerticalLayoutGroup",
                    enabled = vlg.enabled,
                    padding = SerializePadding(vlg.padding),
                    spacing = vlg.spacing,
                    childAlignment = vlg.childAlignment.ToString(),
                    reverseArrangement = vlg.reverseArrangement,
                    childControlWidth = vlg.childControlWidth,
                    childControlHeight = vlg.childControlHeight,
                    childScaleWidth = vlg.childScaleWidth,
                    childScaleHeight = vlg.childScaleHeight,
                    childForceExpandWidth = vlg.childForceExpandWidth,
                    childForceExpandHeight = vlg.childForceExpandHeight
                }));
                RecordSupportedExtra("VerticalLayoutGroup", vlg, typeof(VerticalLayoutGroup));
            }

            var glg = go.GetComponent<GridLayoutGroup>();
            if (glg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "GridLayoutGroup",
                    enabled = glg.enabled,
                    padding = SerializePadding(glg.padding),
                    cellSize = Vec2Dto.From(glg.cellSize),
                    spacing = Vec2Dto.From(glg.spacing),
                    startCorner = glg.startCorner.ToString(),
                    startAxis = glg.startAxis.ToString(),
                    childAlignment = glg.childAlignment.ToString(),
                    constraint = glg.constraint.ToString(),
                    constraintCount = Mathf.Max(1, glg.constraintCount)
                }));
                RecordSupportedExtra("GridLayoutGroup", glg, typeof(GridLayoutGroup));
            }

            var le = go.GetComponent<LayoutElement>();
            if (le != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "LayoutElement",
                    enabled = le.enabled,
                    ignoreLayout = le.ignoreLayout,
                    minWidth = le.minWidth,
                    minHeight = le.minHeight,
                    preferredWidth = le.preferredWidth,
                    preferredHeight = le.preferredHeight,
                    flexibleWidth = le.flexibleWidth,
                    flexibleHeight = le.flexibleHeight,
                    layoutPriority = le.layoutPriority
                }));
                RecordSupportedExtra("LayoutElement", le, typeof(LayoutElement));
            }

            var csf = go.GetComponent<ContentSizeFitter>();
            if (csf != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "ContentSizeFitter",
                    enabled = csf.enabled,
                    horizontalFit = csf.horizontalFit.ToString(),
                    verticalFit = csf.verticalFit.ToString()
                }));
                RecordSupportedExtra("ContentSizeFitter", csf, typeof(ContentSizeFitter));
            }

            var arf = go.GetComponent<AspectRatioFitter>();
            if (arf != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "AspectRatioFitter",
                    enabled = arf.enabled,
                    aspectMode = arf.aspectMode.ToString(),
                    aspectRatio = arf.aspectRatio > 0 ? arf.aspectRatio : 1f
                }));
                RecordSupportedExtra("AspectRatioFitter", arf, typeof(AspectRatioFitter));
            }

            // -----------------------------------------------------------------
            // Lossless capture of ALL remaining Unity components on this node
            // (custom MonoBehaviours, Shadow, Outline, Animator, AudioSource,
            // ParticleSystem, CanvasScaler, etc.)
            // -----------------------------------------------------------------
            var allComps = go.GetComponents<Component>();
            foreach (var comp in allComps)
            {
                if (comp == null) continue; // Missing script guard
                if (comp is Transform || comp is CanvasRenderer) continue;
                if ((comp.hideFlags & HideFlags.DontSaveInEditor) != 0) continue; // Skip transient [ExecuteAlways] components Unity never saves
                if (handledComponents.Contains(comp)) continue;

                var t = comp.GetType();
                var json = EditorJsonUtility.ToJson(comp);
                var refs = ExtractObjectRefs(comp, transformToId);

                bool isGraphicFx = comp is IMaterialModifier || comp is IMeshModifier || comp is ParticleSystem;

                if (preserved.customComponents == null)
                {
                    preserved.customComponents = new List<UnityPreservedComponentDto>();
                }
                preserved.customComponents.Add(new UnityPreservedComponentDto
                {
                    typeName = t.AssemblyQualifiedName,
                    shortName = t.Name,
                    scriptGuid = GetScriptGuid(comp),
                    serializedJson = json,
                    objectRefs = refs.Count > 0 ? refs : null,
                    isGraphicEffect = isGraphicFx ? true : (bool?)null
                });
                hasPreserved = true;
            }

            return hasPreserved;
        }

        private static string GetScriptGuid(Component comp)
        {
            if (comp is MonoBehaviour mb)
            {
                var ms = MonoScript.FromMonoBehaviour(mb);
                if (ms != null)
                {
                    var path = AssetDatabase.GetAssetPath(ms);
                    if (!string.IsNullOrEmpty(path))
                    {
                        var guid = AssetDatabase.AssetPathToGUID(path);
                        if (!string.IsNullOrEmpty(guid)) return guid;
                    }
                }
            }
            return null;
        }

        private static void CollectUnityEventSummaries(
            string studioType,
            Component comp,
            UnityPreservedNodeDataDto preserved)
        {
            var so = new SerializedObject(comp);
            foreach (var evPropName in KnownUnityEventProperties)
            {
                var evProp = so.FindProperty(evPropName);
                if (evProp == null) continue;
                var callsProp = evProp.FindPropertyRelative("m_PersistentCalls.m_Calls");
                if (callsProp == null || !callsProp.isArray || callsProp.arraySize == 0) continue;

                if (preserved.unityEvents == null)
                {
                    preserved.unityEvents = new List<UnityPreservedEventDto>();
                }
                preserved.unityEvents.Add(new UnityPreservedEventDto
                {
                    componentType = studioType,
                    eventPropertyPath = evPropName,
                    serializedJson = $"persistentCalls:{callsProp.arraySize}"
                });
            }
        }

        private static List<UnityObjectRefBindingDto> ExtractObjectRefs(
            Component comp,
            Dictionary<Transform, string> transformToId)
        {
            var result = new List<UnityObjectRefBindingDto>();
            var so = new SerializedObject(comp);
            var prop = so.GetIterator();
            bool enterChildren = true;

            while (prop.Next(enterChildren))
            {
                if (prop.depth == 0 && SkippedSerializedRoots.Contains(prop.name))
                {
                    enterChildren = false;
                    continue;
                }

                if (prop.propertyType == SerializedPropertyType.String)
                {
                    enterChildren = false;
                    continue;
                }

                if (prop.propertyType == SerializedPropertyType.ObjectReference)
                {
                    enterChildren = false;
                    var obj = prop.objectReferenceValue;
                    if (obj == null) continue;

                    var binding = ClassifyObjectReference(prop.propertyPath, obj, transformToId);
                    if (binding != null)
                    {
                        result.Add(binding);
                    }
                    continue;
                }

                enterChildren = true;
            }

            return result;
        }

        private static UnityObjectRefBindingDto ClassifyObjectReference(
            string propertyPath,
            UnityEngine.Object obj,
            Dictionary<Transform, string> transformToId)
        {
            if (obj == null) return null;

            // 1. Internal prefab GameObject or Component reference
            if (obj is GameObject targetGo)
            {
                if (targetGo != null && transformToId.TryGetValue(targetGo.transform, out var goNodeId))
                {
                    return new UnityObjectRefBindingDto
                    {
                        propertyPath = propertyPath,
                        kind = "node",
                        nodeId = goNodeId
                    };
                }
            }
            else if (obj is Component targetComp)
            {
                if (targetComp != null && transformToId.TryGetValue(targetComp.transform, out var compNodeId))
                {
                    var compType = targetComp.GetType();
                    var sameType = targetComp.gameObject.GetComponents(compType);
                    int idx = Array.IndexOf(sameType, targetComp);
                    return new UnityObjectRefBindingDto
                    {
                        propertyPath = propertyPath,
                        kind = "node",
                        nodeId = compNodeId,
                        componentType = compType.AssemblyQualifiedName,
                        componentIndex = idx >= 0 ? idx : 0
                    };
                }
            }

            // 2. External asset on disk or Unity built-in resource
            var assetPath = AssetDatabase.GetAssetPath(obj) ?? "";
            if (IsBuiltinAssetPath(assetPath) || string.IsNullOrEmpty(assetPath))
            {
                return new UnityObjectRefBindingDto
                {
                    propertyPath = propertyPath,
                    kind = "builtin",
                    assetPath = string.IsNullOrEmpty(assetPath) ? null : assetPath,
                    subAssetName = obj.name,
                    componentType = obj.GetType().AssemblyQualifiedName
                };
            }

            if (AssetDatabase.TryGetGUIDAndLocalFileIdentifier(obj, out string guid, out long localId) &&
                !string.IsNullOrEmpty(guid))
            {
                return new UnityObjectRefBindingDto
                {
                    propertyPath = propertyPath,
                    kind = "asset",
                    assetGuid = guid,
                    localFileId = localId.ToString(CultureInfo.InvariantCulture),
                    assetPath = assetPath,
                    subAssetName = obj.name,
                    componentType = obj.GetType().AssemblyQualifiedName
                };
            }

            return null;
        }

        private static object SerializePadding(RectOffset p) => new
        {
            left = p != null ? p.left : 0,
            right = p != null ? p.right : 0,
            top = p != null ? p.top : 0,
            bottom = p != null ? p.bottom : 0
        };

        /// <summary>
        /// Rasterizes a Unity Texture2D (even when non-readable or GPU-compressed, including
        /// 2D PSD Importer Mosaic textures) into standard PNG bytes via RenderTexture blit.
        /// </summary>
        public static byte[] EncodeTextureToPngBytes(Texture2D source)
        {
            if (source == null || source.width <= 0 || source.height <= 0) return null;
            if (SystemInfo.graphicsDeviceType == UnityEngine.Rendering.GraphicsDeviceType.Null)
            {
                Debug.LogWarning($"[Unity UI Studio] Skipping GPU texture rasterization for '{source.name}' because graphicsDeviceType is Null.");
                return null;
            }

            RenderTexture prevActive = RenderTexture.active;
            RenderTexture rt = RenderTexture.GetTemporary(
                source.width,
                source.height,
                0,
                RenderTextureFormat.ARGB32,
                RenderTextureReadWrite.sRGB);
            Texture2D readable = null;
            try
            {
                Graphics.Blit(source, rt);
                RenderTexture.active = rt;
                readable = new Texture2D(source.width, source.height, TextureFormat.RGBA32, false, false);
                readable.ReadPixels(new Rect(0, 0, source.width, source.height), 0, 0);
                readable.Apply(false, false);
                return ImageConversion.EncodeToPNG(readable);
            }
            finally
            {
                RenderTexture.active = prevActive;
                if (rt != null) RenderTexture.ReleaseTemporary(rt);
                if (readable != null) UnityEngine.Object.DestroyImmediate(readable);
            }
        }

        /// <summary>
        /// Loads the primary Texture2D (including the compiled Mosaic Texture2D for layered
        /// .psd/.psb ScriptedImporter assets) at the given Unity asset path.
        /// </summary>
        public static Texture2D LoadSourceTextureForAssetPath(string assetPath)
        {
            if (string.IsNullOrEmpty(assetPath)) return null;
            // For layered PSD/PSB files, Sprite.texture returns the exact compiled Mosaic Texture2D
            foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(assetPath))
            {
                if (obj is Sprite sp && sp.texture != null)
                {
                    return sp.texture;
                }
            }
            return AssetDatabase.LoadAssetAtPath<Texture2D>(assetPath);
        }

        /// <summary>
        /// Uploads rasterized PNGs for unique non-browser image assets (.psd, .psb, .tga, .tif, .tiff)
        /// to Bridge Server `PUT /api/unity/asset-cache/:guid` (Tier A exact rendering).
        /// Returns the number of textures successfully uploaded.
        /// </summary>
        public static int ExportNonBrowserTexturesToBridge(
            string bridgeBaseUrl,
            IEnumerable<string> assetPaths)
        {
            if (string.IsNullOrWhiteSpace(bridgeBaseUrl) || assetPaths == null) return 0;

            var baseUrl = bridgeBaseUrl.TrimEnd('/');
            var visitedGuids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            int uploaded = 0;

            foreach (var rawPath in assetPaths)
            {
                if (string.IsNullOrWhiteSpace(rawPath)) continue;
                var ext = Path.GetExtension(rawPath);
                if (!NonBrowserImageExtensions.Contains(ext)) continue;

                var guid = AssetDatabase.AssetPathToGUID(rawPath);
                if (string.IsNullOrEmpty(guid) || !visitedGuids.Add(guid)) continue;

                try
                {
                    var tex = LoadSourceTextureForAssetPath(rawPath);
                    var pngBytes = EncodeTextureToPngBytes(tex);
                    if (pngBytes == null || pngBytes.Length < 24) continue;

                    var putUrl = $"{baseUrl}/api/unity/asset-cache/{guid}";
                    using (var putReq = new UnityWebRequest(putUrl, "PUT"))
                    {
                        putReq.timeout = 60;
                        putReq.uploadHandler = new UploadHandlerRaw(pngBytes);
                        putReq.downloadHandler = new DownloadHandlerBuffer();
                        putReq.SetRequestHeader("Content-Type", "image/png");
                        var op = putReq.SendWebRequest();
                        while (!op.isDone)
                        {
                            System.Threading.Thread.Sleep(2);
                        }
                        if (putReq.result == UnityWebRequest.Result.Success)
                        {
                            uploaded++;
                        }
                        else
                        {
                            Debug.LogWarning($"[Unity UI Studio] Failed to upload raster cache for {rawPath}: {putReq.error}");
                        }
                    }
                }
                catch (Exception ex)
                {
                    Debug.LogWarning($"[Unity UI Studio] Could not rasterize {rawPath}: {ex.Message}");
                }
            }

            return uploaded;
        }

        public static PushOperationHandle PushCatalogToBridge(
            string bridgeBaseUrl,
            UnitySyncCatalogDto catalog,
            Action<bool, string> onDone)
        {
            var url = $"{bridgeBaseUrl.TrimEnd('/')}/api/unity/catalog";
            var json = JsonConvert.SerializeObject(catalog);
            var rawBytes = Encoding.UTF8.GetBytes(json);

            byte[] payloadBytes;
            bool isGzipped = false;
            try
            {
                using (var ms = new MemoryStream())
                {
                    using (var gz = new GZipStream(ms, System.IO.Compression.CompressionLevel.Fastest, leaveOpen: true))
                    {
                        gz.Write(rawBytes, 0, rawBytes.Length);
                    }
                    payloadBytes = ms.ToArray();
                    isGzipped = true;
                }
            }
            catch
            {
                payloadBytes = rawBytes;
            }

            var req = new UnityWebRequest(url, "POST");
            req.timeout = 180;
            req.uploadHandler = new UploadHandlerRaw(payloadBytes);
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("Content-Type", "application/json");
            if (isGzipped)
            {
                req.SetRequestHeader("Content-Encoding", "gzip");
            }

            var rawMb = rawBytes.Length / (1024f * 1024f);
            var sentMb = payloadBytes.Length / (1024f * 1024f);
            var handle = new PushOperationHandle(req)
            {
                RawMegabytes = rawMb,
                CompressedMegabytes = sentMb
            };

            var op = req.SendWebRequest();
            op.completed += _ =>
            {
                handle.IsDone = true;
                bool ok = !handle.IsCancelled && req.result == UnityWebRequest.Result.Success;
                string message;
                if (handle.IsCancelled)
                {
                    message = "Upload cancelled by user.";
                }
                else if (ok)
                {
                    int rasterUploaded = 0;
                    try
                    {
                        var nonBrowserPaths = catalog.sprites
                            .Select(s => s.unityAssetPath)
                            .Where(p => !string.IsNullOrEmpty(p) && NonBrowserImageExtensions.Contains(Path.GetExtension(p)))
                            .Distinct(StringComparer.OrdinalIgnoreCase)
                            .ToList();
                        if (nonBrowserPaths.Count > 0)
                        {
                            rasterUploaded = ExportNonBrowserTexturesToBridge(bridgeBaseUrl, nonBrowserPaths);
                        }
                    }
                    catch (Exception ex)
                    {
                        Debug.LogWarning($"[Unity UI Studio] Non-browser texture cache upload warning: {ex.Message}");
                    }

                    var rasterNote = rasterUploaded > 0 ? $", {rasterUploaded} PSD/raster texture(s) cached" : "";
                    message = $"Synced {catalog.sprites.Count} sprites, {catalog.fonts.Count} fonts, {catalog.prefabs.Count} templates/prefabs{rasterNote} ({rawMb:F1} MB -> {sentMb:F1} MB{(isGzipped ? " gzip" : "")}).";
                }
                else
                {
                    message = FormatBridgeUploadError(bridgeBaseUrl, req);
                }
                req.Dispose();
                onDone?.Invoke(ok, message);
            };
            return handle;
        }

        internal static (byte[] bytes, bool gzipped, int rawLength) SerializeAndCompressJson(object payload)
        {
            var json = JsonConvert.SerializeObject(payload);
            var rawBytes = Encoding.UTF8.GetBytes(json);
            try
            {
                using (var ms = new MemoryStream())
                {
                    using (var gz = new GZipStream(ms, System.IO.Compression.CompressionLevel.Fastest, leaveOpen: true))
                    {
                        gz.Write(rawBytes, 0, rawBytes.Length);
                    }
                    return (ms.ToArray(), true, rawBytes.Length);
                }
            }
            catch
            {
                return (rawBytes, false, rawBytes.Length);
            }
        }

        internal static UnityWebRequest CreateJsonPostRequest(string url, object payload, int timeoutSec, out int rawBytesLen, out int sentBytesLen, out bool isGzipped)
        {
            var (bytes, gz, rawLen) = SerializeAndCompressJson(payload);
            rawBytesLen = rawLen;
            sentBytesLen = bytes.Length;
            isGzipped = gz;

            var req = new UnityWebRequest(url, "POST");
            req.timeout = timeoutSec;
            req.uploadHandler = new UploadHandlerRaw(bytes);
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("Content-Type", "application/json");
            if (gz)
            {
                req.SetRequestHeader("Content-Encoding", "gzip");
            }
            return req;
        }

        /// <summary>
        /// Splits a delta payload into bounded chunks (~8 MB uncompressed JSON per chunk) so
        /// large Unity projects with 1,000+ prefabs never exceed Bridge / V8 payload limits (HTTP 413).
        /// </summary>
        internal static List<object> BuildDeltaChunkObjects(string sessionId, UnitySyncDeltaDto delta, int targetChunkBytes = 8 * 1024 * 1024)
        {
            var chunks = new List<object>();

            // 1. Metadata items: sprites, fonts, atlases, assetRecords (usually small, chunked conservatively)
            const int MetaBatchSize = 500;
            if (delta.upsertedSprites != null && delta.upsertedSprites.Count > 0)
            {
                for (int i = 0; i < delta.upsertedSprites.Count; i += MetaBatchSize)
                {
                    chunks.Add(new
                    {
                        sessionId,
                        upsertedSprites = delta.upsertedSprites.GetRange(i, Math.Min(MetaBatchSize, delta.upsertedSprites.Count - i))
                    });
                }
            }
            if (delta.upsertedFonts != null && delta.upsertedFonts.Count > 0)
            {
                chunks.Add(new
                {
                    sessionId,
                    upsertedFonts = delta.upsertedFonts
                });
            }
            if (delta.upsertedSpriteAtlases != null && delta.upsertedSpriteAtlases.Count > 0)
            {
                chunks.Add(new
                {
                    sessionId,
                    upsertedSpriteAtlases = delta.upsertedSpriteAtlases
                });
            }
            if (delta.assetRecords != null && delta.assetRecords.Count > 0)
            {
                for (int i = 0; i < delta.assetRecords.Count; i += 1000)
                {
                    chunks.Add(new
                    {
                        sessionId,
                        assetRecords = delta.assetRecords.GetRange(i, Math.Min(1000, delta.assetRecords.Count - i))
                    });
                }
            }

            // 2. Prefabs: estimate serialized size per prefab and cap batch count so each chunk stays safely bounded
            const int MaxPrefabsPerChunk = 25;
            if (delta.upsertedPrefabs != null && delta.upsertedPrefabs.Count > 0)
            {
                var currentBatch = new List<PrefabAssetDto>();
                int currentBytes = 0;
                foreach (var prefab in delta.upsertedPrefabs)
                {
                    int estBytes = Math.Max(1024, (prefab.nodes?.Count ?? 1) * 3500);
                    if (currentBatch.Count > 0 && (currentBatch.Count >= MaxPrefabsPerChunk || currentBytes + estBytes > targetChunkBytes))
                    {
                        chunks.Add(new { sessionId, upsertedPrefabs = currentBatch });
                        currentBatch = new List<PrefabAssetDto>();
                        currentBytes = 0;
                    }
                    currentBatch.Add(prefab);
                    currentBytes += estBytes;
                    if (currentBatch.Count >= MaxPrefabsPerChunk || currentBytes >= targetChunkBytes)
                    {
                        chunks.Add(new { sessionId, upsertedPrefabs = currentBatch });
                        currentBatch = new List<PrefabAssetDto>();
                        currentBytes = 0;
                    }
                }
                if (currentBatch.Count > 0)
                {
                    chunks.Add(new { sessionId, upsertedPrefabs = currentBatch });
                }
            }

            return chunks;
        }

        /// <summary>
        /// Non-blocking fire-and-forget progress tick for interactive Unity Editor sessions
        /// (never calls Thread.Sleep on Unity's main thread).
        /// </summary>
        public static void ReportProgressToBridgeAsync(
            string bridgeBaseUrl,
            string jobId,
            float progress,
            string stageLabel,
            string errorMessage = null,
            Action onCancelled = null)
        {
            if (string.IsNullOrWhiteSpace(bridgeBaseUrl) || string.IsNullOrWhiteSpace(jobId)) return;
            try
            {
                var url = $"{bridgeBaseUrl.TrimEnd('/')}/api/unity/sync/jobs/{Uri.EscapeDataString(jobId)}/progress";
                var payload = JsonConvert.SerializeObject(new
                {
                    progress = Mathf.Clamp01(progress),
                    stageLabel = stageLabel ?? "",
                    error = errorMessage
                });
                var body = Encoding.UTF8.GetBytes(payload);
                var req = new UnityWebRequest(url, "POST");
                req.timeout = 5;
                req.uploadHandler = new UploadHandlerRaw(body);
                req.downloadHandler = new DownloadHandlerBuffer();
                req.SetRequestHeader("Content-Type", "application/json");
                var op = req.SendWebRequest();
                op.completed += _ =>
                {
                    bool cancelled = false;
                    try
                    {
                        if (onCancelled != null && req.result == UnityWebRequest.Result.Success)
                        {
                            var text = req.downloadHandler?.text;
                            if (!string.IsNullOrWhiteSpace(text) && text.IndexOf("\"cancelled\":true", StringComparison.OrdinalIgnoreCase) >= 0)
                            {
                                cancelled = true;
                            }
                        }
                    }
                    catch { /* ignore */ }
                    finally
                    {
                        req.Dispose();
                    }
                    if (cancelled)
                    {
                        onCancelled?.Invoke();
                    }
                };
            }
            catch
            {
                // non-fatal progress telemetry
            }
        }

        /// <summary>
        /// Sends a lightweight progress tick to Bridge Server (blocking wait only in batchmode).
        /// </summary>
        public static void ReportProgressToBridge(
            string bridgeBaseUrl,
            string jobId,
            float progress,
            string stageLabel,
            string errorMessage = null)
        {
            if (!Application.isBatchMode)
            {
                ReportProgressToBridgeAsync(bridgeBaseUrl, jobId, progress, stageLabel, errorMessage);
                return;
            }
            if (string.IsNullOrWhiteSpace(bridgeBaseUrl) || string.IsNullOrWhiteSpace(jobId)) return;
            try
            {
                var url = $"{bridgeBaseUrl.TrimEnd('/')}/api/unity/sync/jobs/{Uri.EscapeDataString(jobId)}/progress";
                var payload = JsonConvert.SerializeObject(new
                {
                    progress = Mathf.Clamp01(progress),
                    stageLabel = stageLabel ?? "",
                    error = errorMessage
                });
                var body = Encoding.UTF8.GetBytes(payload);
                using (var req = new UnityWebRequest(url, "POST"))
                {
                    req.timeout = 5;
                    req.uploadHandler = new UploadHandlerRaw(body);
                    req.downloadHandler = new DownloadHandlerBuffer();
                    req.SetRequestHeader("Content-Type", "application/json");
                    var op = req.SendWebRequest();
                    var deadline = DateTime.UtcNow.AddSeconds(5);
                    while (!op.isDone && DateTime.UtcNow < deadline)
                    {
                        System.Threading.Thread.Sleep(2);
                    }
                }
            }
            catch
            {
                // non-fatal progress telemetry
            }
        }

        /// <summary>
        /// Synchronously uploads non-browser raster PNGs (only changed/uncached) and the chunked
        /// gzipped incremental delta payload to Bridge Server (for batchmode CLI runs).
        /// Automatically falls back to single POST `/api/unity/sync/delta` on older Bridge servers.
        /// </summary>
        public static (bool ok, string message) PushDeltaToBridgeSync(
            string bridgeBaseUrl,
            UnitySyncDeltaDto delta,
            IEnumerable<string> rasterAssetPaths,
            Action<float, string> onProgress = null)
        {
            var baseUrl = (bridgeBaseUrl ?? "http://127.0.0.1:4173").TrimEnd('/');
            int rasterUploaded = 0;

            var rasterList = rasterAssetPaths != null
                ? rasterAssetPaths.Where(p => !string.IsNullOrEmpty(p)).Distinct(StringComparer.OrdinalIgnoreCase).ToList()
                : new List<string>();

            if (rasterList.Count > 0)
            {
                onProgress?.Invoke(0.75f, $"Rasterizing {rasterList.Count} non-browser texture(s)...");
                try
                {
                    rasterUploaded = ExportNonBrowserTexturesToBridge(baseUrl, rasterList);
                }
                catch (Exception ex)
                {
                    delta.warnings.Add($"Non-browser texture rasterization warning: {ex.Message}");
                }
            }

            if (delta.stats != null)
            {
                delta.stats.rasterized = rasterUploaded;
            }

            onProgress?.Invoke(0.84f, "Starting chunked delta upload to Studio...");

            // 1. Begin chunked delta session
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

            long totalRawBytes = 0;
            long totalSentBytes = 0;
            bool usedGzip = false;
            string sessionId = null;

            using (var beginReq = CreateJsonPostRequest($"{baseUrl}/api/unity/sync/delta/begin", beginPayload, 60, out var bRaw, out var bSent, out var bGz))
            {
                totalRawBytes += bRaw;
                totalSentBytes += bSent;
                usedGzip |= bGz;
                var op = beginReq.SendWebRequest();
                while (!op.isDone) System.Threading.Thread.Sleep(5);

                if (beginReq.responseCode == 404)
                {
                    // Legacy Bridge Server fallback (single monolithic POST)
                    return PushDeltaMonolithicSync(baseUrl, delta, rasterUploaded, onProgress);
                }
                if (beginReq.result != UnityWebRequest.Result.Success)
                {
                    return (false, FormatBridgeUploadError(baseUrl, beginReq));
                }
                var parsed = JObject.Parse(beginReq.downloadHandler?.text ?? "{}");
                sessionId = parsed.Value<string>("sessionId");
                if (string.IsNullOrEmpty(sessionId))
                {
                    return (false, "Bridge Server did not return a delta upload sessionId.");
                }
            }

            // 2. Upload chunks sequentially
            var chunks = BuildDeltaChunkObjects(sessionId, delta);
            for (int i = 0; i < chunks.Count; i++)
            {
                var p = 0.85f + 0.12f * ((float)(i + 1) / Math.Max(1, chunks.Count));
                onProgress?.Invoke(p, $"Uploading delta chunk {i + 1}/{chunks.Count}...");
                using (var chunkReq = CreateJsonPostRequest($"{baseUrl}/api/unity/sync/delta/chunk", chunks[i], 120, out var cRaw, out var cSent, out var cGz))
                {
                    totalRawBytes += cRaw;
                    totalSentBytes += cSent;
                    usedGzip |= cGz;
                    var op = chunkReq.SendWebRequest();
                    while (!op.isDone) System.Threading.Thread.Sleep(5);
                    if (chunkReq.result != UnityWebRequest.Result.Success)
                    {
                        return (false, FormatBridgeUploadError(baseUrl, chunkReq));
                    }
                }
            }

            // 3. Commit session
            onProgress?.Invoke(0.98f, "Finalizing synced catalog in Studio...");
            using (var commitReq = CreateJsonPostRequest($"{baseUrl}/api/unity/sync/delta/commit", new { sessionId, stats = delta.stats }, 180, out var fRaw, out var fSent, out var fGz))
            {
                totalRawBytes += fRaw;
                totalSentBytes += fSent;
                usedGzip |= fGz;
                var op = commitReq.SendWebRequest();
                while (!op.isDone) System.Threading.Thread.Sleep(5);
                if (commitReq.result != UnityWebRequest.Result.Success)
                {
                    return (false, FormatBridgeUploadError(baseUrl, commitReq));
                }
            }

            var rawMb = totalRawBytes / (1024f * 1024f);
            var sentMb = totalSentBytes / (1024f * 1024f);
            onProgress?.Invoke(1f, "Incremental delta applied.");
            var rasterNote = rasterUploaded > 0 ? $", {rasterUploaded} raster texture(s)" : "";
            var msg = $"Synced +{delta.stats.added} added, ~{delta.stats.modified} modified, -{delta.stats.removed} removed, {delta.stats.unchanged} unchanged{rasterNote} ({rawMb:F2} MB -> {sentMb:F2} MB{(usedGzip ? " gzip" : "")}, {chunks.Count} chunk(s)).";
            return (true, msg);
        }

        private static (bool ok, string message) PushDeltaMonolithicSync(
            string baseUrl,
            UnitySyncDeltaDto delta,
            int rasterUploaded,
            Action<float, string> onProgress)
        {
            onProgress?.Invoke(0.88f, "Compressing & uploading incremental delta to Studio...");
            using (var req = CreateJsonPostRequest($"{baseUrl}/api/unity/sync/delta", delta, 180, out var rawLen, out var sentLen, out var isGzipped))
            {
                var op = req.SendWebRequest();
                while (!op.isDone) System.Threading.Thread.Sleep(5);

                if (req.result == UnityWebRequest.Result.Success)
                {
                    var rawMb = rawLen / (1024f * 1024f);
                    var sentMb = sentLen / (1024f * 1024f);
                    onProgress?.Invoke(1f, "Incremental delta applied.");
                    var rasterNote = rasterUploaded > 0 ? $", {rasterUploaded} raster texture(s)" : "";
                    var msg = $"Synced +{delta.stats.added} added, ~{delta.stats.modified} modified, -{delta.stats.removed} removed, {delta.stats.unchanged} unchanged{rasterNote} ({rawMb:F2} MB -> {sentMb:F2} MB{(isGzipped ? " gzip" : "")}).";
                    return (true, msg);
                }

                return (false, FormatBridgeUploadError(baseUrl, req));
            }
        }

        /// <summary>
        /// Fetches existing sync state from Bridge Server so the Unity Editor Window can also run
        /// incremental syncs using the exact same delta protocol as the Studio app.
        /// </summary>
        public static IncrementalSyncRequestDto FetchSyncRequestFromBridge(
            string bridgeBaseUrl,
            string projectPath,
            string[] scanFolders,
            bool forceFull)
        {
            var reqDto = new IncrementalSyncRequestDto
            {
                bridgeUrl = bridgeBaseUrl,
                scanFolders = (scanFolders ?? new[] { "Assets" }).ToList(),
                forceFull = forceFull
            };
            if (forceFull || string.IsNullOrWhiteSpace(bridgeBaseUrl)) return reqDto;

            try
            {
                var url = $"{bridgeBaseUrl.TrimEnd('/')}/api/unity/sync/state?projectPath={Uri.EscapeDataString(projectPath ?? "")}";
                using (var req = UnityWebRequest.Get(url))
                {
                    req.timeout = 10;
                    var op = req.SendWebRequest();
                    while (!op.isDone) System.Threading.Thread.Sleep(2);
                    if (req.result == UnityWebRequest.Result.Success && !string.IsNullOrWhiteSpace(req.downloadHandler?.text))
                    {
                        var parsed = JsonConvert.DeserializeObject<IncrementalSyncRequestDto>(req.downloadHandler.text);
                        if (parsed != null)
                        {
                            parsed.bridgeUrl = bridgeBaseUrl;
                            parsed.scanFolders = (scanFolders ?? new[] { "Assets" }).ToList();
                            parsed.forceFull = forceFull;
                            return parsed;
                        }
                    }
                }
            }
            catch
            {
                // Fallback to full sync if Bridge state endpoint unreachable
            }
            return reqDto;
        }

        internal static string FormatBridgeUploadError(string bridgeBaseUrl, UnityWebRequest req)
        {
            var code = req.responseCode;
            var body = req.downloadHandler?.text ?? "";

            if (req.result == UnityWebRequest.Result.ConnectionError)
            {
                return $"Could not connect to Unity UI Studio Bridge at '{bridgeBaseUrl}'.\n" +
                       $"• Ensure the Web Studio / Bridge Server is running (npm run dev on port 4173).\n" +
                       $"• Details: {req.error}";
            }

            if (code == 413)
            {
                return $"Bridge Server rejected payload as too large (HTTP 413).\n" +
                       $"• Restart the Bridge Server so it uses the 512 MB limit, or narrow the Asset Folders list to specific UI folders.";
            }

            if (code == 400 && !string.IsNullOrWhiteSpace(body))
            {
                try
                {
                    var obj = JObject.Parse(body);
                    var errTitle = obj.Value<string>("error") ?? "Schema validation failed";
                    var issues = obj["issues"] as JArray;
                    if (issues != null && issues.Count > 0)
                    {
                        var sb = new StringBuilder();
                        sb.AppendLine($"{errTitle} (HTTP 400, {issues.Count} issue(s)):");
                        int max = Math.Min(5, issues.Count);
                        for (int i = 0; i < max; i++)
                        {
                            var iss = issues[i];
                            var p = iss["path"] is JArray arr ? string.Join(".", arr.Select(x => x.ToString())) : "";
                            var m = iss.Value<string>("message") ?? iss.ToString();
                            sb.AppendLine($"• {(string.IsNullOrEmpty(p) ? m : $"{p}: {m}")}");
                        }
                        if (issues.Count > max)
                        {
                            sb.AppendLine($"• ... and {issues.Count - max} more issue(s).");
                        }
                        return sb.ToString().TrimEnd();
                    }
                    return $"{errTitle} (HTTP 400)";
                }
                catch
                {
                    // fallback below
                }
            }

            var snippet = body.Length > 300 ? body.Substring(0, 300) + "..." : body;
            return $"Sync failed ({req.error}, HTTP {code})." +
                   (string.IsNullOrWhiteSpace(snippet) ? "" : $"\nServer response: {snippet}");
        }

        private static object SerializeColorBlock(ColorBlock c) => new
        {
            normalColor = RgbaDto.From(c.normalColor),
            highlightedColor = RgbaDto.From(c.highlightedColor),
            pressedColor = RgbaDto.From(c.pressedColor),
            selectedColor = RgbaDto.From(c.selectedColor),
            disabledColor = RgbaDto.From(c.disabledColor),
            colorMultiplier = c.colorMultiplier > 0 ? c.colorMultiplier : 1f,
            fadeDuration = c.fadeDuration >= 0 ? c.fadeDuration : 0.1f
        };

        private static object SerializeSpriteState(SpriteState s, Func<Sprite, string> resolver) => new
        {
            highlightedSpriteId = resolver(s.highlightedSprite),
            pressedSpriteId = resolver(s.pressedSprite),
            selectedSpriteId = resolver(s.selectedSprite),
            disabledSpriteId = resolver(s.disabledSprite)
        };

        private static string MapSelectableTransition(Selectable.Transition t) => t switch
        {
            Selectable.Transition.None => "None",
            Selectable.Transition.SpriteSwap => "SpriteSwap",
            Selectable.Transition.Animation => "Animation",
            _ => "ColorTint"
        };

        private static string MapTmpHAlign(HorizontalAlignmentOptions h) => h switch
        {
            HorizontalAlignmentOptions.Left => "Left",
            HorizontalAlignmentOptions.Right => "Right",
            HorizontalAlignmentOptions.Justified => "Justified",
            HorizontalAlignmentOptions.Flush => "Flush",
            HorizontalAlignmentOptions.Geometry => "Geometry",
            _ => "Center"
        };

        private static string MapTmpVAlign(VerticalAlignmentOptions v) => v switch
        {
            VerticalAlignmentOptions.Top => "Top",
            VerticalAlignmentOptions.Bottom => "Bottom",
            VerticalAlignmentOptions.Baseline => "Baseline",
            VerticalAlignmentOptions.Capline => "Capline",
            VerticalAlignmentOptions.Geometry => "Geometry",
            _ => "Middle"
        };

        private static string MapTmpOverflow(TextOverflowModes o) => o switch
        {
            TextOverflowModes.Ellipsis => "Ellipsis",
            TextOverflowModes.Truncate => "Truncate",
            TextOverflowModes.Masking => "Masking",
            TextOverflowModes.ScrollRect => "ScrollRect",
            TextOverflowModes.Page => "Page",
            TextOverflowModes.Linked => "Linked",
            _ => "Overflow"
        };

        private static string MapInputContentType(TMP_InputField.ContentType ct) => ct switch
        {
            TMP_InputField.ContentType.Autocorrected => "Autocorrected",
            TMP_InputField.ContentType.IntegerNumber => "IntegerNumber",
            TMP_InputField.ContentType.DecimalNumber => "DecimalNumber",
            TMP_InputField.ContentType.Alphanumeric => "Alphanumeric",
            TMP_InputField.ContentType.Name => "Name",
            TMP_InputField.ContentType.EmailAddress => "EmailAddress",
            TMP_InputField.ContentType.Password => "Password",
            TMP_InputField.ContentType.Pin => "Pin",
            TMP_InputField.ContentType.Custom => "Custom",
            _ => "Standard"
        };

        private static string SanitizeFamilyName(string raw)
        {
            var sb = new StringBuilder();
            foreach (var ch in raw ?? "")
            {
                if (char.IsLetterOrDigit(ch) || ch == '_' || ch == '-') sb.Append(ch);
                else sb.Append('_');
            }
            return sb.Length > 0 ? sb.ToString() : "UnityFont";
        }

        private static bool IsWebFontExtension(string ext) =>
            string.Equals(ext, ".ttf", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(ext, ".otf", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(ext, ".woff2", StringComparison.OrdinalIgnoreCase);

        private static string TryFindMatchingSourceFontPath(string tmpAssetPath, string tmpFontName)
        {
            var rawBase = !string.IsNullOrEmpty(tmpFontName)
                ? tmpFontName
                : Path.GetFileNameWithoutExtension(tmpAssetPath ?? "");
            if (string.IsNullOrEmpty(rawBase)) return null;

            var stripped = Regex.Replace(rawBase, @"\s+SDF(\s+\d+)?$", "", RegexOptions.IgnoreCase).Trim();
            if (string.IsNullOrEmpty(stripped)) stripped = rawBase;

            // 1. Check same directory as the TMP_FontAsset first
            var dir = !string.IsNullOrEmpty(tmpAssetPath) ? Path.GetDirectoryName(tmpAssetPath)?.Replace('\\', '/') : null;
            if (!string.IsNullOrEmpty(dir))
            {
                string[] exts = { ".ttf", ".otf", ".TTF", ".OTF" };
                foreach (var ext in exts)
                {
                    var direct = $"{dir}/{stripped}{ext}";
                    if (!string.IsNullOrEmpty(AssetDatabase.AssetPathToGUID(direct)))
                    {
                        return direct;
                    }
                }
            }

            // 2. Fallback: search project Font assets by exact stripped basename
            var fontGuids = AssetDatabase.FindAssets("t:Font");
            foreach (var fg in fontGuids)
            {
                var fp = AssetDatabase.GUIDToAssetPath(fg);
                if (string.IsNullOrEmpty(fp) || !IsWebFontExtension(Path.GetExtension(fp))) continue;
                var bn = Path.GetFileNameWithoutExtension(fp);
                if (string.Equals(bn, stripped, StringComparison.OrdinalIgnoreCase))
                {
                    return fp;
                }
            }
            return null;
        }

        private static Dictionary<string, TmpTextStyleDefinitionDto> ExtractStylesFromTmpStyleSheet(TMP_StyleSheet sheet)
        {
            if (sheet == null) return null;
            var result = new Dictionary<string, TmpTextStyleDefinitionDto>(StringComparer.OrdinalIgnoreCase);
            try
            {
                var so = new SerializedObject(sheet);
                var listProp = so.FindProperty("m_StyleList");
                if (listProp != null && listProp.isArray)
                {
                    for (int i = 0; i < listProp.arraySize; i++)
                    {
                        var item = listProp.GetArrayElementAtIndex(i);
                        var name = item.FindPropertyRelative("m_Name")?.stringValue;
                        if (string.IsNullOrEmpty(name)) continue;
                        var openDef = item.FindPropertyRelative("m_OpeningDefinition")?.stringValue ?? "";
                        var closeDef = item.FindPropertyRelative("m_ClosingDefinition")?.stringValue ?? "";
                        result[name] = new TmpTextStyleDefinitionDto
                        {
                            name = name,
                            openingDefinition = openDef,
                            closingDefinition = closeDef
                        };
                    }
                }
            }
            catch
            {
                // Ignore malformed style sheets
            }
            return result.Count > 0 ? result : null;
        }

        private static Dictionary<string, TmpTextStyleDefinitionDto> CollectTmpStyleSheets()
        {
            var merged = new Dictionary<string, TmpTextStyleDefinitionDto>(StringComparer.Ordinal);

            void MergeSheet(TMP_StyleSheet sheet)
            {
                var styles = ExtractStylesFromTmpStyleSheet(sheet);
                if (styles == null) return;
                foreach (var kv in styles)
                {
                    merged[kv.Key] = kv.Value;
                }
            }

            // 1. Project TMP_StyleSheet assets (default sheet last so it has highest precedence)
            var defaultSheet = TMP_Settings.defaultStyleSheet;
            var guids = AssetDatabase.FindAssets("t:TMP_StyleSheet");
            var sheets = new List<TMP_StyleSheet>();
            foreach (var g in guids)
            {
                var p = AssetDatabase.GUIDToAssetPath(g);
                if (string.IsNullOrEmpty(p)) continue;
                var sh = AssetDatabase.LoadAssetAtPath<TMP_StyleSheet>(p);
                if (sh != null && sh != defaultSheet)
                {
                    sheets.Add(sh);
                }
            }
            // Apply built-in "Default Style Sheet" first, then other sheets, then TMP_Settings.defaultStyleSheet last
            foreach (var sh in sheets.OrderBy(s => string.Equals(s.name, "Default Style Sheet", StringComparison.OrdinalIgnoreCase) ? 0 : 1))
            {
                MergeSheet(sh);
            }
            if (defaultSheet != null)
            {
                MergeSheet(defaultSheet);
            }

            return merged.Count > 0 ? merged : null;
        }

        private static bool IsCoffeeSoftMaskType(Type t) =>
            t != null && (string.Equals(t.FullName, "Coffee.UISoftMask.SoftMask", StringComparison.Ordinal) ||
                          string.Equals(t.Name, "SoftMask", StringComparison.Ordinal));

        private static bool IsCoffeeSoftMaskableType(Type t) =>
            t != null && (string.Equals(t.FullName, "Coffee.UISoftMask.SoftMaskable", StringComparison.Ordinal) ||
                          string.Equals(t.Name, "SoftMaskable", StringComparison.Ordinal));

        private static bool IsCoffeeMaskingShapeType(Type t) =>
            t != null && (string.Equals(t.FullName, "Coffee.UISoftMask.MaskingShape", StringComparison.Ordinal) ||
                          string.Equals(t.Name, "MaskingShape", StringComparison.Ordinal));

        private static string MapSoftMaskMode(int idx) => idx switch
        {
            1 => "AntiAliasing",
            2 => "Normal",
            _ => "SoftMasking"
        };

        private static string MapSoftMaskDownSampling(int val) => val switch
        {
            0 => "None",
            2 => "x2",
            4 => "x4",
            8 => "x8",
            _ => "x1"
        };

        private static string MapMaskingShapeRaycast(int idx) => idx switch
        {
            1 => "Additive",
            2 => "Subtract",
            3 => "Ignore",
            _ => "Auto"
        };
    }
}
