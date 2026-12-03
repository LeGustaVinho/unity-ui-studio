using System;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.EventSystems;
using UnityEngine.UI;
using UnityUIStudio.Editor.Schema;
using UnityUIStudio.Runtime;

namespace UnityUIStudio.Editor.Import
{
    /// <summary>
    /// Builds a 1-click playable verification scene reproducing the exact Canvas & CanvasScaler
    /// configuration and wiring UIStudioFlowPreviewRunner to test every screen & popup in Play Mode.
    /// </summary>
    public static class UIStudioScenePreviewBuilder
    {
        public static string CreatePreviewScene(
            UIStudioProjectDto project,
            UIStudioFlowManifest manifest,
            string sceneAssetPath)
        {
            var activeScene = EditorSceneManager.GetActiveScene();
            bool hasUntitledActiveScene = string.IsNullOrEmpty(activeScene.path);
            bool isDefaultEmptyUntitled = hasUntitledActiveScene &&
                                          EditorSceneManager.sceneCount == 1 &&
                                          IsDefaultOrEmptyScene(activeScene);

            bool usedSingleMode = isDefaultEmptyUntitled;
            var scene = usedSingleMode
                ? EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single)
                : EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Additive);
            try
            {
                // Main Camera
                var camGo = new GameObject("Main Camera", typeof(Camera));
                var cam = camGo.GetComponent<Camera>();
                cam.clearFlags = CameraClearFlags.SolidColor;
                cam.backgroundColor = new Color(0.07f, 0.08f, 0.11f, 1f);
                EditorSceneManager.MoveGameObjectToScene(camGo, scene);

                // EventSystem
                var esGo = new GameObject("EventSystem", typeof(EventSystem), typeof(StandaloneInputModule));
                EditorSceneManager.MoveGameObjectToScene(esGo, scene);

                // Canvas + exact Canvas & CanvasScaler parity
                var canvasGo = new GameObject("UIStudioCanvas", typeof(RectTransform), typeof(Canvas), typeof(CanvasScaler), typeof(GraphicRaycaster));
                EditorSceneManager.MoveGameObjectToScene(canvasGo, scene);
                var canvas = canvasGo.GetComponent<Canvas>();
                ApplyRootCanvas(canvas, cam, project.canvasConfig);

                var scaler = canvasGo.GetComponent<CanvasScaler>();
                ApplyCanvasScaler(scaler, project.canvasConfig);

                // Screen Layer (100% Canvas, exclusive)
                var screenLayer = CreateFullStretchLayer("ScreenLayer", canvasGo.transform);
                // Popup Layer (Overlay above active screen)
                var popupLayer = CreateFullStretchLayer("PopupLayer", canvasGo.transform);

                var runner = canvasGo.AddComponent<UIStudioFlowPreviewRunner>();
                runner.manifest = manifest;
                runner.screenLayer = screenLayer;
                runner.popupLayer = popupLayer;

                EditorSceneManager.SaveScene(scene, sceneAssetPath);
                return sceneAssetPath;
            }
            finally
            {
                if (usedSingleMode)
                {
                    EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
                }
                else
                {
                    EditorSceneManager.CloseScene(scene, true);
                }
            }
        }

        private static bool IsDefaultOrEmptyScene(UnityEngine.SceneManagement.Scene scene)
        {
            if (!scene.IsValid()) return true;
            var roots = scene.GetRootGameObjects();
            if (roots.Length == 0) return true;
            if (roots.Length > 2) return false;
            foreach (var go in roots)
            {
                if (go.name != "Main Camera" && go.name != "Directional Light") return false;
            }
            return true;
        }

        private static RectTransform CreateFullStretchLayer(string name, Transform parent)
        {
            var go = new GameObject(name, typeof(RectTransform));
            var rt = go.GetComponent<RectTransform>();
            rt.SetParent(parent, false);
            rt.anchorMin = Vector2.zero;
            rt.anchorMax = Vector2.one;
            rt.offsetMin = Vector2.zero;
            rt.offsetMax = Vector2.zero;
            return rt;
        }

        private static void ApplyRootCanvas(Canvas canvas, Camera cam, CanvasScalerConfigDto cfg)
        {
            if (canvas == null) return;
            canvas.renderMode = RenderMode.ScreenSpaceOverlay;
            if (cfg == null) return;

            if (!string.IsNullOrEmpty(cfg.renderMode) &&
                Enum.TryParse<RenderMode>(cfg.renderMode, out var rm))
            {
                // Assign worldCamera BEFORE checking/setting ScreenSpaceCamera because Unity's
                // Canvas.renderMode getter falls back to ScreenSpaceOverlay while worldCamera is null!
                if (rm == RenderMode.ScreenSpaceCamera && cam != null)
                {
                    canvas.worldCamera = cam;
                    if (cfg.planeDistance.HasValue && cfg.planeDistance.Value > 0f)
                    {
                        canvas.planeDistance = cfg.planeDistance.Value;
                    }
                }
                canvas.renderMode = rm;
            }
            if (cfg.pixelPerfect.HasValue) canvas.pixelPerfect = cfg.pixelPerfect.Value;
            if (cfg.sortingOrder.HasValue) canvas.sortingOrder = cfg.sortingOrder.Value;
            if (cfg.targetDisplay.HasValue)
            {
                int display = Mathf.Clamp(cfg.targetDisplay.Value, 0, 7);
                canvas.targetDisplay = display;
                if (cam != null && canvas.renderMode == RenderMode.ScreenSpaceCamera)
                {
                    cam.targetDisplay = display;
                }
                var so = new UnityEditor.SerializedObject(canvas);
                var pDisplay = so.FindProperty("m_TargetDisplay");
                if (pDisplay != null)
                {
                    pDisplay.intValue = display;
                    so.ApplyModifiedPropertiesWithoutUndo();
                }
            }
        }

        private static void ApplyCanvasScaler(CanvasScaler scaler, CanvasScalerConfigDto cfg)
        {
            if (scaler == null || cfg == null) return;
            if (Enum.TryParse<CanvasScaler.ScaleMode>(cfg.uiScaleMode, out var mode))
                scaler.uiScaleMode = mode;
            scaler.scaleFactor = cfg.scaleFactor > 0 ? cfg.scaleFactor : 1f;
            scaler.referenceResolution = cfg.referenceResolution != null
                ? cfg.referenceResolution.ToVector2()
                : new Vector2(1080f, 2160f);
            if (Enum.TryParse<CanvasScaler.ScreenMatchMode>(cfg.screenMatchMode, out var matchMode))
                scaler.screenMatchMode = matchMode;
            scaler.matchWidthOrHeight = cfg.matchWidthOrHeight;
            if (Enum.TryParse<CanvasScaler.Unit>(cfg.physicalUnit, out var unit))
                scaler.physicalUnit = unit;
            scaler.fallbackScreenDPI = cfg.fallbackScreenDPI;
            scaler.defaultSpriteDPI = cfg.defaultSpriteDPI;
            scaler.referencePixelsPerUnit = cfg.referencePixelsPerUnit > 0 ? cfg.referencePixelsPerUnit : 100f;
        }
    }
}
