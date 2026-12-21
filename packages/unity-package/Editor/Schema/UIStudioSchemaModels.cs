using System;
using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using UnityEngine;

namespace UnityUIStudio.Editor.Schema
{
    [Serializable]
    public class Vec2Dto
    {
        public float x;
        public float y;

        public Vector2 ToVector2() => new Vector2(x, y);
        public static Vec2Dto From(Vector2 v) => new Vec2Dto { x = SafeFloat(v.x), y = SafeFloat(v.y) };
        public static float SafeFloat(float v, float fallback = 0f) =>
            float.IsNaN(v) || float.IsInfinity(v) ? fallback : v;
    }

    [Serializable]
    public class Vec3Dto
    {
        public float x;
        public float y;
        public float z;

        public Vector3 ToVector3() => new Vector3(x, y, z);
        public static Vec3Dto From(Vector3 v) => new Vec3Dto { x = Vec2Dto.SafeFloat(v.x), y = Vec2Dto.SafeFloat(v.y), z = Vec2Dto.SafeFloat(v.z) };
    }

    [Serializable]
    public class RgbaDto
    {
        public float r = 1f;
        public float g = 1f;
        public float b = 1f;
        public float a = 1f;

        public Color ToColor() => new Color(r, g, b, a);
        public static RgbaDto From(Color c) => new RgbaDto
        {
            r = Vec2Dto.SafeFloat(c.r, 1f),
            g = Vec2Dto.SafeFloat(c.g, 1f),
            b = Vec2Dto.SafeFloat(c.b, 1f),
            a = Vec2Dto.SafeFloat(c.a, 1f)
        };
    }

    [Serializable]
    public class NineSliceBorderDto
    {
        public float left;
        public float bottom;
        public float right;
        public float top;

        public Vector4 ToVector4() => new Vector4(left, bottom, right, top);
        public static NineSliceBorderDto From(Vector4 b) => new NineSliceBorderDto
        {
            left = Vec2Dto.SafeFloat(b.x),
            bottom = Vec2Dto.SafeFloat(b.y),
            right = Vec2Dto.SafeFloat(b.z),
            top = Vec2Dto.SafeFloat(b.w)
        };
    }

    [Serializable]
    public class CanvasScalerConfigDto
    {
        // Root Canvas properties (Advanced Mode)
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string renderMode;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public bool? pixelPerfect;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public int? sortingOrder;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public int? targetDisplay;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public float? planeDistance;

        // CanvasScaler properties
        public string uiScaleMode = "ScaleWithScreenSize";
        public float scaleFactor = 1f;
        public Vec2Dto referenceResolution = new Vec2Dto { x = 1080f, y = 2160f };
        public string screenMatchMode = "Expand";
        public float matchWidthOrHeight = 0f;
        public string physicalUnit = "Points";
        public float fallbackScreenDPI = 96f;
        public float defaultSpriteDPI = 96f;
        public float referencePixelsPerUnit = 100f;
    }

    [Serializable]
    public class RectTransformDto
    {
        public Vec2Dto anchorMin = new Vec2Dto { x = 0.5f, y = 0.5f };
        public Vec2Dto anchorMax = new Vec2Dto { x = 0.5f, y = 0.5f };
        public Vec2Dto anchoredPosition = new Vec2Dto { x = 0f, y = 0f };
        public Vec2Dto sizeDelta = new Vec2Dto { x = 200f, y = 200f };
        public Vec2Dto pivot = new Vec2Dto { x = 0.5f, y = 0.5f };
        public float rotationZ = 0f;
        public Vec2Dto scale = new Vec2Dto { x = 1f, y = 1f };
    }

    [Serializable]
    public class SpriteRectDto
    {
        public float x;
        public float y;
        public float width;
        public float height;
        public int textureWidth;
        public int textureHeight;
    }

    [Serializable]
    public class SpriteAssetDto
    {
        public string id;
        public string name;
        public string path;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityGuid;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityAssetPath;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unitySpriteName;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public SpriteRectDto spriteRect;
        public int width;
        public int height;
        public float pixelsPerUnit = 100f;
        public NineSliceBorderDto border = new NineSliceBorderDto();
        public Vec2Dto pivot = new Vec2Dto { x = 0.5f, y = 0.5f };
        public string source = "local";
    }

    [Serializable]
    public class SpriteAtlasAssetDto
    {
        public string id;
        public string name;
        public string path;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityGuid;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityAssetPath;
        public List<string> spriteIds = new List<string>();
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public bool? isVariant;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string masterAtlasId;
        public string source = "unity-sync";
    }

    [Serializable]
    public class FontAssetDto
    {
        public string id;
        public string name;
        public string familyName;
        public string path;
        public string format = "ttf";
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityFontGuid;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityTmpFontAssetGuid;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityAssetPath;
        public string source = "local";
    }

    [Serializable]
    public class PropertyOverrideDto
    {
        public string targetSourceNodeId;
        public string propertyPath;
        public JToken value;
    }

    [Serializable]
    public class PrefabInstanceLinkDto
    {
        public string prefabId;
        public List<PropertyOverrideDto> overrides = new List<PropertyOverrideDto>();
    }

