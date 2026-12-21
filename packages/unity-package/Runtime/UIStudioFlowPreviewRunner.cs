using System;
using System.Collections.Generic;
using TMPro;
using UnityEngine;
using UnityEngine.Events;
using UnityEngine.UI;

namespace UnityUIStudio.Runtime
{
    /// <summary>
    /// Play Mode verification runner enforcing exact Screen (100% Canvas, exclusive)
    /// and Popup (overlay above active Screen, non-100%, backdrop dim) semantics.
    /// Supports in-place UI State switching on the single clean screen/popup prefab
    /// (zero extra Studio components attached to prefabs!) using FlowManifest stateOverrides.
    /// </summary>
    public class UIStudioFlowPreviewRunner : MonoBehaviour, IUIStudioStateAwareNavigator
    {
        private struct RuntimeButtonBinding
        {
            public Button button;
            public UnityAction listener;
        }

        private class ActiveStateSession
        {
            public Dictionary<string, UIStudioStateOverrideEntry> baseline;
            public List<RuntimeButtonBinding> runtimeTransitionBindings = new List<RuntimeButtonBinding>();
        }

        private struct ScreenHistoryEntry
        {
            public string screenId;
            public string alternativeId;
        }

        private class PopupStackEntry
        {
            public string popupId;
            public string alternativeId;
            public GameObject wrapper;
            public GameObject contentInstance;
            public Image backdropImage;
            public ActiveStateSession stateSession;
        }

        public UIStudioFlowManifest manifest;
        public RectTransform screenLayer;
        public RectTransform popupLayer;

        private string _activeScreenId;
        private string _activeAlternativeId;
        private GameObject _activeScreenInstance;
        private GameObject _activeScreenPrefabSource;
        private ActiveStateSession _activeScreenStateSession;
        private readonly Stack<ScreenHistoryEntry> _screenHistory = new Stack<ScreenHistoryEntry>();
        private readonly List<PopupStackEntry> _popupStack = new List<PopupStackEntry>();

        private void Start()
        {
            if (manifest == null) return;
            var startId = !string.IsNullOrEmpty(manifest.entryScreenId)
                ? manifest.entryScreenId
                : (manifest.screens.Count > 0 ? manifest.screens[0].screenId : null);

            if (!string.IsNullOrEmpty(startId))
            {
                OpenScreen(startId, recordHistory: false, targetAlternativeId: null);
            }
        }

        public bool TryExecuteTriggerOverride(UIStudioTransitionTrigger trigger)
        {
            if (trigger == null || manifest == null || manifest.transitions == null) return false;

            string ownerScreenId = null;
            string ownerAltId = null;
            GameObject ownerRoot = null;

            // Check popup stack top-down first (popups sit above the active screen)
            for (int i = _popupStack.Count - 1; i >= 0; i--)
            {
                var p = _popupStack[i];
                if (p.contentInstance != null && trigger.transform.IsChildOf(p.contentInstance.transform))
                {
                    ownerScreenId = p.popupId;
                    ownerAltId = p.alternativeId;
                    ownerRoot = p.contentInstance;
                    break;
                }
            }

            if (ownerRoot == null && _activeScreenInstance != null && trigger.transform.IsChildOf(_activeScreenInstance.transform))
            {
                ownerScreenId = _activeScreenId;
                ownerAltId = _activeAlternativeId;
                ownerRoot = _activeScreenInstance;
            }

            if (ownerRoot == null || string.IsNullOrEmpty(ownerScreenId) || string.IsNullOrEmpty(ownerAltId))
            {
                return false;
            }

            var btnPath = GetRelativeHierarchyPath(ownerRoot.transform, trigger.transform);
            for (int i = 0; i < manifest.transitions.Count; i++)
            {
                var tr = manifest.transitions[i];
                if (tr != null &&
                    string.Equals(tr.sourceScreenId, ownerScreenId, StringComparison.Ordinal) &&
                    string.Equals(tr.sourceAlternativeId, ownerAltId, StringComparison.Ordinal) &&
                    string.Equals(tr.sourceButtonHierarchyPath, btnPath, StringComparison.Ordinal))
                {
                    ExecuteTransition(tr.action, tr.targetScreenId, tr.targetAlternativeId);
                    return true;
                }
            }
            return false;
        }

