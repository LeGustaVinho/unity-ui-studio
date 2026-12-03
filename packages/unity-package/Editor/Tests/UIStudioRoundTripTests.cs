using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using TMPro;
using UnityEditor;
using UnityEditor.Events;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.UI;
using UnityUIStudio.Editor.Import;
using UnityUIStudio.Editor.Schema;
using UnityUIStudio.Editor.Sync;
using UnityUIStudio.Runtime;

namespace UnityUIStudio.Editor.Tests
{
    /// <summary>
    /// 100% project-agnostic, lossless round-trip verification suite:
    /// - Direction A (Synthetic Rich Fixture): All 22 UI components (incl. RawImage, TMP_Dropdown,
    ///   ToggleGroup, nested Canvas override sorting, GraphicRaycaster) + custom MonoBehaviours,
    ///   multi-instance Shadow/Outline, Animator, AudioSource, non-RectTransform child, persistent
    ///   UnityEvents, Explicit Navigation, Tag/Layer, 3D transforms, CanvasRenderer.cullTransparentMesh.
    /// - Direction A (Dynamic Host-Project Real Prefabs): Automatically discovers real UI prefabs
    ///   in whatever Unity project hosts the package (sorted simplest -> most complex) and asserts
    ///   ZERO loss of information across every GameObject, component, serialized field, and layout rect.
    /// - Direction B (UI Studio JSON -> Unity Prefab -> UI Studio JSON): Progressive tiers +
    ///   Canvas/CanvasScaler Preview Scene verification + all 5 new components.
    /// </summary>
    public class UIStudioRoundTripTests
    {
        private const string TestOutputRoot = "Assets/Temp_UIStudio_RoundTripTests";
        private const float FloatEps = 0.01f;
        private const float ColorEps = 0.005f;
        private const float LayoutEps = 0.5f;

        private static readonly HashSet<string> SkippedPropRoots = new HashSet<string>(StringComparer.Ordinal)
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

        private static readonly string[] UnityEventProps =
        {
            "m_OnClick",
            "m_OnValueChanged",
            "onValueChanged",
            "m_OnEndEdit",
            "m_OnSelect",
            "m_OnDeselect",
            "m_OnSubmit"
        };

        [TearDown]
        public void TearDown()
        {
            if (AssetDatabase.IsValidFolder(TestOutputRoot))
            {
                AssetDatabase.DeleteAsset(TestOutputRoot);
            }
        }

        // =========================================================================
        // DIRECTION A (1): Self-Contained Rich Lossless Fixture
        // Exercises ALL 5 new components + custom scripts + UnityEvents + 3D + Shadow/Outline + Animator
        // =========================================================================

        [Test]
        public void DirA_SelfContained_AllNewComponentsAndLosslessPreservation()
        {
            var fixtureDir = $"{TestOutputRoot}/SourceFixtures";
            UIStudioAssetResolver.EnsureUnityFolder(fixtureDir);

            // Create a real Texture2D asset on disk (not Sprite!) to verify RawImage.texture round-trip
            var texPath = $"{fixtureDir}/TestRawTexture.png";
            var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            var tex = new Texture2D(32, 32, TextureFormat.RGBA32, false);
            var pixels = new Color[32 * 32];
            for (int i = 0; i < pixels.Length; i++) pixels[i] = new Color(0.2f, 0.7f, 0.9f, 1f);
            tex.SetPixels(pixels);
            tex.Apply();
            File.WriteAllBytes(Path.Combine(projectRoot, texPath), tex.EncodeToPNG());
            UnityEngine.Object.DestroyImmediate(tex);
            AssetDatabase.ImportAsset(texPath, ImportAssetOptions.ForceSynchronousImport);
            var importedTex = AssetDatabase.LoadAssetAtPath<Texture2D>(texPath);
            Assert.IsNotNull(importedTex);

            // Construct rich prefab in memory and save it to disk
            var root = new GameObject("RichLosslessFixture", typeof(RectTransform));
            root.layer = 4; // Built-in "Water" layer (exists in every Unity project)
            root.tag = "MainCamera"; // Built-in tag (exists in every Unity project)
            var rootRt = root.GetComponent<RectTransform>();
            rootRt.sizeDelta = new Vector2(900f, 1400f);
            var rootCg = root.AddComponent<CanvasGroup>();
            rootCg.alpha = 0.92f;
            rootCg.ignoreParentGroups = true;
            var rootImg = root.AddComponent<Image>();
            rootImg.color = new Color(0.12f, 0.14f, 0.2f, 1f);
            // Multi-instance Shadow + Outline (verifies multiple components of same type!)
            var shadow1 = root.AddComponent<Shadow>();
            shadow1.effectColor = new Color(0f, 0f, 0f, 0.75f);
            shadow1.effectDistance = new Vector2(4f, -4f);
            var shadow2 = root.AddComponent<Shadow>();
            shadow2.effectColor = new Color(0.1f, 0.3f, 0.8f, 0.5f);
            shadow2.effectDistance = new Vector2(-2f, 6f);
            var outline = root.AddComponent<Outline>();
            outline.effectColor = new Color(1f, 0.8f, 0.2f, 1f);
            outline.effectDistance = new Vector2(2f, -2f);
            var animator = root.AddComponent<Animator>();
            animator.applyRootMotion = true;

            // 1. RawImage child with custom uvRect, 3D offset/rotation/scale, and cullTransparentMesh = false
            var rawGo = new GameObject("RawPreview", typeof(RectTransform));
            rawGo.transform.SetParent(root.transform, false);
            var rawRt = rawGo.GetComponent<RectTransform>();
            rawRt.anchoredPosition3D = new Vector3(10f, 350f, -12.5f);
            rawRt.sizeDelta = new Vector2(400f, 240f);
            rawRt.localRotation = Quaternion.Euler(10f, -15f, 25f);
            rawRt.localScale = new Vector3(1.1f, 0.9f, 1.5f);
            var rawImg = rawGo.AddComponent<RawImage>();
            rawImg.texture = importedTex;
            rawImg.color = new Color(0.95f, 0.9f, 0.85f, 0.9f);
            rawImg.uvRect = new Rect(0.15f, 0.25f, 0.5f, 0.6f);
            rawImg.raycastTarget = false;
            rawGo.GetComponent<CanvasRenderer>().cullTransparentMesh = false;

            // 2. ToggleGroup + 2 bound Toggles
            var tgGo = new GameObject("RadioGroup", typeof(RectTransform));
            tgGo.transform.SetParent(root.transform, false);
            var tg = tgGo.AddComponent<ToggleGroup>();
            tg.allowSwitchOff = true;

            Toggle MakeToggle(string name, float x, bool isOn)
            {
                var tGo = new GameObject(name, typeof(RectTransform));
                tGo.transform.SetParent(tgGo.transform, false);
                tGo.GetComponent<RectTransform>().anchoredPosition = new Vector2(x, 0f);
                var bg = tGo.AddComponent<Image>();
                var chkGo = new GameObject("Checkmark", typeof(RectTransform));
                chkGo.transform.SetParent(tGo.transform, false);
                var chkImg = chkGo.AddComponent<Image>();
                var tgl = tGo.AddComponent<Toggle>();
                tgl.targetGraphic = bg;
                tgl.graphic = chkImg;
                tgl.group = tg;
                tgl.isOn = isOn;
                return tgl;
            }
            MakeToggle("OptionA", -120f, true);
            MakeToggle("OptionB", 120f, false);

            // 3. TMP_Dropdown with 3 options & wired Caption/Template/ItemText
            var ddGo = new GameObject("LanguageDropdown", typeof(RectTransform));
            ddGo.transform.SetParent(root.transform, false);
            ddGo.GetComponent<RectTransform>().anchoredPosition = new Vector2(0f, 40f);
            ddGo.GetComponent<RectTransform>().sizeDelta = new Vector2(360f, 72f);
            var ddBg = ddGo.AddComponent<Image>();
            var ddCapGo = new GameObject("Label", typeof(RectTransform));
            ddCapGo.transform.SetParent(ddGo.transform, false);
            var ddCapTmp = ddCapGo.AddComponent<TextMeshProUGUI>();
            ddCapTmp.text = "Portuguese";
            ddCapTmp.fontSize = 28f;
            var ddTplGo = new GameObject("Template", typeof(RectTransform));
            ddTplGo.transform.SetParent(ddGo.transform, false);
            var ddItemTxtGo = new GameObject("ItemLabel", typeof(RectTransform));
            ddItemTxtGo.transform.SetParent(ddTplGo.transform, false);
            var ddItemTmp = ddItemTxtGo.AddComponent<TextMeshProUGUI>();
            ddItemTmp.text = "Option";
            ddItemTmp.fontSize = 26f;
            ddTplGo.SetActive(false);

            var dd = ddGo.AddComponent<TMP_Dropdown>();
            dd.targetGraphic = ddBg;
            dd.captionText = ddCapTmp;
            dd.template = ddTplGo.GetComponent<RectTransform>();
            dd.itemText = ddItemTmp;
            dd.alphaFadeSpeed = 0.25f;
            dd.options = new List<TMP_Dropdown.OptionData>
            {
                new TMP_Dropdown.OptionData("English"),
                new TMP_Dropdown.OptionData("Portuguese"),
                new TMP_Dropdown.OptionData("Japanese")
            };
            dd.value = 1;

            // 4. Nested Canvas (Override Sorting) + GraphicRaycaster
            var subCanvasGo = new GameObject("OverlaySubCanvas", typeof(RectTransform));
            subCanvasGo.transform.SetParent(root.transform, false);
            var subCanvas = subCanvasGo.AddComponent<Canvas>();
            var cvSo = new SerializedObject(subCanvas);
            cvSo.FindProperty("m_OverrideSorting").boolValue = true;
            cvSo.FindProperty("m_SortingOrder").intValue = 42;
            cvSo.FindProperty("m_OverridePixelPerfect").boolValue = true;
            cvSo.FindProperty("m_PixelPerfect").boolValue = true;
            cvSo.ApplyModifiedPropertiesWithoutUndo();
            var gr = subCanvasGo.AddComponent<GraphicRaycaster>();
            gr.ignoreReversedGraphics = false;
            gr.blockingObjects = GraphicRaycaster.BlockingObjects.TwoD;

            // 5. Two Buttons with Explicit Navigation + custom MonoBehaviour + persistent UnityEvents (Component & GameObject targets!)
            var btn1Go = new GameObject("PrimaryBtn", typeof(RectTransform));
            btn1Go.transform.SetParent(subCanvasGo.transform, false);
            btn1Go.AddComponent<Image>();
            var btn1 = btn1Go.AddComponent<Button>();
            var trigger = btn1Go.AddComponent<UIStudioTransitionTrigger>();
            trigger.transitionId = "tr_lossless_1";
            trigger.action = UIStudioTransitionAction.OpenPopup;
            trigger.targetScreenId = "pop_details";

            var btn2Go = new GameObject("SecondaryBtn", typeof(RectTransform));
            btn2Go.transform.SetParent(subCanvasGo.transform, false);
            btn2Go.AddComponent<Image>();
            var btn2 = btn2Go.AddComponent<Button>();

            var nav = btn1.navigation;
            nav.mode = Navigation.Mode.Explicit;
            nav.selectOnDown = btn2;
            btn1.navigation = nav;

            UnityEventTools.AddPersistentListener(btn1.onClick, trigger.Trigger);
            UnityEventTools.AddBoolPersistentListener(btn1.onClick, rawGo.SetActive, false);

            // 6. Non-RectTransform child (plain Transform + AudioSource)
            var audioGo = new GameObject("EffectAudioAnchor");
            audioGo.transform.SetParent(root.transform, false);
            audioGo.transform.localPosition = new Vector3(1.5f, -2.5f, 3.25f);
            var audioSrc = audioGo.AddComponent<AudioSource>();
            audioSrc.volume = 0.42f;
            audioSrc.pitch = 1.25f;
            audioSrc.playOnAwake = false;

            var fixturePrefabPath = $"{fixtureDir}/RichLosslessFixture.prefab";
            PrefabUtility.SaveAsPrefabAsset(root, fixturePrefabPath);
            UnityEngine.Object.DestroyImmediate(root);

            RunLosslessDirectionA(fixturePrefabPath, out var exportedCatalog);
            Assert.AreEqual(1, exportedCatalog.prefabs.Count);
        }