    // -----------------------------------------------------------------------
    // Lossless Unity Round-Trip Preservation DTOs (100% Project-Agnostic)
    // -----------------------------------------------------------------------

    [Serializable]
    public class UnityObjectRefBindingDto
    {
        public string propertyPath;
        /// <summary>"node" | "asset" | "builtin"</summary>
        public string kind;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string nodeId;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string componentType;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public int? componentIndex;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string assetGuid;
        /// <summary>Stored as string so 64-bit Unity localFileIDs never lose precision across JS/JSON.</summary>
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string localFileId;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string assetPath;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string subAssetName;
    }

    [Serializable]
    public class TmpTextStyleDefinitionDto
    {
        public string name;
        public string openingDefinition;
        public string closingDefinition;
    }

    [Serializable]
    public class UnityPreservedComponentDto
    {
        public string typeName;
        public string shortName;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string scriptGuid;
        public string serializedJson;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<UnityObjectRefBindingDto> objectRefs;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public bool? isGraphicEffect;
    }

    [Serializable]
    public class UnityPreservedEventDto
    {
        public string componentType;
        public string eventPropertyPath;
        public string serializedJson;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<UnityObjectRefBindingDto> objectRefs;
    }

    [Serializable]
    public class UnitySupportedComponentExtraDto
    {
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string actualTypeName;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string scriptGuid;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string serializedJson;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<UnityObjectRefBindingDto> objectRefs;
    }

    [Serializable]
    public class UnityPreservedNodeDataDto
    {
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unitySourcePath;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public bool? isNonRectTransform;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Vec3Dto localPosition;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string tag;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public int? layer;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public int? staticEditorFlags;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public float? localPositionZ;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public float? localRotationX;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public float? localRotationY;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public float? localScaleZ;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public bool? hasCanvasRenderer;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public bool? cullTransparentMesh;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Dictionary<string, UnitySupportedComponentExtraDto> supportedComponentExtras;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<UnityPreservedComponentDto> customComponents;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<UnityPreservedEventDto> unityEvents;
    }

    [Serializable]
    public class UINodeDto
    {
        public string id;
        public string name;
        public bool active = true;
        public string parentId;
        public List<string> childrenIds = new List<string>();
        public RectTransformDto rectTransform = new RectTransformDto();
        public List<JObject> components = new List<JObject>();
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public PrefabInstanceLinkDto prefabInstance;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string sourcePrefabNodeId;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public UnityPreservedNodeDataDto unityPreservedData;
    }

    [Serializable]
    public class PrefabAssetDto
    {
        public string id;
        public string name;
        public string category = "Unity Prefabs";
        public string source = "local";
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityPrefabGuid;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityAssetPath;
        public string rootNodeId;
        public Dictionary<string, UINodeDto> nodes = new Dictionary<string, UINodeDto>();
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<string> importWarnings;
    }

    [Serializable]
    public class PopupOptionsDto
    {
        public RgbaDto backdropColor = new RgbaDto { r = 0, g = 0, b = 0, a = 0.65f };
        public bool closeOnBackdropClick = true;
        public string previewBackdropScreenId;
    }

    [Serializable]
    public class AlternativePropertyOverrideDto
    {
        public string targetNodeId;
        public string propertyPath;
        public JToken value;
    }

    [Serializable]
    public class ScreenAlternativeDto
    {
        public string id;
        public string name;
        public string kind = "state"; // "state" | "visual" | "standalone"
        public string description;
        public PopupOptionsDto popupOptions;

        // Shared-hierarchy delta fields ("state" and "visual")
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<AlternativePropertyOverrideDto> overrides;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Dictionary<string, List<JObject>> addedComponents;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Dictionary<string, List<string>> removedComponents;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Dictionary<string, UINodeDto> extraNodes;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Dictionary<string, int> extraNodeInsertionOrder;

        // Independent full-tree fields ("standalone" or legacy)
        public string rootNodeId;
        public Dictionary<string, UINodeDto> nodes;
    }

    [Serializable]
    public class UnityPrefabNodeBindingDto
    {
        public string hierarchyPath;
        public List<int> siblingIndices = new List<int>();
        public string originalName;
    }

    [Serializable]
    public class ScreenUnityPrefabLinkDto
    {
        public string mode; // "direct" | "variant"
        public string unityPrefabGuid;
        public string unityAssetPath;
        public string sourcePrefabName;
        public string sourcePrefabId;
        public string importedAt;
        public Dictionary<string, UnityPrefabNodeBindingDto> originalNodeMap;
    }

    [Serializable]
    public class ScreenDocumentDto
    {
        public string id;
        public string featureId;
        public string name;
        public string kind = "screen";
        public PopupOptionsDto popupOptions;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public ScreenUnityPrefabLinkDto unityPrefabLink;
        public string rootNodeId;
        public Dictionary<string, UINodeDto> nodes = new Dictionary<string, UINodeDto>();
        public Dictionary<string, ScreenAlternativeDto> alternatives;
        public List<string> alternativeOrder;
    }

