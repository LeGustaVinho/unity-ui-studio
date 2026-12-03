using System.Collections.Generic;
using UnityEngine;
using UnityEngine.UI;

namespace UnityUIStudio.Runtime
{
    /// <summary>
    /// Play Mode verification runner enforcing exact Screen (100% Canvas, exclusive)
    /// and Popup (overlay above active Screen, non-100%, backdrop dim) semantics.
    /// </summary>
    public class UIStudioFlowPreviewRunner : MonoBehaviour, IUIStudioNavigator
    {
        public UIStudioFlowManifest manifest;
        public RectTransform screenLayer;
        public RectTransform popupLayer;

        private string _activeScreenId;
        private GameObject _activeScreenInstance;
        private readonly Stack<string> _screenHistory = new Stack<string>();
        private readonly Stack<GameObject> _popupStack = new Stack<GameObject>();

        private void Start()
        {
            if (manifest == null) return;
            var startId = !string.IsNullOrEmpty(manifest.entryScreenId)
                ? manifest.entryScreenId
                : (manifest.screens.Count > 0 ? manifest.screens[0].screenId : null);

            if (!string.IsNullOrEmpty(startId))
            {
                OpenScreen(startId, recordHistory: false);
            }
        }

        public void ExecuteTransition(UIStudioTransitionAction action, string targetScreenId)
        {
            switch (action)
            {
                case UIStudioTransitionAction.OpenScreen:
                    OpenScreen(targetScreenId, recordHistory: true);
                    break;
                case UIStudioTransitionAction.OpenPopup:
                    OpenPopup(targetScreenId);
                    break;
                case UIStudioTransitionAction.ClosePopup:
                    CloseTopPopup();
                    break;
                case UIStudioTransitionAction.GoBack:
                    GoBack();
                    break;
            }
        }

        public void OpenScreen(string screenId, bool recordHistory)
        {
            var entry = manifest?.FindScreen(screenId);
            if (entry == null || entry.prefab == null) return;

            if (recordHistory && !string.IsNullOrEmpty(_activeScreenId))
            {
                _screenHistory.Push(_activeScreenId);
            }

            ClearAllPopups();
            if (_activeScreenInstance != null)
            {
                Destroy(_activeScreenInstance);
            }

            _activeScreenId = screenId;
            _activeScreenInstance = Instantiate(entry.prefab, screenLayer, false);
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

        public void OpenPopup(string popupId)
        {
            var entry = manifest?.FindScreen(popupId);
            if (entry == null || entry.prefab == null) return;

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

            Instantiate(entry.prefab, wrapperRt, false);
            _popupStack.Push(wrapper);
        }

        public void CloseTopPopup()
        {
            if (_popupStack.Count == 0) return;
            var top = _popupStack.Pop();
            if (top != null) Destroy(top);
        }

        public void ClearAllPopups()
        {
            while (_popupStack.Count > 0)
            {
                var top = _popupStack.Pop();
                if (top != null) Destroy(top);
            }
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
                var prevId = _screenHistory.Pop();
                OpenScreen(prevId, recordHistory: false);
            }
        }
    }
}