        public void ExecuteTransition(UIStudioTransitionAction action, string targetScreenId)
        {
            ExecuteTransition(action, targetScreenId, null);
        }

        public void ExecuteTransition(UIStudioTransitionAction action, string targetScreenId, string targetAlternativeId)
        {
            switch (action)
            {
                case UIStudioTransitionAction.OpenScreen:
                    OpenScreen(targetScreenId, recordHistory: true, targetAlternativeId: targetAlternativeId);
                    break;
                case UIStudioTransitionAction.OpenPopup:
                    OpenPopup(targetScreenId, targetAlternativeId);
                    break;
                case UIStudioTransitionAction.ClosePopup:
                    CloseTopPopup();
                    break;
                case UIStudioTransitionAction.GoBack:
                    GoBack();
                    break;
            }
        }

        private static bool IsSharedPrefabState(UIStudioScreenAlternativeEntry alt)
        {
            return alt != null &&
                   string.Equals(alt.kind, "state", StringComparison.OrdinalIgnoreCase) &&
                   alt.prefab == null;
        }

        private static GameObject ResolveEntryPrefab(
            UIStudioScreenEntry entry,
            string targetAlternativeId,
            out string resolvedAltId,
            out UIStudioScreenAlternativeEntry resolvedStateAlt)
        {
            resolvedAltId = null;
            resolvedStateAlt = null;
            if (entry == null) return null;
            if (!string.IsNullOrEmpty(targetAlternativeId))
            {
                var alt = entry.FindAlternative(targetAlternativeId);
                if (alt != null)
                {
                    if (IsSharedPrefabState(alt))
                    {
                        resolvedAltId = alt.alternativeId;
                        resolvedStateAlt = alt;
                        return entry.prefab;
                    }
                    if (alt.prefab != null)
                    {
                        resolvedAltId = alt.alternativeId;
                        return alt.prefab;
                    }
                }
            }
            return entry.prefab;
        }

        public void OpenScreen(string screenId, bool recordHistory, string targetAlternativeId = null)
        {
            var entry = manifest?.FindScreen(screenId);
            var prefab = ResolveEntryPrefab(entry, targetAlternativeId, out var resolvedAltId, out var stateAlt);
            if (entry == null || prefab == null) return;

            if (recordHistory && !string.IsNullOrEmpty(_activeScreenId) &&
                (_activeScreenId != screenId || _activeAlternativeId != resolvedAltId))
            {
                _screenHistory.Push(new ScreenHistoryEntry
                {
                    screenId = _activeScreenId,
                    alternativeId = _activeAlternativeId
                });
            }

            ClearAllPopups();

            // In-place UI State switch on the exact same single prefab instance (zero re-instantiation!)
            bool canSwitchInPlace =
                _activeScreenInstance != null &&
                _activeScreenId == screenId &&
                _activeScreenPrefabSource == prefab;

            if (canSwitchInPlace)
            {
                RestoreStateSession(_activeScreenInstance, _activeScreenStateSession);
                _activeScreenStateSession = null;
                if (stateAlt != null)
                {
                    _activeScreenStateSession = ApplyStateSession(_activeScreenInstance, screenId, stateAlt);
                }
                _activeAlternativeId = resolvedAltId;
                return;
            }

            if (_activeScreenInstance != null)
            {
                RestoreStateSession(_activeScreenInstance, _activeScreenStateSession);
                Destroy(_activeScreenInstance);
            }

            _activeScreenId = screenId;
            _activeAlternativeId = resolvedAltId;
            _activeScreenPrefabSource = prefab;
            _activeScreenStateSession = null;
            _activeScreenInstance = Instantiate(prefab, screenLayer, false);
            var rt = _activeScreenInstance.GetComponent<RectTransform>();
            if (rt != null)
            {
                rt.anchorMin = Vector2.zero;
                rt.anchorMax = Vector2.one;
                rt.offsetMin = Vector2.zero;
                rt.offsetMax = Vector2.zero;
                rt.localScale = Vector3.one;
            }

            if (stateAlt != null)
            {
                _activeScreenStateSession = ApplyStateSession(_activeScreenInstance, screenId, stateAlt);
            }
        }

