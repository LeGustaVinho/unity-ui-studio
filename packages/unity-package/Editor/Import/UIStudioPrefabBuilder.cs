using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using TMPro;
using UnityEditor;
using UnityEditor.Events;
using UnityEngine;
using UnityEngine.UI;
using UnityUIStudio.Editor.Schema;
using UnityUIStudio.Runtime;

namespace UnityUIStudio.Editor.Import
{
    public class UIStudioImportOptions
    {
        public string OutputAssetFolder = "Assets/UIStudioGenerated";
        public bool GeneratePreviewScene = true;
    }

    public class UIStudioImportResult
    {
        public UIStudioFlowManifest Manifest;
        public string ManifestAssetPath;
        public string PreviewScenePath;
        public int PrefabsGenerated;
        public int ScreensGenerated;
        public int PopupsGenerated;
        public int AlternativesGenerated;
        public int TransitionsWired;
        public int DirectPrefabsUpdated;
        public int VariantsGenerated;
        public List<string> UpdatedDirectPrefabPaths = new List<string>();
        public List<string> GeneratedVariantPaths = new List<string>();
        public double ElapsedSeconds;
        public List<string> Warnings = new List<string>();
    }

    public class UIStudioLinkedScreenImpact
    {
        public string ScreenId;
        public string ScreenName;
        public string FeatureName;
        public string ScreenKind;
        public string Mode; // "direct" or "variant"
        public string UnityPrefabGuid;
        public string RecordedAssetPath;
        public string ResolvedAssetPath;
        public bool AssetExistsInProject;
        public string VariantOutputPath;
    }

    public class UIStudioImportImpactReport
    {
        public string ProjectName;
        public List<UIStudioLinkedScreenImpact> LinkedScreens = new List<UIStudioLinkedScreenImpact>();
        public int DirectOverwriteCount;
        public int VariantCount;
        public int MissingGuidCount;
        public List<string> DuplicateDirectGuids = new List<string>();
    }

    /// <summary>
    /// 100% deterministic, project-agnostic importer converting a Unity UI Studio manifest
    /// (.uistudio.json or .uistudio.zip) into Unity Prefabs, Sprites (with 9-slice),
    /// Textures, TMP_FontAssets, FlowManifest, and Preview Scene — with lossless restoration
    /// of unityPreservedData (custom scripts, subclasses, Animator, Shadow/Outline, UnityEvents,
    /// Materials, Navigation, Tags, Layers, and 3D transforms).
    /// </summary>
    public static class UIStudioPrefabBuilder
    {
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

        /// <summary>
        /// Fast, read-only pre-flight inspection of an export file (.uistudio.json or .uistudio.zip)
        /// reporting every Screen/Popup linked to an existing Unity Prefab (Direct overwrite or Variant).
        /// </summary>
        public static UIStudioImportImpactReport InspectImportImpact(
            string filePath,
            string outputAssetFolder = "Assets/UIStudioGenerated")
        {
            if (string.IsNullOrWhiteSpace(filePath) || !File.Exists(filePath))
            {
                return null;
            }

            var ext = Path.GetExtension(filePath).ToLowerInvariant();
            string json = null;

            if (ext == ".zip")
            {
                using (var archive = ZipFile.OpenRead(filePath))
                {
                    var entry = archive.GetEntry("manifest.uistudio.json");
                    if (entry == null) return null;
                    using (var stream = entry.Open())
                    using (var reader = new StreamReader(stream))
                    {
                        json = reader.ReadToEnd();
                    }
                }
            }
            else if (ext == ".json")
            {
                json = File.ReadAllText(filePath);
            }
            else
            {
                return null;
            }

            if (string.IsNullOrWhiteSpace(json)) return null;
            var project = JsonConvert.DeserializeObject<UIStudioProjectDto>(json);
            if (project == null || string.IsNullOrEmpty(project.name)) return null;

            return InspectProjectImpact(project, outputAssetFolder);
        }

        public static UIStudioImportImpactReport InspectProjectImpact(
            UIStudioProjectDto project,
            string outputAssetFolder = "Assets/UIStudioGenerated")
        {
            var report = new UIStudioImportImpactReport
            {
                ProjectName = project?.name ?? ""
            };
            if (project == null || project.screens == null) return report;

            var projectSlug = UIStudioAssetResolver.SanitizeAssetName(project.name);
            var safeOutFolder = string.IsNullOrWhiteSpace(outputAssetFolder)
                ? "Assets/UIStudioGenerated"
                : outputAssetFolder.TrimEnd('/');
            var rootFolder = $"{safeOutFolder}/{projectSlug}";

            var featureOrder = project.featureOrder != null && project.featureOrder.Count > 0
                ? project.featureOrder
                : (project.features != null ? project.features.Keys.ToList() : new List<string>());

            var directGuidCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            var seenScreens = new HashSet<string>(StringComparer.Ordinal);

            foreach (var featId in featureOrder)
            {
                if (project.features == null || !project.features.TryGetValue(featId, out var feat)) continue;
                var featFolder = $"{rootFolder}/Features/{UIStudioAssetResolver.SanitizeAssetName(feat.name)}";

                foreach (var screenId in feat.screenIds ?? new List<string>())
                {
                    if (!seenScreens.Add(screenId)) continue;
                    if (!project.screens.TryGetValue(screenId, out var sc) || sc?.unityPrefabLink == null) continue;

                    var link = sc.unityPrefabLink;
                    var mode = string.Equals(link.mode, "direct", StringComparison.OrdinalIgnoreCase)
                        ? "direct"
                        : "variant";
                    var resolvedPath = !string.IsNullOrEmpty(link.unityPrefabGuid)
                        ? AssetDatabase.GUIDToAssetPath(link.unityPrefabGuid)
                        : null;
                    bool exists = !string.IsNullOrEmpty(resolvedPath) &&
                                  AssetDatabase.LoadAssetAtPath<GameObject>(resolvedPath) != null;

                    var item = new UIStudioLinkedScreenImpact
                    {
                        ScreenId = sc.id,
                        ScreenName = sc.name,
                        FeatureName = feat.name,
                        ScreenKind = sc.kind ?? "screen",
                        Mode = mode,
                        UnityPrefabGuid = link.unityPrefabGuid,
                        RecordedAssetPath = link.unityAssetPath ?? link.sourcePrefabName,
                        ResolvedAssetPath = exists ? resolvedPath : null,
                        AssetExistsInProject = exists,
                        VariantOutputPath = mode == "variant"
                            ? $"{featFolder}/{UIStudioAssetResolver.SanitizeAssetName(sc.name)}.prefab"
                            : null
                    };

                    report.LinkedScreens.Add(item);
                    if (!exists) report.MissingGuidCount++;

                    if (mode == "direct")
                    {
                        report.DirectOverwriteCount++;
                        if (!string.IsNullOrEmpty(link.unityPrefabGuid))
                        {
                            directGuidCounts.TryGetValue(link.unityPrefabGuid, out int c);
                            directGuidCounts[link.unityPrefabGuid] = c + 1;
                        }
                    }
                    else
                    {
                        report.VariantCount++;
                    }
                }
            }

            foreach (var kv in directGuidCounts)
            {
                if (kv.Value > 1) report.DuplicateDirectGuids.Add(kv.Key);
            }

            return report;
        }

        public static UIStudioImportResult ImportFromFile(
            string filePath,
            UIStudioImportOptions options,
            Action<float, string> onProgress = null)
        {
            if (string.IsNullOrWhiteSpace(filePath))
            {
                throw new ArgumentException("Please select a .uistudio.json or .uistudio.zip export file before importing.");
            }
            if (!File.Exists(filePath))
            {
                throw new FileNotFoundException($"Export file not found on disk: '{filePath}'.", filePath);
            }

            var ext = Path.GetExtension(filePath).ToLowerInvariant();
            if (ext != ".zip" && ext != ".json")
            {
                throw new InvalidOperationException($"Unsupported file format '{ext}'. Expected a '.uistudio.zip' bundle or '.uistudio.json' manifest.");
            }

            string bundleRootDir;
            string manifestJsonPath;
            string tempExtractDir = null;

            if (ext == ".zip")
            {
                onProgress?.Invoke(0.03f, $"Extracting bundle '{Path.GetFileName(filePath)}'...");
                tempExtractDir = Path.Combine(Path.GetTempPath(), $"uistudio_import_{Guid.NewGuid():N}");
                try
                {
                    ZipFile.ExtractToDirectory(filePath, tempExtractDir);
                }
                catch (Exception ex)
                {
                    throw new InvalidOperationException($"Could not extract ZIP archive '{Path.GetFileName(filePath)}': {ex.Message}", ex);
                }
                bundleRootDir = tempExtractDir;
                manifestJsonPath = Path.Combine(tempExtractDir, "manifest.uistudio.json");
                if (!File.Exists(manifestJsonPath))
                {
                    throw new FileNotFoundException(
                        $"Invalid .uistudio.zip archive: 'manifest.uistudio.json' was not found inside '{Path.GetFileName(filePath)}'.",
                        manifestJsonPath);
                }
            }
            else
            {
                bundleRootDir = Path.GetDirectoryName(filePath);
                manifestJsonPath = filePath;
            }

            try
            {
                onProgress?.Invoke(0.07f, $"Parsing manifest '{Path.GetFileName(manifestJsonPath)}'...");
                var json = File.ReadAllText(manifestJsonPath);
                UIStudioProjectDto project;
                try
                {
                    project = JsonConvert.DeserializeObject<UIStudioProjectDto>(json);
                }
                catch (JsonException jex)
                {
                    throw new InvalidOperationException(
                        $"Manifest JSON syntax error in '{Path.GetFileName(manifestJsonPath)}': {jex.Message}", jex);
                }

                if (project == null || string.IsNullOrEmpty(project.name))
                {
                    throw new InvalidOperationException(
                        $"'{Path.GetFileName(manifestJsonPath)}' is not a valid Unity UI Studio project manifest (missing project name/schema).");
                }
                return ImportProject(project, bundleRootDir, options ?? new UIStudioImportOptions(), onProgress);
            }
            finally
            {
                if (!string.IsNullOrEmpty(tempExtractDir) && Directory.Exists(tempExtractDir))
                {
                    try { Directory.Delete(tempExtractDir, true); } catch { /* ignore cleanup errors */ }
                }
            }
        }