    [Serializable]
    public class FeatureGroupDto
    {
        public string id;
        public string name;
        public string description;
        public string color;
        public List<string> screenIds = new List<string>();
        public string entryScreenId;
    }

    [Serializable]
    public class ScreenTransitionDto
    {
        public string id;
        public string featureId;
        public string sourceScreenId;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string sourceAlternativeId;
        public string sourceButtonNodeId;
        public string action;
        public string targetScreenId;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string targetAlternativeId;
        public string label;
    }

    [Serializable]
    public class ProjectAssetsDto
    {
        public Dictionary<string, SpriteAssetDto> sprites = new Dictionary<string, SpriteAssetDto>();
        public Dictionary<string, FontAssetDto> fonts = new Dictionary<string, FontAssetDto>();
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Dictionary<string, SpriteAtlasAssetDto> spriteAtlases = new Dictionary<string, SpriteAtlasAssetDto>();
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Dictionary<string, TmpTextStyleDefinitionDto> tmpStyles;
    }

    [Serializable]
    public class UIStudioProjectDto
    {
        public string schemaVersion = "1.0.0";
        public string id;
        public string name;
        public CanvasScalerConfigDto canvasConfig = new CanvasScalerConfigDto();
        public ProjectAssetsDto assets = new ProjectAssetsDto();
        public Dictionary<string, PrefabAssetDto> prefabs = new Dictionary<string, PrefabAssetDto>();
        public Dictionary<string, FeatureGroupDto> features = new Dictionary<string, FeatureGroupDto>();
        public List<string> featureOrder = new List<string>();
        public Dictionary<string, ScreenDocumentDto> screens = new Dictionary<string, ScreenDocumentDto>();
        public Dictionary<string, ScreenTransitionDto> transitions = new Dictionary<string, ScreenTransitionDto>();
    }

    [Serializable]
    public class UnitySyncCatalogDto
    {
        public string projectPath;
        public string syncedAt;
        public string source = "unity-editor";
        public List<SpriteAssetDto> sprites = new List<SpriteAssetDto>();
        public List<FontAssetDto> fonts = new List<FontAssetDto>();
        public List<SpriteAtlasAssetDto> spriteAtlases = new List<SpriteAtlasAssetDto>();
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Dictionary<string, TmpTextStyleDefinitionDto> tmpStyles;
        public List<PrefabAssetDto> prefabs = new List<PrefabAssetDto>();
        public List<string> warnings = new List<string>();
    }

    [Serializable]
    public class SyncedAssetRecordDto
    {
        public string guid;
        public string assetPath;
        public string kind;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string unityDependencyHash;
        public List<string> dependencyGuids = new List<string>();
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<string> producedSpriteIds;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<string> producedFontIds;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<string> producedAtlasIds;
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public List<string> producedPrefabIds;
    }

    [Serializable]
    public class UnitySyncStatsDto
    {
        public int added;
        public int modified;
        public int removed;
        public int unchanged;
        public int rasterized;
    }

    [Serializable]
    public class UnitySyncDeltaDto
    {
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public string jobId;
        public string projectPath;
        public string syncedAt;
        public string exporterVersion = "1.2.0";
        public List<string> scanFolders = new List<string>();
        public bool fullReplace;
        public List<SpriteAssetDto> upsertedSprites = new List<SpriteAssetDto>();
        public List<FontAssetDto> upsertedFonts = new List<FontAssetDto>();
        public List<SpriteAtlasAssetDto> upsertedSpriteAtlases = new List<SpriteAtlasAssetDto>();
        [JsonProperty(NullValueHandling = NullValueHandling.Ignore)]
        public Dictionary<string, TmpTextStyleDefinitionDto> upsertedTmpStyles;
        public List<PrefabAssetDto> upsertedPrefabs = new List<PrefabAssetDto>();
        public List<string> removedGuids = new List<string>();
        public List<SyncedAssetRecordDto> assetRecords = new List<SyncedAssetRecordDto>();
        public UnitySyncStatsDto stats = new UnitySyncStatsDto();
        public List<string> warnings = new List<string>();
    }

    [Serializable]
    public class IncrementalSyncRequestDto
    {
        public string jobId;
        public string bridgeUrl;
        public List<string> scanFolders = new List<string>();
        public bool forceFull;
        public Dictionary<string, string> previousHashesByGuid = new Dictionary<string, string>();
        public Dictionary<string, string> previousPathsByGuid = new Dictionary<string, string>();
        public List<string> existingRasterGuids = new List<string>();
        public Dictionary<string, List<string>> knownSpriteIdsByGuid = new Dictionary<string, List<string>>();
        public Dictionary<string, List<string>> knownFontIdsByGuid = new Dictionary<string, List<string>>();
        public Dictionary<string, List<string>> knownAtlasIdsByGuid = new Dictionary<string, List<string>>();
        public Dictionary<string, List<string>> knownPrefabIdsByGuid = new Dictionary<string, List<string>>();
        public Dictionary<string, string> knownFontIdByTmpGuid = new Dictionary<string, string>();
    }
}