        public void OpenPopup(string popupId, string targetAlternativeId = null)
        {
            var entry = manifest?.FindScreen(popupId);
            var prefab = ResolveEntryPrefab(entry, targetAlternativeId, out var resolvedAltId, out var stateAlt);
            if (entry == null || prefab == null) return;

            // If this popup is already open and shares the same prefab (Default <-> UI State), switch in-place!
            var existingIdx = _popupStack.FindIndex(p => p.popupId == popupId);
            if (existingIdx >= 0)
            {
                var existing = _popupStack[existingIdx];
                if (existing.contentInstance != null && (stateAlt != null || resolvedAltId == null))
                {
                    RestoreStateSession(existing.contentInstance, existing.stateSession);
                    existing.stateSession = null;
                    if (stateAlt != null)
                    {
                        existing.stateSession = ApplyStateSession(existing.contentInstance, popupId, stateAlt);
                    }
                    if (existing.backdropImage != null)
                    {
                        existing.backdropImage.color =
                            stateAlt != null && stateAlt.overridePopupOptions
                                ? stateAlt.popupBackdropColor
                                : entry.popupBackdropColor;
                    }
                    existing.alternativeId = resolvedAltId;
                    return;
                }

                if (existing.contentInstance != null)
                {
                    RestoreStateSession(existing.contentInstance, existing.stateSession);
                }
                if (existing.wrapper != null)
                {
                    Destroy(existing.wrapper);
                }
                _popupStack.RemoveAt(existingIdx);
            }

            var wrapper = new GameObject($"PopupLayer_{entry.screenName}", typeof(RectTransform));
            var wrapperRt = wrapper.GetComponent<RectTransform>();
            wrapperRt.SetParent(popupLayer, false);
            wrapperRt.anchorMin = Vector2.zero;
            wrapperRt.anchorMax = Vector2.one;
            wrapperRt.offsetMin = Vector2.zero;
            wrapperRt.offsetMax = Vector2.zero;

            var backdropGo = new GameObject("Backdrop", typeof(RectTransform), typeof(Image), typeof(Button));
            var backdropRt = backdropGo.GetComponent<RectTransform>();
            backdropRt.SetParent(wrapperRt, false);
            backdropRt.anchorMin = Vector2.zero;
            backdropRt.anchorMax = Vector2.one;
            backdropRt.offsetMin = Vector2.zero;
            backdropRt.offsetMax = Vector2.zero;
            var img = backdropGo.GetComponent<Image>();
            img.color =
                stateAlt != null && stateAlt.overridePopupOptions
                    ? stateAlt.popupBackdropColor
                    : entry.popupBackdropColor;
            var btn = backdropGo.GetComponent<Button>();
            btn.transition = Selectable.Transition.None;
            bool closeOnBackdrop =
                stateAlt != null && stateAlt.overridePopupOptions
                    ? stateAlt.closePopupOnBackdropClick
                    : entry.closePopupOnBackdropClick;
            if (closeOnBackdrop)
            {
                btn.onClick.AddListener(CloseTopPopup);
            }

            var content = Instantiate(prefab, wrapperRt, false);
            ActiveStateSession session = null;
            if (stateAlt != null)
            {
                session = ApplyStateSession(content, popupId, stateAlt);
            }

            _popupStack.Add(new PopupStackEntry
            {
                popupId = popupId,
                alternativeId = resolvedAltId,
                wrapper = wrapper,
                contentInstance = content,
                backdropImage = img,
                stateSession = session
            });
        }