        public static UIStudioImportResult ImportProject(
            UIStudioProjectDto project,
            string bundleRootDir,
            UIStudioImportOptions options,
            Action<float, string> onProgress = null)
        {
            var sw = System.Diagnostics.Stopwatch.StartNew();
            var result = new UIStudioImportResult();
            var projectSlug = UIStudioAssetResolver.SanitizeAssetName(project.name);
            var rootFolder = $"{options.OutputAssetFolder.TrimEnd('/')}/{projectSlug}";
            UIStudioAssetResolver.EnsureUnityFolder(rootFolder);

            // Step 1: Resolve Sprites (with 9-slice), Textures & TMP_FontAssets
            onProgress?.Invoke(0.12f, "[1/5] Resolving Sprites (9-slice), Textures & TMP Fonts...");
            var assetResolver = new UIStudioAssetResolver(bundleRootDir, rootFolder);
            assetResolver.ResolveAll(project);
            result.Warnings.AddRange(assetResolver.Warnings);

            // Step 2: Build reusable Templates/Prefabs in topological dependency order
            var prefabAssets = new Dictionary<string, GameObject>();
            var prefabPathById = new Dictionary<string, string>();

            if (project.prefabs != null)
            {
                var orderedIds = TopologicalSortPrefabs(project.prefabs);
                var prefabsDir = $"{rootFolder}/Prefabs";
                UIStudioAssetResolver.EnsureUnityFolder(prefabsDir);

                for (int pi = 0; pi < orderedIds.Count; pi++)
                {
                    var prefabId = orderedIds[pi];
                    var prefabDto = project.prefabs[prefabId];
                    onProgress?.Invoke(
                        0.25f + 0.25f * ((float)(pi + 1) / Math.Max(1, orderedIds.Count)),
                        $"[2/5] Building Templates ({pi + 1}/{orderedIds.Count}): {prefabDto.name}");

                    // If this template came from the local Unity project and still exists by GUID, reuse it intact!
                    if (!string.IsNullOrEmpty(prefabDto.unityPrefabGuid))
                    {
                        var existingPath = AssetDatabase.GUIDToAssetPath(prefabDto.unityPrefabGuid);
                        if (!string.IsNullOrEmpty(existingPath))
                        {
                            var existingPrefab = AssetDatabase.LoadAssetAtPath<GameObject>(existingPath);
                            if (existingPrefab != null)
                            {
                                prefabAssets[prefabId] = existingPrefab;
                                prefabPathById[prefabId] = existingPath;
                                continue;
                            }
                        }
                    }

                    // Otherwise construct deterministic reusable Prefab asset
                    var tempGo = BuildTreeRoot(
                        prefabDto.rootNodeId,
                        prefabDto.nodes,
                        project,
                        assetResolver,
                        prefabAssets,
                        result.Warnings,
                        out _,
                        out var buildHolder);

                    var assetPath = $"{prefabsDir}/{UIStudioAssetResolver.SanitizeAssetName(prefabDto.name)}.prefab";
                    var saved = PrefabUtility.SaveAsPrefabAsset(tempGo, assetPath);
                    UnityEngine.Object.DestroyImmediate(buildHolder != null ? buildHolder : tempGo);

                    prefabAssets[prefabId] = saved;
                    prefabPathById[prefabId] = assetPath;
                    result.PrefabsGenerated++;
                }
            }

            // Step 3: Build Features -> Screens & Popups + Wire Button Transitions
            var manifest = ScriptableObject.CreateInstance<UIStudioFlowManifest>();
            manifest.projectId = project.id;
            manifest.projectName = project.name;
            manifest.schemaVersion = project.schemaVersion;

            var featureOrder = project.featureOrder != null && project.featureOrder.Count > 0
                ? project.featureOrder
                : (project.features != null ? project.features.Keys.ToList() : new List<string>());

            var totalScreens = featureOrder
                .Where(fid => project.features != null && project.features.ContainsKey(fid))
                .Sum(fid => project.features[fid].screenIds?.Count ?? 0);
            int processedScreens = 0;

            foreach (var featId in featureOrder)
            {
                if (project.features == null || !project.features.TryGetValue(featId, out var feat)) continue;
                var featFolder = $"{rootFolder}/Features/{UIStudioAssetResolver.SanitizeAssetName(feat.name)}";
                UIStudioAssetResolver.EnsureUnityFolder(featFolder);

                if (string.IsNullOrEmpty(manifest.entryScreenId) && !string.IsNullOrEmpty(feat.entryScreenId))
                {
                    manifest.entryScreenId = feat.entryScreenId;
                }

                foreach (var screenId in feat.screenIds ?? new List<string>())
                {
                    if (project.screens == null || !project.screens.TryGetValue(screenId, out var screenDto)) continue;
                    processedScreens++;
                    onProgress?.Invoke(
                        0.50f + 0.35f * ((float)processedScreens / Math.Max(1, totalScreens)),
                        $"[3/5] Building Screens & Popups ({processedScreens}/{Math.Max(1, totalScreens)}): {screenDto.name}");

                    var kind = screenDto.kind == "popup" ? UIStudioScreenKind.Popup : UIStudioScreenKind.Screen;
                    var prefabPath = $"{featFolder}/{UIStudioAssetResolver.SanitizeAssetName(screenDto.name)}.prefab";
                    GameObject savedScreenPrefab = null;
                    var link = screenDto.unityPrefabLink;

                    if (link != null && !string.IsNullOrEmpty(link.unityPrefabGuid))
                    {
                        var isDirect = string.Equals(link.mode, "direct", StringComparison.OrdinalIgnoreCase);
                        var resolvedPath = AssetDatabase.GUIDToAssetPath(link.unityPrefabGuid);
                        var existingTarget = !string.IsNullOrEmpty(resolvedPath)
                            ? AssetDatabase.LoadAssetAtPath<GameObject>(resolvedPath)
                            : null;

                        if (existingTarget == null)
                        {
                            result.Warnings.Add(
                                $"Linked Unity prefab GUID '{link.unityPrefabGuid}' ({link.unityAssetPath ?? link.sourcePrefabName}) for '{feat.name}/{screenDto.name}' ({link.mode}) was not found in this Unity project. Falling back to generating a standalone prefab at '{prefabPath}'.");
                        }
                        else if (isDirect)
                        {
                            savedScreenPrefab = UpdateDirectUnityPrefab(
                                resolvedPath,
                                feat.name,
                                screenDto,
                                project,
                                assetResolver,
                                prefabAssets,
                                manifest,
                                result);
                        }
                        else
                        {
                            savedScreenPrefab = BuildPrefabVariantFromBase(
                                existingTarget,
                                resolvedPath,
                                prefabPath,
                                screenDto,
                                project,
                                assetResolver,
                                prefabAssets,
                                manifest,
                                result);
                        }
                    }

                    if (savedScreenPrefab == null)
                    {
                        var tempGo = BuildTreeRoot(
                            screenDto.rootNodeId,
                            screenDto.nodes,
                            project,
                            assetResolver,
                            prefabAssets,
                            result.Warnings,
                            out var nodeMap,
                            out var screenHolder);

                        // Enforce exact Screen 100% Canvas Stretch semantics on standalone Studio Screen roots
                        if (kind == UIStudioScreenKind.Screen && link == null)
                        {
                            var rootRt = tempGo.GetComponent<RectTransform>();
                            if (rootRt != null)
                            {
                                rootRt.anchorMin = Vector2.zero;
                                rootRt.anchorMax = Vector2.one;
                                rootRt.anchoredPosition = Vector2.zero;
                                rootRt.sizeDelta = Vector2.zero;
                                rootRt.pivot = new Vector2(0.5f, 0.5f);
                            }
                        }

                        WireScreenTransitions(tempGo, screenDto, project, nodeMap, manifest, result);

                        savedScreenPrefab = PrefabUtility.SaveAsPrefabAsset(tempGo, prefabPath);
                        UnityEngine.Object.DestroyImmediate(screenHolder != null ? screenHolder : tempGo);
                    }

                    var screenEntry = new UIStudioScreenEntry
                    {
                        screenId = screenDto.id,
                        featureId = screenDto.featureId,
                        screenName = screenDto.name,
                        kind = kind,
                        prefab = savedScreenPrefab,
                        popupBackdropColor = screenDto.popupOptions?.backdropColor?.ToColor() ?? new Color(0f, 0f, 0f, 0.65f),
                        closePopupOnBackdropClick = screenDto.popupOptions?.closeOnBackdropClick ?? true
                    };

                    // Import Screen/Popup Alternatives:
                    // - "state"      -> Shared single prefab (NO duplicate prefab); typed deltas exported into UIStudioFlowManifest
                    // - "visual"     -> Unity Prefab Variant inheriting from savedScreenPrefab (reskin + layout + components + extraNodes)
                    // - "standalone" -> Separate standalone prefab (legacy/full independent tree)
                    if (screenDto.alternatives != null && screenDto.alternatives.Count > 0)
                    {
                        var altsFolder = $"{featFolder}/Alternatives";
                        var altOrder = screenDto.alternativeOrder != null && screenDto.alternativeOrder.Count > 0
                            ? screenDto.alternativeOrder
                            : screenDto.alternatives.Keys.ToList();
                        var baseNodePathMap = BuildNodeHierarchyPathMap(screenDto.rootNodeId, screenDto.nodes, project.prefabs);

                        foreach (var altId in altOrder)
                        {
                            if (!screenDto.alternatives.TryGetValue(altId, out var altDto)) continue;

                            bool hasLegacyFullTree =
                                altDto.nodes != null &&
                                altDto.nodes.Count > 0 &&
                                altDto.overrides == null &&
                                altDto.addedComponents == null &&
                                altDto.removedComponents == null &&
                                altDto.extraNodes == null;
                            var effectiveKind = hasLegacyFullTree
                                ? "standalone"
                                : (string.IsNullOrEmpty(altDto.kind) ? "state" : altDto.kind);

                            if (string.Equals(effectiveKind, "state", StringComparison.OrdinalIgnoreCase))
                            {
                                // 1. UI State: keep single clean prefab; export typed state deltas into FlowManifest only!
                                var stateEntry = new UIStudioScreenAlternativeEntry
                                {
                                    alternativeId = altDto.id,
                                    alternativeName = altDto.name,
                                    kind = "state",
                                    prefab = null,
                                    overridePopupOptions = altDto.popupOptions != null,
                                    popupBackdropColor = altDto.popupOptions?.backdropColor?.ToColor() ?? screenEntry.popupBackdropColor,
                                    closePopupOnBackdropClick = altDto.popupOptions?.closeOnBackdropClick ?? screenEntry.closePopupOnBackdropClick
                                };

                                if (altDto.overrides != null)
                                {
                                    foreach (var ov in altDto.overrides)
                                    {
                                        if (ov == null || string.IsNullOrEmpty(ov.targetNodeId) || string.IsNullOrEmpty(ov.propertyPath))
                                            continue;
                                        if (!baseNodePathMap.TryGetValue(ov.targetNodeId, out var hPath))
                                            continue;
                                        var serializedOv = BuildManifestStateOverride(hPath, ov.propertyPath, ov.value, assetResolver);
                                        if (serializedOv != null)
                                        {
                                            stateEntry.stateOverrides.Add(serializedOv);
                                        }
                                    }
                                }

                                // Also record any state-specific transition overrides in FlowManifest
                                if (project.transitions != null)
                                {
                                    foreach (var tr in project.transitions.Values)
                                    {
                                        if (tr.sourceScreenId != screenDto.id) continue;
                                        if (!string.Equals(tr.sourceAlternativeId, altDto.id, StringComparison.Ordinal)) continue;
                                        if (!baseNodePathMap.TryGetValue(tr.sourceButtonNodeId, out var btnPath)) continue;
                                        manifest.transitions.Add(new UIStudioTransitionEntry
                                        {
                                            transitionId = tr.id,
                                            featureId = tr.featureId,
                                            sourceScreenId = tr.sourceScreenId,
                                            sourceAlternativeId = tr.sourceAlternativeId,
                                            sourceButtonHierarchyPath = btnPath,
                                            action = ParseTransitionAction(tr.action),
                                            targetScreenId = tr.targetScreenId,
                                            targetAlternativeId = tr.targetAlternativeId,
                                            label = tr.label
                                        });
                                    }
                                }

                                screenEntry.alternatives.Add(stateEntry);
                                result.AlternativesGenerated++;
                                continue;
                            }

                            UIStudioAssetResolver.EnsureUnityFolder(altsFolder);
                            var altPrefabName = $"{UIStudioAssetResolver.SanitizeAssetName(screenDto.name)}__{UIStudioAssetResolver.SanitizeAssetName(altDto.name)}.prefab";
                            var altPrefabPath = $"{altsFolder}/{altPrefabName}";

                            if (string.Equals(effectiveKind, "visual", StringComparison.OrdinalIgnoreCase) && savedScreenPrefab != null)
                            {
                                // 2. Visual Option: build true Unity Prefab Variant inheriting from savedScreenPrefab!
                                var savedVariantPrefab = BuildVisualOptionPrefabVariant(
                                    savedScreenPrefab,
                                    altPrefabPath,
                                    screenDto,
                                    altDto,
                                    baseNodePathMap,
                                    project,
                                    assetResolver,
                                    prefabAssets,
                                    manifest,
                                    result);

                                screenEntry.alternatives.Add(new UIStudioScreenAlternativeEntry
                                {
                                    alternativeId = altDto.id,
                                    alternativeName = altDto.name,
                                    kind = "visual",
                                    prefab = savedVariantPrefab,
                                    overridePopupOptions = altDto.popupOptions != null,
                                    popupBackdropColor = altDto.popupOptions?.backdropColor?.ToColor() ?? screenEntry.popupBackdropColor,
                                    closePopupOnBackdropClick = altDto.popupOptions?.closeOnBackdropClick ?? screenEntry.closePopupOnBackdropClick
                                });
                                result.AlternativesGenerated++;
                                continue;
                            }

                            // 3. Standalone Variant: build completely independent prefab
                            var altGo = BuildTreeRoot(
                                altDto.rootNodeId,
                                altDto.nodes ?? new Dictionary<string, UINodeDto>(),
                                project,
                                assetResolver,
                                prefabAssets,
                                result.Warnings,
                                out var altNodeMap,
                                out var altHolder);

                            if (kind == UIStudioScreenKind.Screen && link == null)
                            {
                                var altRt = altGo.GetComponent<RectTransform>();
                                if (altRt != null)
                                {
                                    altRt.anchorMin = Vector2.zero;
                                    altRt.anchorMax = Vector2.one;
                                    altRt.anchoredPosition = Vector2.zero;
                                    altRt.sizeDelta = Vector2.zero;
                                    altRt.pivot = new Vector2(0.5f, 0.5f);
                                }
                            }

                            WireScreenTransitions(altGo, screenDto, project, altNodeMap, manifest, result, altDto.id);

                            var savedAltPrefab = PrefabUtility.SaveAsPrefabAsset(altGo, altPrefabPath);
                            UnityEngine.Object.DestroyImmediate(altHolder != null ? altHolder : altGo);

                            screenEntry.alternatives.Add(new UIStudioScreenAlternativeEntry
                            {
                                alternativeId = altDto.id,
                                alternativeName = altDto.name,
                                kind = "standalone",
                                prefab = savedAltPrefab,
                                overridePopupOptions = altDto.popupOptions != null,
                                popupBackdropColor = altDto.popupOptions?.backdropColor?.ToColor() ?? screenEntry.popupBackdropColor,
                                closePopupOnBackdropClick = altDto.popupOptions?.closeOnBackdropClick ?? screenEntry.closePopupOnBackdropClick
                            });
                            result.AlternativesGenerated++;
                        }
                    }

                    manifest.screens.Add(screenEntry);

                    if (kind == UIStudioScreenKind.Screen) result.ScreensGenerated++;
                    else result.PopupsGenerated++;
                }
            }

            // Step 4: Save Flow Manifest ScriptableObject
            onProgress?.Invoke(0.88f, "[4/5] Saving Flow Manifest & refreshing Unity AssetDatabase...");
            var manifestPath = $"{rootFolder}/{projectSlug}_FlowManifest.asset";
            var existingManifest = AssetDatabase.LoadAssetAtPath<UIStudioFlowManifest>(manifestPath);
            if (existingManifest != null)
            {
                EditorUtility.CopySerialized(manifest, existingManifest);
                EditorUtility.SetDirty(existingManifest);
                UnityEngine.Object.DestroyImmediate(manifest);
                manifest = existingManifest;
            }
            else
            {
                AssetDatabase.CreateAsset(manifest, manifestPath);
            }

            AssetDatabase.SaveAssets();
            AssetDatabase.Refresh();

            result.Manifest = manifest;
            result.ManifestAssetPath = manifestPath;

            // Step 5: Optional 1-click Playable Verification Scene
            if (options.GeneratePreviewScene)
            {
                onProgress?.Invoke(0.95f, "[5/5] Generating Playable Preview Scene...");
                result.PreviewScenePath = UIStudioScenePreviewBuilder.CreatePreviewScene(
                    project,
                    manifest,
                    $"{rootFolder}/{projectSlug}_Preview.unity");
            }

            sw.Stop();
            result.ElapsedSeconds = sw.Elapsed.TotalSeconds;
            onProgress?.Invoke(1f, $"Import complete in {result.ElapsedSeconds:F1}s.");

            return result;
        }

        private static void WireScreenTransitions(
            GameObject rootGo,
            ScreenDocumentDto screenDto,
            UIStudioProjectDto project,
            Dictionary<string, GameObject> nodeMap,
            UIStudioFlowManifest manifest,
            UIStudioImportResult result,
            string sourceAlternativeId = null)
        {
            if (rootGo == null || project?.transitions == null || nodeMap == null) return;

            var normalizedSourceAlt = string.IsNullOrEmpty(sourceAlternativeId) ? null : sourceAlternativeId;

            // Collect button -> transition bindings for this variant (exact variant overrides Default)
            var resolvedByButton = new Dictionary<string, ScreenTransitionDto>();
            foreach (var tr in project.transitions.Values)
            {
                if (tr.sourceScreenId != screenDto.id) continue;
                var trSrcAlt = string.IsNullOrEmpty(tr.sourceAlternativeId) ? null : tr.sourceAlternativeId;
                if (trSrcAlt == normalizedSourceAlt)
                {
                    resolvedByButton[tr.sourceButtonNodeId] = tr;
                }
                else if (normalizedSourceAlt != null && trSrcAlt == null && !resolvedByButton.ContainsKey(tr.sourceButtonNodeId))
                {
                    resolvedByButton[tr.sourceButtonNodeId] = tr;
                }
            }

            foreach (var tr in resolvedByButton.Values)
            {
                if (!nodeMap.TryGetValue(tr.sourceButtonNodeId, out var btnGo) || btnGo == null) continue;

                var button = btnGo.GetComponent<Button>();
                if (button == null) continue;

                var parsedAction = ParseTransitionAction(tr.action);
                var trigger = GetOrAddComponent<UIStudioTransitionTrigger>(btnGo);
                trigger.transitionId = tr.id;
                trigger.action = parsedAction;
                trigger.targetScreenId = tr.targetScreenId;
                trigger.targetAlternativeId = tr.targetAlternativeId;

                bool alreadyWired = false;
                int existingCount = button.onClick.GetPersistentEventCount();
                for (int i = 0; i < existingCount; i++)
                {
                    if (button.onClick.GetPersistentTarget(i) == trigger &&
                        string.Equals(button.onClick.GetPersistentMethodName(i), nameof(UIStudioTransitionTrigger.Trigger), StringComparison.Ordinal))
                    {
                        alreadyWired = true;
                        break;
                    }
                }
                if (!alreadyWired)
                {
                    UnityEventTools.AddPersistentListener(button.onClick, trigger.Trigger);
                }

                var trSrcAlt = string.IsNullOrEmpty(tr.sourceAlternativeId) ? null : tr.sourceAlternativeId;
                if (trSrcAlt == normalizedSourceAlt)
                {
                    manifest.transitions.Add(new UIStudioTransitionEntry
                    {
                        transitionId = tr.id,
                        featureId = tr.featureId,
                        sourceScreenId = tr.sourceScreenId,
                        sourceAlternativeId = tr.sourceAlternativeId,
                        sourceButtonHierarchyPath = GetHierarchyPath(rootGo.transform, btnGo.transform),
                        action = parsedAction,
                        targetScreenId = tr.targetScreenId,
                        targetAlternativeId = tr.targetAlternativeId,
                        label = tr.label
                    });
                }
                result.TransitionsWired++;
            }
        }

        /// <summary>
        /// Modifies an existing Unity prefab in-place via PrefabUtility.LoadPrefabContents,
        /// retaining its asset GUID, internal FileIDs, and any custom scripts / UnityEvents.
        /// </summary>
        private static GameObject UpdateDirectUnityPrefab(
            string existingAssetPath,
            string featureName,
            ScreenDocumentDto screenDto,
            UIStudioProjectDto project,
            UIStudioAssetResolver assetResolver,
            Dictionary<string, GameObject> prefabAssets,
            UIStudioFlowManifest manifest,
            UIStudioImportResult result)
        {
            GameObject contentsRoot = PrefabUtility.LoadPrefabContents(existingAssetPath);
            if (contentsRoot == null)
            {
                result.Warnings.Add($"Could not load prefab contents for direct update: '{existingAssetPath}'.");
                return null;
            }

            try
            {
                ApplyStudioTreeToExistingHierarchy(
                    contentsRoot,
                    screenDto.rootNodeId,
                    screenDto.nodes,
                    screenDto.unityPrefabLink,
                    project,
                    assetResolver,
                    prefabAssets,
                    result.Warnings,
                    isVariantMode: false,
                    targetLabel: existingAssetPath,
                    out var nodeMap);

                WireScreenTransitions(contentsRoot, screenDto, project, nodeMap, manifest, result);

                var saved = PrefabUtility.SaveAsPrefabAsset(contentsRoot, existingAssetPath, out bool saveOk);
                if (!saveOk || saved == null)
                {
                    throw new InvalidOperationException($"PrefabUtility.SaveAsPrefabAsset failed while updating direct prefab '{existingAssetPath}'.");
                }

                result.DirectPrefabsUpdated++;
                result.UpdatedDirectPrefabPaths.Add(existingAssetPath);
                var msg = $"Modified existing Unity prefab directly (GUID retained): '{existingAssetPath}' (from {featureName}/{screenDto.name}).";
                result.Warnings.Add(msg);
                Debug.LogWarning($"[Unity UI Studio] {msg}");
                return saved;
            }
            finally
            {
                PrefabUtility.UnloadPrefabContents(contentsRoot);
            }
        }

        /// <summary>
        /// Instantiates an existing Unity prefab as a base, applies UI Studio modifications as
        /// clean overrides/additions, and saves a true Unity Prefab Variant in the feature output folder
        /// without modifying the original base prefab.
        /// </summary>
        private static GameObject BuildPrefabVariantFromBase(
            GameObject basePrefab,
            string baseAssetPath,
            string variantOutputPath,
            ScreenDocumentDto screenDto,
            UIStudioProjectDto project,
            UIStudioAssetResolver assetResolver,
            Dictionary<string, GameObject> prefabAssets,
            UIStudioFlowManifest manifest,
            UIStudioImportResult result)
        {
            var variantHolder = new GameObject("_UIStudioVariantBuildHolder");
            variantHolder.SetActive(false);

            try
            {
                var instanceRoot = (GameObject)PrefabUtility.InstantiatePrefab(basePrefab);
                if (instanceRoot == null)
                {
                    result.Warnings.Add($"Could not instantiate base prefab '{baseAssetPath}' for Variant '{screenDto.name}'.");
                    return null;
                }
                instanceRoot.transform.SetParent(variantHolder.transform, false);

                ApplyStudioTreeToExistingHierarchy(
                    instanceRoot,
                    screenDto.rootNodeId,
                    screenDto.nodes,
                    screenDto.unityPrefabLink,
                    project,
                    assetResolver,
                    prefabAssets,
                    result.Warnings,
                    isVariantMode: true,
                    targetLabel: screenDto.name,
                    out var nodeMap);

                instanceRoot.name = UIStudioAssetResolver.SanitizeAssetName(screenDto.name);
                WireScreenTransitions(instanceRoot, screenDto, project, nodeMap, manifest, result);

                var savedVariant = PrefabUtility.SaveAsPrefabAsset(instanceRoot, variantOutputPath, out bool saveOk);
                if (!saveOk || savedVariant == null)
                {
                    throw new InvalidOperationException($"PrefabUtility.SaveAsPrefabAsset failed while creating Prefab Variant '{variantOutputPath}'.");
                }

                result.VariantsGenerated++;
                result.GeneratedVariantPaths.Add(variantOutputPath);
                Debug.Log($"[Unity UI Studio] Created/updated Unity Prefab Variant '{variantOutputPath}' inheriting from '{baseAssetPath}' (GUID: {screenDto.unityPrefabLink?.unityPrefabGuid}).");
                return savedVariant;
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(variantHolder);
            }
        }

        private static bool IsTransientEditorChild(Transform child) =>
            child == null || (child.gameObject.hideFlags & HideFlags.DontSaveInEditor) != 0;

        private static List<Transform> GetNonTransientChildren(Transform parent)
        {
            var list = new List<Transform>();
            if (parent == null) return list;
            for (int i = 0; i < parent.childCount; i++)
            {
                var c = parent.GetChild(i);
                if (!IsTransientEditorChild(c)) list.Add(c);
            }
            return list;
        }

