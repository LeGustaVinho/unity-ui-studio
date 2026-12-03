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
    }
}