        public void CloseTopPopup()
        {
            if (_popupStack.Count == 0) return;
            var lastIdx = _popupStack.Count - 1;
            var top = _popupStack[lastIdx];
            _popupStack.RemoveAt(lastIdx);
            if (top.wrapper != null) Destroy(top.wrapper);
        }

        public void ClearAllPopups()
        {
            foreach (var p in _popupStack)
            {
                if (p.wrapper != null) Destroy(p.wrapper);
            }
            _popupStack.Clear();
        }

        public void GoBack()
        {
            if (_popupStack.Count > 0)
            {
                CloseTopPopup();
                return;
            }
            if (_screenHistory.Count > 0)
            {
                var prev = _screenHistory.Pop();
                OpenScreen(prev.screenId, recordHistory: false, targetAlternativeId: prev.alternativeId);
            }
        }

        // -------------------------------------------------------------------
        // In-place Runtime UI State Applier (Zero scripts on Prefab!)
        // -------------------------------------------------------------------

        private ActiveStateSession ApplyStateSession(
            GameObject root,
            string screenId,
            UIStudioScreenAlternativeEntry stateAlt)
        {
            if (root == null || stateAlt == null) return null;
            var session = new ActiveStateSession
            {
                baseline = stateAlt.stateOverrides != null && stateAlt.stateOverrides.Count > 0
                    ? CaptureAndApplyStateOverrides(root, stateAlt.stateOverrides)
                    : null
            };

            // Bind runtime-only listeners for buttons that ONLY have a transition in this UI State
            // (buttons that already have a Default UIStudioTransitionTrigger are intercepted via TryExecuteTriggerOverride)
            if (manifest != null && manifest.transitions != null)
            {
                for (int i = 0; i < manifest.transitions.Count; i++)
                {
                    var tr = manifest.transitions[i];
                    if (tr == null ||
                        !string.Equals(tr.sourceScreenId, screenId, StringComparison.Ordinal) ||
                        !string.Equals(tr.sourceAlternativeId, stateAlt.alternativeId, StringComparison.Ordinal))
                    {
                        continue;
                    }
                    var btnGo = ResolveTargetGameObject(root, tr.sourceButtonHierarchyPath);
                    if (btnGo == null) continue;
                    if (btnGo.GetComponent<UIStudioTransitionTrigger>() != null) continue;
                    var btn = btnGo.GetComponent<Button>();
                    if (btn == null) continue;

                    var capturedAction = tr.action;
                    var capturedScreen = tr.targetScreenId;
                    var capturedAlt = tr.targetAlternativeId;
                    UnityAction listener = () => ExecuteTransition(capturedAction, capturedScreen, capturedAlt);
                    btn.onClick.AddListener(listener);
                    session.runtimeTransitionBindings.Add(new RuntimeButtonBinding
                    {
                        button = btn,
                        listener = listener
                    });
                }
            }

            return session;
        }

        private static void RestoreStateSession(GameObject root, ActiveStateSession session)
        {
            if (session == null) return;
            if (session.runtimeTransitionBindings != null)
            {
                for (int i = 0; i < session.runtimeTransitionBindings.Count; i++)
                {
                    var b = session.runtimeTransitionBindings[i];
                    if (b.button != null && b.listener != null)
                    {
                        b.button.onClick.RemoveListener(b.listener);
                    }
                }
                session.runtimeTransitionBindings.Clear();
            }
            RestoreBaseline(root, session.baseline);
        }

        private static string GetRelativeHierarchyPath(Transform root, Transform target)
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

        private static GameObject ResolveTargetGameObject(GameObject root, string hierarchyPath)
        {
            if (root == null) return null;
            if (string.IsNullOrEmpty(hierarchyPath)) return root;
            var tr = root.transform.Find(hierarchyPath);
            return tr != null ? tr.gameObject : null;
        }