        private static Transform ResolveOriginalTransform(
            Transform root,
            UnityPrefabNodeBindingDto binding,
            HashSet<Transform> claimed)
        {
            if (root == null || binding == null) return null;

            bool isRootBinding = (binding.siblingIndices == null || binding.siblingIndices.Count == 0) &&
                                 string.IsNullOrEmpty(binding.hierarchyPath);
            if (isRootBinding)
            {
                return root;
            }

            // 1. Primary lookup: exact sibling index chain (disambiguates duplicate sibling names)
            if (binding.siblingIndices != null && binding.siblingIndices.Count > 0)
            {
                Transform cursor = root;
                bool ok = true;
                foreach (var idx in binding.siblingIndices)
                {
                    var children = GetNonTransientChildren(cursor);
                    if (idx < 0 || idx >= children.Count)
                    {
                        ok = false;
                        break;
                    }
                    cursor = children[idx];
                }
                if (ok && cursor != null && !claimed.Contains(cursor) &&
                    (string.IsNullOrEmpty(binding.originalName) || string.Equals(cursor.name, binding.originalName, StringComparison.Ordinal)))
                {
                    return cursor;
                }
            }

            // 2. Fallback lookup: hierarchy path segments (handles minor child reordering in Unity since sync)
            if (!string.IsNullOrEmpty(binding.hierarchyPath))
            {
                var segments = binding.hierarchyPath.Split('/');
                Transform cursor = root;
                bool ok = true;
                for (int s = 0; s < segments.Length; s++)
                {
                    var seg = segments[s];
                    var children = GetNonTransientChildren(cursor);
                    Transform found = null;
                    bool isLast = s == segments.Length - 1;
                    foreach (var c in children)
                    {
                        if (string.Equals(c.name, seg, StringComparison.Ordinal) && (!isLast || !claimed.Contains(c)))
                        {
                            found = c;
                            break;
                        }
                    }
                    if (found == null)
                    {
                        ok = false;
                        break;
                    }
                    cursor = found;
                }
                if (ok && cursor != null && !claimed.Contains(cursor))
                {
                    return cursor;
                }
            }

            return null;
        }

        private static void ApplyStudioTreeToExistingHierarchy(
            GameObject existingRoot,
            string rootNodeId,
            Dictionary<string, UINodeDto> nodes,
            ScreenUnityPrefabLinkDto link,
            UIStudioProjectDto project,
            UIStudioAssetResolver assets,
            Dictionary<string, GameObject> prefabAssets,
            List<string> warnings,
            bool isVariantMode,
            string targetLabel,
            out Dictionary<string, GameObject> nodeMap)
        {
            var map = new Dictionary<string, GameObject>(StringComparer.Ordinal);
            var existingMatchedIds = new HashSet<string>(StringComparer.Ordinal);
            var newlyCreatedIds = new HashSet<string>(StringComparer.Ordinal);
            var claimedTransforms = new HashSet<Transform>();

            map[rootNodeId] = existingRoot;
            existingMatchedIds.Add(rootNodeId);
            claimedTransforms.Add(existingRoot.transform);

            var origMap = link?.originalNodeMap ?? new Dictionary<string, UnityPrefabNodeBindingDto>();

            // Step 1: Match all surviving original nodes BEFORE mutating hierarchy so sibling indices stay exact
            if (nodes != null)
            {
                foreach (var kv in origMap)
                {
                    var nodeId = kv.Key;
                    if (nodeId == rootNodeId) continue;
                    if (!nodes.ContainsKey(nodeId)) continue;

                    var matchedTr = ResolveOriginalTransform(existingRoot.transform, kv.Value, claimedTransforms);
                    if (matchedTr != null)
                    {
                        map[nodeId] = matchedTr.gameObject;
                        existingMatchedIds.Add(nodeId);
                        claimedTransforms.Add(matchedTr);
                    }
                    else
                    {
                        warnings?.Add($"Could not locate original GameObject '{kv.Value?.hierarchyPath ?? nodeId}' in '{targetLabel}'; it will be recreated.");
                    }
                }
            }

            // Step 2: Locate all deleted original nodes BEFORE mutating hierarchy, then handle deepest-first
            var removedEntries = new List<(int depth, GameObject go, string label)>();
            foreach (var kv in origMap)
            {
                var origId = kv.Key;
                if (origId == rootNodeId) continue;
                if (nodes != null && nodes.ContainsKey(origId)) continue;

                var removedTr = ResolveOriginalTransform(existingRoot.transform, kv.Value, claimedTransforms);
                if (removedTr != null && removedTr != existingRoot.transform)
                {
                    claimedTransforms.Add(removedTr);
                    int depth = kv.Value?.siblingIndices?.Count ?? 0;
                    removedEntries.Add((depth, removedTr.gameObject, kv.Value?.hierarchyPath ?? removedTr.name));
                }
            }

            removedEntries.Sort((a, b) => b.depth.CompareTo(a.depth));
            foreach (var rem in removedEntries)
            {
                if (rem.go == null) continue;
                if (isVariantMode)
                {
                    if (rem.go.activeSelf)
                    {
                        rem.go.SetActive(false);
                        PrefabUtility.RecordPrefabInstancePropertyModifications(rem.go);
                    }
                    warnings?.Add(
                        $"Prefab Variant '{targetLabel}': inherited GameObject '{rem.label}' cannot be deleted in a Unity Variant and was deactivated (SetActive(false)) instead.");
                }
                else
                {
                    bool isNestedInner = PrefabUtility.IsPartOfPrefabInstance(rem.go) &&
                                         !PrefabUtility.IsOutermostPrefabInstanceRoot(rem.go);
                    if (isNestedInner)
                    {
                        if (rem.go.activeSelf) rem.go.SetActive(false);
                        warnings?.Add(
                            $"Direct prefab '{targetLabel}': nested prefab child '{rem.label}' cannot be destroyed directly and was deactivated instead.");
                    }
                    else
                    {
                        UnityEngine.Object.DestroyImmediate(rem.go);
                    }
                }
            }

            // Step 3: Create newly added GameObjects top-down
            void CreateAddedNodes(string nodeId)
            {
                if (nodes == null || !nodes.TryGetValue(nodeId, out var dto)) return;

                if (!map.ContainsKey(nodeId))
                {
                    Transform parentTr = existingRoot.transform;
                    if (!string.IsNullOrEmpty(dto.parentId) && map.TryGetValue(dto.parentId, out var parentGo) && parentGo != null)
                    {
                        parentTr = parentGo.transform;
                    }

                    var preserved = dto.unityPreservedData;
                    bool isNonRect = preserved?.isNonRectTransform == true;
                    GameObject go;

                    if (dto.prefabInstance != null &&
                        !string.IsNullOrEmpty(dto.prefabInstance.prefabId) &&
                        prefabAssets.TryGetValue(dto.prefabInstance.prefabId, out var sourcePrefab))
                    {
                        go = (GameObject)PrefabUtility.InstantiatePrefab(sourcePrefab);
                        go.transform.SetParent(parentTr, false);
                        go.name = dto.name;
                        go.SetActive(dto.active);
                        ApplyTransformOrRectTransform(go, dto.rectTransform, preserved);

                        if (dto.prefabInstance.overrides != null &&
                            project.prefabs != null &&
                            project.prefabs.TryGetValue(dto.prefabInstance.prefabId, out var prefabDto))
                        {
                            ApplyPrefabOverrides(go, prefabDto, dto.prefabInstance.overrides, assets);
                        }
                    }
                    else
                    {
                        go = isNonRect
                            ? new GameObject(dto.name)
                            : new GameObject(dto.name, typeof(RectTransform));
                        go.layer = preserved?.layer ?? 5;
                        if (!string.IsNullOrEmpty(preserved?.tag))
                        {
                            try { go.tag = preserved.tag; }
                            catch { warnings?.Add($"Tag '{preserved.tag}' on '{dto.name}' is not defined in TagManager."); }
                        }
                        if (preserved?.staticEditorFlags != null)
                        {
                            GameObjectUtility.SetStaticEditorFlags(go, (StaticEditorFlags)preserved.staticEditorFlags.Value);
                        }
                        go.transform.SetParent(parentTr, false);
                        go.SetActive(dto.active);
                        ApplyTransformOrRectTransform(go, dto.rectTransform, preserved);
                    }

                    map[nodeId] = go;
                    newlyCreatedIds.Add(nodeId);
                }

                foreach (var childId in dto.childrenIds ?? new List<string>())
                {
                    CreateAddedNodes(childId);
                }
            }
            CreateAddedNodes(rootNodeId);

            // Step 4: Reconcile parenting, sibling order, name, active, and Transform/RectTransform
            void ReconcileHierarchyAndTransforms(string nodeId)
            {
                if (nodes == null || !nodes.TryGetValue(nodeId, out var dto)) return;
                if (!map.TryGetValue(nodeId, out var go) || go == null) return;

                if (nodeId == rootNodeId)
                {
                    if (go.activeSelf != dto.active) go.SetActive(dto.active);
                    if (!isVariantMode &&
                        origMap.TryGetValue(rootNodeId, out var rootBinding) &&
                        !string.IsNullOrEmpty(dto.name) &&
                        !string.Equals(dto.name, rootBinding.originalName, StringComparison.Ordinal) &&
                        go.name != dto.name)
                    {
                        go.name = dto.name;
                    }
                    ApplyTransformOrRectTransform(go, dto.rectTransform, dto.unityPreservedData, onlyIfChanged: true);
                }
                else if (existingMatchedIds.Contains(nodeId))
                {
                    if (!string.IsNullOrEmpty(dto.parentId) && map.TryGetValue(dto.parentId, out var desiredParent) && desiredParent != null)
                    {
                        if (go.transform.parent != desiredParent.transform)
                        {
                            if (isVariantMode)
                            {
                                warnings?.Add(
                                    $"Prefab Variant '{targetLabel}': inherited GameObject '{go.name}' cannot be reparented in a Unity Variant; kept under its original parent.");
                            }
                            else if (PrefabUtility.IsPartOfPrefabInstance(go) && !PrefabUtility.IsOutermostPrefabInstanceRoot(go))
                            {
                                warnings?.Add(
                                    $"Direct prefab '{targetLabel}': nested prefab child '{go.name}' cannot be reparented.");
                            }
                            else
                            {
                                go.transform.SetParent(desiredParent.transform, false);
                            }
                        }
                    }

                    if (!string.IsNullOrEmpty(dto.name) && go.name != dto.name) go.name = dto.name;
                    if (go.activeSelf != dto.active) go.SetActive(dto.active);
                    ApplyTransformOrRectTransform(go, dto.rectTransform, dto.unityPreservedData, onlyIfChanged: true);
                }

                // Reorder siblings in Direct mode (Unity Variants disallow reordering inherited siblings)
                if (!isVariantMode && dto.childrenIds != null)
                {
                    int targetSiblingIdx = 0;
                    foreach (var childId in dto.childrenIds)
                    {
                        if (map.TryGetValue(childId, out var childGo) && childGo != null && childGo.transform.parent == go.transform)
                        {
                            bool canReorder = !PrefabUtility.IsPartOfPrefabInstance(childGo) ||
                                              PrefabUtility.IsOutermostPrefabInstanceRoot(childGo);
                            if (canReorder)
                            {
                                childGo.transform.SetSiblingIndex(targetSiblingIdx);
                            }
                            targetSiblingIdx++;
                        }
                    }
                }

                foreach (var childId in dto.childrenIds ?? new List<string>())
                {
                    ReconcileHierarchyAndTransforms(childId);
                }
            }
            ReconcileHierarchyAndTransforms(rootNodeId);

            // Step 5: Reconcile components
            // 5A. Newly added nodes get full component + preserved custom component build
            var newSupportedInstances = new Dictionary<(string nodeId, string compType), Component>();
            var newCustomInstances = new List<PreservedCustomBinding>();

            foreach (var nodeId in newlyCreatedIds)
            {
                if (!nodes.TryGetValue(nodeId, out var dto) || !map.TryGetValue(nodeId, out var go) || go == null) continue;
                var preserved = dto.unityPreservedData;
                var usedCountByType = new Dictionary<Type, int>();

                if (dto.components != null)
                {
                    foreach (var compObj in dto.components)
                    {
                        var compType = compObj.Value<string>("type");
                        if (string.IsNullOrEmpty(compType)) continue;
                        UnitySupportedComponentExtraDto extra = null;
                        preserved?.supportedComponentExtras?.TryGetValue(compType, out extra);
                        var instance = CreateOrGetSupportedShell(go, compType, extra);
                        if (instance != null)
                        {
                            newSupportedInstances[(nodeId, compType)] = instance;
                            var instType = instance.GetType();
                            usedCountByType.TryGetValue(instType, out int existingUsed);
                            usedCountByType[instType] = existingUsed + 1;
                        }
                    }
                }

                if (preserved?.customComponents != null && preserved.customComponents.Count > 0)
                {
                    foreach (var customDto in preserved.customComponents)
                    {
                        var resolvedType = UIStudioAssetResolver.ResolveType(customDto.typeName, customDto.scriptGuid);
                        if (resolvedType == null || !typeof(Component).IsAssignableFrom(resolvedType))
                        {
                            warnings?.Add($"Could not resolve preserved component '{customDto.shortName}' ({customDto.typeName}) on '{dto.name}'.");
                            continue;
                        }
                        usedCountByType.TryGetValue(resolvedType, out int used);
                        var existingOfType = go.GetComponents(resolvedType);
                        Component compInstance = (existingOfType != null && existingOfType.Length > used)
                            ? existingOfType[used]
                            : go.AddComponent(resolvedType);
                        usedCountByType[resolvedType] = used + 1;
                        if (compInstance != null)
                        {
                            newCustomInstances.Add(new PreservedCustomBinding { Instance = compInstance, Dto = customDto });
                        }
                    }
                }

                if (preserved?.hasCanvasRenderer == true)
                {
                    GetOrAddComponent<CanvasRenderer>(go);
                }
            }

            // 5B. Existing matched nodes: handle removed standard Studio-managed components without touching custom scripts
            foreach (var nodeId in existingMatchedIds)
            {
                if (!nodes.TryGetValue(nodeId, out var dto) || !map.TryGetValue(nodeId, out var go) || go == null) continue;
                var desiredTypes = new HashSet<string>(StringComparer.Ordinal);
                if (dto.components != null)
                {
                    foreach (var c in dto.components)
                    {
                        var t = c?.Value<string>("type");
                        if (!string.IsNullOrEmpty(t)) desiredTypes.Add(t);
                    }
                }

                RemoveDeletedSupportedComponents(go, desiredTypes, isVariantMode, targetLabel, warnings);
            }

            // 5C. Apply non-referencing supported components across all nodes
            foreach (var kv in map)
            {
                if (!nodes.TryGetValue(kv.Key, out var dto) || kv.Value == null) continue;
                if (dto.components == null || dto.components.Count == 0) continue;
                bool isNew = newlyCreatedIds.Contains(kv.Key);
                var extras = dto.unityPreservedData?.supportedComponentExtras;

                foreach (var compObj in dto.components)
                {
                    var compType = compObj.Value<string>("type");
                    if (string.IsNullOrEmpty(compType) || IsReferencingControlComponent(compType)) continue;

                    if (isNew &&
                        extras != null &&
                        extras.TryGetValue(compType, out var extra) &&
                        newSupportedInstances.TryGetValue((kv.Key, compType), out var compInstance))
                    {
                        RestoreComponentSnapshot(compInstance, extra.serializedJson, extra.objectRefs, map);
                    }

                    ApplyComponent(kv.Value, compObj, map, assets, preserveMissingAssets: !isNew, warnings: warnings);
                    if (isNew &&
                        newSupportedInstances.TryGetValue((kv.Key, compType), out var appliedInst) &&
                        appliedInst != null &&
                        (appliedInst.hideFlags & HideFlags.DontSaveInEditor) != 0)
                    {
                        appliedInst.hideFlags = HideFlags.None;
                    }
                }
            }

            // 5D. Apply referencing control components across all nodes
            foreach (var kv in map)
            {
                if (!nodes.TryGetValue(kv.Key, out var dto) || kv.Value == null) continue;
                if (dto.components == null || dto.components.Count == 0) continue;
                bool isNew = newlyCreatedIds.Contains(kv.Key);
                var extras = dto.unityPreservedData?.supportedComponentExtras;

                foreach (var compObj in dto.components)
                {
                    var compType = compObj.Value<string>("type");
                    if (string.IsNullOrEmpty(compType) || !IsReferencingControlComponent(compType)) continue;

                    if (isNew &&
                        extras != null &&
                        extras.TryGetValue(compType, out var extra) &&
                        newSupportedInstances.TryGetValue((kv.Key, compType), out var compInstance))
                    {
                        RestoreComponentSnapshot(compInstance, extra.serializedJson, extra.objectRefs, map);
                    }

                    ApplyComponent(kv.Value, compObj, map, assets, preserveMissingAssets: !isNew, warnings: warnings);
                }
            }

            // 5E. Restore preserved custom components on newly created nodes
            foreach (var binding in newCustomInstances)
            {
                RestoreComponentSnapshot(binding.Instance, binding.Dto.serializedJson, binding.Dto.objectRefs, map);
                if (binding.Instance != null) binding.Instance.hideFlags = HideFlags.None;
            }

            // 5F. Re-apply RectTransform after components (in case Canvas was added) & record Variant/Nested overrides
            foreach (var kv in map)
            {
                if (!nodes.TryGetValue(kv.Key, out var dto) || kv.Value == null) continue;
                if (dto.prefabInstance == null)
                {
                    ApplyTransformOrRectTransform(kv.Value, dto.rectTransform, dto.unityPreservedData, onlyIfChanged: true);
                }
                if (existingMatchedIds.Contains(kv.Key) && (isVariantMode || PrefabUtility.IsPartOfPrefabInstance(kv.Value)))
                {
                    PrefabUtility.RecordPrefabInstancePropertyModifications(kv.Value);
                    foreach (var comp in kv.Value.GetComponents<Component>())
                    {
                        if (comp != null) PrefabUtility.RecordPrefabInstancePropertyModifications(comp);
                    }
                }
            }

            nodeMap = map;
        }

