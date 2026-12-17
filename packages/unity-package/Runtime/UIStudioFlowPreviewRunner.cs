using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;

namespace UnityUIStudio.Runtime
{
    /// <summary>
    /// Play Mode verification runner enforcing exact Screen (100% Canvas, exclusive)
    /// and Popup (overlay above active Screen, non-100%, backdrop dim) semantics.
    /// </summary>
    public class UIStudioFlowPreviewRunner : MonoBehaviour, IUIStudioVariantNavigator
    {
        private struct ScreenHistoryEntry
        {
            public string screenId;
            public string alternativeId;
        }

        private struct PopupStackEntry
        {
            public string popupId;
            public GameObject wrapper;
        }

        public UIStudioFlowManifest manifest;
        public RectTransform screenLayer;
        public RectTransform popupLayer;

        private string _activeScreenId;
        private string _activeAlternativeId;
        private GameObject _activeScreenInstance;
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

        private static GameObject ResolveEntryPrefab(UIStudioScreenEntry entry, string targetAlternativeId, out string resolvedAltId)
        {
            resolvedAltId = null;
            if (entry == null) return null;
            if (!string.IsNullOrEmpty(targetAlternativeId))
            {
                var alt = entry.FindAlternative(targetAlternativeId);
                if (alt != null && alt.prefab != null)
                {
                    resolvedAltId = alt.alternativeId;
                    return alt.prefab;
                }
            }
            return entry.prefab;
        }

        public void OpenScreen(string screenId, bool recordHistory, string targetAlternativeId = null)
        {
            var entry = manifest?.FindScreen(screenId);
            var prefab = ResolveEntryPrefab(entry, targetAlternativeId, out var resolvedAltId);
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
            if (_activeScreenInstance != null)
            {
                Destroy(_activeScreenInstance);
            }

            _activeScreenId = screenId;
            _activeAlternativeId = resolvedAltId;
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
        }

        public void OpenPopup(string popupId, string targetAlternativeId = null)
        {
            var entry = manifest?.FindScreen(popupId);
            var prefab = ResolveEntryPrefab(entry, targetAlternativeId, out _);
            if (entry == null || prefab == null) return;

            // If this popup is already open, replace its instance in-place so state/visual switches don't stack duplicates
            var existingIdx = _popupStack.FindIndex(p => p.popupId == popupId);
            if (existingIdx >= 0)
            {
                if (_popupStack[existingIdx].wrapper != null)
                {
                    Destroy(_popupStack[existingIdx].wrapper);
                }
                _popupStack.RemoveAt(existingIdx);
            }

            // Create a full-canvas container with dim backdrop + floating popup content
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
            img.color = entry.popupBackdropColor;
            var btn = backdropGo.GetComponent<Button>();
            btn.transition = Selectable.Transition.None;
            if (entry.closePopupOnBackdropClick)
            {
                btn.onClick.AddListener(CloseTopPopup);
            }

            Instantiate(prefab, wrapperRt, false);
            _popupStack.Add(new PopupStackEntry { popupId = popupId, wrapper = wrapper });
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
            for (int i = _popupStack.Count - 1; i >= 0; i--)
            {
                if (_popupStack[i].wrapper != null) Destroy(_popupStack[i].wrapper);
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
    }
}
