using System.Collections.Generic;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using TMPro;
using UnityEditor;
using UnityEngine;
using UnityEngine.UI;
using UnityUIStudio.Editor.Import;
using UnityUIStudio.Editor.Schema;
using UnityUIStudio.Runtime;

namespace UnityUIStudio.Editor.Tests
{
    public class UIStudioImporterTests
    {
        private const string TestOutputRoot = "Assets/Temp_UIStudio_Tests";

        [TearDown]
        public void TearDown()
        {
            if (AssetDatabase.IsValidFolder(TestOutputRoot))
            {
                AssetDatabase.DeleteAsset(TestOutputRoot);
            }
        }

        [Test]
        public void ImportProject_DeterministicallyCreatesScreenPopupPrefabAndTransition()
        {
            var project = new UIStudioProjectDto
            {
                schemaVersion = "1.0.0",
                id = "test_proj",
                name = "DeterministicTest",
                featureOrder = new List<string> { "feat_1" },
                features = new Dictionary<string, FeatureGroupDto>
                {
                    ["feat_1"] = new FeatureGroupDto
                    {
                        id = "feat_1",
                        name = "Shop",
                        screenIds = new List<string> { "scr_main", "pop_confirm" },
                        entryScreenId = "scr_main"
                    }
                },
                prefabs = new Dictionary<string, PrefabAssetDto>
                {
                    ["pref_btn"] = new PrefabAssetDto
                    {
                        id = "pref_btn",
                        name = "TestActionButton",
                        rootNodeId = "p_root",
                        nodes = new Dictionary<string, UINodeDto>
                        {
                            ["p_root"] = new UINodeDto
                            {
                                id = "p_root",
                                name = "TestActionButton",
                                childrenIds = new List<string> { "p_lbl" },
                                rectTransform = new RectTransformDto { sizeDelta = new Vec2Dto { x = 400, y = 110 } },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "Image", enabled = true, imageType = "Simple", color = new { r = 0.2f, g = 0.5f, b = 1f, a = 1f } }),
                                    JObject.FromObject(new { type = "Button", enabled = true, interactable = true, transition = "ColorTint", targetGraphicNodeId = "p_root" })
                                }
                            },
                            ["p_lbl"] = new UINodeDto
                            {
                                id = "p_lbl",
                                name = "Label",
                                parentId = "p_root",
                                rectTransform = new RectTransformDto
                                {
                                    anchorMin = new Vec2Dto { x = 0, y = 0 },
                                    anchorMax = new Vec2Dto { x = 1, y = 1 },
                                    sizeDelta = new Vec2Dto { x = 0, y = 0 }
                                },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "TMP_Text", enabled = true, text = "Default", fontSize = 38f })
                                }
                            }
                        }
                    }
                },
                screens = new Dictionary<string, ScreenDocumentDto>
                {
                    ["scr_main"] = new ScreenDocumentDto
                    {
                        id = "scr_main",
                        featureId = "feat_1",
                        name = "MainScreen",
                        kind = "screen",
                        rootNodeId = "s_root",
                        nodes = new Dictionary<string, UINodeDto>
                        {
                            ["s_root"] = new UINodeDto
                            {
                                id = "s_root",
                                name = "MainScreen",
                                childrenIds = new List<string> { "btn_open_popup" }
                            },
                            ["btn_open_popup"] = new UINodeDto
                            {
                                id = "btn_open_popup",
                                name = "OpenPopupButton",
                                parentId = "s_root",
                                rectTransform = new RectTransformDto
                                {
                                    anchoredPosition = new Vec2Dto { x = 0, y = -200 },
                                    sizeDelta = new Vec2Dto { x = 420, y = 120 }
                                },
                                prefabInstance = new PrefabInstanceLinkDto
                                {
                                    prefabId = "pref_btn",
                                    overrides = new List<PropertyOverrideDto>
                                    {
                                        new PropertyOverrideDto
                                        {
                                            targetSourceNodeId = "p_lbl",
                                            propertyPath = "component:TMP_Text.text",
                                            value = JToken.FromObject("Buy Now")
                                        }
                                    }
                                }
                            }
                        }
                    },
                    ["pop_confirm"] = new ScreenDocumentDto
                    {
                        id = "pop_confirm",
                        featureId = "feat_1",
                        name = "ConfirmPopup",
                        kind = "popup",
                        rootNodeId = "pop_root",
                        nodes = new Dictionary<string, UINodeDto>
                        {
                            ["pop_root"] = new UINodeDto
                            {
                                id = "pop_root",
                                name = "ConfirmPopup",
                                rectTransform = new RectTransformDto { sizeDelta = new Vec2Dto { x = 800, y = 600 } }
                            }
                        }
                    }
                },
                transitions = new Dictionary<string, ScreenTransitionDto>
                {
                    ["tr_1"] = new ScreenTransitionDto
                    {
                        id = "tr_1",
                        featureId = "feat_1",
                        sourceScreenId = "scr_main",
                        sourceButtonNodeId = "btn_open_popup",
                        action = "openPopup",
                        targetScreenId = "pop_confirm"
                    }
                }
            };

            var res = UIStudioPrefabBuilder.ImportProject(project, null, new UIStudioImportOptions
            {
                OutputAssetFolder = TestOutputRoot,
                GeneratePreviewScene = false
            });

            Assert.AreEqual(1, res.PrefabsGenerated);
            Assert.AreEqual(1, res.ScreensGenerated);
            Assert.AreEqual(1, res.PopupsGenerated);
            Assert.AreEqual(1, res.TransitionsWired);
            Assert.IsNotNull(res.Manifest);

            var mainScreen = res.Manifest.FindScreen("scr_main").prefab;
            var mainRt = mainScreen.GetComponent<RectTransform>();
            Assert.AreEqual(Vector2.zero, mainRt.anchorMin);
            Assert.AreEqual(Vector2.one, mainRt.anchorMax);

            var btnTr = mainScreen.transform.Find("OpenPopupButton");
            Assert.IsNotNull(btnTr);
            Assert.AreEqual(new Vector2(420, 120), btnTr.GetComponent<RectTransform>().sizeDelta);
            Assert.AreEqual("Buy Now", btnTr.Find("Label").GetComponent<TMP_Text>().text);
            Assert.IsNotNull(btnTr.GetComponent<UIStudioTransitionTrigger>());

            var popup = res.Manifest.FindScreen("pop_confirm").prefab;
            Assert.AreEqual(new Vector2(800, 600), popup.GetComponent<RectTransform>().sizeDelta);
        }

        [Test]
        public void ImportProject_DeterministicallyCreatesAdvancedUnityLayoutComponents()
        {
            var project = new UIStudioProjectDto
            {
                schemaVersion = "1.0.0",
                id = "test_layouts",
                name = "LayoutRoundTripTest",
                featureOrder = new List<string> { "feat_l" },
                features = new Dictionary<string, FeatureGroupDto>
                {
                    ["feat_l"] = new FeatureGroupDto
                    {
                        id = "feat_l",
                        name = "Layouts",
                        screenIds = new List<string> { "scr_l" },
                        entryScreenId = "scr_l"
                    }
                },
                screens = new Dictionary<string, ScreenDocumentDto>
                {
                    ["scr_l"] = new ScreenDocumentDto
                    {
                        id = "scr_l",
                        featureId = "feat_l",
                        name = "LayoutScreen",
                        kind = "screen",
                        rootNodeId = "root",
                        nodes = new Dictionary<string, UINodeDto>
                        {
                            ["root"] = new UINodeDto
                            {
                                id = "root",
                                name = "LayoutScreen",
                                childrenIds = new List<string> { "col", "grid" }
                            },
                            ["col"] = new UINodeDto
                            {
                                id = "col",
                                name = "VStack",
                                parentId = "root",
                                childrenIds = new List<string> { "item_1" },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new
                                    {
                                        type = "VerticalLayoutGroup",
                                        enabled = true,
                                        padding = new { left = 12, right = 12, top = 20, bottom = 20 },
                                        spacing = 14f,
                                        childAlignment = "UpperCenter",
                                        reverseArrangement = false,
                                        childControlWidth = true,
                                        childControlHeight = true,
                                        childScaleWidth = false,
                                        childScaleHeight = false,
                                        childForceExpandWidth = true,
                                        childForceExpandHeight = false
                                    }),
                                    JObject.FromObject(new
                                    {
                                        type = "ContentSizeFitter",
                                        enabled = true,
                                        horizontalFit = "Unconstrained",
                                        verticalFit = "PreferredSize"
                                    })
                                }
                            },
                            ["item_1"] = new UINodeDto
                            {
                                id = "item_1",
                                name = "Item",
                                parentId = "col",
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new
                                    {
                                        type = "LayoutElement",
                                        enabled = true,
                                        ignoreLayout = false,
                                        minWidth = -1f,
                                        minHeight = -1f,
                                        preferredWidth = -1f,
                                        preferredHeight = 96f,
                                        flexibleWidth = -1f,
                                        flexibleHeight = -1f,
                                        layoutPriority = 1
                                    })
                                }
                            },
                            ["grid"] = new UINodeDto
                            {
                                id = "grid",
                                name = "GridBox",
                                parentId = "root",
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new
                                    {
                                        type = "GridLayoutGroup",
                                        enabled = true,
                                        padding = new { left = 8, right = 8, top = 8, bottom = 8 },
                                        cellSize = new { x = 120f, y = 120f },
                                        spacing = new { x = 16f, y = 16f },
                                        startCorner = "UpperLeft",
                                        startAxis = "Horizontal",
                                        childAlignment = "UpperLeft",
                                        constraint = "FixedColumnCount",
                                        constraintCount = 3
                                    })
                                }
                            }
                        }
                    }
                }
            };

            var res = UIStudioPrefabBuilder.ImportProject(project, null, new UIStudioImportOptions
            {
                OutputAssetFolder = TestOutputRoot,
                GeneratePreviewScene = false
            });

            var scr = res.Manifest.FindScreen("scr_l").prefab;
            var vlg = scr.transform.Find("VStack").GetComponent<VerticalLayoutGroup>();
            Assert.IsNotNull(vlg);
            Assert.AreEqual(14f, vlg.spacing);
            Assert.AreEqual(20, vlg.padding.top);

            var csf = scr.transform.Find("VStack").GetComponent<ContentSizeFitter>();
            Assert.IsNotNull(csf);
            Assert.AreEqual(ContentSizeFitter.FitMode.PreferredSize, csf.verticalFit);

            var le = scr.transform.Find("VStack/Item").GetComponent<LayoutElement>();
            Assert.IsNotNull(le);
            Assert.AreEqual(96f, le.preferredHeight);

            var glg = scr.transform.Find("GridBox").GetComponent<GridLayoutGroup>();
            Assert.IsNotNull(glg);
            Assert.AreEqual(GridLayoutGroup.Constraint.FixedColumnCount, glg.constraint);
            Assert.AreEqual(3, glg.constraintCount);
        }

        [Test]
        public void ImportProject_DirectLinkedPrefab_ModifiesOriginalInPlaceAndRetainsGuid()
        {
            UIStudioAssetResolver.EnsureUnityFolder($"{TestOutputRoot}/Originals");
            var originalPrefabPath = $"{TestOutputRoot}/Originals/ShopDirectScreen.prefab";

            // Build an existing Unity prefab with a preserved Shadow component, title, and removable child
            var origRoot = new GameObject("ShopDirectScreen", typeof(RectTransform));
            var origRt = origRoot.GetComponent<RectTransform>();
            origRt.anchorMin = new Vector2(0.5f, 0.5f);
            origRt.anchorMax = new Vector2(0.5f, 0.5f);
            origRt.sizeDelta = new Vector2(720f, 1280f);
            var origImg = origRoot.AddComponent<Image>();
            origImg.color = Color.white;
            var origShadow = origRoot.AddComponent<Shadow>();
            origShadow.effectDistance = new Vector2(5f, -5f);

            var titleGo = new GameObject("Title", typeof(RectTransform));
            titleGo.transform.SetParent(origRoot.transform, false);
            var titleTmp = titleGo.AddComponent<TextMeshProUGUI>();
            titleTmp.text = "Old Title";
            titleTmp.fontSize = 32f;

            var obsoleteGo = new GameObject("ObsoleteBanner", typeof(RectTransform));
            obsoleteGo.transform.SetParent(origRoot.transform, false);
            obsoleteGo.AddComponent<Image>();

            PrefabUtility.SaveAsPrefabAsset(origRoot, originalPrefabPath);
            UnityEngine.Object.DestroyImmediate(origRoot);

            var originalGuid = AssetDatabase.AssetPathToGUID(originalPrefabPath);
            Assert.IsFalse(string.IsNullOrEmpty(originalGuid));

            var project = new UIStudioProjectDto
            {
                schemaVersion = "1.0.0",
                id = "test_direct",
                name = "DirectPrefabTest",
                featureOrder = new List<string> { "feat_shop" },
                features = new Dictionary<string, FeatureGroupDto>
                {
                    ["feat_shop"] = new FeatureGroupDto
                    {
                        id = "feat_shop",
                        name = "Shop",
                        screenIds = new List<string> { "scr_direct" },
                        entryScreenId = "scr_direct"
                    }
                },
                screens = new Dictionary<string, ScreenDocumentDto>
                {
                    ["scr_direct"] = new ScreenDocumentDto
                    {
                        id = "scr_direct",
                        featureId = "feat_shop",
                        name = "ShopDirectScreen",
                        kind = "screen",
                        unityPrefabLink = new ScreenUnityPrefabLinkDto
                        {
                            mode = "direct",
                            unityPrefabGuid = originalGuid,
                            unityAssetPath = originalPrefabPath,
                            sourcePrefabName = "ShopDirectScreen",
                            originalNodeMap = new Dictionary<string, UnityPrefabNodeBindingDto>
                            {
                                ["up_root"] = new UnityPrefabNodeBindingDto
                                {
                                    hierarchyPath = "",
                                    siblingIndices = new List<int>(),
                                    originalName = "ShopDirectScreen"
                                },
                                ["up_title"] = new UnityPrefabNodeBindingDto
                                {
                                    hierarchyPath = "Title",
                                    siblingIndices = new List<int> { 0 },
                                    originalName = "Title"
                                },
                                ["up_obsolete"] = new UnityPrefabNodeBindingDto
                                {
                                    hierarchyPath = "ObsoleteBanner",
                                    siblingIndices = new List<int> { 1 },
                                    originalName = "ObsoleteBanner"
                                }
                            }
                        },
                        rootNodeId = "up_root",
                        nodes = new Dictionary<string, UINodeDto>
                        {
                            ["up_root"] = new UINodeDto
                            {
                                id = "up_root",
                                name = "ShopDirectScreen",
                                active = true,
                                childrenIds = new List<string> { "up_title", "node_badge" },
                                rectTransform = new RectTransformDto
                                {
                                    anchorMin = new Vec2Dto { x = 0.5f, y = 0.5f },
                                    anchorMax = new Vec2Dto { x = 0.5f, y = 0.5f },
                                    sizeDelta = new Vec2Dto { x = 800f, y = 1280f }
                                },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "Image", enabled = true, imageType = "Simple", color = new { r = 0.1f, g = 0.2f, b = 0.3f, a = 1f } })
                                }
                            },
                            ["up_title"] = new UINodeDto
                            {
                                id = "up_title",
                                name = "HeaderTitle",
                                active = true,
                                parentId = "up_root",
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "TMP_Text", enabled = true, text = "Updated Title", fontSize = 48f })
                                }
                            },
                            ["node_badge"] = new UINodeDto
                            {
                                id = "node_badge",
                                name = "NewBadge",
                                active = true,
                                parentId = "up_root",
                                rectTransform = new RectTransformDto { sizeDelta = new Vec2Dto { x = 120f, y = 40f } },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "Image", enabled = true, imageType = "Simple", color = new { r = 1f, g = 0.8f, b = 0f, a = 1f } })
                                }
                            }
                        }
                    }
                }
            };

            // Verify pre-flight impact inspection
            var impact = UIStudioPrefabBuilder.InspectProjectImpact(project, TestOutputRoot);
            Assert.AreEqual(1, impact.DirectOverwriteCount);
            Assert.AreEqual(0, impact.VariantCount);
            Assert.IsTrue(impact.LinkedScreens[0].AssetExistsInProject);
            Assert.AreEqual(originalPrefabPath, impact.LinkedScreens[0].ResolvedAssetPath);

            var res = UIStudioPrefabBuilder.ImportProject(project, null, new UIStudioImportOptions
            {
                OutputAssetFolder = TestOutputRoot,
                GeneratePreviewScene = false
            });

            Assert.AreEqual(1, res.DirectPrefabsUpdated);
            Assert.AreEqual(0, res.VariantsGenerated);
            Assert.AreEqual(originalGuid, AssetDatabase.AssetPathToGUID(originalPrefabPath));

            var updated = AssetDatabase.LoadAssetAtPath<GameObject>(originalPrefabPath);
            Assert.IsNotNull(updated);
            // Root sizeDelta updated (not forced to 0..1 stretch)
            Assert.AreEqual(new Vector2(800f, 1280f), updated.GetComponent<RectTransform>().sizeDelta);
            // Custom/extra Shadow component preserved untouched
            var preservedShadow = updated.GetComponent<Shadow>();
            Assert.IsNotNull(preservedShadow);
            Assert.AreEqual(new Vector2(5f, -5f), preservedShadow.effectDistance);
            // Title renamed and text updated
            var renamedTitle = updated.transform.Find("HeaderTitle");
            Assert.IsNotNull(renamedTitle);
            Assert.AreEqual("Updated Title", renamedTitle.GetComponent<TMP_Text>().text);
            Assert.AreEqual(48f, renamedTitle.GetComponent<TMP_Text>().fontSize);
            // Obsolete child deleted
            Assert.IsNull(updated.transform.Find("ObsoleteBanner"));
            // New child added
            var badge = updated.transform.Find("NewBadge");
            Assert.IsNotNull(badge);
            Assert.AreEqual(new Vector2(120f, 40f), badge.GetComponent<RectTransform>().sizeDelta);
        }

        [Test]
        public void ImportProject_VariantLinkedPrefab_CreatesTruePrefabVariantWithoutModifyingBase()
        {
            UIStudioAssetResolver.EnsureUnityFolder($"{TestOutputRoot}/Base");
            var basePrefabPath = $"{TestOutputRoot}/Base/BasePromoPopup.prefab";

            var baseRoot = new GameObject("BasePromoPopup", typeof(RectTransform));
            baseRoot.GetComponent<RectTransform>().sizeDelta = new Vector2(600f, 400f);
            baseRoot.AddComponent<Image>().color = Color.white;

            var labelGo = new GameObject("Label", typeof(RectTransform));
            labelGo.transform.SetParent(baseRoot.transform, false);
            labelGo.AddComponent<TextMeshProUGUI>().text = "Base Copy";

            var optionalGo = new GameObject("OptionalTag", typeof(RectTransform));
            optionalGo.transform.SetParent(baseRoot.transform, false);
            optionalGo.AddComponent<Image>();

            PrefabUtility.SaveAsPrefabAsset(baseRoot, basePrefabPath);
            UnityEngine.Object.DestroyImmediate(baseRoot);

            var baseGuid = AssetDatabase.AssetPathToGUID(basePrefabPath);
            var baseAsset = AssetDatabase.LoadAssetAtPath<GameObject>(basePrefabPath);

            var project = new UIStudioProjectDto
            {
                schemaVersion = "1.0.0",
                id = "test_variant",
                name = "VariantPrefabTest",
                featureOrder = new List<string> { "feat_events" },
                features = new Dictionary<string, FeatureGroupDto>
                {
                    ["feat_events"] = new FeatureGroupDto
                    {
                        id = "feat_events",
                        name = "Events",
                        screenIds = new List<string> { "pop_holiday" },
                        entryScreenId = "pop_holiday"
                    }
                },
                screens = new Dictionary<string, ScreenDocumentDto>
                {
                    ["pop_holiday"] = new ScreenDocumentDto
                    {
                        id = "pop_holiday",
                        featureId = "feat_events",
                        name = "HolidayPromoPopup",
                        kind = "popup",
                        unityPrefabLink = new ScreenUnityPrefabLinkDto
                        {
                            mode = "variant",
                            unityPrefabGuid = baseGuid,
                            unityAssetPath = basePrefabPath,
                            sourcePrefabName = "BasePromoPopup",
                            originalNodeMap = new Dictionary<string, UnityPrefabNodeBindingDto>
                            {
                                ["up_root"] = new UnityPrefabNodeBindingDto
                                {
                                    hierarchyPath = "",
                                    siblingIndices = new List<int>(),
                                    originalName = "BasePromoPopup"
                                },
                                ["up_label"] = new UnityPrefabNodeBindingDto
                                {
                                    hierarchyPath = "Label",
                                    siblingIndices = new List<int> { 0 },
                                    originalName = "Label"
                                },
                                ["up_opt"] = new UnityPrefabNodeBindingDto
                                {
                                    hierarchyPath = "OptionalTag",
                                    siblingIndices = new List<int> { 1 },
                                    originalName = "OptionalTag"
                                }
                            }
                        },
                        rootNodeId = "up_root",
                        nodes = new Dictionary<string, UINodeDto>
                        {
                            ["up_root"] = new UINodeDto
                            {
                                id = "up_root",
                                name = "BasePromoPopup",
                                active = true,
                                childrenIds = new List<string> { "up_label", "node_extra" },
                                rectTransform = new RectTransformDto { sizeDelta = new Vec2Dto { x = 640f, y = 420f } },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "Image", enabled = true, imageType = "Simple", color = new { r = 0.9f, g = 0.2f, b = 0.2f, a = 1f } })
                                }
                            },
                            ["up_label"] = new UINodeDto
                            {
                                id = "up_label",
                                name = "Label",
                                active = true,
                                parentId = "up_root",
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "TMP_Text", enabled = true, text = "Holiday Sale!", fontSize = 42f })
                                }
                            },
                            ["node_extra"] = new UINodeDto
                            {
                                id = "node_extra",
                                name = "SnowflakeIcon",
                                active = true,
                                parentId = "up_root",
                                rectTransform = new RectTransformDto { sizeDelta = new Vec2Dto { x = 64f, y = 64f } },
                                components = new List<JObject>
                                {
                                    JObject.FromObject(new { type = "Image", enabled = true, imageType = "Simple", color = new { r = 1f, g = 1f, b = 1f, a = 1f } })
                                }
                            }
                        }
                    }
                }
            };

            var res = UIStudioPrefabBuilder.ImportProject(project, null, new UIStudioImportOptions
            {
                OutputAssetFolder = TestOutputRoot,
                GeneratePreviewScene = false
            });

            Assert.AreEqual(0, res.DirectPrefabsUpdated);
            Assert.AreEqual(1, res.VariantsGenerated);

            // Base prefab MUST remain 100% untouched
            var reloadedBase = AssetDatabase.LoadAssetAtPath<GameObject>(basePrefabPath);
            Assert.AreEqual("Base Copy", reloadedBase.transform.Find("Label").GetComponent<TMP_Text>().text);
            Assert.IsTrue(reloadedBase.transform.Find("OptionalTag").gameObject.activeSelf);
            Assert.IsNull(reloadedBase.transform.Find("SnowflakeIcon"));

            // Generated asset MUST be a true Unity Prefab Variant inheriting from baseAsset
            var variant = res.Manifest.FindScreen("pop_holiday").prefab;
            Assert.IsNotNull(variant);
            Assert.AreEqual(PrefabAssetType.Variant, PrefabUtility.GetPrefabAssetType(variant));
            Assert.AreEqual(baseAsset, PrefabUtility.GetCorrespondingObjectFromSource(variant));
            Assert.AreEqual("Holiday Sale!", variant.transform.Find("Label").GetComponent<TMP_Text>().text);
            Assert.IsFalse(variant.transform.Find("OptionalTag").gameObject.activeSelf);
            Assert.IsNotNull(variant.transform.Find("SnowflakeIcon"));
            Assert.IsTrue(res.Warnings.Exists(w => w.Contains("OptionalTag") && w.Contains("deactivated")));
        }
    }
}