        private static readonly (string studioType, Type exactUnityType)[] RemovableSupportedComponentTypes =
        {
            ("Image", typeof(Image)),
            ("RawImage", typeof(RawImage)),
            ("TMP_Text", typeof(TextMeshProUGUI)),
            ("Button", typeof(Button)),
            ("Toggle", typeof(Toggle)),
            ("ToggleGroup", typeof(ToggleGroup)),
            ("Slider", typeof(Slider)),
            ("TMP_InputField", typeof(TMP_InputField)),
            ("TMP_Dropdown", typeof(TMP_Dropdown)),
            ("Scrollbar", typeof(Scrollbar)),
            ("ScrollRect", typeof(ScrollRect)),
            ("RectMask2D", typeof(RectMask2D)),
            ("Mask", typeof(Mask)),
            ("CanvasGroup", typeof(CanvasGroup)),
            ("Canvas", typeof(Canvas)),
            ("GraphicRaycaster", typeof(GraphicRaycaster)),
            ("HorizontalLayoutGroup", typeof(HorizontalLayoutGroup)),
            ("VerticalLayoutGroup", typeof(VerticalLayoutGroup)),
            ("GridLayoutGroup", typeof(GridLayoutGroup)),
            ("LayoutElement", typeof(LayoutElement)),
            ("ContentSizeFitter", typeof(ContentSizeFitter)),
            ("AspectRatioFitter", typeof(AspectRatioFitter)),
        };

        private static void RemoveDeletedSupportedComponents(
            GameObject go,
            HashSet<string> desiredStudioTypes,
            bool isVariantMode,
            string targetLabel,
            List<string> warnings)
        {
            foreach (var (studioType, exactType) in RemovableSupportedComponentTypes)
            {
                if (desiredStudioTypes.Contains(studioType)) continue;

                var existing = go.GetComponent(exactType);
                if (existing == null) continue;
                // Never accidentally remove a custom user subclass (e.g. CustomButton : Button)
                if (existing.GetType() != exactType) continue;

                if (isVariantMode && !PrefabUtility.IsAddedComponentOverride(existing))
                {
                    if (existing is Behaviour beh && beh.enabled)
                    {
                        beh.enabled = false;
                        PrefabUtility.RecordPrefabInstancePropertyModifications(existing);
                        warnings?.Add(
                            $"Prefab Variant '{targetLabel}': inherited component '{studioType}' on '{go.name}' cannot be removed in a Unity Variant and was disabled instead.");
                    }
                    continue;
                }

                if (PrefabUtility.IsPartOfPrefabInstance(existing) && !PrefabUtility.IsAddedComponentOverride(existing))
                {
                    if (existing is Behaviour beh && beh.enabled) beh.enabled = false;
                    continue;
                }

                try
                {
                    UnityEngine.Object.DestroyImmediate(existing);
                }
                catch
                {
                    // Guard against [RequireComponent] constraints (e.g. GraphicRaycaster requiring Canvas)
                }
            }

            // Optional third-party supported components (e.g. Coffee.UISoftMask) resolved via reflection
            (string studioType, string qualifiedName)[] optionalTypes =
            {
                ("SoftMask", "Coffee.UISoftMask.SoftMask, Coffee.SoftMaskForUGUI"),
                ("SoftMaskable", "Coffee.UISoftMask.SoftMaskable, Coffee.SoftMaskForUGUI"),
                ("MaskingShape", "Coffee.UISoftMask.MaskingShape, Coffee.SoftMaskForUGUI"),
            };
            foreach (var (optStudioType, qualifiedName) in optionalTypes)
            {
                if (desiredStudioTypes.Contains(optStudioType)) continue;
                var resolvedType = UIStudioAssetResolver.ResolveType(qualifiedName, null);
                if (resolvedType == null) continue;
                var existing = go.GetComponent(resolvedType);
                if (existing == null || existing.GetType() != resolvedType) continue;
                if (isVariantMode && !PrefabUtility.IsAddedComponentOverride(existing))
                {
                    if (existing is Behaviour beh && beh.enabled)
                    {
                        beh.enabled = false;
                        PrefabUtility.RecordPrefabInstancePropertyModifications(existing);
                    }
                    continue;
                }
                if (PrefabUtility.IsPartOfPrefabInstance(existing) && !PrefabUtility.IsAddedComponentOverride(existing))
                {
                    if (existing is Behaviour beh && beh.enabled) beh.enabled = false;
                    continue;
                }
                try { UnityEngine.Object.DestroyImmediate(existing); } catch { }
            }
        }

        private sealed class PreservedCustomBinding
        {
            public Component Instance;
            public UnityPreservedComponentDto Dto;
        }

        private static GameObject BuildTreeRoot(
            string rootNodeId,
            Dictionary<string, UINodeDto> nodes,
            UIStudioProjectDto project,
            UIStudioAssetResolver assets,
            Dictionary<string, GameObject> prefabAssets,
            List<string> warnings,
            out Dictionary<string, GameObject> nodeMap,
            out GameObject inactiveHolder)
        {
            var map = new Dictionary<string, GameObject>();

            // Host the entire prefab construction under an inactive scene holder so that:
            // - rootGo.activeSelf keeps its exact serialized value (true or false),
            // - activeInHierarchy stays FALSE all the way through PrefabUtility.SaveAsPrefabAsset(),
            // preventing root Canvas, [ExecuteAlways] scripts (e.g. SoftMaskable, UIParticle),
            // and DrivenRectTransformTracker from running OnEnable() and mutating the prefab!
            inactiveHolder = new GameObject("_UIStudioPrefabBuildHolder");
            inactiveHolder.SetActive(false);

            // PASS 1: Create GameObjects, hierarchy, Tag, Layer, StaticFlags, and Transform/RectTransform
            GameObject BuildNode(string nodeId, Transform parent)
            {
                if (!nodes.TryGetValue(nodeId, out var dto)) return null;

                var preserved = dto.unityPreservedData;
                bool isNonRect = preserved?.isNonRectTransform == true;

                GameObject go;
                if (dto.prefabInstance != null &&
                    !string.IsNullOrEmpty(dto.prefabInstance.prefabId) &&
                    prefabAssets.TryGetValue(dto.prefabInstance.prefabId, out var sourcePrefab))
                {
                    // Instantiate real Prefab preserving nested prefab connection!
                    go = (GameObject)PrefabUtility.InstantiatePrefab(sourcePrefab);
                    if (parent != null) go.transform.SetParent(parent, false);
                    go.name = dto.name;
                    go.SetActive(dto.active);
                    ApplyTransformOrRectTransform(go, dto.rectTransform, preserved);

                    if (dto.prefabInstance.overrides != null &&
                        project.prefabs != null &&
                        project.prefabs.TryGetValue(dto.prefabInstance.prefabId, out var prefabDto))
                    {
                        ApplyPrefabOverrides(go, prefabDto, dto.prefabInstance.overrides, assets);
                    }
                }
                else
                {
                    go = isNonRect
                        ? new GameObject(dto.name)
                        : new GameObject(dto.name, typeof(RectTransform));
                    go.layer = preserved?.layer ?? 5; // Default UI Layer (5), or exact preserved layer
                    if (!string.IsNullOrEmpty(preserved?.tag))
                    {
                        try { go.tag = preserved.tag; }
                        catch { warnings?.Add($"Tag '{preserved.tag}' on '{dto.name}' is not defined in TagManager."); }
                    }
                    if (preserved?.staticEditorFlags != null)
                    {
                        GameObjectUtility.SetStaticEditorFlags(go, (StaticEditorFlags)preserved.staticEditorFlags.Value);
                    }
                    if (parent != null) go.transform.SetParent(parent, false);
                    go.SetActive(dto.active);
                    ApplyTransformOrRectTransform(go, dto.rectTransform, preserved);
                }

                map[nodeId] = go;

                foreach (var childId in dto.childrenIds ?? new List<string>())
                {
                    BuildNode(childId, go.transform);
                }

                return go;
            }

            var rootGo = BuildNode(rootNodeId, inactiveHolder.transform);
            if (rootGo == null)
            {
                nodeMap = map;
                return null;
            }

            {
                // PASS 2: Instantiate ALL component shells (both supported components — including custom subclasses —
                // and ALL preserved custom components) so every cross-component object reference can resolve in Pass 3!
                var supportedInstances = new Dictionary<(string nodeId, string compType), Component>();
                var customInstances = new List<PreservedCustomBinding>();

                foreach (var kv in map)
                {
                    if (!nodes.TryGetValue(kv.Key, out var dto)) continue;
                    var go = kv.Value;
                    var preserved = dto.unityPreservedData;

                    // 2a. Supported UI component shells (honoring custom UI subclasses via actualTypeName/scriptGuid!)
                    var usedCountByType = new Dictionary<Type, int>();
                    if (dto.components != null)
                    {
                        foreach (var compObj in dto.components)
                        {
                            var compType = compObj.Value<string>("type");
                            if (string.IsNullOrEmpty(compType)) continue;

                            UnitySupportedComponentExtraDto extra = null;
                            preserved?.supportedComponentExtras?.TryGetValue(compType, out extra);

                            var instance = CreateOrGetSupportedShell(go, compType, extra);
                            if (instance != null)
                            {
                                supportedInstances[(kv.Key, compType)] = instance;
                                var instType = instance.GetType();
                                usedCountByType.TryGetValue(instType, out int existingUsed);
                                usedCountByType[instType] = existingUsed + 1;
                            }
                        }
                    }

                    // 2b. Preserved custom component shells (MonoBehaviours, Shadow, Outline, Animator, duplicate LayoutElements, etc.)
                    if (preserved?.customComponents != null && preserved.customComponents.Count > 0)
                    {
                        foreach (var customDto in preserved.customComponents)
                        {
                            var resolvedType = UIStudioAssetResolver.ResolveType(customDto.typeName, customDto.scriptGuid);
                            if (resolvedType == null || !typeof(Component).IsAssignableFrom(resolvedType))
                            {
                                warnings?.Add($"Could not resolve preserved component '{customDto.shortName}' ({customDto.typeName}) on '{dto.name}'.");
                                continue;
                            }

                            usedCountByType.TryGetValue(resolvedType, out int used);
                            var existingOfType = go.GetComponents(resolvedType);
                            Component compInstance;
                            if (existingOfType != null && existingOfType.Length > used)
                            {
                                // Reuse component auto-created by [RequireComponent] (or existing on prefab)
                                compInstance = existingOfType[used];
                            }
                            else
                            {
                                compInstance = go.AddComponent(resolvedType);
                            }
                            usedCountByType[resolvedType] = used + 1;

                            if (compInstance != null)
                            {
                                customInstances.Add(new PreservedCustomBinding
                                {
                                    Instance = compInstance,
                                    Dto = customDto
                                });
                            }
                        }
                    }

                    // 2c. Standalone CanvasRenderer (when present without a Graphic)
                    if (preserved?.hasCanvasRenderer == true)
                    {
                        GetOrAddComponent<CanvasRenderer>(go);
                    }
                }

                // PASS 3A: Restore & apply non-referencing supported components
                foreach (var kv in map)
                {
                    if (!nodes.TryGetValue(kv.Key, out var dto)) continue;
                    if (dto.components == null || dto.components.Count == 0) continue;
                    var extras = dto.unityPreservedData?.supportedComponentExtras;

                    foreach (var compObj in dto.components)
                    {
                        var compType = compObj.Value<string>("type");
                        if (string.IsNullOrEmpty(compType) || IsReferencingControlComponent(compType)) continue;

                        if (extras != null &&
                            extras.TryGetValue(compType, out var extra) &&
                            supportedInstances.TryGetValue((kv.Key, compType), out var compInstance))
                        {
                            RestoreComponentSnapshot(compInstance, extra.serializedJson, extra.objectRefs, map);
                        }

                        ApplyComponent(kv.Value, compObj, map, assets);
                        if (supportedInstances.TryGetValue((kv.Key, compType), out var appliedInst) &&
                            appliedInst != null &&
                            (appliedInst.hideFlags & HideFlags.DontSaveInEditor) != 0)
                        {
                            appliedInst.hideFlags = HideFlags.None;
                        }
                    }
                }

                // PASS 3B: Restore & apply referencing controls (Button, Toggle, Slider, Scrollbar, TMP_InputField, TMP_Dropdown, ScrollRect)
                foreach (var kv in map)
                {
                    if (!nodes.TryGetValue(kv.Key, out var dto)) continue;
                    if (dto.components == null || dto.components.Count == 0) continue;
                    var extras = dto.unityPreservedData?.supportedComponentExtras;

                    foreach (var compObj in dto.components)
                    {
                        var compType = compObj.Value<string>("type");
                        if (string.IsNullOrEmpty(compType) || !IsReferencingControlComponent(compType)) continue;

                        if (extras != null &&
                            extras.TryGetValue(compType, out var extra) &&
                            supportedInstances.TryGetValue((kv.Key, compType), out var compInstance))
                        {
                            RestoreComponentSnapshot(compInstance, extra.serializedJson, extra.objectRefs, map);
                        }

                        ApplyComponent(kv.Value, compObj, map, assets);
                    }
                }

                // PASS 3C: Restore all preserved custom components (with full internal/asset/builtin objectRef rebinding)
                // and CanvasRenderer settings
                foreach (var binding in customInstances)
                {
                    RestoreComponentSnapshot(
                        binding.Instance,
                        binding.Dto.serializedJson,
                        binding.Dto.objectRefs,
                        map);
                    // Clear any HideFlags.DontSaveInEditor set by a component's Reset() during AddComponent()
                    // (transient components were already filtered out during export, so every customComponent is a saved component!)
                    if (binding.Instance != null)
                    {
                        binding.Instance.hideFlags = HideFlags.None;
                    }
                }

                foreach (var kv in map)
                {
                    if (!nodes.TryGetValue(kv.Key, out var dto)) continue;
                    var preserved = dto.unityPreservedData;
                    bool hasExplicitCanvasRenderer = dto.components != null &&
                        dto.components.Any(c => string.Equals(c?.Value<string>("type"), "CanvasRenderer", StringComparison.Ordinal));
                    if (!hasExplicitCanvasRenderer && preserved?.cullTransparentMesh != null)
                    {
                        var cr = kv.Value.GetComponent<CanvasRenderer>();
                        if (cr != null) cr.cullTransparentMesh = preserved.cullTransparentMesh.Value;
                    }
                    // Re-apply exact Transform/RectTransform after all components (notably root Canvas,
                    // which zeroes anchorMin/anchorMax/pivot/sizeDelta/scale upon AddComponent<Canvas>()!)
                    if (dto.prefabInstance == null)
                    {
                        ApplyTransformOrRectTransform(kv.Value, dto.rectTransform, preserved);
                    }
                }
            }

            nodeMap = map;
            return rootGo;
        }

        private static Component CreateOrGetSupportedShell(
            GameObject go,
            string compType,
            UnitySupportedComponentExtraDto extra)
        {
            // If the original Unity prefab used a custom subclass (e.g. CustomButton : Button), instantiate that exact subclass!
            if (extra != null && (!string.IsNullOrEmpty(extra.actualTypeName) || !string.IsNullOrEmpty(extra.scriptGuid)))
            {
                var subType = UIStudioAssetResolver.ResolveType(extra.actualTypeName, extra.scriptGuid);
                if (subType != null && typeof(Component).IsAssignableFrom(subType))
                {
                    var existingSub = go.GetComponent(subType);
                    return existingSub != null ? existingSub : go.AddComponent(subType);
                }
            }

            return compType switch
            {
                "Image" => GetOrAddComponent<Image>(go),
                "RawImage" => GetOrAddComponent<RawImage>(go),
                "TMP_Text" => GetOrAddComponent<TextMeshProUGUI>(go),
                "Button" => GetOrAddComponent<Button>(go),
                "Toggle" => GetOrAddComponent<Toggle>(go),
                "ToggleGroup" => GetOrAddComponent<ToggleGroup>(go),
                "Slider" => GetOrAddComponent<Slider>(go),
                "TMP_InputField" => GetOrAddComponent<TMP_InputField>(go),
                "TMP_Dropdown" => GetOrAddComponent<TMP_Dropdown>(go),
                "Scrollbar" => GetOrAddComponent<Scrollbar>(go),
                "ScrollRect" => GetOrAddComponent<ScrollRect>(go),
                "RectMask2D" => GetOrAddComponent<RectMask2D>(go),
                "Mask" => GetOrAddComponent<Mask>(go),
                "SoftMask" => ResolveOptionalOrFallback(go, "Coffee.UISoftMask.SoftMask, Coffee.SoftMaskForUGUI", typeof(Mask)),
                "SoftMaskable" => ResolveOptionalOrFallback(go, "Coffee.UISoftMask.SoftMaskable, Coffee.SoftMaskForUGUI", null),
                "MaskingShape" => ResolveOptionalOrFallback(go, "Coffee.UISoftMask.MaskingShape, Coffee.SoftMaskForUGUI", null),
                "CanvasGroup" => GetOrAddComponent<CanvasGroup>(go),
                "CanvasRenderer" => GetOrAddComponent<CanvasRenderer>(go),
                "Canvas" => GetOrAddComponent<Canvas>(go),
                "GraphicRaycaster" => GetOrAddComponent<GraphicRaycaster>(go),
                "HorizontalLayoutGroup" => GetOrAddComponent<HorizontalLayoutGroup>(go),
                "VerticalLayoutGroup" => GetOrAddComponent<VerticalLayoutGroup>(go),
                "GridLayoutGroup" => GetOrAddComponent<GridLayoutGroup>(go),
                "LayoutElement" => GetOrAddComponent<LayoutElement>(go),
                "ContentSizeFitter" => GetOrAddComponent<ContentSizeFitter>(go),
                "AspectRatioFitter" => GetOrAddComponent<AspectRatioFitter>(go),
                _ => null
            };
        }

        private static void RestoreComponentSnapshot(
            Component comp,
            string serializedJson,
            List<UnityObjectRefBindingDto> objectRefs,
            Dictionary<string, GameObject> nodeMap)
        {
            if (comp == null) return;

            if (!string.IsNullOrEmpty(serializedJson))
            {
                try
                {
                    EditorJsonUtility.FromJsonOverwrite(serializedJson, comp);
                }
                catch
                {
                    // Guard against schema/version drift in custom components across Unity versions
                }
            }

            var refMap = new Dictionary<string, UnityObjectRefBindingDto>(StringComparer.Ordinal);
            if (objectRefs != null)
            {
                foreach (var binding in objectRefs)
                {
                    if (!string.IsNullOrEmpty(binding?.propertyPath))
                    {
                        refMap[binding.propertyPath] = binding;
                    }
                }
            }

            var so = new SerializedObject(comp);
            var prop = so.GetIterator();
            bool enterChildren = true;
            bool modified = false;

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
                    if (refMap.TryGetValue(prop.propertyPath, out var binding))
                    {
                        var resolved = UIStudioAssetResolver.ResolveObjectReference(binding, nodeMap);
                        prop.objectReferenceValue = resolved;
                        modified = true;
                    }
                    else if (prop.objectReferenceInstanceIDValue != 0)
                    {
                        // Clear any stale instanceID left behind by EditorJsonUtility.FromJsonOverwrite
                        prop.objectReferenceValue = null;
                        modified = true;
                    }
                    continue;
                }