        private static Dictionary<string, UIStudioStateOverrideEntry> CaptureAndApplyStateOverrides(
            GameObject root,
            List<UIStudioStateOverrideEntry> overrides)
        {
            var baseline = new Dictionary<string, UIStudioStateOverrideEntry>();
            if (root == null || overrides == null) return baseline;

            foreach (var ov in overrides)
            {
                if (ov == null || string.IsNullOrEmpty(ov.propertyPath)) continue;
                var go = ResolveTargetGameObject(root, ov.hierarchyPath);
                if (go == null) continue;

                var key = $"{ov.hierarchyPath}|{ov.propertyPath}";
                if (!baseline.ContainsKey(key))
                {
                    var snap = CaptureOverrideSnapshot(go, ov.hierarchyPath, ov.propertyPath, ov.valueKind);
                    if (snap != null) baseline[key] = snap;
                }
                ApplyRuntimeOverride(go, ov);
            }
            return baseline;
        }

        private static void RestoreBaseline(
            GameObject root,
            Dictionary<string, UIStudioStateOverrideEntry> baseline)
        {
            if (root == null || baseline == null || baseline.Count == 0) return;
            foreach (var entry in baseline.Values)
            {
                var go = ResolveTargetGameObject(root, entry.hierarchyPath);
                if (go != null) ApplyRuntimeOverride(go, entry);
            }
        }

        private static UIStudioStateOverrideEntry CaptureOverrideSnapshot(
            GameObject go,
            string hierarchyPath,
            string propertyPath,
            UIStudioOverrideValueKind kind)
        {
            var snap = new UIStudioStateOverrideEntry
            {
                hierarchyPath = hierarchyPath,
                propertyPath = propertyPath,
                valueKind = kind
            };

            if (propertyPath == "active") { snap.boolValue = go.activeSelf; return snap; }
            if (propertyPath == "name") { snap.stringValue = go.name; return snap; }

            if (propertyPath.StartsWith("rectTransform.", StringComparison.Ordinal))
            {
                var rt = go.GetComponent<RectTransform>();
                if (rt == null) return null;
                var field = propertyPath.Substring("rectTransform.".Length);
                if (field == "anchorMin") snap.vector2Value = rt.anchorMin;
                else if (field == "anchorMax") snap.vector2Value = rt.anchorMax;
                else if (field == "anchoredPosition") snap.vector2Value = rt.anchoredPosition;
                else if (field == "sizeDelta") snap.vector2Value = rt.sizeDelta;
                else if (field == "pivot") snap.vector2Value = rt.pivot;
                else if (field == "rotationZ") snap.floatValue = rt.localEulerAngles.z;
                else if (field == "scale") snap.vector2Value = new Vector2(rt.localScale.x, rt.localScale.y);
                return snap;
            }

            if (propertyPath == "component:TMP_Text.text") { var c = go.GetComponent<TMP_Text>(); if (c != null) snap.stringValue = c.text; }
            else if (propertyPath == "component:TMP_Text.color") { var c = go.GetComponent<TMP_Text>(); if (c != null) snap.colorValue = c.color; }
            else if (propertyPath == "component:TMP_Text.fontSize") { var c = go.GetComponent<TMP_Text>(); if (c != null) snap.floatValue = c.fontSize; }
            else if (propertyPath == "component:TMP_Text.fontId") { var c = go.GetComponent<TMP_Text>(); if (c != null) snap.fontValue = c.font; }
            else if (propertyPath == "component:TMP_Text.enabled") { var c = go.GetComponent<TMP_Text>(); if (c != null) snap.boolValue = c.enabled; }
            else if (propertyPath == "component:Image.color") { var c = go.GetComponent<Image>(); if (c != null) snap.colorValue = c.color; }
            else if (propertyPath == "component:Image.spriteId") { var c = go.GetComponent<Image>(); if (c != null) snap.spriteValue = c.sprite; }
            else if (propertyPath == "component:Image.fillAmount") { var c = go.GetComponent<Image>(); if (c != null) snap.floatValue = c.fillAmount; }
            else if (propertyPath == "component:Image.enabled") { var c = go.GetComponent<Image>(); if (c != null) snap.boolValue = c.enabled; }
            else if (propertyPath == "component:RawImage.color") { var c = go.GetComponent<RawImage>(); if (c != null) snap.colorValue = c.color; }
            else if (propertyPath == "component:RawImage.textureId") { var c = go.GetComponent<RawImage>(); if (c != null) snap.textureValue = c.texture; }
            else if (propertyPath == "component:RawImage.enabled") { var c = go.GetComponent<RawImage>(); if (c != null) snap.boolValue = c.enabled; }
            else if (propertyPath == "component:Button.interactable") { var c = go.GetComponent<Button>(); if (c != null) snap.boolValue = c.interactable; }
            else if (propertyPath == "component:Button.enabled") { var c = go.GetComponent<Button>(); if (c != null) snap.boolValue = c.enabled; }
            else if (propertyPath == "component:Toggle.isOn") { var c = go.GetComponent<Toggle>(); if (c != null) snap.boolValue = c.isOn; }
            else if (propertyPath == "component:Toggle.interactable") { var c = go.GetComponent<Toggle>(); if (c != null) snap.boolValue = c.interactable; }
            else if (propertyPath == "component:Slider.value") { var c = go.GetComponent<Slider>(); if (c != null) snap.floatValue = c.value; }
            else if (propertyPath == "component:CanvasGroup.alpha") { var c = go.GetComponent<CanvasGroup>(); if (c != null) snap.floatValue = c.alpha; }
            else if (propertyPath == "component:CanvasGroup.interactable") { var c = go.GetComponent<CanvasGroup>(); if (c != null) snap.boolValue = c.interactable; }
            else if (propertyPath == "component:CanvasGroup.blocksRaycasts") { var c = go.GetComponent<CanvasGroup>(); if (c != null) snap.boolValue = c.blocksRaycasts; }
            else if (propertyPath == "component:HorizontalLayoutGroup.spacing") { var c = go.GetComponent<HorizontalLayoutGroup>(); if (c != null) snap.floatValue = c.spacing; }
            else if (propertyPath == "component:VerticalLayoutGroup.spacing") { var c = go.GetComponent<VerticalLayoutGroup>(); if (c != null) snap.floatValue = c.spacing; }
            else if (propertyPath == "component:GridLayoutGroup.spacing") { var c = go.GetComponent<GridLayoutGroup>(); if (c != null) snap.vector2Value = c.spacing; }
            else if (propertyPath == "component:GridLayoutGroup.cellSize") { var c = go.GetComponent<GridLayoutGroup>(); if (c != null) snap.vector2Value = c.cellSize; }
            return snap;
        }

