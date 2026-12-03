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
        public double ElapsedSeconds;
        public List<string> Warnings = new List<string>();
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
                    var tempGo = BuildTreeRoot(
                        screenDto.rootNodeId,
                        screenDto.nodes,
                        project,
                        assetResolver,
                        prefabAssets,
                        result.Warnings,
                        out var nodeMap,
                        out var screenHolder);

                    // Enforce exact Screen 100% Canvas Stretch semantics on Screen roots
                    if (kind == UIStudioScreenKind.Screen)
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

                    // Wire persistent button transitions for this screen/popup
                    if (project.transitions != null)
                    {
                        foreach (var tr in project.transitions.Values)
                        {
                            if (tr.sourceScreenId != screenDto.id) continue;
                            if (!nodeMap.TryGetValue(tr.sourceButtonNodeId, out var btnGo)) continue;

                            var button = btnGo.GetComponent<Button>();
                            if (button == null) continue;

                            var parsedAction = ParseTransitionAction(tr.action);
                            var trigger = GetOrAddComponent<UIStudioTransitionTrigger>(btnGo);
                            trigger.transitionId = tr.id;
                            trigger.action = parsedAction;
                            trigger.targetScreenId = tr.targetScreenId;

                            UnityEventTools.AddPersistentListener(button.onClick, trigger.Trigger);

                            manifest.transitions.Add(new UIStudioTransitionEntry
                            {
                                transitionId = tr.id,
                                featureId = tr.featureId,
                                sourceScreenId = tr.sourceScreenId,
                                sourceButtonHierarchyPath = GetHierarchyPath(tempGo.transform, btnGo.transform),
                                action = parsedAction,
                                targetScreenId = tr.targetScreenId,
                                label = tr.label
                            });
                            result.TransitionsWired++;
                        }
                    }

                    var prefabPath = $"{featFolder}/{UIStudioAssetResolver.SanitizeAssetName(screenDto.name)}.prefab";
                    var savedScreenPrefab = PrefabUtility.SaveAsPrefabAsset(tempGo, prefabPath);
                    UnityEngine.Object.DestroyImmediate(screenHolder != null ? screenHolder : tempGo);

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

                    // Import any Visual Alternatives / UI States for this Screen or Popup
                    if (screenDto.alternatives != null && screenDto.alternatives.Count > 0)
                    {
                        var altsFolder = $"{featFolder}/Alternatives";
                        UIStudioAssetResolver.EnsureUnityFolder(altsFolder);
                        var altOrder = screenDto.alternativeOrder != null && screenDto.alternativeOrder.Count > 0
                            ? screenDto.alternativeOrder
                            : screenDto.alternatives.Keys.ToList();

                        foreach (var altId in altOrder)
                        {
                            if (!screenDto.alternatives.TryGetValue(altId, out var altDto)) continue;
                            var altGo = BuildTreeRoot(
                                altDto.rootNodeId,
                                altDto.nodes,
                                project,
                                assetResolver,
                                prefabAssets,
                                result.Warnings,
                                out _,
                                out var altHolder);

                            if (kind == UIStudioScreenKind.Screen)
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

                            var altPrefabName = $"{UIStudioAssetResolver.SanitizeAssetName(screenDto.name)}__{UIStudioAssetResolver.SanitizeAssetName(altDto.name)}.prefab";
                            var savedAltPrefab = PrefabUtility.SaveAsPrefabAsset(altGo, $"{altsFolder}/{altPrefabName}");
                            UnityEngine.Object.DestroyImmediate(altHolder != null ? altHolder : altGo);

                            screenEntry.alternatives.Add(new UIStudioScreenAlternativeEntry
                            {
                                alternativeId = altDto.id,
                                alternativeName = altDto.name,
                                kind = altDto.kind,
                                prefab = savedAltPrefab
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
        private static T GetOrAddComponent<T>(GameObject go) where T : Component
        {
            var existing = go.GetComponent<T>();
            return existing != null ? existing : go.AddComponent<T>();
        }

        private static void ApplyTransformOrRectTransform(
            GameObject go,
            RectTransformDto dto,
            UnityPreservedNodeDataDto preserved)
        {
            if (go == null || dto == null) return;

            float rotX = preserved?.localRotationX ?? 0f;
            float rotY = preserved?.localRotationY ?? 0f;
            float scaleZ = preserved?.localScaleZ ?? 1f;

            var rt = go.GetComponent<RectTransform>();
            if (rt != null)
            {
                rt.anchorMin = dto.anchorMin.ToVector2();
                rt.anchorMax = dto.anchorMax.ToVector2();
                rt.pivot = dto.pivot.ToVector2();
                rt.sizeDelta = dto.sizeDelta.ToVector2();
                if (preserved?.localPositionZ != null)
                {
                    rt.anchoredPosition3D = new Vector3(
                        dto.anchoredPosition.x,
                        dto.anchoredPosition.y,
                        preserved.localPositionZ.Value);
                }
                else
                {
                    rt.anchoredPosition = dto.anchoredPosition.ToVector2();
                }
                rt.localRotation = Quaternion.Euler(rotX, rotY, dto.rotationZ);
                rt.localScale = new Vector3(dto.scale.x, dto.scale.y, scaleZ);
            }
            else
            {
                var tr = go.transform;
                tr.localPosition = preserved?.localPosition != null
                    ? preserved.localPosition.ToVector3()
                    : new Vector3(dto.anchoredPosition.x, dto.anchoredPosition.y, preserved?.localPositionZ ?? 0f);
                tr.localRotation = Quaternion.Euler(rotX, rotY, dto.rotationZ);
                tr.localScale = new Vector3(dto.scale.x, dto.scale.y, scaleZ);
            }
        }

        private static void ApplyComponent(
            GameObject go,
            JObject compObj,
            Dictionary<string, GameObject> nodeMap,
            UIStudioAssetResolver assets)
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
                    img.sprite = assets.GetSprite(spriteId) ?? assets.GetSpriteFromAtlas(spriteAtlasId, spriteId);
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
                    ri.texture = assets.GetTexture(compObj.Value<string>("textureId"));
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