                enterChildren = true;
            }

            if (modified)
            {
                so.ApplyModifiedPropertiesWithoutUndo();
            }
        }

        private static bool IsReferencingControlComponent(string type) =>
            type == "Button" ||
            type == "Toggle" ||
            type == "Slider" ||
            type == "Scrollbar" ||
            type == "TMP_InputField" ||
            type == "TMP_Dropdown" ||
            type == "ScrollRect";

        /// <summary>
        /// Unity-safe GetOrAddComponent avoiding C# null-coalescing '??' which bypasses UnityEngine.Object's
        /// overloaded == null check (causing MissingComponentException on built-in engine components like CanvasGroup).
        /// </summary>
        private static Component ResolveOptionalOrFallback(GameObject go, string qualifiedTypeName, Type fallbackType)
        {
            var t = UIStudioAssetResolver.ResolveType(qualifiedTypeName, null);
            if (t != null && typeof(Component).IsAssignableFrom(t))
            {
                var existing = go.GetComponent(t);
                return existing != null ? existing : go.AddComponent(t);
            }
            if (fallbackType != null && typeof(Component).IsAssignableFrom(fallbackType))
            {
                var existing = go.GetComponent(fallbackType);
                return existing != null ? existing : go.AddComponent(fallbackType);
            }
            return null;
        }

        private static T GetOrAddComponent<T>(GameObject go) where T : Component
        {
            var existing = go.GetComponent<T>();
            return existing != null ? existing : go.AddComponent<T>();
        }

        private static void ApplyTransformOrRectTransform(
            GameObject go,
            RectTransformDto dto,
            UnityPreservedNodeDataDto preserved,
            bool onlyIfChanged = false)
        {
            if (go == null || dto == null) return;

            float rotX = preserved?.localRotationX ?? 0f;
            float rotY = preserved?.localRotationY ?? 0f;
            float scaleZ = preserved?.localScaleZ ?? 1f;

            var rt = go.GetComponent<RectTransform>();
            if (rt != null)
            {
                var targetAnchorMin = dto.anchorMin.ToVector2();
                var targetAnchorMax = dto.anchorMax.ToVector2();
                var targetPivot = dto.pivot.ToVector2();
                var targetSizeDelta = dto.sizeDelta.ToVector2();
                var targetRot = Quaternion.Euler(rotX, rotY, dto.rotationZ);
                var targetScale = new Vector3(dto.scale.x, dto.scale.y, scaleZ);

                if (!onlyIfChanged || (rt.anchorMin - targetAnchorMin).sqrMagnitude > 1e-8f)
                    rt.anchorMin = targetAnchorMin;
                if (!onlyIfChanged || (rt.anchorMax - targetAnchorMax).sqrMagnitude > 1e-8f)
                    rt.anchorMax = targetAnchorMax;
                if (!onlyIfChanged || (rt.pivot - targetPivot).sqrMagnitude > 1e-8f)
                    rt.pivot = targetPivot;
                if (!onlyIfChanged || (rt.sizeDelta - targetSizeDelta).sqrMagnitude > 1e-6f)
                    rt.sizeDelta = targetSizeDelta;

                if (preserved?.localPositionZ != null)
                {
                    var targetPos3D = new Vector3(
                        dto.anchoredPosition.x,
                        dto.anchoredPosition.y,
                        preserved.localPositionZ.Value);
                    if (!onlyIfChanged || (rt.anchoredPosition3D - targetPos3D).sqrMagnitude > 1e-6f)
                        rt.anchoredPosition3D = targetPos3D;
                }
                else
                {
                    var targetPos = dto.anchoredPosition.ToVector2();
                    if (!onlyIfChanged || (rt.anchoredPosition - targetPos).sqrMagnitude > 1e-6f)
                        rt.anchoredPosition = targetPos;
                }

                if (!onlyIfChanged || Quaternion.Angle(rt.localRotation, targetRot) > 0.001f)
                    rt.localRotation = targetRot;
                if (!onlyIfChanged || (rt.localScale - targetScale).sqrMagnitude > 1e-8f)
                    rt.localScale = targetScale;
            }
            else
            {
                var tr = go.transform;
                var targetLocalPos = preserved?.localPosition != null
                    ? preserved.localPosition.ToVector3()
                    : new Vector3(dto.anchoredPosition.x, dto.anchoredPosition.y, preserved?.localPositionZ ?? 0f);
                var targetRot = Quaternion.Euler(rotX, rotY, dto.rotationZ);
                var targetScale = new Vector3(dto.scale.x, dto.scale.y, scaleZ);

                if (!onlyIfChanged || (tr.localPosition - targetLocalPos).sqrMagnitude > 1e-6f)
                    tr.localPosition = targetLocalPos;
                if (!onlyIfChanged || Quaternion.Angle(tr.localRotation, targetRot) > 0.001f)
                    tr.localRotation = targetRot;
                if (!onlyIfChanged || (tr.localScale - targetScale).sqrMagnitude > 1e-8f)
                    tr.localScale = targetScale;
            }
        }

        private static void ApplyComponent(
            GameObject go,
            JObject compObj,
            Dictionary<string, GameObject> nodeMap,
            UIStudioAssetResolver assets,
            bool preserveMissingAssets = false,
            List<string> warnings = null)
        {
            var type = compObj.Value<string>("type");
            var enabled = compObj.Value<bool?>("enabled") ?? true;

            T FindNodeComp<T>(string refNodeId) where T : Component =>
                !string.IsNullOrEmpty(refNodeId) && nodeMap.TryGetValue(refNodeId, out var target)
                    ? target.GetComponent<T>()
                    : null;

            switch (type)
            {
                case "Image":
                {
                    var img = GetOrAddComponent<Image>(go);
                    img.enabled = enabled;
                    var spriteId = compObj.Value<string>("spriteId");
                    var spriteAtlasId = compObj.Value<string>("spriteAtlasId");
                    var resolvedSprite = assets.GetSprite(spriteId) ?? assets.GetSpriteFromAtlas(spriteAtlasId, spriteId);
                    if (string.IsNullOrEmpty(spriteId))
                    {
                        img.sprite = null;
                    }
                    else if (resolvedSprite != null)
                    {
                        img.sprite = resolvedSprite;
                    }
                    else if (!preserveMissingAssets)
                    {
                        img.sprite = null;
                    }
                    else
                    {
                        warnings?.Add($"Could not resolve Sprite '{spriteId}' on '{go.name}'; kept existing prefab sprite.");
                    }
                    img.color = ReadRgba(compObj["color"]);
                    if (Enum.TryParse<Image.Type>(compObj.Value<string>("imageType"), out var imgType))
                        img.type = imgType;
                    if (img.type == Image.Type.Filled && img.sprite == null)
                    {
                        // Unity ignores fillAmount on Filled Images without a sprite; assign solid white pixel sprite
                        img.sprite = assets.GetOrCreateSolidWhiteSprite();
                    }
                    img.preserveAspect = compObj.Value<bool?>("preserveAspect") ?? false;
                    img.fillCenter = compObj.Value<bool?>("fillCenter") ?? true;
                    img.pixelsPerUnitMultiplier = compObj.Value<float?>("pixelsPerUnitMultiplier") ?? 1f;
                    if (Enum.TryParse<Image.FillMethod>(compObj.Value<string>("fillMethod"), out var fm))
                        img.fillMethod = fm;
                    img.fillOrigin = compObj.Value<int?>("fillOrigin") ?? 0;
                    img.fillAmount = compObj.Value<float?>("fillAmount") ?? 1f;
                    img.fillClockwise = compObj.Value<bool?>("fillClockwise") ?? true;
                    img.raycastTarget = compObj.Value<bool?>("raycastTarget") ?? true;
                    img.maskable = compObj.Value<bool?>("maskable") ?? true;
                    break;
                }
                case "RawImage":
                {
                    var ri = GetOrAddComponent<RawImage>(go);
                    ri.enabled = enabled;
                    var textureId = compObj.Value<string>("textureId");
                    var resolvedTex = assets.GetTexture(textureId);
                    if (string.IsNullOrEmpty(textureId))
                    {
                        ri.texture = null;
                    }
                    else if (resolvedTex != null)
                    {
                        ri.texture = resolvedTex;
                    }
                    else if (!preserveMissingAssets)
                    {
                        ri.texture = null;
                    }
                    else
                    {
                        warnings?.Add($"Could not resolve Texture '{textureId}' on '{go.name}'; kept existing prefab texture.");
                    }
                    ri.color = ReadRgba(compObj["color"]);
                    var uvObj = compObj["uvRect"] as JObject;
                    if (uvObj != null)
                    {
                        ri.uvRect = new Rect(
                            uvObj.Value<float?>("x") ?? 0f,
                            uvObj.Value<float?>("y") ?? 0f,
                            uvObj.Value<float?>("width") ?? 1f,
                            uvObj.Value<float?>("height") ?? 1f);
                        if (ri.texture != null &&
                            (Mathf.Abs(ri.uvRect.width) > 1.001f || Mathf.Abs(ri.uvRect.height) > 1.001f))
                        {
                            assets.EnsureTextureWrapRepeat(ri.texture);
                        }
                    }
                    ri.raycastTarget = compObj.Value<bool?>("raycastTarget") ?? true;
                    ri.maskable = compObj.Value<bool?>("maskable") ?? true;
                    break;
                }
                case "TMP_Text":
                {
                    var tmp = go.GetComponent<TMP_Text>();
                    if (tmp == null) tmp = go.AddComponent<TextMeshProUGUI>();
                    tmp.enabled = enabled;
                    var dtoText = compObj.Value<string>("text") ?? "";
                    // Preserve TMP_InputField's trailing zero-width space sentinel (\u200B) if already restored
                    // by supportedComponentExtras and the visible text was not modified in UI Studio.
                    if (!string.Equals(tmp.text, dtoText + "\u200B", StringComparison.Ordinal))
                    {
                        tmp.text = dtoText;
                    }
                    var font = assets.GetFont(compObj.Value<string>("fontId"));
                    // Only assign font when different so custom preserved fontSharedMaterial presets are never reset!
                    if (font != null && tmp.font != font) tmp.font = font;
                    tmp.fontSize = compObj.Value<float?>("fontSize") ?? 36f;
                    tmp.color = ReadRgba(compObj["color"]);

                    var styleObj = compObj["fontStyle"] as JObject;
                    FontStyles fs = FontStyles.Normal;
                    if (styleObj != null)
                    {
                        if (styleObj.Value<bool?>("bold") == true) fs |= FontStyles.Bold;
                        if (styleObj.Value<bool?>("italic") == true) fs |= FontStyles.Italic;
                        if (styleObj.Value<bool?>("underline") == true) fs |= FontStyles.Underline;
                        if (styleObj.Value<bool?>("strikethrough") == true) fs |= FontStyles.Strikethrough;
                        if (styleObj.Value<bool?>("upperCase") == true) fs |= FontStyles.UpperCase;
                        if (styleObj.Value<bool?>("lowerCase") == true) fs |= FontStyles.LowerCase;
                        if (styleObj.Value<bool?>("smallCaps") == true) fs |= FontStyles.SmallCaps;
                    }
                    tmp.fontStyle = fs;

                    tmp.horizontalAlignment = MapHAlign(compObj.Value<string>("horizontalAlignment"));
                    tmp.verticalAlignment = MapVAlign(compObj.Value<string>("verticalAlignment"));
                    if (Enum.TryParse<TextWrappingModes>(compObj.Value<string>("textWrappingMode"), out var wrapMode))
                    {
                        tmp.textWrappingMode = wrapMode;
                    }
                    else
                    {
                        tmp.textWrappingMode = (compObj.Value<bool?>("wordWrapping") ?? true)
                            ? TextWrappingModes.Normal
                            : TextWrappingModes.NoWrap;
                    }
                    tmp.overflowMode = MapOverflow(compObj.Value<string>("overflowMode"));
                    tmp.characterSpacing = compObj.Value<float?>("characterSpacing") ?? 0f;
                    tmp.lineSpacing = compObj.Value<float?>("lineSpacing") ?? 0f;
                    tmp.enableAutoSizing = compObj.Value<bool?>("autoSize") ?? false;
                    tmp.fontSizeMin = compObj.Value<float?>("fontSizeMin") ?? 18f;
                    tmp.fontSizeMax = compObj.Value<float?>("fontSizeMax") ?? 72f;
                    var marginObj = compObj["margin"] as JObject;
                    if (marginObj != null)
                    {
                        tmp.margin = new Vector4(
                            marginObj.Value<float?>("left") ?? 0f,
                            marginObj.Value<float?>("top") ?? 0f,
                            marginObj.Value<float?>("right") ?? 0f,
                            marginObj.Value<float?>("bottom") ?? 0f);
                    }
                    if (compObj["richText"] != null)
                    {
                        tmp.richText = compObj.Value<bool?>("richText") ?? true;
                    }
                    tmp.raycastTarget = compObj.Value<bool?>("raycastTarget") ?? false;
                    break;
                }
                case "Button":
                {
                    var btn = GetOrAddComponent<Button>(go);
                    btn.enabled = enabled;
                    btn.interactable = compObj.Value<bool?>("interactable") ?? true;
                    btn.transition = MapTransition(compObj.Value<string>("transition"));
                    if (compObj.ContainsKey("targetGraphicNodeId"))
                    {
                        btn.targetGraphic = FindNodeComp<Graphic>(compObj.Value<string>("targetGraphicNodeId"));
                    }
                    else
                    {
                        var selfGraphic = go.GetComponent<Graphic>();
                        btn.targetGraphic = selfGraphic != null ? selfGraphic : null;
                    }
                    btn.colors = ReadColorBlock(compObj["colors"] as JObject);
                    btn.spriteState = ReadSpriteState(compObj["spriteState"] as JObject, assets);
                    break;
                }
                case "Toggle":
                {
                    var tgl = GetOrAddComponent<Toggle>(go);
                    tgl.enabled = enabled;
                    tgl.interactable = compObj.Value<bool?>("interactable") ?? true;
                    tgl.transition = MapTransition(compObj.Value<string>("transition"));
                    tgl.targetGraphic = FindNodeComp<Graphic>(compObj.Value<string>("targetGraphicNodeId"));
                    tgl.graphic = FindNodeComp<Graphic>(compObj.Value<string>("graphicNodeId"));
                    tgl.colors = ReadColorBlock(compObj["colors"] as JObject);
                    tgl.spriteState = ReadSpriteState(compObj["spriteState"] as JObject, assets);

                    ToggleGroup group = FindNodeComp<ToggleGroup>(compObj.Value<string>("toggleGroupNodeId"));
                    if (group == null)
                    {
                        var groupName = compObj.Value<string>("toggleGroupName");
                        if (!string.IsNullOrEmpty(groupName))
                        {
                            foreach (var candidateGo in nodeMap.Values)
                            {
                                if (candidateGo != null && candidateGo.name == groupName)
                                {
                                    group = GetOrAddComponent<ToggleGroup>(candidateGo);
                                    break;
                                }
                            }
                        }
                    }

                    var so = new SerializedObject(tgl);
                    var pIsOn = so.FindProperty("m_IsOn");
                    if (pIsOn != null) pIsOn.boolValue = compObj.Value<bool?>("isOn") ?? true;
                    var pGroup = so.FindProperty("m_Group");
                    if (pGroup != null) pGroup.objectReferenceValue = group;
                    so.ApplyModifiedPropertiesWithoutUndo();
                    break;
                }
                case "ToggleGroup":
                {
                    var tg = GetOrAddComponent<ToggleGroup>(go);
                    tg.enabled = enabled;
                    tg.allowSwitchOff = compObj.Value<bool?>("allowSwitchOff") ?? false;
                    break;
                }
                case "Slider":
                {
                    var sld = GetOrAddComponent<Slider>(go);
                    sld.enabled = enabled;
                    sld.interactable = compObj.Value<bool?>("interactable") ?? true;
                    sld.targetGraphic = FindNodeComp<Graphic>(compObj.Value<string>("targetGraphicNodeId"));
                    sld.transition = MapTransition(compObj.Value<string>("transition"));
                    sld.colors = ReadColorBlock(compObj["colors"] as JObject);
                    sld.spriteState = ReadSpriteState(compObj["spriteState"] as JObject, assets);

                    var so = new SerializedObject(sld);
                    if (Enum.TryParse<Slider.Direction>(compObj.Value<string>("direction"), out var dir))
                    {
                        var pDir = so.FindProperty("m_Direction");
                        if (pDir != null) pDir.enumValueIndex = (int)dir;
                    }
                    var pMin = so.FindProperty("m_MinValue");
                    if (pMin != null) pMin.floatValue = compObj.Value<float?>("minValue") ?? 0f;
                    var pMax = so.FindProperty("m_MaxValue");
                    if (pMax != null) pMax.floatValue = compObj.Value<float?>("maxValue") ?? 1f;
                    var pWhole = so.FindProperty("m_WholeNumbers");
                    if (pWhole != null) pWhole.boolValue = compObj.Value<bool?>("wholeNumbers") ?? false;
                    var pFill = so.FindProperty("m_FillRect");
                    if (pFill != null) pFill.objectReferenceValue = FindNodeComp<RectTransform>(compObj.Value<string>("fillRectNodeId"));
                    var pHandle = so.FindProperty("m_HandleRect");
                    if (pHandle != null) pHandle.objectReferenceValue = FindNodeComp<RectTransform>(compObj.Value<string>("handleRectNodeId"));
                    var pVal = so.FindProperty("m_Value");
                    if (pVal != null) pVal.floatValue = compObj.Value<float?>("value") ?? 0.5f;
                    so.ApplyModifiedPropertiesWithoutUndo();
                    break;
                }
                case "TMP_InputField":
                {
                    var inp = GetOrAddComponent<TMP_InputField>(go);
                    inp.enabled = enabled;
                    inp.interactable = compObj.Value<bool?>("interactable") ?? true;

                    var textComp = FindNodeComp<TMP_Text>(compObj.Value<string>("textComponentNodeId"));
                    bool savedTextCompRichText = textComp != null && textComp.richText;

                    var so = new SerializedObject(inp);
                    var pPh = so.FindProperty("m_Placeholder");
                    if (pPh != null) pPh.objectReferenceValue = FindNodeComp<Graphic>(compObj.Value<string>("placeholderNodeId"));
                    var pTxtComp = so.FindProperty("m_TextComponent");
                    if (pTxtComp != null) pTxtComp.objectReferenceValue = textComp;
                    if (Enum.TryParse<TMP_InputField.ContentType>(compObj.Value<string>("contentType"), out var ct))
                    {
                        var pCt = so.FindProperty("m_ContentType");
                        if (pCt != null) pCt.enumValueIndex = (int)ct;
                    }
                    if (Enum.TryParse<TMP_InputField.LineType>(compObj.Value<string>("lineType"), out var lt))
                    {
                        var pLt = so.FindProperty("m_LineType");
                        if (pLt != null) pLt.enumValueIndex = (int)lt;
                    }
                    var pLimit = so.FindProperty("m_CharacterLimit");
                    if (pLimit != null) pLimit.intValue = compObj.Value<int?>("characterLimit") ?? 0;
                    if (compObj["richText"] != null)
                    {
                        var pRich = so.FindProperty("m_RichText");
                        if (pRich != null) pRich.boolValue = compObj.Value<bool?>("richText") ?? true;
                    }

                    bool useCustomCaret = compObj["customCaretColor"] != null
                        ? (compObj.Value<bool?>("customCaretColor") ?? false)
                        : compObj["caretColor"] != null;
                    var pCustomCaret = so.FindProperty("m_CustomCaretColor");
                    if (pCustomCaret != null) pCustomCaret.boolValue = useCustomCaret;
                    if (useCustomCaret)
                    {
                        var pCaret = so.FindProperty("m_CaretColor");
                        if (pCaret != null) pCaret.colorValue = ReadRgba(compObj["caretColor"]);
                    }
                    var pSel = so.FindProperty("m_SelectionColor");
                    if (pSel != null) pSel.colorValue = ReadRgba(compObj["selectionColor"]);
                    var pText = so.FindProperty("m_Text");
                    if (pText != null) pText.stringValue = compObj.Value<string>("text") ?? "";
                    so.ApplyModifiedPropertiesWithoutUndo();

                    if (textComp != null)
                    {
                        textComp.richText = savedTextCompRichText;
                    }
                    break;
                }
                case "TMP_Dropdown":
                {
                    var dd = GetOrAddComponent<TMP_Dropdown>(go);
                    dd.enabled = enabled;
                    dd.interactable = compObj.Value<bool?>("interactable") ?? true;
                    dd.transition = MapTransition(compObj.Value<string>("transition"));
                    dd.targetGraphic = FindNodeComp<Graphic>(compObj.Value<string>("targetGraphicNodeId"));
                    dd.colors = ReadColorBlock(compObj["colors"] as JObject);
                    dd.spriteState = ReadSpriteState(compObj["spriteState"] as JObject, assets);

                    var so = new SerializedObject(dd);
                    var pTemplate = so.FindProperty("m_Template");
                    if (pTemplate != null) pTemplate.objectReferenceValue = FindNodeComp<RectTransform>(compObj.Value<string>("templateNodeId"));
                    var pCapTxt = so.FindProperty("m_CaptionText");
                    if (pCapTxt != null) pCapTxt.objectReferenceValue = FindNodeComp<TMP_Text>(compObj.Value<string>("captionTextNodeId"));
                    var pCapImg = so.FindProperty("m_CaptionImage");
                    if (pCapImg != null) pCapImg.objectReferenceValue = FindNodeComp<Image>(compObj.Value<string>("captionImageNodeId"));
                    var pItemTxt = so.FindProperty("m_ItemText");
                    if (pItemTxt != null) pItemTxt.objectReferenceValue = FindNodeComp<TMP_Text>(compObj.Value<string>("itemTextNodeId"));
                    var pItemImg = so.FindProperty("m_ItemImage");
                    if (pItemImg != null) pItemImg.objectReferenceValue = FindNodeComp<Image>(compObj.Value<string>("itemImageNodeId"));
                    var pVal = so.FindProperty("m_Value");
                    if (pVal != null) pVal.intValue = compObj.Value<int?>("value") ?? 0;
                    var pFade = so.FindProperty("m_AlphaFadeSpeed");
                    if (pFade != null) pFade.floatValue = compObj.Value<float?>("alphaFadeSpeed") ?? 0.15f;

                    var optionsArr = compObj["options"] as JArray;
                    var pOptionsList = so.FindProperty("m_Options.m_Options");
                    if (optionsArr != null && pOptionsList != null && pOptionsList.isArray)
                    {
                        int prevCount = pOptionsList.arraySize;
                        pOptionsList.arraySize = optionsArr.Count;
                        for (int i = 0; i < optionsArr.Count; i++)
                        {
                            var optObj = optionsArr[i] as JObject;
                            var elem = pOptionsList.GetArrayElementAtIndex(i);
                            var pText = elem.FindPropertyRelative("m_Text");
                            if (pText != null) pText.stringValue = optObj?.Value<string>("text") ?? "";
                            var pImg = elem.FindPropertyRelative("m_Image");
                            if (pImg != null)
                            {
                                var optSpriteId = optObj?.Value<string>("imageId") ?? optObj?.Value<string>("spriteId");
                                pImg.objectReferenceValue = assets.GetSprite(optSpriteId);
                            }
                            if (i >= prevCount)
                            {
                                var pCol = elem.FindPropertyRelative("m_Color");
                                if (pCol != null) pCol.colorValue = Color.white;
                            }
                        }
                    }

                    so.ApplyModifiedPropertiesWithoutUndo();
                    break;
                }
                case "Scrollbar":
                {
                    var sb = GetOrAddComponent<Scrollbar>(go);
                    sb.enabled = enabled;
                    sb.interactable = compObj.Value<bool?>("interactable") ?? true;
                    sb.transition = MapTransition(compObj.Value<string>("transition"));
                    sb.targetGraphic = FindNodeComp<Graphic>(compObj.Value<string>("targetGraphicNodeId"));
                    sb.colors = ReadColorBlock(compObj["colors"] as JObject);
                    sb.spriteState = ReadSpriteState(compObj["spriteState"] as JObject, assets);

                    var handleRt = FindNodeComp<RectTransform>(compObj.Value<string>("handleRectNodeId"));
                    var so = new SerializedObject(sb);
                    var pHandle = so.FindProperty("m_HandleRect");
                    if (pHandle != null) pHandle.objectReferenceValue = handleRt;
                    if (Enum.TryParse<Scrollbar.Direction>(compObj.Value<string>("direction"), out var dir))
                    {
                        var pDir = so.FindProperty("m_Direction");
                        if (pDir != null) pDir.enumValueIndex = (int)dir;
                    }
                    var pVal = so.FindProperty("m_Value");
                    if (pVal != null) pVal.floatValue = compObj.Value<float?>("value") ?? 0f;
                    var pSize = so.FindProperty("m_Size");
                    if (pSize != null) pSize.floatValue = compObj.Value<float?>("size") ?? 0.2f;
                    var pSteps = so.FindProperty("m_NumberOfSteps");
                    if (pSteps != null) pSteps.intValue = compObj.Value<int?>("numberOfSteps") ?? 0;
                    so.ApplyModifiedPropertiesWithoutUndo();
                    break;
                }
                case "ScrollRect":
                {
                    var sc = GetOrAddComponent<ScrollRect>(go);
                    sc.enabled = enabled;

                    var so = new SerializedObject(sc);
                    var pContent = so.FindProperty("m_Content");
                    if (pContent != null) pContent.objectReferenceValue = FindNodeComp<RectTransform>(compObj.Value<string>("contentNodeId"));
                    var pViewport = so.FindProperty("m_Viewport");
                    if (pViewport != null) pViewport.objectReferenceValue = FindNodeComp<RectTransform>(compObj.Value<string>("viewportNodeId"));
                    var pHoriz = so.FindProperty("m_Horizontal");
                    if (pHoriz != null) pHoriz.boolValue = compObj.Value<bool?>("horizontal") ?? false;
                    var pVert = so.FindProperty("m_Vertical");
                    if (pVert != null) pVert.boolValue = compObj.Value<bool?>("vertical") ?? true;
                    if (Enum.TryParse<ScrollRect.MovementType>(compObj.Value<string>("movementType"), out var mt))
                    {
                        var pMt = so.FindProperty("m_MovementType");
                        if (pMt != null) pMt.enumValueIndex = (int)mt;
                    }
                    var pElast = so.FindProperty("m_Elasticity");
                    if (pElast != null) pElast.floatValue = compObj.Value<float?>("elasticity") ?? 0.1f;
                    var pInertia = so.FindProperty("m_Inertia");
                    if (pInertia != null) pInertia.boolValue = compObj.Value<bool?>("inertia") ?? true;
                    var pDecel = so.FindProperty("m_DecelerationRate");
                    if (pDecel != null) pDecel.floatValue = compObj.Value<float?>("decelerationRate") ?? 0.135f;
                    var pSens = so.FindProperty("m_ScrollSensitivity");
                    if (pSens != null) pSens.floatValue = compObj.Value<float?>("scrollSensitivity") ?? 1f;
                    var pHBar = so.FindProperty("m_HorizontalScrollbar");
                    if (pHBar != null) pHBar.objectReferenceValue = FindNodeComp<Scrollbar>(compObj.Value<string>("horizontalScrollbarNodeId"));
                    var pVBar = so.FindProperty("m_VerticalScrollbar");
                    if (pVBar != null) pVBar.objectReferenceValue = FindNodeComp<Scrollbar>(compObj.Value<string>("verticalScrollbarNodeId"));
                    so.ApplyModifiedPropertiesWithoutUndo();
                    break;
                }
                case "RectMask2D":
                {
                    var rm = GetOrAddComponent<RectMask2D>(go);
                    rm.enabled = enabled;
                    var pad = compObj["padding"]?.ToObject<NineSliceBorderDto>();
                    if (pad != null) rm.padding = pad.ToVector4();
                    var soft = compObj["softness"]?.ToObject<Vec2Dto>();
                    if (soft != null) rm.softness = new Vector2Int(Mathf.RoundToInt(soft.x), Mathf.RoundToInt(soft.y));
                    break;
                }
                case "Mask":
                {
                    var m = GetOrAddComponent<Mask>(go);
                    m.enabled = enabled;
                    m.showMaskGraphic = compObj.Value<bool?>("showMaskGraphic") ?? true;
                    break;
                }
                case "SoftMask":
                {
                    var smType = UIStudioAssetResolver.ResolveType("Coffee.UISoftMask.SoftMask, Coffee.SoftMaskForUGUI", null);
                    if (smType != null && typeof(Mask).IsAssignableFrom(smType))
                    {
                        var sm = (go.GetComponent(smType) ?? go.AddComponent(smType)) as Mask;
                        if (sm != null)
                        {
                            sm.enabled = enabled;
                            sm.showMaskGraphic = compObj.Value<bool?>("showMaskGraphic") ?? true;
                            var so = new SerializedObject(sm);
                            var pMode = so.FindProperty("m_MaskingMode");
                            if (pMode != null)
                            {
                                var mStr = compObj.Value<string>("maskingMode") ?? "SoftMasking";
                                pMode.enumValueIndex = mStr == "AntiAliasing" ? 1 : (mStr == "Normal" ? 2 : 0);
                            }
                            var pDs = so.FindProperty("m_DownSamplingRate");
                            if (pDs != null)
                            {
                                var dsStr = compObj.Value<string>("downSamplingRate") ?? "x1";
                                pDs.intValue = dsStr == "None" ? 0 : dsStr == "x2" ? 2 : dsStr == "x4" ? 4 : dsStr == "x8" ? 8 : 1;
                            }
                            var sr = compObj["softnessRange"];
                            if (sr != null)
                            {
                                var pMin = so.FindProperty("m_SoftnessRange.m_Min");
                                var pMax = so.FindProperty("m_SoftnessRange.m_Max");
                                if (pMin != null) pMin.floatValue = Mathf.Clamp01(sr.Value<float?>("min") ?? 0f);
                                if (pMax != null) pMax.floatValue = Mathf.Clamp01(sr.Value<float?>("max") ?? 1f);
                            }
                            var pAa = so.FindProperty("m_AntiAliasingThreshold");
                            if (pAa != null) pAa.floatValue = Mathf.Clamp01(compObj.Value<float?>("antiAliasingThreshold") ?? 0f);
                            var pAlphaHit = so.FindProperty("m_AlphaHitTest");
                            if (pAlphaHit != null) pAlphaHit.boolValue = compObj.Value<bool?>("alphaHitTest") ?? false;
                            so.ApplyModifiedPropertiesWithoutUndo();
                        }
                    }
                    else
                    {
                        var fallback = GetOrAddComponent<Mask>(go);
                        fallback.enabled = enabled;
                        fallback.showMaskGraphic = compObj.Value<bool?>("showMaskGraphic") ?? true;
                        warnings?.Add($"SoftMask on '{go.name}' fell back to UnityEngine.UI.Mask because Coffee.UISoftMask is not installed in this Unity project.");
                    }
                    break;
                }
                case "SoftMaskable":
                {
                    var smkType = UIStudioAssetResolver.ResolveType("Coffee.UISoftMask.SoftMaskable, Coffee.SoftMaskForUGUI", null);
                    if (smkType != null && typeof(Component).IsAssignableFrom(smkType))
                    {
                        var smk = go.GetComponent(smkType) ?? go.AddComponent(smkType);
                        if (smk is Behaviour beh) beh.enabled = enabled;
                        var so = new SerializedObject(smk);
                        var pSelf = so.FindProperty("m_IgnoreSelf");
                        if (pSelf != null) pSelf.boolValue = compObj.Value<bool?>("ignoreSelf") ?? false;
                        var pChild = so.FindProperty("m_IgnoreChildren");
                        if (pChild != null) pChild.boolValue = compObj.Value<bool?>("ignoreChildren") ?? false;
                        var pPow = so.FindProperty("m_Power");
                        if (pPow != null) pPow.floatValue = Mathf.Clamp(compObj.Value<float?>("power") ?? 1f, 0.5f, 5f);
                        so.ApplyModifiedPropertiesWithoutUndo();
                    }
                    break;
                }
                case "MaskingShape":
                {
                    var msType = UIStudioAssetResolver.ResolveType("Coffee.UISoftMask.MaskingShape, Coffee.SoftMaskForUGUI", null);
                    if (msType != null && typeof(Component).IsAssignableFrom(msType))
                    {
                        var ms = go.GetComponent(msType) ?? go.AddComponent(msType);
                        if (ms is Behaviour beh) beh.enabled = enabled;
                        var so = new SerializedObject(ms);
                        var pMethod = so.FindProperty("m_MaskingMethod");
                        if (pMethod != null) pMethod.enumValueIndex = (compObj.Value<string>("maskingMethod") == "Subtract") ? 1 : 0;
                        var pShow = so.FindProperty("m_ShowMaskGraphic");
                        if (pShow != null) pShow.boolValue = compObj.Value<bool?>("showMaskGraphic") ?? false;
                        var sr = compObj["softnessRange"];
                        if (sr != null)
                        {
                            var pMin = so.FindProperty("m_SoftnessRange.m_Min");
                            var pMax = so.FindProperty("m_SoftnessRange.m_Max");
                            if (pMin != null) pMin.floatValue = Mathf.Clamp01(sr.Value<float?>("min") ?? 0f);
                            if (pMax != null) pMax.floatValue = Mathf.Clamp01(sr.Value<float?>("max") ?? 1f);
                        }
                        var pAa = so.FindProperty("m_AntiAliasingThreshold");
                        if (pAa != null) pAa.floatValue = Mathf.Clamp01(compObj.Value<float?>("antiAliasingThreshold") ?? 0f);
                        var pAlphaHit = so.FindProperty("m_AlphaHitTest");
                        if (pAlphaHit != null) pAlphaHit.boolValue = compObj.Value<bool?>("alphaHitTest") ?? false;
                        var pRc = so.FindProperty("m_RaycastMethod");
                        if (pRc != null)
                        {
                            var rcStr = compObj.Value<string>("raycastMethod") ?? "Auto";
                            pRc.enumValueIndex = rcStr == "Additive" ? 1 : rcStr == "Subtract" ? 2 : rcStr == "Ignore" ? 3 : 0;
                        }
                        so.ApplyModifiedPropertiesWithoutUndo();
                    }
                    break;
                }
                case "CanvasRenderer":
                {
                    var cr = GetOrAddComponent<CanvasRenderer>(go);
                    cr.cullTransparentMesh = compObj.Value<bool?>("cullTransparentMesh") ?? true;
                    break;
                }
                case "CanvasGroup":
                {
                    var cg = GetOrAddComponent<CanvasGroup>(go);
                    cg.enabled = enabled;
                    cg.alpha = compObj.Value<float?>("alpha") ?? 1f;
                    cg.interactable = compObj.Value<bool?>("interactable") ?? true;
                    cg.blocksRaycasts = compObj.Value<bool?>("blocksRaycasts") ?? true;
                    cg.ignoreParentGroups = compObj.Value<bool?>("ignoreParentGroups") ?? false;
                    break;
                }
                case "Canvas":
                {
                    var cv = GetOrAddComponent<Canvas>(go);
                    cv.enabled = enabled;

                    // Write override sorting fields via SerializedObject so they serialize accurately
                    // even while the nested Canvas prefab is detached from a root Canvas!
                    var so = new SerializedObject(cv);
                    var pOverrideSorting = so.FindProperty("m_OverrideSorting");
                    if (pOverrideSorting != null) pOverrideSorting.boolValue = compObj.Value<bool?>("overrideSorting") ?? false;
                    var pOrder = so.FindProperty("m_SortingOrder");
                    if (pOrder != null) pOrder.intValue = compObj.Value<int?>("sortingOrder") ?? 0;
                    var layerName = compObj.Value<string>("sortingLayerName");
                    if (!string.IsNullOrEmpty(layerName))
                    {
                        var pLayerId = so.FindProperty("m_SortingLayerID");
                        if (pLayerId != null) pLayerId.intValue = SortingLayer.NameToID(layerName);
                    }
                    var pOverridePP = so.FindProperty("m_OverridePixelPerfect");
                    if (pOverridePP != null) pOverridePP.boolValue = compObj.Value<bool?>("overridePixelPerfect") ?? false;
                    var pPP = so.FindProperty("m_PixelPerfect");
                    if (pPP != null) pPP.boolValue = compObj.Value<bool?>("pixelPerfect") ?? false;
                    if (compObj["additionalShaderChannels"] != null)
                    {
                        var pChannels = so.FindProperty("m_AdditionalShaderChannelsFlag");
                        if (pChannels != null) pChannels.intValue = compObj.Value<int>("additionalShaderChannels");
                    }
                    so.ApplyModifiedPropertiesWithoutUndo();
                    break;
                }
                case "GraphicRaycaster":
                {
                    var gr = GetOrAddComponent<GraphicRaycaster>(go);
                    gr.enabled = enabled;
                    gr.ignoreReversedGraphics = compObj.Value<bool?>("ignoreReversedGraphics") ?? true;
                    if (Enum.TryParse<GraphicRaycaster.BlockingObjects>(compObj.Value<string>("blockingObjects"), out var bo))
                        gr.blockingObjects = bo;
                    if (compObj["blockingMask"] != null)
                        gr.blockingMask = compObj.Value<int>("blockingMask");
                    break;
                }
                case "HorizontalLayoutGroup":
                case "VerticalLayoutGroup":
                {
                    HorizontalOrVerticalLayoutGroup lg = type == "VerticalLayoutGroup"
                        ? (HorizontalOrVerticalLayoutGroup)GetOrAddComponent<VerticalLayoutGroup>(go)
                        : GetOrAddComponent<HorizontalLayoutGroup>(go);
                    lg.enabled = enabled;
                    lg.padding = ReadPadding(compObj["padding"] as JObject);
                    lg.spacing = compObj.Value<float?>("spacing") ?? 0f;
                    if (Enum.TryParse<TextAnchor>(compObj.Value<string>("childAlignment"), out var align))
                        lg.childAlignment = align;
                    lg.reverseArrangement = compObj.Value<bool?>("reverseArrangement") ?? false;
                    lg.childControlWidth = compObj.Value<bool?>("childControlWidth") ?? true;
                    lg.childControlHeight = compObj.Value<bool?>("childControlHeight") ?? true;
                    lg.childScaleWidth = compObj.Value<bool?>("childScaleWidth") ?? false;
                    lg.childScaleHeight = compObj.Value<bool?>("childScaleHeight") ?? false;
                    lg.childForceExpandWidth = compObj.Value<bool?>("childForceExpandWidth") ?? true;
                    lg.childForceExpandHeight = compObj.Value<bool?>("childForceExpandHeight") ?? true;
                    break;
                }
                case "GridLayoutGroup":
                {
                    var glg = GetOrAddComponent<GridLayoutGroup>(go);
                    glg.enabled = enabled;
                    glg.padding = ReadPadding(compObj["padding"] as JObject);
                    var cs = compObj["cellSize"]?.ToObject<Vec2Dto>();
                    if (cs != null) glg.cellSize = cs.ToVector2();
                    var sp = compObj["spacing"]?.ToObject<Vec2Dto>();
                    if (sp != null) glg.spacing = sp.ToVector2();
                    if (Enum.TryParse<GridLayoutGroup.Corner>(compObj.Value<string>("startCorner"), out var corner))
                        glg.startCorner = corner;
                    if (Enum.TryParse<GridLayoutGroup.Axis>(compObj.Value<string>("startAxis"), out var axis))
                        glg.startAxis = axis;
                    if (Enum.TryParse<TextAnchor>(compObj.Value<string>("childAlignment"), out var align))
                        glg.childAlignment = align;
                    if (Enum.TryParse<GridLayoutGroup.Constraint>(compObj.Value<string>("constraint"), out var constraint))
                        glg.constraint = constraint;
                    glg.constraintCount = Mathf.Max(1, compObj.Value<int?>("constraintCount") ?? 2);
                    break;
                }
                case "LayoutElement":
                {
                    var le = GetOrAddComponent<LayoutElement>(go);
                    le.enabled = enabled;
                    le.ignoreLayout = compObj.Value<bool?>("ignoreLayout") ?? false;
                    le.minWidth = compObj.Value<float?>("minWidth") ?? -1f;
                    le.minHeight = compObj.Value<float?>("minHeight") ?? -1f;
                    le.preferredWidth = compObj.Value<float?>("preferredWidth") ?? -1f;
                    le.preferredHeight = compObj.Value<float?>("preferredHeight") ?? -1f;
                    le.flexibleWidth = compObj.Value<float?>("flexibleWidth") ?? -1f;
                    le.flexibleHeight = compObj.Value<float?>("flexibleHeight") ?? -1f;
                    le.layoutPriority = compObj.Value<int?>("layoutPriority") ?? 1;
                    break;
                }
                case "ContentSizeFitter":
                {
                    var csf = GetOrAddComponent<ContentSizeFitter>(go);
                    csf.enabled = enabled;
                    if (Enum.TryParse<ContentSizeFitter.FitMode>(compObj.Value<string>("horizontalFit"), out var hf))
                        csf.horizontalFit = hf;
                    if (Enum.TryParse<ContentSizeFitter.FitMode>(compObj.Value<string>("verticalFit"), out var vf))
                        csf.verticalFit = vf;
                    break;
                }
                case "AspectRatioFitter":
                {
                    var arf = GetOrAddComponent<AspectRatioFitter>(go);
                    arf.enabled = enabled;
                    if (Enum.TryParse<AspectRatioFitter.AspectMode>(compObj.Value<string>("aspectMode"), out var am))
                        arf.aspectMode = am;
                    arf.aspectRatio = Mathf.Max(0.01f, compObj.Value<float?>("aspectRatio") ?? 1f);
                    break;
                }
            }
        }

        private static RectOffset ReadPadding(JObject obj)
        {
            if (obj == null) return new RectOffset();
            return new RectOffset(
                Mathf.RoundToInt(obj.Value<float?>("left") ?? 0f),
                Mathf.RoundToInt(obj.Value<float?>("right") ?? 0f),
                Mathf.RoundToInt(obj.Value<float?>("top") ?? 0f),
                Mathf.RoundToInt(obj.Value<float?>("bottom") ?? 0f));
        }

        private static void ApplyPrefabOverrides(
            GameObject instanceRoot,
            PrefabAssetDto prefabDto,
            List<PropertyOverrideDto> overrides,
            UIStudioAssetResolver assets)
        {
            foreach (var ov in overrides)
            {
                var targetGo = ResolvePrefabChildBySourceId(instanceRoot, prefabDto, ov.targetSourceNodeId);
                if (targetGo == null || string.IsNullOrEmpty(ov.propertyPath)) continue;

                if (ov.propertyPath == "name")
                {
                    targetGo.name = ov.value?.ToString() ?? targetGo.name;
                }
                else if (ov.propertyPath == "active")
                {
                    targetGo.SetActive(ov.value?.Value<bool>() ?? true);
                }
                else if (ov.propertyPath == "component:TMP_Text.text")
                {
                    var tmp = targetGo.GetComponent<TMP_Text>();
                    if (tmp != null) tmp.text = ov.value?.ToString() ?? "";
                }
                else if (ov.propertyPath == "component:TMP_Text.color")
                {
                    var tmp = targetGo.GetComponent<TMP_Text>();
                    if (tmp != null) tmp.color = ReadRgba(ov.value);
                }
                else if (ov.propertyPath == "component:TMP_Text.fontSize")
                {
                    var tmp = targetGo.GetComponent<TMP_Text>();
                    if (tmp != null) tmp.fontSize = ov.value?.Value<float>() ?? tmp.fontSize;
                }
                else if (ov.propertyPath == "component:Image.color")
                {
                    var img = targetGo.GetComponent<Image>();
                    if (img != null) img.color = ReadRgba(ov.value);
                }
                else if (ov.propertyPath == "component:Image.spriteId")
                {
                    var img = targetGo.GetComponent<Image>();
                    if (img != null) img.sprite = assets.GetSprite(ov.value?.ToString());
                }
                else if (ov.propertyPath == "component:RawImage.color")
                {
                    var ri = targetGo.GetComponent<RawImage>();
                    if (ri != null) ri.color = ReadRgba(ov.value);
                }
                else if (ov.propertyPath == "component:RawImage.textureId")
                {
                    var ri = targetGo.GetComponent<RawImage>();
                    if (ri != null) ri.texture = assets.GetTexture(ov.value?.ToString());
                }
            }
        }

        private static GameObject ResolvePrefabChildBySourceId(
            GameObject instanceRoot,
            PrefabAssetDto prefabDto,
            string sourceNodeId)
        {
            if (sourceNodeId == prefabDto.rootNodeId) return instanceRoot;
            if (prefabDto.nodes == null || !prefabDto.nodes.ContainsKey(sourceNodeId)) return null;

            var pathSegments = new Stack<string>();
            var cursor = sourceNodeId;
            while (!string.IsNullOrEmpty(cursor) && cursor != prefabDto.rootNodeId && prefabDto.nodes.TryGetValue(cursor, out var node))
            {
                pathSegments.Push(node.name);
                cursor = node.parentId;
            }

            Transform current = instanceRoot.transform;
            while (pathSegments.Count > 0 && current != null)
            {
                current = current.Find(pathSegments.Pop());
            }
            return current != null ? current.gameObject : null;
        }

        private static List<string> TopologicalSortPrefabs(Dictionary<string, PrefabAssetDto> prefabs)
        {
            var result = new List<string>();
            var visited = new HashSet<string>();

            void Visit(string id)
            {
                if (visited.Contains(id) || !prefabs.TryGetValue(id, out var dto)) return;
                visited.Add(id);
                if (dto.nodes != null)
                {
                    foreach (var n in dto.nodes.Values)
                    {
                        if (n.prefabInstance != null && !string.IsNullOrEmpty(n.prefabInstance.prefabId))
                        {
                            Visit(n.prefabInstance.prefabId);
                        }
                    }
                }
                result.Add(id);
            }

            foreach (var id in prefabs.Keys) Visit(id);
            return result;
        }

        private static Color ReadRgba(JToken token)
        {
            if (token == null) return Color.white;
            var dto = token.ToObject<RgbaDto>();
            return dto != null ? dto.ToColor() : Color.white;
        }

        private static ColorBlock ReadColorBlock(JObject obj)
        {
            var cb = ColorBlock.defaultColorBlock;
            if (obj == null) return cb;
            cb.normalColor = ReadRgba(obj["normalColor"]);
            cb.highlightedColor = ReadRgba(obj["highlightedColor"]);
            cb.pressedColor = ReadRgba(obj["pressedColor"]);
            cb.selectedColor = ReadRgba(obj["selectedColor"]);
            cb.disabledColor = ReadRgba(obj["disabledColor"]);
            cb.colorMultiplier = obj.Value<float?>("colorMultiplier") ?? 1f;
            cb.fadeDuration = obj.Value<float?>("fadeDuration") ?? 0.1f;
            return cb;
        }

        private static SpriteState ReadSpriteState(JObject obj, UIStudioAssetResolver assets)
        {
            var st = new SpriteState();
            if (obj == null) return st;
            st.highlightedSprite = assets.GetSprite(obj.Value<string>("highlightedSpriteId"));
            st.pressedSprite = assets.GetSprite(obj.Value<string>("pressedSpriteId"));
            st.selectedSprite = assets.GetSprite(obj.Value<string>("selectedSpriteId"));
            st.disabledSprite = assets.GetSprite(obj.Value<string>("disabledSpriteId"));
            return st;
        }

        private static Selectable.Transition MapTransition(string raw) => raw switch
        {
            "None" => Selectable.Transition.None,
            "SpriteSwap" => Selectable.Transition.SpriteSwap,
            "Animation" => Selectable.Transition.Animation,
            _ => Selectable.Transition.ColorTint
        };

        private static HorizontalAlignmentOptions MapHAlign(string raw) => raw switch
        {
            "Left" => HorizontalAlignmentOptions.Left,
            "Right" => HorizontalAlignmentOptions.Right,
            "Justified" => HorizontalAlignmentOptions.Justified,
            "Flush" => HorizontalAlignmentOptions.Flush,
            "Geometry" => HorizontalAlignmentOptions.Geometry,
            _ => HorizontalAlignmentOptions.Center
        };

        private static VerticalAlignmentOptions MapVAlign(string raw) => raw switch
        {
            "Top" => VerticalAlignmentOptions.Top,
            "Bottom" => VerticalAlignmentOptions.Bottom,
            "Baseline" => VerticalAlignmentOptions.Baseline,
            "Capline" => VerticalAlignmentOptions.Capline,
            "Geometry" => VerticalAlignmentOptions.Geometry,
            _ => VerticalAlignmentOptions.Middle
        };

        private static TextOverflowModes MapOverflow(string raw) => raw switch
        {
            "Ellipsis" => TextOverflowModes.Ellipsis,
            "Truncate" => TextOverflowModes.Truncate,
            "Masking" => TextOverflowModes.Masking,
            "ScrollRect" => TextOverflowModes.ScrollRect,
            "Page" => TextOverflowModes.Page,
            "Linked" => TextOverflowModes.Linked,
            _ => TextOverflowModes.Overflow
        };

        private static UIStudioTransitionAction ParseTransitionAction(string raw) => raw switch
        {
            "openPopup" => UIStudioTransitionAction.OpenPopup,
            "closePopup" => UIStudioTransitionAction.ClosePopup,
            "goBack" => UIStudioTransitionAction.GoBack,
            _ => UIStudioTransitionAction.OpenScreen
        };

        private static Dictionary<string, string> BuildNodeHierarchyPathMap(
            string rootNodeId,
            Dictionary<string, UINodeDto> nodes,
            Dictionary<string, PrefabAssetDto> prefabs)
        {
            var map = new Dictionary<string, string>();
            if (string.IsNullOrEmpty(rootNodeId) || nodes == null) return map;

            void Walk(string nodeId, string parentPath, HashSet<string> visited)
            {
                if (string.IsNullOrEmpty(nodeId) || !visited.Add(nodeId)) return;
                if (!nodes.TryGetValue(nodeId, out var node) || node == null) return;
                var currentPath = nodeId == rootNodeId
                    ? ""
                    : string.IsNullOrEmpty(parentPath)
                        ? node.name
                        : $"{parentPath}/{node.name}";
                map[nodeId] = currentPath;

                if (node.prefabInstance != null &&
                    !string.IsNullOrEmpty(node.prefabInstance.prefabId) &&
                    prefabs != null &&
                    prefabs.TryGetValue(node.prefabInstance.prefabId, out var tpl) &&
                    tpl?.nodes != null)
                {
                    WalkPrefabChildren(nodeId, currentPath, tpl.rootNodeId, tpl.nodes, new HashSet<string>());
                }

                if (node.childrenIds != null)
                {
                    foreach (var cid in node.childrenIds)
                    {
                        Walk(cid, currentPath, visited);
                    }
                }
            }

            void WalkPrefabChildren(
                string instId,
                string instPath,
                string srcId,
                Dictionary<string, UINodeDto> tplNodes,
                HashSet<string> visited)
            {
                if (string.IsNullOrEmpty(srcId) || !visited.Add(srcId)) return;
                if (!tplNodes.TryGetValue(srcId, out var srcNode) || srcNode == null) return;
                if (srcNode.childrenIds == null) return;
                foreach (var cid in srcNode.childrenIds)
                {
                    if (!tplNodes.TryGetValue(cid, out var child) || child == null) continue;
                    var childPath = string.IsNullOrEmpty(instPath) ? child.name : $"{instPath}/{child.name}";
                    map[$"{instId}::{cid}"] = childPath;
                    WalkPrefabChildren(instId, childPath, cid, tplNodes, visited);
                }
            }

            Walk(rootNodeId, "", new HashSet<string>());
            return map;
        }

        private static UIStudioStateOverrideEntry BuildManifestStateOverride(
            string hierarchyPath,
            string propertyPath,
            JToken value,
            UIStudioAssetResolver assets)
        {
            var entry = new UIStudioStateOverrideEntry
            {
                hierarchyPath = hierarchyPath ?? "",
                propertyPath = propertyPath
            };

            var lower = propertyPath.ToLowerInvariant();
            if (lower == "active" || lower.EndsWith(".enabled") || lower.EndsWith(".interactable") ||
                lower.EndsWith(".ison") || lower.EndsWith(".raycasttarget") || lower.EndsWith(".blocksraycasts") ||
                lower.EndsWith(".preserveaspect") || lower.EndsWith(".enablewordwrapping") || lower.EndsWith(".wholenumbers"))
            {
                entry.valueKind = UIStudioOverrideValueKind.Bool;
                entry.boolValue = value?.Value<bool>() ?? false;
                return entry;
            }
            if (lower.EndsWith(".spriteid"))
            {
                entry.valueKind = UIStudioOverrideValueKind.Sprite;
                var sid = value?.Type == JTokenType.Null ? null : value?.ToString();
                entry.spriteValue = string.IsNullOrEmpty(sid) ? null : assets.GetSprite(sid);
                return entry;
            }
            if (lower.EndsWith(".textureid"))
            {
                entry.valueKind = UIStudioOverrideValueKind.Texture;
                var tid = value?.Type == JTokenType.Null ? null : value?.ToString();
                entry.textureValue = string.IsNullOrEmpty(tid) ? null : assets.GetTexture(tid);
                return entry;
            }
            if (lower.EndsWith(".fontid"))
            {
                entry.valueKind = UIStudioOverrideValueKind.TmpFont;
                var fid = value?.Type == JTokenType.Null ? null : value?.ToString();
                entry.fontValue = string.IsNullOrEmpty(fid) ? null : assets.GetFont(fid);
                return entry;
            }
            if (lower.EndsWith(".color") || lower.EndsWith("color"))
            {
                entry.valueKind = UIStudioOverrideValueKind.Color;
                entry.colorValue = ReadRgba(value);
                return entry;
            }
            if (lower == "recttransform.anchormin" || lower == "recttransform.anchormax" ||
                lower == "recttransform.anchoredposition" || lower == "recttransform.sizedelta" ||
                lower == "recttransform.pivot" || lower == "recttransform.scale" ||
                lower == "component:gridlayoutgroup.spacing" ||
                lower.EndsWith(".cellsize"))
            {
                entry.valueKind = UIStudioOverrideValueKind.Vector2;
                var v = value?.ToObject<Vec2Dto>();
                entry.vector2Value = v != null ? new Vector2(v.x, v.y) : Vector2.zero;
                return entry;
            }
            if (value != null && (value.Type == JTokenType.Float || value.Type == JTokenType.Integer))
            {
                entry.valueKind = UIStudioOverrideValueKind.Float;
                entry.floatValue = value.Value<float>();
                entry.intValue = value.Value<int>();
                return entry;
            }
            if (value != null && value.Type == JTokenType.Boolean)
            {
                entry.valueKind = UIStudioOverrideValueKind.Bool;
                entry.boolValue = value.Value<bool>();
                return entry;
            }

            entry.valueKind = UIStudioOverrideValueKind.String;
            entry.stringValue = value?.Type == JTokenType.Null ? "" : (value?.ToString() ?? "");
            return entry;
        }

        private static GameObject BuildVisualOptionPrefabVariant(
            GameObject baseScreenPrefab,
            string variantOutputPath,
            ScreenDocumentDto screenDto,
            ScreenAlternativeDto altDto,
            Dictionary<string, string> baseNodePathMap,
            UIStudioProjectDto project,
            UIStudioAssetResolver assetResolver,
            Dictionary<string, GameObject> prefabAssets,
            UIStudioFlowManifest manifest,
            UIStudioImportResult result)
        {
            var holder = new GameObject("_UIStudioVisualOptionHolder");
            holder.SetActive(false);

            try
            {
                var instanceRoot = (GameObject)PrefabUtility.InstantiatePrefab(baseScreenPrefab);
                if (instanceRoot == null)
                {
                    result.Warnings.Add($"Could not instantiate base screen prefab for Visual Option '{altDto.name}'.");
                    return null;
                }
                instanceRoot.transform.SetParent(holder.transform, false);

                // Resolve nodeId -> GameObject map on the instantiated Prefab Variant
                var nodeMap = new Dictionary<string, GameObject>();
                foreach (var kv in baseNodePathMap)
                {
                    var tr = string.IsNullOrEmpty(kv.Value)
                        ? instanceRoot.transform
                        : instanceRoot.transform.Find(kv.Value);
                    if (tr != null)
                    {
                        nodeMap[kv.Key] = tr.gameObject;
                    }
                }

                // 1. Remove base components marked in removedComponents
                if (altDto.removedComponents != null)
                {
                    foreach (var kv in altDto.removedComponents)
                    {
                        if (!nodeMap.TryGetValue(kv.Key, out var go) || kv.Value == null) continue;
                        foreach (var compTypeName in kv.Value)
                        {
                            RemoveUnityComponentByStudioType(go, compTypeName);
                        }
                    }
                }

                // 2. Add visual/layout components marked in addedComponents
                if (altDto.addedComponents != null)
                {
                    foreach (var kv in altDto.addedComponents)
                    {
                        if (!nodeMap.TryGetValue(kv.Key, out var go) || kv.Value == null) continue;
                        foreach (var compObj in kv.Value)
                        {
                            if (compObj != null)
                            {
                                ApplyComponent(go, compObj, nodeMap, assetResolver, false, result.Warnings);
                            }
                        }
                    }
                }

                // 3. Instantiate extraNodes (decorative GameObjects added in Visual Option)
                if (altDto.extraNodes != null && altDto.extraNodes.Count > 0)
                {
                    var extraRoots = altDto.extraNodes.Values
                        .Where(n => n != null && !string.IsNullOrEmpty(n.parentId) && !altDto.extraNodes.ContainsKey(n.parentId))
                        .ToList();

                    foreach (var exRoot in extraRoots)
                    {
                        if (!nodeMap.TryGetValue(exRoot.parentId, out var parentGo)) continue;
                        var builtExtra = BuildTreeRoot(
                            exRoot.id,
                            altDto.extraNodes,
                            project,
                            assetResolver,
                            prefabAssets,
                            result.Warnings,
                            out var extraMap,
                            out var extraHolder);
                        if (builtExtra != null)
                        {
                            builtExtra.transform.SetParent(parentGo.transform, false);
                            if (altDto.extraNodeInsertionOrder != null &&
                                altDto.extraNodeInsertionOrder.TryGetValue(exRoot.id, out var siblingIdx))
                            {
                                builtExtra.transform.SetSiblingIndex(Mathf.Clamp(siblingIdx, 0, parentGo.transform.childCount - 1));
                            }
                            foreach (var ekv in extraMap)
                            {
                                nodeMap[ekv.Key] = ekv.Value;
                            }
                        }
                        if (extraHolder != null && extraHolder != builtExtra)
                        {
                            UnityEngine.Object.DestroyImmediate(extraHolder);
                        }
                    }
                }

                // 4. Apply property overrides:
                //    Pass 4A: Template swaps ("prefabInstance.prefabId") run FIRST so child overrides ("instId::srcId")
                //    resolve against the newly instantiated template hierarchy.
                if (altDto.overrides != null)
                {
                    foreach (var ov in altDto.overrides)
                    {
                        if (ov == null || string.IsNullOrEmpty(ov.targetNodeId) || ov.propertyPath != "prefabInstance.prefabId")
                            continue;
                        if (!nodeMap.TryGetValue(ov.targetNodeId, out var targetGo)) continue;
                        var nextPrefabId = ov.value?.ToString();
                        if (!string.IsNullOrEmpty(nextPrefabId) &&
                            prefabAssets != null &&
                            prefabAssets.TryGetValue(nextPrefabId, out var swappedPrefab) &&
                            swappedPrefab != null &&
                            targetGo.transform.parent != null)
                        {
                            var swappedGo = (GameObject)PrefabUtility.InstantiatePrefab(swappedPrefab, targetGo.transform.parent);
                            if (swappedGo != null)
                            {
                                swappedGo.name = targetGo.name;
                                swappedGo.transform.SetSiblingIndex(targetGo.transform.GetSiblingIndex());
                                var oldRt = targetGo.GetComponent<RectTransform>();
                                var newRt = swappedGo.GetComponent<RectTransform>();
                                if (oldRt != null && newRt != null)
                                {
                                    newRt.anchorMin = oldRt.anchorMin;
                                    newRt.anchorMax = oldRt.anchorMax;
                                    newRt.pivot = oldRt.pivot;
                                    newRt.anchoredPosition = oldRt.anchoredPosition;
                                    newRt.sizeDelta = oldRt.sizeDelta;
                                    newRt.localRotation = oldRt.localRotation;
                                    newRt.localScale = oldRt.localScale;
                                }
                                targetGo.SetActive(false);
                                nodeMap[ov.targetNodeId] = swappedGo;

                                // Register swapped template children ("instId::srcId") in nodeMap for Pass 4B
                                if (project.prefabs != null &&
                                    project.prefabs.TryGetValue(nextPrefabId, out var swappedDto) &&
                                    swappedDto?.nodes != null &&
                                    !string.IsNullOrEmpty(swappedDto.rootNodeId))
                                {
                                    void RegisterSwappedChildren(string srcId, Transform curTr, HashSet<string> seen)
                                    {
                                        if (!seen.Add(srcId) || curTr == null) return;
                                        nodeMap[$"{ov.targetNodeId}::{srcId}"] = curTr.gameObject;
                                        if (!swappedDto.nodes.TryGetValue(srcId, out var srcNode) || srcNode?.childrenIds == null) return;
                                        foreach (var cid in srcNode.childrenIds)
                                        {
                                            if (!swappedDto.nodes.TryGetValue(cid, out var cDto) || cDto == null) continue;
                                            var childTr = curTr.Find(cDto.name);
                                            if (childTr != null) RegisterSwappedChildren(cid, childTr, seen);
                                        }
                                    }
                                    RegisterSwappedChildren(swappedDto.rootNodeId, swappedGo.transform, new HashSet<string>());
                                }
                            }
                        }
                    }

                    // Pass 4B: Apply all remaining property overrides (active, name, RectTransform, Components)
                    foreach (var ov in altDto.overrides)
                    {
                        if (ov == null || string.IsNullOrEmpty(ov.targetNodeId) || string.IsNullOrEmpty(ov.propertyPath))
                            continue;
                        if (ov.propertyPath == "prefabInstance.prefabId") continue;
                        if (!nodeMap.TryGetValue(ov.targetNodeId, out var targetGo)) continue;
                        ApplySingleOverrideToGameObject(targetGo, ov.propertyPath, ov.value, assetResolver);
                    }
                }

                instanceRoot.name = $"{UIStudioAssetResolver.SanitizeAssetName(screenDto.name)}__{UIStudioAssetResolver.SanitizeAssetName(altDto.name)}";
                WireScreenTransitions(instanceRoot, screenDto, project, nodeMap, manifest, result, altDto.id);

                var savedVariant = PrefabUtility.SaveAsPrefabAsset(instanceRoot, variantOutputPath, out bool saveOk);
                if (!saveOk || savedVariant == null)
                {
                    result.Warnings.Add($"Failed to save Visual Option Prefab Variant '{variantOutputPath}'.");
                    return null;
                }

                result.VariantsGenerated++;
                result.GeneratedVariantPaths.Add(variantOutputPath);
                return savedVariant;
            }
            finally
            {
                UnityEngine.Object.DestroyImmediate(holder);
            }
        }

        private static void RemoveUnityComponentByStudioType(GameObject go, string studioType)
        {
            if (go == null || string.IsNullOrEmpty(studioType)) return;
            Component comp = studioType switch
            {
                "Image" => go.GetComponent<Image>(),
                "RawImage" => go.GetComponent<RawImage>(),
                "TMP_Text" => go.GetComponent<TMP_Text>(),
                "Button" => go.GetComponent<Button>(),
                "Toggle" => go.GetComponent<Toggle>(),
                "Slider" => go.GetComponent<Slider>(),
                "CanvasGroup" => go.GetComponent<CanvasGroup>(),
                "HorizontalLayoutGroup" => go.GetComponent<HorizontalLayoutGroup>(),
                "VerticalLayoutGroup" => go.GetComponent<VerticalLayoutGroup>(),
                "GridLayoutGroup" => go.GetComponent<GridLayoutGroup>(),
                "LayoutElement" => go.GetComponent<LayoutElement>(),
                "ContentSizeFitter" => go.GetComponent<ContentSizeFitter>(),
                "AspectRatioFitter" => go.GetComponent<AspectRatioFitter>(),
                "Mask" => go.GetComponent<Mask>(),
                "RectMask2D" => go.GetComponent<RectMask2D>(),
                _ => null
            };
            if (comp != null)
            {
                UnityEngine.Object.DestroyImmediate(comp);
            }
        }

        private static void ApplySingleOverrideToGameObject(
            GameObject targetGo,
            string propertyPath,
            JToken value,
            UIStudioAssetResolver assets)
        {
            if (targetGo == null || string.IsNullOrEmpty(propertyPath)) return;

            if (propertyPath == "name")
            {
                targetGo.name = value?.ToString() ?? targetGo.name;
                return;
            }
            if (propertyPath == "active")
            {
                targetGo.SetActive(value?.Value<bool>() ?? true);
                return;
            }
            if (propertyPath.StartsWith("rectTransform.", StringComparison.Ordinal))
            {
                var rt = targetGo.GetComponent<RectTransform>();
                if (rt == null) return;
                var field = propertyPath.Substring("rectTransform.".Length);
                if (field == "anchorMin") { var v = value?.ToObject<Vec2Dto>(); if (v != null) rt.anchorMin = new Vector2(v.x, v.y); }
                else if (field == "anchorMax") { var v = value?.ToObject<Vec2Dto>(); if (v != null) rt.anchorMax = new Vector2(v.x, v.y); }
                else if (field == "anchoredPosition") { var v = value?.ToObject<Vec2Dto>(); if (v != null) rt.anchoredPosition = new Vector2(v.x, v.y); }
                else if (field == "sizeDelta") { var v = value?.ToObject<Vec2Dto>(); if (v != null) rt.sizeDelta = new Vector2(v.x, v.y); }
                else if (field == "pivot") { var v = value?.ToObject<Vec2Dto>(); if (v != null) rt.pivot = new Vector2(v.x, v.y); }
                else if (field == "rotationZ") { rt.localEulerAngles = new Vector3(0f, 0f, value?.Value<float>() ?? 0f); }
                else if (field == "scale") { var v = value?.ToObject<Vec2Dto>(); if (v != null) rt.localScale = new Vector3(v.x, v.y, 1f); }
                return;
            }
            if (propertyPath == "component:TMP_Text.text") { var c = targetGo.GetComponent<TMP_Text>(); if (c != null) c.text = value?.ToString() ?? ""; }
            else if (propertyPath == "component:TMP_Text.color") { var c = targetGo.GetComponent<TMP_Text>(); if (c != null) c.color = ReadRgba(value); }
            else if (propertyPath == "component:TMP_Text.fontSize") { var c = targetGo.GetComponent<TMP_Text>(); if (c != null) c.fontSize = value?.Value<float>() ?? c.fontSize; }
            else if (propertyPath == "component:TMP_Text.fontId") { var c = targetGo.GetComponent<TMP_Text>(); if (c != null) { var f = assets.GetFont(value?.ToString()); if (f != null) c.font = f; } }
            else if (propertyPath == "component:TMP_Text.enabled") { var c = targetGo.GetComponent<TMP_Text>(); if (c != null) c.enabled = value?.Value<bool>() ?? true; }
            else if (propertyPath == "component:Image.color") { var c = targetGo.GetComponent<Image>(); if (c != null) c.color = ReadRgba(value); }
            else if (propertyPath == "component:Image.spriteId") { var c = targetGo.GetComponent<Image>(); if (c != null) c.sprite = assets.GetSprite(value?.ToString()); }
            else if (propertyPath == "component:Image.fillAmount") { var c = targetGo.GetComponent<Image>(); if (c != null) c.fillAmount = value?.Value<float>() ?? c.fillAmount; }
            else if (propertyPath == "component:Image.enabled") { var c = targetGo.GetComponent<Image>(); if (c != null) c.enabled = value?.Value<bool>() ?? true; }
            else if (propertyPath == "component:RawImage.color") { var c = targetGo.GetComponent<RawImage>(); if (c != null) c.color = ReadRgba(value); }
            else if (propertyPath == "component:RawImage.textureId") { var c = targetGo.GetComponent<RawImage>(); if (c != null) c.texture = assets.GetTexture(value?.ToString()); }
            else if (propertyPath == "component:RawImage.enabled") { var c = targetGo.GetComponent<RawImage>(); if (c != null) c.enabled = value?.Value<bool>() ?? true; }
            else if (propertyPath == "component:Button.interactable") { var c = targetGo.GetComponent<Button>(); if (c != null) c.interactable = value?.Value<bool>() ?? true; }
            else if (propertyPath == "component:Button.enabled") { var c = targetGo.GetComponent<Button>(); if (c != null) c.enabled = value?.Value<bool>() ?? true; }
            else if (propertyPath == "component:Toggle.isOn") { var c = targetGo.GetComponent<Toggle>(); if (c != null) c.isOn = value?.Value<bool>() ?? false; }
            else if (propertyPath == "component:Toggle.interactable") { var c = targetGo.GetComponent<Toggle>(); if (c != null) c.interactable = value?.Value<bool>() ?? true; }
            else if (propertyPath == "component:Slider.value") { var c = targetGo.GetComponent<Slider>(); if (c != null) c.value = value?.Value<float>() ?? c.value; }
            else if (propertyPath == "component:CanvasGroup.alpha") { var c = targetGo.GetComponent<CanvasGroup>(); if (c != null) c.alpha = value?.Value<float>() ?? c.alpha; }
            else if (propertyPath == "component:CanvasGroup.interactable") { var c = targetGo.GetComponent<CanvasGroup>(); if (c != null) c.interactable = value?.Value<bool>() ?? true; }
            else if (propertyPath == "component:CanvasGroup.blocksRaycasts") { var c = targetGo.GetComponent<CanvasGroup>(); if (c != null) c.blocksRaycasts = value?.Value<bool>() ?? true; }
            else if (propertyPath == "component:HorizontalLayoutGroup.spacing") { var c = targetGo.GetComponent<HorizontalLayoutGroup>(); if (c != null) c.spacing = value?.Value<float>() ?? c.spacing; }
            else if (propertyPath == "component:VerticalLayoutGroup.spacing") { var c = targetGo.GetComponent<VerticalLayoutGroup>(); if (c != null) c.spacing = value?.Value<float>() ?? c.spacing; }
            else if (propertyPath == "component:GridLayoutGroup.spacing") { var c = targetGo.GetComponent<GridLayoutGroup>(); var v = value?.ToObject<Vec2Dto>(); if (c != null && v != null) c.spacing = new Vector2(v.x, v.y); }
            else if (propertyPath == "component:GridLayoutGroup.cellSize") { var c = targetGo.GetComponent<GridLayoutGroup>(); var v = value?.ToObject<Vec2Dto>(); if (c != null && v != null) c.cellSize = new Vector2(v.x, v.y); }
        }

        private static string GetHierarchyPath(Transform root, Transform target)
        {
            var stack = new Stack<string>();
            var cur = target;
            while (cur != null && cur != root)
            {
                stack.Push(cur.name);
                cur = cur.parent;
            }
            return string.Join("/", stack);
        }
    }
}
