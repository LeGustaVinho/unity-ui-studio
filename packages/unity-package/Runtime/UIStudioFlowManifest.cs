using System;
using System.Collections.Generic;
using TMPro;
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

    public enum UIStudioOverrideValueKind
    {
        Bool = 0,
        Float = 1,
        Int = 2,
        String = 3,
        Color = 4,
        Vector2 = 5,
        Vector3 = 6,
        Vector4 = 7,
        Sprite = 8,
        Texture = 9,
        TmpFont = 10
    }

    [Serializable]
    public class UIStudioStateOverrideEntry
    {
        /// <summary>Hierarchy path relative to screen/popup root ("" for root, "Header/LoadingSpinner" for children).</summary>
        public string hierarchyPath;
        /// <summary>Canonical property path (e.g. "active", "rectTransform.anchoredPosition", "component:TMP_Text.text", "component:Image.color").</summary>
        public string propertyPath;
        public UIStudioOverrideValueKind valueKind;
        public bool boolValue;
        public float floatValue;
        public int intValue;
        public string stringValue;
        public Color colorValue = Color.white;
        public Vector2 vector2Value;
        public Vector3 vector3Value;
        public Vector4 vector4Value;
        public Sprite spriteValue;
        public Texture textureValue;
        public TMP_FontAsset fontValue;
    }

    [Serializable]
    public class UIStudioScreenAlternativeEntry
    {
        public string alternativeId;
        public string alternativeName;
        /// <summary>"state" (shared prefab via stateOverrides), "visual" (Unity Prefab Variant), or "standalone" (separate prefab).</summary>
        public string kind;
        /// <summary>Null for "state" (uses parent UIStudioScreenEntry.prefab); Prefab Variant for "visual"; standalone prefab for "standalone".</summary>
        public GameObject prefab;
        public List<UIStudioStateOverrideEntry> stateOverrides = new List<UIStudioStateOverrideEntry>();
        public bool overridePopupOptions;
        public Color popupBackdropColor = new Color(0f, 0f, 0f, 0.65f);
        public bool closePopupOnBackdropClick = true;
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