        // =========================================================================
        // DIRECTION A (2): Dynamic Host-Project Real UI Prefabs (100% Project-Agnostic!)
        // Automatically discovers real UI prefabs in whatever Unity project hosts the package,
        // sorted from simplest -> most complex, and verifies ZERO information loss!
        // =========================================================================

        [Test]
        public void DirA_HostProject_DynamicPrefabs_LosslessRoundTrip()
        {
            var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            var allPrefabGuids = AssetDatabase.FindAssets("t:Prefab", new[] { "Assets" });
            var uiPrefabs = new List<(string path, long bytes)>();

            foreach (var guid in allPrefabGuids.Distinct())
            {
                var path = AssetDatabase.GUIDToAssetPath(guid);
                if (string.IsNullOrEmpty(path)) continue;
                if (path.StartsWith("Assets/Temp_", StringComparison.OrdinalIgnoreCase) ||
                    path.StartsWith("Assets/UIStudioGenerated", StringComparison.OrdinalIgnoreCase) ||
                    path.StartsWith("Assets/Plugins/", StringComparison.OrdinalIgnoreCase) ||
                    path.StartsWith("Assets/TextMesh Pro/", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var go = AssetDatabase.LoadAssetAtPath<GameObject>(path);
                if (go == null || go.GetComponent<RectTransform>() == null) continue;

                var diskPath = Path.Combine(projectRoot, path);
                long size = File.Exists(diskPath) ? new FileInfo(diskPath).Length : 0;
                uiPrefabs.Add((path, size));
            }

            if (uiPrefabs.Count == 0)
            {
                Assert.Pass("Host Unity project contains no UI prefabs under Assets/; synthetic lossless fixture already verified.");
                return;
            }

            uiPrefabs.Sort((a, b) => a.bytes.CompareTo(b.bytes));

            // Select up to 12 representative prefabs spanning the full complexity spectrum:
            // simplest, quartiles, and largest/most complex!
            var selectedIndices = new SortedSet<int>();
            if (uiPrefabs.Count <= 12)
            {
                for (int i = 0; i < uiPrefabs.Count; i++) selectedIndices.Add(i);
            }
            else
            {
                int n = uiPrefabs.Count;
                selectedIndices.Add(0);
                selectedIndices.Add(1);
                selectedIndices.Add(n / 6);
                selectedIndices.Add(n / 4);
                selectedIndices.Add(n / 3);
                selectedIndices.Add(n / 2);
                selectedIndices.Add((n * 2) / 3);
                selectedIndices.Add((n * 3) / 4);
                selectedIndices.Add((n * 5) / 6);
                selectedIndices.Add(n - 3);
                selectedIndices.Add(n - 2);
                selectedIndices.Add(n - 1);
            }

            var combinedCatalog = new UnitySyncCatalogDto
            {
                projectPath = projectRoot,
                syncedAt = DateTime.UtcNow.ToString("O"),
                source = "unity-editor"
            };
            var seenSprites = new HashSet<string>();
            var seenFonts = new HashSet<string>();
            var allFailures = new List<string>();

            foreach (var idx in selectedIndices)
            {
                var entry = uiPrefabs[idx];
                try
                {
                    RunLosslessDirectionA(entry.path, out var singleCatalog);
                    foreach (var sp in singleCatalog.sprites)
                        if (seenSprites.Add(sp.id)) combinedCatalog.sprites.Add(sp);
                    foreach (var f in singleCatalog.fonts)
                        if (seenFonts.Add(f.id)) combinedCatalog.fonts.Add(f);
                    combinedCatalog.prefabs.AddRange(singleCatalog.prefabs);
                }
                catch (Exception ex)
                {
                    allFailures.Add($"[{entry.path} ({entry.bytes / 1024}KB)]: {ex.Message}");
                }
            }

            // Dump combined exported catalog (with unityPreservedData) to Temp/ for TypeScript Zod validation
            var dumpPath = Path.Combine(projectRoot, "Temp", "uistudio_exported_catalog.json");
            Directory.CreateDirectory(Path.GetDirectoryName(dumpPath));
            File.WriteAllText(dumpPath, JsonConvert.SerializeObject(combinedCatalog));

            if (allFailures.Count > 0)
            {
                Assert.Fail($"Lossless round-trip failed on {allFailures.Count}/{selectedIndices.Count} host UI prefabs:\n\n" +
                            string.Join("\n\n---\n\n", allFailures));
            }
        }

        [Serializable]
        private class BatchRoundTripFilterConfig
        {
            public List<string> nameContains = new List<string>();
            public List<string> componentTypeNames = new List<string>();
            public string reportPath = "Temp/uistudio_batch_report.json";
            public string catalogPath = "Temp/uistudio_batch_catalog.json";
        }

        /// <summary>
        /// Generic, project-agnostic batch lossless round-trip test driven by an optional
        /// Temp/uistudio_roundtrip_filter.json config (filtering by prefab filename substrings
        /// and/or attached component type names, including Prefab Variants).
        /// </summary>
        [Test]
        public void DirA_HostProject_FilteredPrefabs_LosslessRoundTrip()
        {
            var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            var filterPath = Path.Combine(projectRoot, "Temp", "uistudio_roundtrip_filter.json");
            if (!File.Exists(filterPath))
            {
                Assert.Ignore("No Temp/uistudio_roundtrip_filter.json present; skipping optional filtered batch run.");
                return;
            }

            var cfg = JsonConvert.DeserializeObject<BatchRoundTripFilterConfig>(File.ReadAllText(filterPath));
            Assert.IsNotNull(cfg, "Failed to parse Temp/uistudio_roundtrip_filter.json");

            var namePatterns = (cfg.nameContains ?? new List<string>()).Where(s => !string.IsNullOrWhiteSpace(s)).ToList();
            var compNames = new HashSet<string>(
                (cfg.componentTypeNames ?? new List<string>()).Where(s => !string.IsNullOrWhiteSpace(s)),
                StringComparer.OrdinalIgnoreCase);

            var allPrefabGuids = AssetDatabase.FindAssets("t:Prefab", new[] { "Assets" });
            var matched = new List<(string path, long bytes, bool matchedByName, bool matchedByComp)>();

            foreach (var guid in allPrefabGuids.Distinct())
            {
                var path = AssetDatabase.GUIDToAssetPath(guid);
                if (string.IsNullOrEmpty(path)) continue;
                if (path.StartsWith("Assets/Temp_", StringComparison.OrdinalIgnoreCase) ||
                    path.StartsWith("Assets/UIStudioGenerated", StringComparison.OrdinalIgnoreCase) ||
                    path.StartsWith("Assets/Plugins/", StringComparison.OrdinalIgnoreCase) ||
                    path.StartsWith("Assets/TextMesh Pro/", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                var go = AssetDatabase.LoadAssetAtPath<GameObject>(path);
                if (go == null || go.GetComponent<RectTransform>() == null) continue;

                var fileName = Path.GetFileNameWithoutExtension(path);
                bool byName = namePatterns.Any(p => fileName.IndexOf(p, StringComparison.OrdinalIgnoreCase) >= 0);
                bool byComp = false;
                if (compNames.Count > 0)
                {
                    foreach (var c in go.GetComponentsInChildren<Component>(true))
                    {
                        if (c != null && compNames.Contains(c.GetType().Name))
                        {
                            byComp = true;
                            break;
                        }
                    }
                }

                if (byName || byComp)
                {
                    var diskPath = Path.Combine(projectRoot, path);
                    long size = File.Exists(diskPath) ? new FileInfo(diskPath).Length : 0;
                    matched.Add((path, size, byName, byComp));
                }
            }

            matched.Sort((a, b) => a.bytes.CompareTo(b.bytes));

            var combinedCatalog = new UnitySyncCatalogDto
            {
                projectPath = projectRoot,
                syncedAt = DateTime.UtcNow.ToString("O"),
                source = "unity-editor"
            };
            var seenSprites = new HashSet<string>();
            var seenFonts = new HashSet<string>();
            var reportEntries = new List<object>();
            var failures = new List<string>();
            int passedCount = 0;

            foreach (var entry in matched)
            {
                var sw = System.Diagnostics.Stopwatch.StartNew();
                try
                {
                    RunLosslessDirectionA(entry.path, out var singleCatalog);
                    sw.Stop();
                    passedCount++;

                    int nodeCount = 0, customCompCount = 0, eventCount = 0;
                    foreach (var pf in singleCatalog.prefabs)
                    {
                        nodeCount += pf.nodes.Count;
                        foreach (var n in pf.nodes.Values)
                        {
                            if (n.unityPreservedData?.customComponents != null)
                                customCompCount += n.unityPreservedData.customComponents.Count;
                            if (n.unityPreservedData?.unityEvents != null)
                                eventCount += n.unityPreservedData.unityEvents.Count;
                        }
                    }

                    foreach (var sp in singleCatalog.sprites)
                        if (seenSprites.Add(sp.id)) combinedCatalog.sprites.Add(sp);
                    foreach (var f in singleCatalog.fonts)
                        if (seenFonts.Add(f.id)) combinedCatalog.fonts.Add(f);
                    combinedCatalog.prefabs.AddRange(singleCatalog.prefabs);

                    reportEntries.Add(new
                    {
                        path = entry.path,
                        bytes = entry.bytes,
                        matchedByName = entry.matchedByName,
                        matchedByComp = entry.matchedByComp,
                        status = "Passed",
                        durationMs = sw.ElapsedMilliseconds,
                        nodes = nodeCount,
                        customComponents = customCompCount,
                        unityEvents = eventCount,
                        error = (string)null
                    });
                }
                catch (Exception ex)
                {
                    sw.Stop();
                    failures.Add($"[{entry.path} ({entry.bytes / 1024}KB)]: {ex.Message}");
                    reportEntries.Add(new
                    {
                        path = entry.path,
                        bytes = entry.bytes,
                        matchedByName = entry.matchedByName,
                        matchedByComp = entry.matchedByComp,
                        status = "Failed",
                        durationMs = sw.ElapsedMilliseconds,
                        error = ex.Message
                    });
                }
                finally
                {
                    // Clean temp rebuilt prefab after each iteration to keep AssetDatabase light
                    if (AssetDatabase.IsValidFolder(TestOutputRoot))
                    {
                        AssetDatabase.DeleteAsset(TestOutputRoot);
                    }
                }
            }

            var reportFull = Path.Combine(projectRoot, cfg.reportPath ?? "Temp/uistudio_batch_report.json");
            Directory.CreateDirectory(Path.GetDirectoryName(reportFull));
            File.WriteAllText(reportFull, JsonConvert.SerializeObject(new
            {
                totalMatched = matched.Count,
                passed = passedCount,
                failed = failures.Count,
                matchedByNameCount = matched.Count(m => m.matchedByName),
                matchedByCompCount = matched.Count(m => m.matchedByComp),
                entries = reportEntries
            }, Formatting.Indented));

            if (!string.IsNullOrEmpty(cfg.catalogPath))
            {
                var catFull = Path.Combine(projectRoot, cfg.catalogPath);
                Directory.CreateDirectory(Path.GetDirectoryName(catFull));
                File.WriteAllText(catFull, JsonConvert.SerializeObject(combinedCatalog));
            }

            if (failures.Count > 0)
            {
                var preview = string.Join("\n\n---\n\n", failures.Take(25));
                var suffix = failures.Count > 25 ? $"\n\n... (+{failures.Count - 25} more failed prefabs; see {cfg.reportPath})" : "";
                Assert.Fail($"Filtered batch lossless round-trip failed on {failures.Count}/{matched.Count} prefabs (Passed: {passedCount}/{matched.Count}):\n\n{preview}{suffix}");
            }
        }

        private void RunLosslessDirectionA(string prefabAssetPath, out UnitySyncCatalogDto exportedCatalog)
        {
            exportedCatalog = UIStudioPrefabExporter.ExportSinglePrefab(prefabAssetPath);
            Assert.IsNotNull(exportedCatalog);
            Assert.IsEmpty(exportedCatalog.warnings, $"Export warnings on '{prefabAssetPath}': {string.Join("; ", exportedCatalog.warnings)}");
            Assert.AreEqual(1, exportedCatalog.prefabs.Count, $"Expected 1 exported prefab for '{prefabAssetPath}'.");

            var exportedPrefab = exportedCatalog.prefabs[0];

            // Clear unityPrefabGuid so UIStudioPrefabBuilder MUST reconstruct 100% from UI Studio JSON!
            var jsonPrefab = JsonConvert.SerializeObject(exportedPrefab);
            var rebuiltDto = JsonConvert.DeserializeObject<PrefabAssetDto>(jsonPrefab);
            rebuiltDto.unityPrefabGuid = null;
            rebuiltDto.unityAssetPath = null;
            rebuiltDto.source = "local";

            var uniqueSlug = $"DirA_{UIStudioAssetResolver.SanitizeAssetName(rebuiltDto.name)}_{Guid.NewGuid().ToString("N").Substring(0, 6)}";
            var project = new UIStudioProjectDto
            {
                schemaVersion = "1.0.0",
                id = "rt_dir_a",
                name = uniqueSlug,
                assets = new ProjectAssetsDto
                {
                    sprites = exportedCatalog.sprites.ToDictionary(s => s.id, s => s),
                    fonts = exportedCatalog.fonts.ToDictionary(f => f.id, f => f)
                },
                prefabs = new Dictionary<string, PrefabAssetDto>
                {
                    [rebuiltDto.id] = rebuiltDto
                }
            };

            // Full JSON wire round-trip (proves zero in-memory object sharing)
            var wireJson = JsonConvert.SerializeObject(project);
            var wireProject = JsonConvert.DeserializeObject<UIStudioProjectDto>(wireJson);

            var importResult = UIStudioPrefabBuilder.ImportProject(wireProject, null, new UIStudioImportOptions
            {
                OutputAssetFolder = TestOutputRoot,
                GeneratePreviewScene = false
            });

            Assert.AreEqual(1, importResult.PrefabsGenerated, $"Expected 1 rebuilt prefab for '{prefabAssetPath}'.");

            var rebuiltAssetPath = $"{TestOutputRoot}/{UIStudioAssetResolver.SanitizeAssetName(wireProject.name)}/Prefabs/{UIStudioAssetResolver.SanitizeAssetName(rebuiltDto.name)}.prefab";
            Assert.IsTrue(File.Exists(Path.Combine(Path.GetFullPath(Path.Combine(Application.dataPath, "..")), rebuiltAssetPath)),
                $"Rebuilt prefab file not found at {rebuiltAssetPath}");

            GameObject origRoot = null;
            GameObject rebuiltRoot = null;
            try
            {
                origRoot = PrefabUtility.LoadPrefabContents(prefabAssetPath);
                rebuiltRoot = PrefabUtility.LoadPrefabContents(rebuiltAssetPath);

                var diffs = new List<string>();
                CompareGameObjectTreeLossless(origRoot.transform, rebuiltRoot.transform, origRoot.transform, rebuiltRoot.transform, origRoot.name, diffs);

                // Also verify live runtime layout parity on an identical 1080x2160 Canvas!
                CompareRuntimeCanvasLayout(origRoot, rebuiltRoot, diffs);

                if (diffs.Count > 0)
                {
                    var preview = string.Join("\n", diffs.Take(50));
                    var suffix = diffs.Count > 50 ? $"\n... (+{diffs.Count - 50} more divergences)" : "";
                    Assert.Fail($"Found {diffs.Count} divergence(s) in '{prefabAssetPath}':\n{preview}{suffix}");
                }
            }
            finally
            {
                if (origRoot != null) PrefabUtility.UnloadPrefabContents(origRoot);
                if (rebuiltRoot != null) PrefabUtility.UnloadPrefabContents(rebuiltRoot);
            }
        }

        // =========================================================================
        // Strict Deep Lossless Comparator (Unity Object vs Unity Object)
        // =========================================================================

        private static void CompareGameObjectTreeLossless(
            Transform origRoot,
            Transform rebuiltRoot,
            Transform orig,
            Transform rebuilt,
            string path,
            List<string> diffs)
        {
            var goA = orig.gameObject;
            var goB = rebuilt.gameObject;

            DiffStr($"{path}.name", goA.name, goB.name, diffs);
            DiffBool($"{path}.activeSelf", goA.activeSelf, goB.activeSelf, diffs);
            DiffStr($"{path}.tag", goA.tag, goB.tag, diffs);
            DiffInt($"{path}.layer", goA.layer, goB.layer, diffs);
            DiffInt($"{path}.staticEditorFlags", (int)GameObjectUtility.GetStaticEditorFlags(goA), (int)GameObjectUtility.GetStaticEditorFlags(goB), diffs);

            // Transform / RectTransform (including 3D pos/rot/scale!)
            var rtA = orig as RectTransform;
            var rtB = rebuilt as RectTransform;
            if ((rtA == null) != (rtB == null))
            {
                diffs.Add($"{path}: RectTransform vs Transform type mismatch");
            }
            else if (rtA != null)
            {
                DiffVec2($"{path}.RT.anchorMin", rtA.anchorMin, rtB.anchorMin, diffs);
                DiffVec2($"{path}.RT.anchorMax", rtA.anchorMax, rtB.anchorMax, diffs);
                DiffVec2($"{path}.RT.pivot", rtA.pivot, rtB.pivot, diffs);
                DiffVec2($"{path}.RT.anchoredPosition", rtA.anchoredPosition, rtB.anchoredPosition, diffs);
                DiffFloat($"{path}.RT.localPosition.z", rtA.localPosition.z, rtB.localPosition.z, diffs);
                DiffVec2($"{path}.RT.sizeDelta", rtA.sizeDelta, rtB.sizeDelta, diffs);
                DiffAngle($"{path}.RT.rotationX", rtA.localEulerAngles.x, rtB.localEulerAngles.x, diffs);
                DiffAngle($"{path}.RT.rotationY", rtA.localEulerAngles.y, rtB.localEulerAngles.y, diffs);
                DiffAngle($"{path}.RT.rotationZ", rtA.localEulerAngles.z, rtB.localEulerAngles.z, diffs);
                DiffVec3($"{path}.RT.scale", rtA.localScale, rtB.localScale, diffs);
            }
            else
            {
                DiffVec3($"{path}.Transform.localPosition", orig.localPosition, rebuilt.localPosition, diffs);
                DiffAngle($"{path}.Transform.rotationX", orig.localEulerAngles.x, rebuilt.localEulerAngles.x, diffs);
                DiffAngle($"{path}.Transform.rotationY", orig.localEulerAngles.y, rebuilt.localEulerAngles.y, diffs);
                DiffAngle($"{path}.Transform.rotationZ", orig.localEulerAngles.z, rebuilt.localEulerAngles.z, diffs);
                DiffVec3($"{path}.Transform.scale", orig.localScale, rebuilt.localScale, diffs);
            }

            // CanvasRenderer parity
            var crA = goA.GetComponent<CanvasRenderer>();
            var crB = goB.GetComponent<CanvasRenderer>();
            if ((crA == null) != (crB == null))
            {
                diffs.Add($"{path}: CanvasRenderer presence mismatch orig={crA != null} rebuilt={crB != null}");
            }
            else if (crA != null)
            {
                DiffBool($"{path}.CanvasRenderer.cullTransparentMesh", crA.cullTransparentMesh, crB.cullTransparentMesh, diffs);
            }

            // EXACT component type & count verification across ALL saved components on the GameObject!
            // (Ignoring transient HideFlags.DontSaveInEditor components spawned by [ExecuteAlways] scripts that Unity itself never saves.)
            var compsA = goA.GetComponents<Component>()
                .Where(c => c != null && !(c is Transform) && !(c is CanvasRenderer) && (c.hideFlags & HideFlags.DontSaveInEditor) == 0)
                .ToList();
            var compsB = goB.GetComponents<Component>()
                .Where(c => c != null && !(c is Transform) && !(c is CanvasRenderer) && (c.hideFlags & HideFlags.DontSaveInEditor) == 0)
                .ToList();

            var countsA = compsA.GroupBy(c => c.GetType()).ToDictionary(g => g.Key, g => g.ToList());
            var countsB = compsB.GroupBy(c => c.GetType()).ToDictionary(g => g.Key, g => g.ToList());

            foreach (var kv in countsA)
            {
                if (!countsB.TryGetValue(kv.Key, out var listB))
                {
                    diffs.Add($"{path}: LOST component '{kv.Key.Name}' (orig count={kv.Value.Count}, rebuilt count=0)");
                    continue;
                }
                if (kv.Value.Count != listB.Count)
                {
                    diffs.Add($"{path}: Component count mismatch for '{kv.Key.Name}' orig={kv.Value.Count} rebuilt={listB.Count}");
                    continue;
                }

                // Deep serialized property-by-property verification for EVERY custom/non-natively-modeled component!
                if (!IsNativelyModeledExactType(kv.Key))
                {
                    for (int i = 0; i < kv.Value.Count; i++)
                    {
                        CompareSerializedComponentDeep(
                            origRoot,
                            rebuiltRoot,
                            kv.Value[i],
                            listB[i],
                            $"{path}.{kv.Key.Name}[{i}]",
                            diffs);
                    }
                }
            }
            foreach (var kv in countsB)
            {
                if (!countsA.ContainsKey(kv.Key))
                {
                    diffs.Add($"{path}: Unexpected extra component '{kv.Key.Name}' on rebuilt prefab");
                }
            }

            // Compare all 22 natively modeled UI components + their persistent UnityEvents & Navigation/Materials!
            CompareAllSupportedComponents(origRoot, rebuiltRoot, goA, goB, path, diffs);

            // Compare ALL saved children (both RectTransform and plain Transform, ignoring transient DontSaveInEditor children spawned by [ExecuteAlways] components!)
            var savedOrigChildren = new List<Transform>();
            for (int i = 0; i < orig.childCount; i++)
            {
                var c = orig.GetChild(i);
                if ((c.gameObject.hideFlags & HideFlags.DontSaveInEditor) == 0) savedOrigChildren.Add(c);
            }
            var savedRebuiltChildren = new List<Transform>();
            for (int i = 0; i < rebuilt.childCount; i++)
            {
                var c = rebuilt.GetChild(i);
                if ((c.gameObject.hideFlags & HideFlags.DontSaveInEditor) == 0) savedRebuiltChildren.Add(c);
            }

            if (savedOrigChildren.Count != savedRebuiltChildren.Count)
            {
                diffs.Add($"{path}: Child count mismatch orig={savedOrigChildren.Count} rebuilt={savedRebuiltChildren.Count}");
                return;
            }
            for (int i = 0; i < savedOrigChildren.Count; i++)
            {
                CompareGameObjectTreeLossless(
                    origRoot,
                    rebuiltRoot,
                    savedOrigChildren[i],
                    savedRebuiltChildren[i],
                    $"{path}/{savedOrigChildren[i].name}[{i}]",
                    diffs);
            }
        }

        private static bool IsNativelyModeledExactType(Type t) =>
            t == typeof(Image) ||
            t == typeof(RawImage) ||
            t == typeof(TextMeshProUGUI) ||
            t == typeof(Button) ||
            t == typeof(Toggle) ||
            t == typeof(ToggleGroup) ||
            t == typeof(Slider) ||
            t == typeof(TMP_InputField) ||
            t == typeof(TMP_Dropdown) ||
            t == typeof(Scrollbar) ||
            t == typeof(ScrollRect) ||
            t == typeof(RectMask2D) ||
            t == typeof(Mask) ||
            t == typeof(CanvasGroup) ||
            t == typeof(Canvas) ||
            t == typeof(GraphicRaycaster) ||
            t == typeof(HorizontalLayoutGroup) ||
            t == typeof(VerticalLayoutGroup) ||
            t == typeof(GridLayoutGroup) ||
            t == typeof(LayoutElement) ||
            t == typeof(ContentSizeFitter) ||
            t == typeof(AspectRatioFitter);

        private static void CompareSerializedComponentDeep(
            Transform origRoot,
            Transform rebuiltRoot,
            Component compA,
            Component compB,
            string prefix,
            List<string> diffs)
        {
            var soA = new SerializedObject(compA);
            var soB = new SerializedObject(compB);
            var propA = soA.GetIterator();
            bool enter = true;

            while (propA.Next(enter))
            {
                if (propA.depth == 0 && SkippedPropRoots.Contains(propA.name))
                {
                    enter = false;
                    continue;
                }

                // Skip Unity's ephemeral cached/internal properties
                if (propA.name == "m_EditorClassIdentifier")
                {
                    enter = false;
                    continue;
                }

                var propB = soB.FindProperty(propA.propertyPath);
                if (propB == null)
                {
                    diffs.Add($"{prefix}.{propA.propertyPath}: missing property on rebuilt component");
                    enter = false;
                    continue;
                }

                switch (propA.propertyType)
                {
                    case SerializedPropertyType.Integer:
                        enter = false;
                        if (propA.intValue != propB.intValue)
                            diffs.Add($"{prefix}.{propA.propertyPath}: orig={propA.intValue} rebuilt={propB.intValue}");
                        break;
                    case SerializedPropertyType.Boolean:
                        enter = false;
                        if (propA.boolValue != propB.boolValue)
                            diffs.Add($"{prefix}.{propA.propertyPath}: orig={propA.boolValue} rebuilt={propB.boolValue}");
                        break;
                    case SerializedPropertyType.Float:
                        enter = false;
                        if (!float.IsNaN(propA.floatValue) && Mathf.Abs(propA.floatValue - propB.floatValue) > FloatEps)
                            diffs.Add($"{prefix}.{propA.propertyPath}: orig={propA.floatValue:F4} rebuilt={propB.floatValue:F4}");
                        break;
                    case SerializedPropertyType.String:
                        enter = false;
                        if (propA.stringValue != propB.stringValue)
                            diffs.Add($"{prefix}.{propA.propertyPath}: orig='{propA.stringValue}' rebuilt='{propB.stringValue}'");
                        break;
                    case SerializedPropertyType.Enum:
                        enter = false;
                        if (propA.enumValueIndex != propB.enumValueIndex)
                            diffs.Add($"{prefix}.{propA.propertyPath}: origEnum={propA.enumValueIndex} rebuiltEnum={propB.enumValueIndex}");
                        break;
                    case SerializedPropertyType.Color:
                        enter = false;
                        DiffColor($"{prefix}.{propA.propertyPath}", propA.colorValue, propB.colorValue, diffs);
                        break;
                    case SerializedPropertyType.Vector2:
                        enter = false;
                        DiffVec2($"{prefix}.{propA.propertyPath}", propA.vector2Value, propB.vector2Value, diffs);
                        break;
                    case SerializedPropertyType.Vector3:
                        enter = false;
                        DiffVec3($"{prefix}.{propA.propertyPath}", propA.vector3Value, propB.vector3Value, diffs);
                        break;
                    case SerializedPropertyType.Vector4:
                        enter = false;
                        DiffVec4($"{prefix}.{propA.propertyPath}", propA.vector4Value, propB.vector4Value, diffs);
                        break;
                    case SerializedPropertyType.Rect:
                        enter = false;
                        DiffRect($"{prefix}.{propA.propertyPath}", propA.rectValue, propB.rectValue, diffs);
                        break;
                    case SerializedPropertyType.ObjectReference:
                        enter = false;
                        var idA = ObjectIdentity(origRoot, propA.objectReferenceValue);
                        var idB = ObjectIdentity(rebuiltRoot, propB.objectReferenceValue);
                        if (idA != idB)
                            diffs.Add($"{prefix}.{propA.propertyPath}: origRef='{idA}' rebuiltRef='{idB}'");
                        break;
                    default:
                        enter = true;
                        break;
                }
            }
        }

        private static string ObjectIdentity(Transform root, UnityEngine.Object obj)
        {
            if (obj == null) return "<null>";

            if (obj is GameObject go)
            {
                var p = TryGetRelativePath(root, go.transform);
                if (p != null) return $"node:{p}";
            }
            else if (obj is Component c)
            {
                var p = TryGetRelativePath(root, c.transform);
                if (p != null)
                {
                    var same = c.gameObject.GetComponents(c.GetType());
                    int idx = Array.IndexOf(same, c);
                    return $"node:{p}:{c.GetType().FullName}[{idx}]";
                }
            }

            var assetPath = AssetDatabase.GetAssetPath(obj);
            if (!string.IsNullOrEmpty(assetPath))
            {
                if (AssetDatabase.TryGetGUIDAndLocalFileIdentifier(obj, out var guid, out var localId) && !string.IsNullOrEmpty(guid))
                {
                    return $"asset:{guid}:{localId}:{obj.name}";
                }
                return $"builtin:{assetPath}:{obj.name}:{obj.GetType().Name}";
            }
            return $"obj:{obj.GetType().Name}:{obj.name}";
        }

        private static string TryGetRelativePath(Transform root, Transform target)
        {
            if (target == null) return null;
            var stack = new Stack<string>();
            var cur = target;
            while (cur != null && cur != root)
            {
                stack.Push($"{cur.name}[{cur.GetSiblingIndex()}]");
                cur = cur.parent;
            }
            if (cur != root) return null;
            return stack.Count == 0 ? "<root>" : string.Join("/", stack);
        }

        private static void CompareUnityEventsAndNavigation(
            Transform origRoot,
            Transform rebuiltRoot,
            Component compA,
            Component compB,
            string prefix,
            List<string> diffs)
        {
            var soA = new SerializedObject(compA);
            var soB = new SerializedObject(compB);

            foreach (var evProp in UnityEventProps)
            {
                var pA = soA.FindProperty(evProp);
                var pB = soB.FindProperty(evProp);
                if (pA == null || pB == null) continue;
                var callsA = pA.FindPropertyRelative("m_PersistentCalls.m_Calls");
                var callsB = pB.FindPropertyRelative("m_PersistentCalls.m_Calls");
                if (callsA == null || callsB == null) continue;

                DiffInt($"{prefix}.{evProp}.count", callsA.arraySize, callsB.arraySize, diffs);
                if (callsA.arraySize != callsB.arraySize) continue;

                for (int i = 0; i < callsA.arraySize; i++)
                {
                    var ca = callsA.GetArrayElementAtIndex(i);
                    var cb = callsB.GetArrayElementAtIndex(i);
                    DiffStr($"{prefix}.{evProp}[{i}].target",
                        ObjectIdentity(origRoot, ca.FindPropertyRelative("m_Target").objectReferenceValue),
                        ObjectIdentity(rebuiltRoot, cb.FindPropertyRelative("m_Target").objectReferenceValue),
                        diffs);
                    DiffStr($"{prefix}.{evProp}[{i}].method",
                        ca.FindPropertyRelative("m_MethodName").stringValue,
                        cb.FindPropertyRelative("m_MethodName").stringValue,
                        diffs);
                    DiffInt($"{prefix}.{evProp}[{i}].mode",
                        ca.FindPropertyRelative("m_Mode").enumValueIndex,
                        cb.FindPropertyRelative("m_Mode").enumValueIndex,
                        diffs);
                    DiffStr($"{prefix}.{evProp}[{i}].argObj",
                        ObjectIdentity(origRoot, ca.FindPropertyRelative("m_Arguments.m_ObjectArgument").objectReferenceValue),
                        ObjectIdentity(rebuiltRoot, cb.FindPropertyRelative("m_Arguments.m_ObjectArgument").objectReferenceValue),
                        diffs);
                    DiffInt($"{prefix}.{evProp}[{i}].argInt",
                        ca.FindPropertyRelative("m_Arguments.m_IntArgument").intValue,
                        cb.FindPropertyRelative("m_Arguments.m_IntArgument").intValue,
                        diffs);
                    DiffBool($"{prefix}.{evProp}[{i}].argBool",
                        ca.FindPropertyRelative("m_Arguments.m_BoolArgument").boolValue,
                        cb.FindPropertyRelative("m_Arguments.m_BoolArgument").boolValue,
                        diffs);
                    DiffStr($"{prefix}.{evProp}[{i}].argStr",
                        ca.FindPropertyRelative("m_Arguments.m_StringArgument").stringValue,
                        cb.FindPropertyRelative("m_Arguments.m_StringArgument").stringValue,
                        diffs);
                }
            }

            if (compA is Selectable selA && compB is Selectable selB)
            {
                DiffStr($"{prefix}.navigation.mode", selA.navigation.mode.ToString(), selB.navigation.mode.ToString(), diffs);
                DiffStr($"{prefix}.navigation.up", ObjectIdentity(origRoot, selA.navigation.selectOnUp), ObjectIdentity(rebuiltRoot, selB.navigation.selectOnUp), diffs);
                DiffStr($"{prefix}.navigation.down", ObjectIdentity(origRoot, selA.navigation.selectOnDown), ObjectIdentity(rebuiltRoot, selB.navigation.selectOnDown), diffs);
                DiffStr($"{prefix}.navigation.left", ObjectIdentity(origRoot, selA.navigation.selectOnLeft), ObjectIdentity(rebuiltRoot, selB.navigation.selectOnLeft), diffs);
                DiffStr($"{prefix}.navigation.right", ObjectIdentity(origRoot, selA.navigation.selectOnRight), ObjectIdentity(rebuiltRoot, selB.navigation.selectOnRight), diffs);
            }
        }

        private static void CompareAllSupportedComponents(
            Transform origRoot,
            Transform rebuiltRoot,
            GameObject a,
            GameObject b,
            string path,
            List<string> diffs)
        {
            string RefPath(Transform root, Component c) => ObjectIdentity(root, c);

            void DiffColorBlock(string prefix, ColorBlock ca, ColorBlock cb)
            {
                DiffColor($"{prefix}.normalColor", ca.normalColor, cb.normalColor, diffs);
                DiffColor($"{prefix}.highlightedColor", ca.highlightedColor, cb.highlightedColor, diffs);
                DiffColor($"{prefix}.pressedColor", ca.pressedColor, cb.pressedColor, diffs);
                DiffColor($"{prefix}.selectedColor", ca.selectedColor, cb.selectedColor, diffs);
                DiffColor($"{prefix}.disabledColor", ca.disabledColor, cb.disabledColor, diffs);
                DiffFloat($"{prefix}.colorMultiplier", ca.colorMultiplier, cb.colorMultiplier, diffs);
                DiffFloat($"{prefix}.fadeDuration", ca.fadeDuration, cb.fadeDuration, diffs);
            }

            void DiffSpriteState(string prefix, SpriteState sa, SpriteState sb)
            {
                DiffStr($"{prefix}.highlightedSprite", ObjectIdentity(origRoot, sa.highlightedSprite), ObjectIdentity(rebuiltRoot, sb.highlightedSprite), diffs);
                DiffStr($"{prefix}.pressedSprite", ObjectIdentity(origRoot, sa.pressedSprite), ObjectIdentity(rebuiltRoot, sb.pressedSprite), diffs);
                DiffStr($"{prefix}.selectedSprite", ObjectIdentity(origRoot, sa.selectedSprite), ObjectIdentity(rebuiltRoot, sb.selectedSprite), diffs);
                DiffStr($"{prefix}.disabledSprite", ObjectIdentity(origRoot, sa.disabledSprite), ObjectIdentity(rebuiltRoot, sb.disabledSprite), diffs);
            }

            // 1. Image
            var imgA = a.GetComponent<Image>();
            var imgB = b.GetComponent<Image>();
            if ((imgA == null) != (imgB == null)) diffs.Add($"{path}: Image presence mismatch");
            else if (imgA != null)
            {
                DiffBool($"{path}.Image.enabled", imgA.enabled, imgB.enabled, diffs);
                DiffStr($"{path}.Image.sprite", ObjectIdentity(origRoot, imgA.sprite), ObjectIdentity(rebuiltRoot, imgB.sprite), diffs);
                DiffColor($"{path}.Image.color", imgA.color, imgB.color, diffs);
                DiffStr($"{path}.Image.type", imgA.type.ToString(), imgB.type.ToString(), diffs);
                DiffBool($"{path}.Image.preserveAspect", imgA.preserveAspect, imgB.preserveAspect, diffs);
                DiffBool($"{path}.Image.fillCenter", imgA.fillCenter, imgB.fillCenter, diffs);
                DiffFloat($"{path}.Image.ppuMultiplier", imgA.pixelsPerUnitMultiplier, imgB.pixelsPerUnitMultiplier, diffs);
                DiffStr($"{path}.Image.fillMethod", imgA.fillMethod.ToString(), imgB.fillMethod.ToString(), diffs);
                DiffInt($"{path}.Image.fillOrigin", imgA.fillOrigin, imgB.fillOrigin, diffs);
                DiffFloat($"{path}.Image.fillAmount", imgA.fillAmount, imgB.fillAmount, diffs);
                DiffBool($"{path}.Image.fillClockwise", imgA.fillClockwise, imgB.fillClockwise, diffs);
                DiffBool($"{path}.Image.raycastTarget", imgA.raycastTarget, imgB.raycastTarget, diffs);
                DiffBool($"{path}.Image.maskable", imgA.maskable, imgB.maskable, diffs);
                DiffBool($"{path}.Image.useSpriteMesh", imgA.useSpriteMesh, imgB.useSpriteMesh, diffs);
                var matA = new SerializedObject(imgA).FindProperty("m_Material")?.objectReferenceValue;
                var matB = new SerializedObject(imgB).FindProperty("m_Material")?.objectReferenceValue;
                DiffStr($"{path}.Image.material", ObjectIdentity(origRoot, matA), ObjectIdentity(rebuiltRoot, matB), diffs);
            }

            // 2. RawImage
            var rawA = a.GetComponent<RawImage>();
            var rawB = b.GetComponent<RawImage>();
            if ((rawA == null) != (rawB == null)) diffs.Add($"{path}: RawImage presence mismatch");
            else if (rawA != null)
            {
                DiffBool($"{path}.RawImage.enabled", rawA.enabled, rawB.enabled, diffs);
                DiffStr($"{path}.RawImage.texture", ObjectIdentity(origRoot, rawA.texture), ObjectIdentity(rebuiltRoot, rawB.texture), diffs);
                DiffColor($"{path}.RawImage.color", rawA.color, rawB.color, diffs);
                DiffRect($"{path}.RawImage.uvRect", rawA.uvRect, rawB.uvRect, diffs);
                DiffBool($"{path}.RawImage.raycastTarget", rawA.raycastTarget, rawB.raycastTarget, diffs);
                DiffBool($"{path}.RawImage.maskable", rawA.maskable, rawB.maskable, diffs);
            }

            // 3. TMP_Text
            var tmpA = a.GetComponent<TMP_Text>();
            var tmpB = b.GetComponent<TMP_Text>();
            if ((tmpA == null) != (tmpB == null)) diffs.Add($"{path}: TMP_Text presence mismatch");
            else if (tmpA != null)
            {
                DiffBool($"{path}.TMP.enabled", tmpA.enabled, tmpB.enabled, diffs);
                DiffStr($"{path}.TMP.text", tmpA.text ?? "", tmpB.text ?? "", diffs);
                DiffStr($"{path}.TMP.font", ObjectIdentity(origRoot, tmpA.font), ObjectIdentity(rebuiltRoot, tmpB.font), diffs);
                DiffFloat($"{path}.TMP.fontSize", tmpA.fontSize, tmpB.fontSize, diffs);
                DiffStr($"{path}.TMP.fontStyle", tmpA.fontStyle.ToString(), tmpB.fontStyle.ToString(), diffs);
                DiffColor($"{path}.TMP.color", tmpA.color, tmpB.color, diffs);
                DiffStr($"{path}.TMP.hAlign", tmpA.horizontalAlignment.ToString(), tmpB.horizontalAlignment.ToString(), diffs);
                DiffStr($"{path}.TMP.vAlign", tmpA.verticalAlignment.ToString(), tmpB.verticalAlignment.ToString(), diffs);
                DiffStr($"{path}.TMP.textWrappingMode", tmpA.textWrappingMode.ToString(), tmpB.textWrappingMode.ToString(), diffs);
                DiffStr($"{path}.TMP.overflowMode", tmpA.overflowMode.ToString(), tmpB.overflowMode.ToString(), diffs);
                DiffFloat($"{path}.TMP.characterSpacing", tmpA.characterSpacing, tmpB.characterSpacing, diffs);
                DiffFloat($"{path}.TMP.lineSpacing", tmpA.lineSpacing, tmpB.lineSpacing, diffs);
                DiffBool($"{path}.TMP.enableAutoSizing", tmpA.enableAutoSizing, tmpB.enableAutoSizing, diffs);
                DiffFloat($"{path}.TMP.fontSizeMin", tmpA.fontSizeMin, tmpB.fontSizeMin, diffs);
                DiffFloat($"{path}.TMP.fontSizeMax", tmpA.fontSizeMax, tmpB.fontSizeMax, diffs);
                DiffVec4($"{path}.TMP.margin", tmpA.margin, tmpB.margin, diffs);
                DiffBool($"{path}.TMP.richText", tmpA.richText, tmpB.richText, diffs);
                DiffBool($"{path}.TMP.raycastTarget", tmpA.raycastTarget, tmpB.raycastTarget, diffs);
                DiffBool($"{path}.TMP.enableVertexGradient", tmpA.enableVertexGradient, tmpB.enableVertexGradient, diffs);
                DiffStr($"{path}.TMP.fontSharedMaterial", ObjectIdentity(origRoot, tmpA.fontSharedMaterial), ObjectIdentity(rebuiltRoot, tmpB.fontSharedMaterial), diffs);
            }

            // 4. Button
            var btnA = a.GetComponent<Button>();
            var btnB = b.GetComponent<Button>();
            if ((btnA == null) != (btnB == null)) diffs.Add($"{path}: Button presence mismatch");
            else if (btnA != null)
            {
                DiffBool($"{path}.Button.enabled", btnA.enabled, btnB.enabled, diffs);
                DiffBool($"{path}.Button.interactable", btnA.interactable, btnB.interactable, diffs);
                DiffStr($"{path}.Button.transition", btnA.transition.ToString(), btnB.transition.ToString(), diffs);
                DiffStr($"{path}.Button.targetGraphic", RefPath(origRoot, btnA.targetGraphic), RefPath(rebuiltRoot, btnB.targetGraphic), diffs);
                DiffColorBlock($"{path}.Button.colors", btnA.colors, btnB.colors);
                DiffSpriteState($"{path}.Button.spriteState", btnA.spriteState, btnB.spriteState);
                CompareUnityEventsAndNavigation(origRoot, rebuiltRoot, btnA, btnB, $"{path}.Button", diffs);
            }

            // 5. Toggle
            var tglA = a.GetComponent<Toggle>();
            var tglB = b.GetComponent<Toggle>();
            if ((tglA == null) != (tglB == null)) diffs.Add($"{path}: Toggle presence mismatch");
            else if (tglA != null)
            {
                DiffBool($"{path}.Toggle.enabled", tglA.enabled, tglB.enabled, diffs);
                DiffBool($"{path}.Toggle.interactable", tglA.interactable, tglB.interactable, diffs);
                DiffBool($"{path}.Toggle.isOn", tglA.isOn, tglB.isOn, diffs);
                DiffStr($"{path}.Toggle.transition", tglA.transition.ToString(), tglB.transition.ToString(), diffs);
                DiffStr($"{path}.Toggle.targetGraphic", RefPath(origRoot, tglA.targetGraphic), RefPath(rebuiltRoot, tglB.targetGraphic), diffs);
                DiffStr($"{path}.Toggle.graphic", RefPath(origRoot, tglA.graphic), RefPath(rebuiltRoot, tglB.graphic), diffs);
                DiffStr($"{path}.Toggle.group", RefPath(origRoot, tglA.group), RefPath(rebuiltRoot, tglB.group), diffs);
                DiffColorBlock($"{path}.Toggle.colors", tglA.colors, tglB.colors);
                DiffSpriteState($"{path}.Toggle.spriteState", tglA.spriteState, tglB.spriteState);
                CompareUnityEventsAndNavigation(origRoot, rebuiltRoot, tglA, tglB, $"{path}.Toggle", diffs);
            }

            // 6. ToggleGroup
            var tgA = a.GetComponent<ToggleGroup>();
            var tgB = b.GetComponent<ToggleGroup>();
            if ((tgA == null) != (tgB == null)) diffs.Add($"{path}: ToggleGroup presence mismatch");
            else if (tgA != null)
            {
                DiffBool($"{path}.ToggleGroup.enabled", tgA.enabled, tgB.enabled, diffs);
                DiffBool($"{path}.ToggleGroup.allowSwitchOff", tgA.allowSwitchOff, tgB.allowSwitchOff, diffs);
            }

            // 7. Slider
            var sldA = a.GetComponent<Slider>();
            var sldB = b.GetComponent<Slider>();
            if ((sldA == null) != (sldB == null)) diffs.Add($"{path}: Slider presence mismatch");
            else if (sldA != null)
            {
                DiffBool($"{path}.Slider.enabled", sldA.enabled, sldB.enabled, diffs);
                DiffBool($"{path}.Slider.interactable", sldA.interactable, sldB.interactable, diffs);
                DiffStr($"{path}.Slider.direction", sldA.direction.ToString(), sldB.direction.ToString(), diffs);
                DiffFloat($"{path}.Slider.minValue", sldA.minValue, sldB.minValue, diffs);
                DiffFloat($"{path}.Slider.maxValue", sldA.maxValue, sldB.maxValue, diffs);
                DiffFloat($"{path}.Slider.value", sldA.value, sldB.value, diffs);
                DiffBool($"{path}.Slider.wholeNumbers", sldA.wholeNumbers, sldB.wholeNumbers, diffs);
                DiffStr($"{path}.Slider.fillRect", RefPath(origRoot, sldA.fillRect), RefPath(rebuiltRoot, sldB.fillRect), diffs);
                DiffStr($"{path}.Slider.handleRect", RefPath(origRoot, sldA.handleRect), RefPath(rebuiltRoot, sldB.handleRect), diffs);
                DiffStr($"{path}.Slider.transition", sldA.transition.ToString(), sldB.transition.ToString(), diffs);
                DiffStr($"{path}.Slider.targetGraphic", RefPath(origRoot, sldA.targetGraphic), RefPath(rebuiltRoot, sldB.targetGraphic), diffs);
                DiffColorBlock($"{path}.Slider.colors", sldA.colors, sldB.colors);
                DiffSpriteState($"{path}.Slider.spriteState", sldA.spriteState, sldB.spriteState);
                CompareUnityEventsAndNavigation(origRoot, rebuiltRoot, sldA, sldB, $"{path}.Slider", diffs);
            }

            // 8. TMP_InputField
            var inpA = a.GetComponent<TMP_InputField>();
            var inpB = b.GetComponent<TMP_InputField>();
            if ((inpA == null) != (inpB == null)) diffs.Add($"{path}: TMP_InputField presence mismatch");
            else if (inpA != null)
            {
                DiffBool($"{path}.Input.enabled", inpA.enabled, inpB.enabled, diffs);
                DiffBool($"{path}.Input.interactable", inpA.interactable, inpB.interactable, diffs);
                DiffStr($"{path}.Input.text", inpA.text ?? "", inpB.text ?? "", diffs);
                DiffStr($"{path}.Input.placeholder", RefPath(origRoot, inpA.placeholder), RefPath(rebuiltRoot, inpB.placeholder), diffs);
                DiffStr($"{path}.Input.textComponent", RefPath(origRoot, inpA.textComponent), RefPath(rebuiltRoot, inpB.textComponent), diffs);
                DiffStr($"{path}.Input.textViewport", RefPath(origRoot, inpA.textViewport), RefPath(rebuiltRoot, inpB.textViewport), diffs);
                DiffStr($"{path}.Input.contentType", inpA.contentType.ToString(), inpB.contentType.ToString(), diffs);
                DiffStr($"{path}.Input.lineType", inpA.lineType.ToString(), inpB.lineType.ToString(), diffs);
                DiffInt($"{path}.Input.characterLimit", inpA.characterLimit, inpB.characterLimit, diffs);
                DiffBool($"{path}.Input.richText", inpA.richText, inpB.richText, diffs);
                DiffBool($"{path}.Input.customCaretColor", inpA.customCaretColor, inpB.customCaretColor, diffs);
                DiffColor($"{path}.Input.caretColor", inpA.caretColor, inpB.caretColor, diffs);
                DiffColor($"{path}.Input.selectionColor", inpA.selectionColor, inpB.selectionColor, diffs);
                CompareUnityEventsAndNavigation(origRoot, rebuiltRoot, inpA, inpB, $"{path}.Input", diffs);
            }

            // 9. TMP_Dropdown
            var ddA = a.GetComponent<TMP_Dropdown>();
            var ddB = b.GetComponent<TMP_Dropdown>();
            if ((ddA == null) != (ddB == null)) diffs.Add($"{path}: TMP_Dropdown presence mismatch");
            else if (ddA != null)
            {
                DiffBool($"{path}.Dropdown.enabled", ddA.enabled, ddB.enabled, diffs);
                DiffBool($"{path}.Dropdown.interactable", ddA.interactable, ddB.interactable, diffs);
                DiffStr($"{path}.Dropdown.template", RefPath(origRoot, ddA.template), RefPath(rebuiltRoot, ddB.template), diffs);
                DiffStr($"{path}.Dropdown.captionText", RefPath(origRoot, ddA.captionText), RefPath(rebuiltRoot, ddB.captionText), diffs);
                DiffStr($"{path}.Dropdown.captionImage", RefPath(origRoot, ddA.captionImage), RefPath(rebuiltRoot, ddB.captionImage), diffs);
                DiffStr($"{path}.Dropdown.itemText", RefPath(origRoot, ddA.itemText), RefPath(rebuiltRoot, ddB.itemText), diffs);
                DiffStr($"{path}.Dropdown.itemImage", RefPath(origRoot, ddA.itemImage), RefPath(rebuiltRoot, ddB.itemImage), diffs);
                DiffInt($"{path}.Dropdown.value", ddA.value, ddB.value, diffs);
                DiffFloat($"{path}.Dropdown.alphaFadeSpeed", ddA.alphaFadeSpeed, ddB.alphaFadeSpeed, diffs);
                DiffInt($"{path}.Dropdown.options.Count", ddA.options.Count, ddB.options.Count, diffs);
                for (int i = 0; i < Math.Min(ddA.options.Count, ddB.options.Count); i++)
                {
                    DiffStr($"{path}.Dropdown.options[{i}].text", ddA.options[i].text, ddB.options[i].text, diffs);
                    DiffStr($"{path}.Dropdown.options[{i}].image", ObjectIdentity(origRoot, ddA.options[i].image), ObjectIdentity(rebuiltRoot, ddB.options[i].image), diffs);
                }
                CompareUnityEventsAndNavigation(origRoot, rebuiltRoot, ddA, ddB, $"{path}.Dropdown", diffs);
            }

            // 10. Scrollbar
            var sbA = a.GetComponent<Scrollbar>();
            var sbB = b.GetComponent<Scrollbar>();
            if ((sbA == null) != (sbB == null)) diffs.Add($"{path}: Scrollbar presence mismatch");
            else if (sbA != null)
            {
                DiffBool($"{path}.Scrollbar.enabled", sbA.enabled, sbB.enabled, diffs);
                DiffBool($"{path}.Scrollbar.interactable", sbA.interactable, sbB.interactable, diffs);
                DiffStr($"{path}.Scrollbar.handleRect", RefPath(origRoot, sbA.handleRect), RefPath(rebuiltRoot, sbB.handleRect), diffs);
                DiffStr($"{path}.Scrollbar.direction", sbA.direction.ToString(), sbB.direction.ToString(), diffs);
                DiffFloat($"{path}.Scrollbar.value", sbA.value, sbB.value, diffs);
                DiffFloat($"{path}.Scrollbar.size", sbA.size, sbB.size, diffs);
                DiffInt($"{path}.Scrollbar.numberOfSteps", sbA.numberOfSteps, sbB.numberOfSteps, diffs);
                DiffStr($"{path}.Scrollbar.transition", sbA.transition.ToString(), sbB.transition.ToString(), diffs);
                DiffStr($"{path}.Scrollbar.targetGraphic", RefPath(origRoot, sbA.targetGraphic), RefPath(rebuiltRoot, sbB.targetGraphic), diffs);
                DiffColorBlock($"{path}.Scrollbar.colors", sbA.colors, sbB.colors);
                DiffSpriteState($"{path}.Scrollbar.spriteState", sbA.spriteState, sbB.spriteState);
                CompareUnityEventsAndNavigation(origRoot, rebuiltRoot, sbA, sbB, $"{path}.Scrollbar", diffs);
            }

            // 11. ScrollRect
            var scA = a.GetComponent<ScrollRect>();
            var scB = b.GetComponent<ScrollRect>();
            if ((scA == null) != (scB == null)) diffs.Add($"{path}: ScrollRect presence mismatch");
            else if (scA != null)
            {
                DiffBool($"{path}.ScrollRect.enabled", scA.enabled, scB.enabled, diffs);
                DiffStr($"{path}.ScrollRect.content", RefPath(origRoot, scA.content), RefPath(rebuiltRoot, scB.content), diffs);
                DiffStr($"{path}.ScrollRect.viewport", RefPath(origRoot, scA.viewport), RefPath(rebuiltRoot, scB.viewport), diffs);
                DiffBool($"{path}.ScrollRect.horizontal", scA.horizontal, scB.horizontal, diffs);
                DiffBool($"{path}.ScrollRect.vertical", scA.vertical, scB.vertical, diffs);
                DiffStr($"{path}.ScrollRect.movementType", scA.movementType.ToString(), scB.movementType.ToString(), diffs);
                DiffFloat($"{path}.ScrollRect.elasticity", scA.elasticity, scB.elasticity, diffs);
                DiffBool($"{path}.ScrollRect.inertia", scA.inertia, scB.inertia, diffs);
                DiffFloat($"{path}.ScrollRect.decelerationRate", scA.decelerationRate, scB.decelerationRate, diffs);
                DiffFloat($"{path}.ScrollRect.scrollSensitivity", scA.scrollSensitivity, scB.scrollSensitivity, diffs);
                DiffStr($"{path}.ScrollRect.hScrollbar", RefPath(origRoot, scA.horizontalScrollbar), RefPath(rebuiltRoot, scB.horizontalScrollbar), diffs);
                DiffStr($"{path}.ScrollRect.vScrollbar", RefPath(origRoot, scA.verticalScrollbar), RefPath(rebuiltRoot, scB.verticalScrollbar), diffs);
                DiffStr($"{path}.ScrollRect.hVis", scA.horizontalScrollbarVisibility.ToString(), scB.horizontalScrollbarVisibility.ToString(), diffs);
                DiffStr($"{path}.ScrollRect.vVis", scA.verticalScrollbarVisibility.ToString(), scB.verticalScrollbarVisibility.ToString(), diffs);
                CompareUnityEventsAndNavigation(origRoot, rebuiltRoot, scA, scB, $"{path}.ScrollRect", diffs);
            }

            // 12. RectMask2D
            var rmA = a.GetComponent<RectMask2D>();
            var rmB = b.GetComponent<RectMask2D>();
            if ((rmA == null) != (rmB == null)) diffs.Add($"{path}: RectMask2D presence mismatch");
            else if (rmA != null)
            {
                DiffBool($"{path}.RectMask2D.enabled", rmA.enabled, rmB.enabled, diffs);
                DiffVec4($"{path}.RectMask2D.padding", rmA.padding, rmB.padding, diffs);
                DiffVec2($"{path}.RectMask2D.softness", rmA.softness, rmB.softness, diffs);
            }

            // 13. Mask
            var mA = a.GetComponent<Mask>();
            var mB = b.GetComponent<Mask>();
            if ((mA == null) != (mB == null)) diffs.Add($"{path}: Mask presence mismatch");
            else if (mA != null)
            {
                DiffBool($"{path}.Mask.enabled", mA.enabled, mB.enabled, diffs);
                DiffBool($"{path}.Mask.showMaskGraphic", mA.showMaskGraphic, mB.showMaskGraphic, diffs);
            }

            // 14. CanvasGroup
            var cgA = a.GetComponent<CanvasGroup>();
            var cgB = b.GetComponent<CanvasGroup>();
            if ((cgA == null) != (cgB == null)) diffs.Add($"{path}: CanvasGroup presence mismatch");
            else if (cgA != null)
            {
                DiffBool($"{path}.CanvasGroup.enabled", cgA.enabled, cgB.enabled, diffs);
                DiffFloat($"{path}.CanvasGroup.alpha", cgA.alpha, cgB.alpha, diffs);
                DiffBool($"{path}.CanvasGroup.interactable", cgA.interactable, cgB.interactable, diffs);
                DiffBool($"{path}.CanvasGroup.blocksRaycasts", cgA.blocksRaycasts, cgB.blocksRaycasts, diffs);
                DiffBool($"{path}.CanvasGroup.ignoreParentGroups", cgA.ignoreParentGroups, cgB.ignoreParentGroups, diffs);
            }

            // 15. Nested Canvas
            var cvA = a.GetComponent<Canvas>();
            var cvB = b.GetComponent<Canvas>();
            if ((cvA == null) != (cvB == null)) diffs.Add($"{path}: Canvas presence mismatch");
            else if (cvA != null)
            {
                var soA = new SerializedObject(cvA);
                var soB = new SerializedObject(cvB);
                DiffBool($"{path}.Canvas.enabled", cvA.enabled, cvB.enabled, diffs);
                DiffBool($"{path}.Canvas.overrideSorting", soA.FindProperty("m_OverrideSorting").boolValue, soB.FindProperty("m_OverrideSorting").boolValue, diffs);
                DiffInt($"{path}.Canvas.sortingOrder", soA.FindProperty("m_SortingOrder").intValue, soB.FindProperty("m_SortingOrder").intValue, diffs);
                DiffInt($"{path}.Canvas.sortingLayerID", soA.FindProperty("m_SortingLayerID").intValue, soB.FindProperty("m_SortingLayerID").intValue, diffs);
                DiffBool($"{path}.Canvas.overridePixelPerfect", soA.FindProperty("m_OverridePixelPerfect").boolValue, soB.FindProperty("m_OverridePixelPerfect").boolValue, diffs);
                DiffBool($"{path}.Canvas.pixelPerfect", soA.FindProperty("m_PixelPerfect").boolValue, soB.FindProperty("m_PixelPerfect").boolValue, diffs);
            }

            // 16. GraphicRaycaster
            var grA = a.GetComponent<GraphicRaycaster>();
            var grB = b.GetComponent<GraphicRaycaster>();
            if ((grA == null) != (grB == null)) diffs.Add($"{path}: GraphicRaycaster presence mismatch");
            else if (grA != null)
            {
                DiffBool($"{path}.GraphicRaycaster.enabled", grA.enabled, grB.enabled, diffs);
                DiffBool($"{path}.GraphicRaycaster.ignoreReversedGraphics", grA.ignoreReversedGraphics, grB.ignoreReversedGraphics, diffs);
                DiffStr($"{path}.GraphicRaycaster.blockingObjects", grA.blockingObjects.ToString(), grB.blockingObjects.ToString(), diffs);
                DiffInt($"{path}.GraphicRaycaster.blockingMask", grA.blockingMask.value, grB.blockingMask.value, diffs);
            }

            // 17-22. Layouts
            CompareHVLayout(a.GetComponent<HorizontalLayoutGroup>(), b.GetComponent<HorizontalLayoutGroup>(), $"{path}.HLG", diffs);
            CompareHVLayout(a.GetComponent<VerticalLayoutGroup>(), b.GetComponent<VerticalLayoutGroup>(), $"{path}.VLG", diffs);

            var glgA = a.GetComponent<GridLayoutGroup>();
            var glgB = b.GetComponent<GridLayoutGroup>();
            if ((glgA == null) != (glgB == null)) diffs.Add($"{path}: GridLayoutGroup presence mismatch");
            else if (glgA != null)
            {
                DiffBool($"{path}.GLG.enabled", glgA.enabled, glgB.enabled, diffs);
                DiffPadding($"{path}.GLG.padding", glgA.padding, glgB.padding, diffs);
                DiffVec2($"{path}.GLG.cellSize", glgA.cellSize, glgB.cellSize, diffs);
                DiffVec2($"{path}.GLG.spacing", glgA.spacing, glgB.spacing, diffs);
                DiffStr($"{path}.GLG.startCorner", glgA.startCorner.ToString(), glgB.startCorner.ToString(), diffs);
                DiffStr($"{path}.GLG.startAxis", glgA.startAxis.ToString(), glgB.startAxis.ToString(), diffs);
                DiffStr($"{path}.GLG.childAlignment", glgA.childAlignment.ToString(), glgB.childAlignment.ToString(), diffs);
                DiffStr($"{path}.GLG.constraint", glgA.constraint.ToString(), glgB.constraint.ToString(), diffs);
                DiffInt($"{path}.GLG.constraintCount", glgA.constraintCount, glgB.constraintCount, diffs);
            }

            var leA = a.GetComponent<LayoutElement>();
            var leB = b.GetComponent<LayoutElement>();
            if ((leA == null) != (leB == null)) diffs.Add($"{path}: LayoutElement presence mismatch");
            else if (leA != null)
            {
                DiffBool($"{path}.LE.enabled", leA.enabled, leB.enabled, diffs);
                DiffBool($"{path}.LE.ignoreLayout", leA.ignoreLayout, leB.ignoreLayout, diffs);
                DiffFloat($"{path}.LE.minWidth", leA.minWidth, leB.minWidth, diffs);
                DiffFloat($"{path}.LE.minHeight", leA.minHeight, leB.minHeight, diffs);
                DiffFloat($"{path}.LE.preferredWidth", leA.preferredWidth, leB.preferredWidth, diffs);
                DiffFloat($"{path}.LE.preferredHeight", leA.preferredHeight, leB.preferredHeight, diffs);
                DiffFloat($"{path}.LE.flexibleWidth", leA.flexibleWidth, leB.flexibleWidth, diffs);
                DiffFloat($"{path}.LE.flexibleHeight", leA.flexibleHeight, leB.flexibleHeight, diffs);
                DiffInt($"{path}.LE.layoutPriority", leA.layoutPriority, leB.layoutPriority, diffs);
            }

            var csfA = a.GetComponent<ContentSizeFitter>();
            var csfB = b.GetComponent<ContentSizeFitter>();
            if ((csfA == null) != (csfB == null)) diffs.Add($"{path}: ContentSizeFitter presence mismatch");
            else if (csfA != null)
            {
                DiffBool($"{path}.CSF.enabled", csfA.enabled, csfB.enabled, diffs);
                DiffStr($"{path}.CSF.horizontalFit", csfA.horizontalFit.ToString(), csfB.horizontalFit.ToString(), diffs);
                DiffStr($"{path}.CSF.verticalFit", csfA.verticalFit.ToString(), csfB.verticalFit.ToString(), diffs);
            }

            var arfA = a.GetComponent<AspectRatioFitter>();
            var arfB = b.GetComponent<AspectRatioFitter>();
            if ((arfA == null) != (arfB == null)) diffs.Add($"{path}: AspectRatioFitter presence mismatch");
            else if (arfA != null)
            {
                DiffBool($"{path}.ARF.enabled", arfA.enabled, arfB.enabled, diffs);
                DiffStr($"{path}.ARF.aspectMode", arfA.aspectMode.ToString(), arfB.aspectMode.ToString(), diffs);
                DiffFloat($"{path}.ARF.aspectRatio", arfA.aspectRatio, arfB.aspectRatio, diffs);
            }
        }

        private static void CompareHVLayout(HorizontalOrVerticalLayoutGroup a, HorizontalOrVerticalLayoutGroup b, string prefix, List<string> diffs)
        {
            if ((a == null) != (b == null)) { diffs.Add($"{prefix}: presence mismatch"); return; }
            if (a == null) return;
            DiffBool($"{prefix}.enabled", a.enabled, b.enabled, diffs);
            DiffPadding($"{prefix}.padding", a.padding, b.padding, diffs);
            DiffFloat($"{prefix}.spacing", a.spacing, b.spacing, diffs);
            DiffStr($"{prefix}.childAlignment", a.childAlignment.ToString(), b.childAlignment.ToString(), diffs);
            DiffBool($"{prefix}.reverseArrangement", a.reverseArrangement, b.reverseArrangement, diffs);
            DiffBool($"{prefix}.childControlWidth", a.childControlWidth, b.childControlWidth, diffs);
            DiffBool($"{prefix}.childControlHeight", a.childControlHeight, b.childControlHeight, diffs);
            DiffBool($"{prefix}.childScaleWidth", a.childScaleWidth, b.childScaleWidth, diffs);
            DiffBool($"{prefix}.childScaleHeight", a.childScaleHeight, b.childScaleHeight, diffs);
            DiffBool($"{prefix}.childForceExpandWidth", a.childForceExpandWidth, b.childForceExpandWidth, diffs);
            DiffBool($"{prefix}.childForceExpandHeight", a.childForceExpandHeight, b.childForceExpandHeight, diffs);
        }

        // =========================================================================
        // DIRECTION B: Unity UI Studio -> Unity Prefab -> Unity UI Studio
        // =========================================================================

        [Test]
        public void DirB_SelfContained_NewComponentsAndCanvasScalerPreviewScene()
        {
            var project = new UIStudioProjectDto
            {
                schemaVersion = "1.0.0",
                id = "dirb_new_comps",
                name = "NewComponentsRoundTrip",
                canvasConfig = new CanvasScalerConfigDto
                {
                    renderMode = "ScreenSpaceCamera",
                    pixelPerfect = true,
                    sortingOrder = 15,
                    targetDisplay = 1,
                    planeDistance = 75f,
                    uiScaleMode = "ScaleWithScreenSize",
                    referenceResolution = new Vec2Dto { x = 1170f, y = 2532f },
                    screenMatchMode = "MatchWidthOrHeight",
                    matchWidthOrHeight = 0.5f,
                    referencePixelsPerUnit = 100f
                },
                featureOrder = new List<string> { "feat_1" },
                features = new Dictionary<string, FeatureGroupDto>
                {
                    ["feat_1"] = new FeatureGroupDto
                    {
                        id = "feat_1",
                        name = "Controls",
                        screenIds = new List<string> { "scr_controls" },
                        entryScreenId = "scr_controls"
                    }
                },
                screens = new Dictionary<string, ScreenDocumentDto>
                {
                    ["scr_controls"] = new ScreenDocumentDto
                    {
                        id = "scr_controls",
                        featureId = "feat_1",
                        name = "ControlsScreen",
                        kind = "screen",
                        rootNodeId = "root",
                        nodes = new Dictionary<string, UINodeDto>
                        {
                            ["root"] = new UINodeDto
                            {
                                id = "root",
                                name = "ControlsScreen",
                                childrenIds = new List<string> { "raw", "tg", "dd", "subcanvas", "maskNode" },
                                rectTransform = new RectTransformDto
                                {
                                    anchorMin = new Vec2Dto { x = 0, y = 0 },
                                    anchorMax = new Vec2Dto { x = 1, y = 1 },
                                    sizeDelta = new Vec2Dto { x = 0, y = 0 }
                                }
                            },
                            ["raw"] = new UINodeDto
                            {
                                id = "raw",
                                name = "HeroRaw",
                                parentId = "root",
                                rectTransform = new RectTransformDto { sizeDelta = new Vec2Dto { x = 420, y = 260 } },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new
                                    {
                                        type = "RawImage",
                                        enabled = true,
                                        textureId = (string)null,
                                        color = new { r = 0.3f, g = 0.7f, b = 1f, a = 0.85f },
                                        uvRect = new { x = 0.1f, y = 0.2f, width = 0.8f, height = 0.6f },
                                        raycastTarget = false,
                                        maskable = true
                                    })
                                }
                            },
                            ["tg"] = new UINodeDto
                            {
                                id = "tg",
                                name = "TabToggleGroup",
                                parentId = "root",
                                childrenIds = new List<string> { "tgl_1" },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "ToggleGroup", enabled = true, allowSwitchOff = true })
                                }
                            },
                            ["tgl_1"] = new UINodeDto
                            {
                                id = "tgl_1",
                                name = "TabOne",
                                parentId = "tg",
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "Image", enabled = true, spriteId = (string)null, color = new { r = 1f, g = 1f, b = 1f, a = 1f }, imageType = "Simple", preserveAspect = false, fillCenter = true, pixelsPerUnitMultiplier = 1f, fillMethod = "Horizontal", fillOrigin = 0, fillAmount = 1f, fillClockwise = true, raycastTarget = true, maskable = true }),
                                    JObject.FromObject(new { type = "Toggle", enabled = true, interactable = true, isOn = true, transition = "ColorTint", targetGraphicNodeId = "tgl_1", graphicNodeId = (string)null, toggleGroupNodeId = "tg" })
                                }
                            },
                            ["dd"] = new UINodeDto
                            {
                                id = "dd",
                                name = "QualityDropdown",
                                parentId = "root",
                                childrenIds = new List<string> { "dd_cap", "dd_tpl" },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "Image", enabled = true, spriteId = (string)null, color = new { r = 0.15f, g = 0.18f, b = 0.25f, a = 1f }, imageType = "Simple", preserveAspect = false, fillCenter = true, pixelsPerUnitMultiplier = 1f, fillMethod = "Horizontal", fillOrigin = 0, fillAmount = 1f, fillClockwise = true, raycastTarget = true, maskable = true }),
                                    JObject.FromObject(new
                                    {
                                        type = "TMP_Dropdown",
                                        enabled = true,
                                        interactable = true,
                                        templateNodeId = "dd_tpl",
                                        captionTextNodeId = "dd_cap",
                                        captionImageNodeId = (string)null,
                                        itemTextNodeId = "dd_item_txt",
                                        itemImageNodeId = (string)null,
                                        value = 2,
                                        options = new[]
                                        {
                                            new { text = "Low", spriteId = (string)null },
                                            new { text = "Medium", spriteId = (string)null },
                                            new { text = "Ultra", spriteId = (string)null }
                                        },
                                        alphaFadeSpeed = 0.2f,
                                        transition = "ColorTint",
                                        targetGraphicNodeId = "dd"
                                    })
                                }
                            },
                            ["dd_cap"] = new UINodeDto
                            {
                                id = "dd_cap",
                                name = "Label",
                                parentId = "dd",
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "TMP_Text", enabled = true, text = "Ultra", fontSize = 28f, color = new { r = 1f, g = 1f, b = 1f, a = 1f }, horizontalAlignment = "Left", verticalAlignment = "Middle", wordWrapping = false, overflowMode = "Ellipsis", characterSpacing = 0f, lineSpacing = 0f, autoSize = false, fontSizeMin = 18f, fontSizeMax = 72f, raycastTarget = false })
                                }
                            },
                            ["dd_tpl"] = new UINodeDto
                            {
                                id = "dd_tpl",
                                name = "Template",
                                active = false,
                                parentId = "dd",
                                childrenIds = new List<string> { "dd_item_txt" }
                            },
                            ["dd_item_txt"] = new UINodeDto
                            {
                                id = "dd_item_txt",
                                name = "ItemLabel",
                                parentId = "dd_tpl",
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "TMP_Text", enabled = true, text = "Item", fontSize = 26f, color = new { r = 1f, g = 1f, b = 1f, a = 1f }, horizontalAlignment = "Left", verticalAlignment = "Middle", wordWrapping = false, overflowMode = "Overflow", characterSpacing = 0f, lineSpacing = 0f, autoSize = false, fontSizeMin = 18f, fontSizeMax = 72f, raycastTarget = false })
                                }
                            },
                            ["subcanvas"] = new UINodeDto
                            {
                                id = "subcanvas",
                                name = "TooltipOverlay",
                                parentId = "root",
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new
                                    {
                                        type = "Canvas",
                                        enabled = true,
                                        overrideSorting = true,
                                        sortingOrder = 99,
                                        sortingLayerName = "Default",
                                        overridePixelPerfect = true,
                                        pixelPerfect = true
                                    }),
                                    JObject.FromObject(new
                                    {
                                        type = "GraphicRaycaster",
                                        enabled = true,
                                        ignoreReversedGraphics = false,
                                        blockingObjects = "ThreeD"
                                    })
                                }
                            },
                            ["maskNode"] = new UINodeDto
                            {
                                id = "maskNode",
                                name = "PortraitMask",
                                parentId = "root",
                                rectTransform = new RectTransformDto { sizeDelta = new Vec2Dto { x = 220, y = 220 } },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new
                                    {
                                        type = "CanvasRenderer",
                                        enabled = true,
                                        cullTransparentMesh = false
                                    }),
                                    JObject.FromObject(new
                                    {
                                        type = "Image",
                                        enabled = true,
                                        spriteId = (string)null,
                                        color = new { r = 1f, g = 1f, b = 1f, a = 1f },
                                        imageType = "Simple",
                                        preserveAspect = false,
                                        fillCenter = true,
                                        pixelsPerUnitMultiplier = 1f,
                                        fillMethod = "Radial360",
                                        fillAmount = 1f,
                                        fillClockwise = true,
                                        raycastTarget = true,
                                        maskable = true
                                    }),
                                    JObject.FromObject(new
                                    {
                                        type = "Mask",
                                        enabled = true,
                                        showMaskGraphic = false
                                    })
                                }
                            }
                        }
                    }
                }
            };

            var wire = JsonConvert.DeserializeObject<UIStudioProjectDto>(JsonConvert.SerializeObject(project));
            var importRes = UIStudioPrefabBuilder.ImportProject(wire, null, new UIStudioImportOptions
            {
                OutputAssetFolder = TestOutputRoot,
                GeneratePreviewScene = true
            });

            // 1. Verify Preview Scene reproduces exact Advanced Mode Canvas & CanvasScaler settings!
            Assert.IsFalse(string.IsNullOrEmpty(importRes.PreviewScenePath));
            var scene = EditorSceneManager.OpenPreviewScene(importRes.PreviewScenePath);
            try
            {
                var canvasGo = scene.GetRootGameObjects().FirstOrDefault(g => g.name == "UIStudioCanvas");
                Assert.IsNotNull(canvasGo);
                var cv = canvasGo.GetComponent<Canvas>();
                var cs = canvasGo.GetComponent<CanvasScaler>();
                Assert.AreEqual(RenderMode.ScreenSpaceCamera, cv.renderMode);
                Assert.IsNotNull(cv.worldCamera);
                Assert.AreEqual(true, cv.pixelPerfect);
                Assert.AreEqual(15, cv.sortingOrder);
                Assert.AreEqual(1, cv.worldCamera.targetDisplay);
                Assert.AreEqual(1, new SerializedObject(cv).FindProperty("m_TargetDisplay").intValue);
                Assert.AreEqual(75f, cv.planeDistance, FloatEps);
                Assert.AreEqual(new Vector2(1170f, 2532f), cs.referenceResolution);
                Assert.AreEqual(CanvasScaler.ScreenMatchMode.MatchWidthOrHeight, cs.screenMatchMode);
                Assert.AreEqual(0.5f, cs.matchWidthOrHeight, FloatEps);
            }
            finally
            {
                EditorSceneManager.ClosePreviewScene(scene);
            }

            // 2. Re-export generated prefab -> UI Studio JSON and assert exact round-trip of all 5 new components!
            var screenPrefabPath = AssetDatabase.GetAssetPath(importRes.Manifest.screens[0].prefab);
            var reexp = UIStudioPrefabExporter.ExportSinglePrefab(screenPrefabPath);
            Assert.AreEqual(1, reexp.prefabs.Count);
            var nodes = reexp.prefabs[0].nodes;

            var rawNode = nodes.Values.First(n => n.name == "HeroRaw");
            var rawComp = rawNode.components.First(c => c.Value<string>("type") == "RawImage");
            Assert.AreEqual(0.1f, rawComp["uvRect"].Value<float>("x"), FloatEps);
            Assert.AreEqual(0.6f, rawComp["uvRect"].Value<float>("height"), FloatEps);
            Assert.AreEqual(false, rawComp.Value<bool>("raycastTarget"));

            var tgNode = nodes.Values.First(n => n.name == "TabToggleGroup");
            var tgComp = tgNode.components.First(c => c.Value<string>("type") == "ToggleGroup");
            Assert.AreEqual(true, tgComp.Value<bool>("allowSwitchOff"));

            var tglNode = nodes.Values.First(n => n.name == "TabOne");
            var tglComp = tglNode.components.First(c => c.Value<string>("type") == "Toggle");
            Assert.AreEqual(tgNode.id, tglComp.Value<string>("toggleGroupNodeId"));

            var ddNode = nodes.Values.First(n => n.name == "QualityDropdown");
            var ddComp = ddNode.components.First(c => c.Value<string>("type") == "TMP_Dropdown");
            Assert.AreEqual(2, ddComp.Value<int>("value"));
            Assert.AreEqual(0.2f, ddComp.Value<float>("alphaFadeSpeed"), FloatEps);
            Assert.AreEqual(3, ((JArray)ddComp["options"]).Count);
            Assert.AreEqual("Ultra", ((JArray)ddComp["options"])[2].Value<string>("text"));

            var subCanvasNode = nodes.Values.First(n => n.name == "TooltipOverlay");
            var cvComp = subCanvasNode.components.First(c => c.Value<string>("type") == "Canvas");
            Assert.AreEqual(true, cvComp.Value<bool>("overrideSorting"));
            Assert.AreEqual(99, cvComp.Value<int>("sortingOrder"));
            Assert.AreEqual(true, cvComp.Value<bool>("overridePixelPerfect"));
            Assert.AreEqual(true, cvComp.Value<bool>("pixelPerfect"));

            var grComp = subCanvasNode.components.First(c => c.Value<string>("type") == "GraphicRaycaster");
            Assert.AreEqual(false, grComp.Value<bool>("ignoreReversedGraphics"));
            Assert.AreEqual("ThreeD", grComp.Value<string>("blockingObjects"));

            var maskNode = nodes.Values.First(n => n.name == "PortraitMask");
            var maskComp = maskNode.components.First(c => c.Value<string>("type") == "Mask");
            Assert.AreEqual(false, maskComp.Value<bool>("showMaskGraphic"));
            var crComp = maskNode.components.First(c => c.Value<string>("type") == "CanvasRenderer");
            Assert.AreEqual(false, crComp.Value<bool>("cullTransparentMesh"));
        }

        // =========================================================================
        // Runtime Layout Helper & Diff Primitives
        // =========================================================================

        private static void CompareRuntimeCanvasLayout(GameObject origPrefabContents, GameObject rebuiltPrefabContents, List<string> diffs)
        {
            var previewScene = EditorSceneManager.NewPreviewScene();
            try
            {
                var canvasA = CreateTestCanvas("CanvasA");
                var canvasB = CreateTestCanvas("CanvasB");
                EditorSceneManager.MoveGameObjectToScene(canvasA, previewScene);
                EditorSceneManager.MoveGameObjectToScene(canvasB, previewScene);
                var instA = UnityEngine.Object.Instantiate(origPrefabContents, canvasA.transform, false);
                var instB = UnityEngine.Object.Instantiate(rebuiltPrefabContents, canvasB.transform, false);
                Canvas.ForceUpdateCanvases();
                LayoutRebuilder.ForceRebuildLayoutImmediate(instA.GetComponent<RectTransform>());
                LayoutRebuilder.ForceRebuildLayoutImmediate(instB.GetComponent<RectTransform>());

                CompareResolvedRects(instA.transform, instB.transform, origPrefabContents.name, diffs);
            }
            finally
            {
                EditorSceneManager.ClosePreviewScene(previewScene);
            }
        }

        private static GameObject CreateTestCanvas(string name)
        {
            var go = new GameObject(name, typeof(RectTransform), typeof(Canvas), typeof(CanvasScaler));
            var rt = go.GetComponent<RectTransform>();
            rt.sizeDelta = new Vector2(1080f, 2160f);
            var canvas = go.GetComponent<Canvas>();
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            return go;
        }

        private static void CompareResolvedRects(Transform a, Transform b, string path, List<string> diffs)
        {
            var rtA = a as RectTransform;
            var rtB = b as RectTransform;
            if (rtA != null && rtB != null)
            {
                var rA = rtA.rect;
                var rB = rtB.rect;
                if (Mathf.Abs(rA.width - rB.width) > LayoutEps || Mathf.Abs(rA.height - rB.height) > LayoutEps)
                {
                    diffs.Add($"{path}.ResolvedRect.size mismatch orig=({rA.width:F2}x{rA.height:F2}) rebuilt=({rB.width:F2}x{rB.height:F2})");
                }
            }

            if (a.childCount != b.childCount) return;
            for (int i = 0; i < a.childCount; i++)
            {
                CompareResolvedRects(a.GetChild(i), b.GetChild(i), $"{path}/{a.GetChild(i).name}[{i}]", diffs);
            }
        }

        private static void DiffBool(string label, bool a, bool b, List<string> diffs)
        {
            if (a != b) diffs.Add($"{label}: orig={a} rebuilt={b}");
        }

        private static void DiffInt(string label, int a, int b, List<string> diffs)
        {
            if (a != b) diffs.Add($"{label}: orig={a} rebuilt={b}");
        }

        private static void DiffStr(string label, string a, string b, List<string> diffs)
        {
            if (a != b) diffs.Add($"{label}: orig='{a}' rebuilt='{b}'");
        }

        private static void DiffFloat(string label, float a, float b, List<string> diffs)
        {
            if (Mathf.Abs(a - b) > FloatEps) diffs.Add($"{label}: orig={a:F4} rebuilt={b:F4}");
        }

        private static void DiffAngle(string label, float a, float b, List<string> diffs)
        {
            var delta = Mathf.Abs(Mathf.DeltaAngle(a, b));
            if (delta > FloatEps) diffs.Add($"{label}: orig={a:F3} rebuilt={b:F3} (delta={delta:F3})");
        }

        private static void DiffVec2(string label, Vector2 a, Vector2 b, List<string> diffs)
        {
            if (Mathf.Abs(a.x - b.x) > FloatEps || Mathf.Abs(a.y - b.y) > FloatEps)
                diffs.Add($"{label}: orig=({a.x:F3},{a.y:F3}) rebuilt=({b.x:F3},{b.y:F3})");
        }

        private static void DiffVec3(string label, Vector3 a, Vector3 b, List<string> diffs)
        {
            if (Mathf.Abs(a.x - b.x) > FloatEps || Mathf.Abs(a.y - b.y) > FloatEps || Mathf.Abs(a.z - b.z) > FloatEps)
                diffs.Add($"{label}: orig=({a.x:F3},{a.y:F3},{a.z:F3}) rebuilt=({b.x:F3},{b.y:F3},{b.z:F3})");
        }

        private static void DiffVec4(string label, Vector4 a, Vector4 b, List<string> diffs)
        {
            if (Mathf.Abs(a.x - b.x) > FloatEps || Mathf.Abs(a.y - b.y) > FloatEps ||
                Mathf.Abs(a.z - b.z) > FloatEps || Mathf.Abs(a.w - b.w) > FloatEps)
                diffs.Add($"{label}: orig=({a.x:F2},{a.y:F2},{a.z:F2},{a.w:F2}) rebuilt=({b.x:F2},{b.y:F2},{b.z:F2},{b.w:F2})");
        }

        private static void DiffRect(string label, Rect a, Rect b, List<string> diffs)
        {
            if (Mathf.Abs(a.x - b.x) > FloatEps || Mathf.Abs(a.y - b.y) > FloatEps ||
                Mathf.Abs(a.width - b.width) > FloatEps || Mathf.Abs(a.height - b.height) > FloatEps)
                diffs.Add($"{label}: orig=({a.x:F3},{a.y:F3},{a.width:F3},{a.height:F3}) rebuilt=({b.x:F3},{b.y:F3},{b.width:F3},{b.height:F3})");
        }

        private static void DiffColor(string label, Color a, Color b, List<string> diffs)
        {
            if (Mathf.Abs(a.r - b.r) > ColorEps || Mathf.Abs(a.g - b.g) > ColorEps ||
                Mathf.Abs(a.b - b.b) > ColorEps || Mathf.Abs(a.a - b.a) > ColorEps)
                diffs.Add($"{label}: orig=({a.r:F3},{a.g:F3},{a.b:F3},{a.a:F3}) rebuilt=({b.r:F3},{b.g:F3},{b.b:F3},{b.a:F3})");
        }

        private static void DiffPadding(string label, RectOffset a, RectOffset b, List<string> diffs)
        {
            if (a.left != b.left || a.right != b.right || a.top != b.top || a.bottom != b.bottom)
                diffs.Add($"{label}: orig=({a.left},{a.right},{a.top},{a.bottom}) rebuilt=({b.left},{b.right},{b.top},{b.bottom})");
        }
    }
}
