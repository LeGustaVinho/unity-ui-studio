using System;
using System.Collections.Generic;
using UnityEngine;

namespace UnityUIStudio.Runtime
{
    public enum UIStudioScreenKind
    {
        Screen = 0,
        Popup = 1
    }

    public enum UIStudioTransitionAction
    {
        OpenScreen = 0,
        OpenPopup = 1,
        ClosePopup = 2,
        GoBack = 3
    }

    [Serializable]
    public class UIStudioScreenAlternativeEntry
    {
        public string alternativeId;
        public string alternativeName;
        public string kind; // "state" or "visual"
        public GameObject prefab;
    }

    [Serializable]
    public class UIStudioScreenEntry
    {
        public string screenId;
        public string featureId;
        public string screenName;
        public UIStudioScreenKind kind;
        public GameObject prefab;
        public Color popupBackdropColor = new Color(0f, 0f, 0f, 0.65f);
        public bool closePopupOnBackdropClick = true;
        public List<UIStudioScreenAlternativeEntry> alternatives = new List<UIStudioScreenAlternativeEntry>();

        public UIStudioScreenAlternativeEntry FindAlternative(string alternativeId)
        {
            if (string.IsNullOrEmpty(alternativeId) || alternatives == null) return null;
            return alternatives.Find(a => a.alternativeId == alternativeId);
        }
    }

    [Serializable]
    public class UIStudioTransitionEntry
    {
        public string transitionId;
        public string featureId;
        public string sourceScreenId;
        public string sourceAlternativeId;
        public string sourceButtonHierarchyPath;
        public UIStudioTransitionAction action;
        public string targetScreenId;
        public string targetAlternativeId;
        public string label;
    }

    [CreateAssetMenu(fileName = "UIStudioFlowManifest", menuName = "Unity UI Studio/Flow Manifest")]
    public class UIStudioFlowManifest : ScriptableObject
    {
        public string projectId;
        public string projectName;
        public string schemaVersion = "1.0.0";
        public string entryScreenId;
        public List<UIStudioScreenEntry> screens = new List<UIStudioScreenEntry>();
        public List<UIStudioTransitionEntry> transitions = new List<UIStudioTransitionEntry>();

        public UIStudioScreenEntry FindScreen(string screenId)
        {
            return screens.Find(s => s.screenId == screenId);
        }
    }
}