        private static void ApplyRuntimeOverride(GameObject go, UIStudioStateOverrideEntry ov)
        {
            var propertyPath = ov.propertyPath;
            if (propertyPath == "active") { go.SetActive(ov.boolValue); return; }
            if (propertyPath == "name") { go.name = ov.stringValue ?? go.name; return; }

            if (propertyPath.StartsWith("rectTransform.", StringComparison.Ordinal))
            {
                var rt = go.GetComponent<RectTransform>();
                if (rt == null) return;
                var field = propertyPath.Substring("rectTransform.".Length);
                if (field == "anchorMin") rt.anchorMin = ov.vector2Value;
                else if (field == "anchorMax") rt.anchorMax = ov.vector2Value;
                else if (field == "anchoredPosition") rt.anchoredPosition = ov.vector2Value;
                else if (field == "sizeDelta") rt.sizeDelta = ov.vector2Value;
                else if (field == "pivot") rt.pivot = ov.vector2Value;
                else if (field == "rotationZ") rt.localEulerAngles = new Vector3(0f, 0f, ov.floatValue);
                else if (field == "scale") rt.localScale = new Vector3(ov.vector2Value.x, ov.vector2Value.y, 1f);
                return;
            }

            if (propertyPath == "component:TMP_Text.text") { var c = go.GetComponent<TMP_Text>(); if (c != null) c.text = ov.stringValue ?? ""; }
            else if (propertyPath == "component:TMP_Text.color") { var c = go.GetComponent<TMP_Text>(); if (c != null) c.color = ov.colorValue; }
            else if (propertyPath == "component:TMP_Text.fontSize") { var c = go.GetComponent<TMP_Text>(); if (c != null) c.fontSize = ov.floatValue; }
            else if (propertyPath == "component:TMP_Text.fontId") { var c = go.GetComponent<TMP_Text>(); if (c != null && ov.fontValue != null) c.font = ov.fontValue; }
            else if (propertyPath == "component:TMP_Text.enabled") { var c = go.GetComponent<TMP_Text>(); if (c != null) c.enabled = ov.boolValue; }
            else if (propertyPath == "component:Image.color") { var c = go.GetComponent<Image>(); if (c != null) c.color = ov.colorValue; }
            else if (propertyPath == "component:Image.spriteId") { var c = go.GetComponent<Image>(); if (c != null) c.sprite = ov.spriteValue; }
            else if (propertyPath == "component:Image.fillAmount") { var c = go.GetComponent<Image>(); if (c != null) c.fillAmount = ov.floatValue; }
            else if (propertyPath == "component:Image.enabled") { var c = go.GetComponent<Image>(); if (c != null) c.enabled = ov.boolValue; }
            else if (propertyPath == "component:RawImage.color") { var c = go.GetComponent<RawImage>(); if (c != null) c.color = ov.colorValue; }
            else if (propertyPath == "component:RawImage.textureId") { var c = go.GetComponent<RawImage>(); if (c != null) c.texture = ov.textureValue; }
            else if (propertyPath == "component:RawImage.enabled") { var c = go.GetComponent<RawImage>(); if (c != null) c.enabled = ov.boolValue; }
            else if (propertyPath == "component:Button.interactable") { var c = go.GetComponent<Button>(); if (c != null) c.interactable = ov.boolValue; }
            else if (propertyPath == "component:Button.enabled") { var c = go.GetComponent<Button>(); if (c != null) c.enabled = ov.boolValue; }
            else if (propertyPath == "component:Toggle.isOn") { var c = go.GetComponent<Toggle>(); if (c != null) c.isOn = ov.boolValue; }
            else if (propertyPath == "component:Toggle.interactable") { var c = go.GetComponent<Toggle>(); if (c != null) c.interactable = ov.boolValue; }
            else if (propertyPath == "component:Slider.value") { var c = go.GetComponent<Slider>(); if (c != null) c.value = ov.floatValue; }
            else if (propertyPath == "component:CanvasGroup.alpha") { var c = go.GetComponent<CanvasGroup>(); if (c != null) c.alpha = ov.floatValue; }
            else if (propertyPath == "component:CanvasGroup.interactable") { var c = go.GetComponent<CanvasGroup>(); if (c != null) c.interactable = ov.boolValue; }
            else if (propertyPath == "component:CanvasGroup.blocksRaycasts") { var c = go.GetComponent<CanvasGroup>(); if (c != null) c.blocksRaycasts = ov.boolValue; }
            else if (propertyPath == "component:HorizontalLayoutGroup.spacing") { var c = go.GetComponent<HorizontalLayoutGroup>(); if (c != null) c.spacing = ov.floatValue; }
            else if (propertyPath == "component:VerticalLayoutGroup.spacing") { var c = go.GetComponent<VerticalLayoutGroup>(); if (c != null) c.spacing = ov.floatValue; }
            else if (propertyPath == "component:GridLayoutGroup.spacing") { var c = go.GetComponent<GridLayoutGroup>(); if (c != null) c.spacing = ov.vector2Value; }
            else if (propertyPath == "component:GridLayoutGroup.cellSize") { var c = go.GetComponent<GridLayoutGroup>(); if (c != null) c.cellSize = ov.vector2Value; }
        }
    }
}
