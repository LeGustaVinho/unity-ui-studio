using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;
using TMPro;
using UnityEditor;
using UnityEditor.U2D;
using UnityEngine;
using UnityEngine.Networking;
using UnityEngine.U2D;
using UnityEngine.UI;
using UnityUIStudio.Editor.Schema;

namespace UnityUIStudio.Editor.Sync
{
    /// <summary>
    /// Walks configured Unity asset folders inside Unity Editor, resolves Prefab Variants
    /// and Nested Prefabs via PrefabUtility.LoadPrefabContents, captures exact RectTransform,
    /// all 22 uGUI/TMP UI components, AND lossless unityPreservedData (custom scripts,
    /// subclasses, Animator, Shadow/Outline, persistent UnityEvents, Materials, Navigation,
    /// Tag, Layer, 3D transforms, CanvasRenderer settings) for zero-loss round-trip.
    /// </summary>
    public static class UIStudioPrefabExporter
    {
        private static readonly HashSet<string> NonBrowserImageExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".psd",
            ".psb",
            ".tga",
            ".tif",
            ".tiff"
        };

        private static readonly HashSet<string> PsdImageExtensions = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            ".psd",
            ".psb"
        };

        private static readonly HashSet<string> SkippedSerializedRoots = new HashSet<string>(StringComparer.Ordinal)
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

        private static readonly string[] KnownUnityEventProperties =
        {
            "m_OnClick",
            "m_OnValueChanged",
            "onValueChanged",
            "m_OnEndEdit",
            "m_OnSelect",
            "m_OnDeselect",
            "m_OnSubmit"
        };

        public class PushOperationHandle
        {
            private readonly UnityWebRequest _request;
            public bool IsDone { get; internal set; }
            public bool IsCancelled { get; private set; }
            public float RawMegabytes { get; internal set; }
            public float CompressedMegabytes { get; internal set; }
            public float UploadProgress => _request != null && !IsDone ? Mathf.Clamp01(_request.uploadProgress) : (IsDone ? 1f : 0f);

            internal PushOperationHandle(UnityWebRequest request)
            {
                _request = request;
            }

            public void Cancel()
            {
                if (IsDone || IsCancelled) return;
                IsCancelled = true;
                try { _request?.Abort(); } catch { /* ignore */ }
            }
        }

        public static UnitySyncCatalogDto BuildCatalog(
            string[] assetFolders,
            Func<float, string, bool> onProgress = null)
        {
            var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            var catalog = new UnitySyncCatalogDto
            {
                projectPath = projectRoot,
                syncedAt = DateTime.UtcNow.ToString("O"),
                source = "unity-editor"
            };

            var spriteIdByKey = new Dictionary<string, string>();
            var fontIdByTmpGuid = new Dictionary<string, string>();
            var validList = new List<string>();
            if (assetFolders != null)
            {
                foreach (var raw in assetFolders)
                {
                    var trimmed = (raw ?? "").Trim().TrimEnd('/', '\\');
                    if (string.IsNullOrEmpty(trimmed)) continue;
                    if (AssetDatabase.IsValidFolder(trimmed))
                    {
                        validList.Add(trimmed);
                    }
                    else
                    {
                        catalog.warnings.Add($"Folder not found in Unity project (skipped): '{trimmed}'");
                    }
                }
            }
            var validFolders = validList.Count > 0 ? validList.ToArray() : new[] { "Assets" };

            void ReportOrCancel(float progress, string status)
            {
                if (onProgress != null && onProgress(Mathf.Clamp01(progress), status))
                {
                    throw new OperationCanceledException("Sync cancelled by user.");
                }
            }

            // 1. Export Sprites with exact 9-slice spriteBorder & PPU (including multi-sprite sub-assets)
            ReportOrCancel(0.02f, "[1/3] Finding Sprites...");
            var texGuids = AssetDatabase.FindAssets("t:Sprite", validFolders).Distinct().ToArray();
            for (int i = 0; i < texGuids.Length; i++)
            {
                var guid = texGuids[i];
                var path = AssetDatabase.GUIDToAssetPath(guid);
                if (i == 0 || (i & 15) == 0 || i == texGuids.Length - 1)
                {
                    var p = 0.02f + 0.23f * ((float)(i + 1) / Math.Max(1, texGuids.Length));
                    ReportOrCancel(p, $"[1/3] Indexing Sprites ({i + 1}/{texGuids.Length}): {Path.GetFileName(path)}");
                }

                var importer = AssetImporter.GetAtPath(path) as TextureImporter;
                if (importer != null)
                {
                    if (importer.textureType != TextureImporterType.Sprite) continue;

                    if (importer.spriteImportMode == SpriteImportMode.Multiple)
                    {
                        foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(path))
                        {
                            if (obj is Sprite subSp)
                            {
                                RegisterOrResolveSprite(subSp, catalog, spriteIdByKey);
                            }
                        }
                    }
                    else
                    {
                        var sprite = AssetDatabase.LoadAssetAtPath<Sprite>(path);
                        if (sprite != null)
                        {
                            RegisterOrResolveSprite(sprite, catalog, spriteIdByKey);
                        }
                    }
                }
                else
                {
                    // Non-TextureImporter sprite sources (e.g. Unity 2D PSD Importer ScriptedImporter for .psd/.psb)
                    foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(path))
                    {
                        if (obj is Sprite subSp)
                        {
                            RegisterOrResolveSprite(subSp, catalog, spriteIdByKey);
                        }
                    }
                }
            }

            // 2. Export Fonts (.ttf/.otf + linked TMP_FontAsset GUID)
            ReportOrCancel(0.26f, "[2/3] Indexing Fonts & TMP Font Assets...");
            var tmpGuids = AssetDatabase.FindAssets("t:TMP_FontAsset", validFolders).Distinct().ToArray();
            var tmpAssetBySourceFontGuid = new Dictionary<string, string>();
            for (int i = 0; i < tmpGuids.Length; i++)
            {
                var tmpGuid = tmpGuids[i];
                var tmpPath = AssetDatabase.GUIDToAssetPath(tmpGuid);
                if ((i & 7) == 0)
                {
                    ReportOrCancel(0.26f + 0.04f * ((float)(i + 1) / Math.Max(1, tmpGuids.Length)),
                        $"[2/3] Linking TMP Fonts ({i + 1}/{tmpGuids.Length}): {Path.GetFileName(tmpPath)}");
                }
                var tmpAsset = AssetDatabase.LoadAssetAtPath<TMP_FontAsset>(tmpPath);
                if (tmpAsset != null && tmpAsset.sourceFontFile != null)
                {
                    var fontPath = AssetDatabase.GetAssetPath(tmpAsset.sourceFontFile);
                    var fontGuid = AssetDatabase.AssetPathToGUID(fontPath);
                    if (!string.IsNullOrEmpty(fontGuid))
                    {
                        tmpAssetBySourceFontGuid[fontGuid] = tmpGuid;
                    }
                }
            }

            var fontGuids = AssetDatabase.FindAssets("t:Font", validFolders).Distinct().ToArray();
            for (int i = 0; i < fontGuids.Length; i++)
            {
                var guid = fontGuids[i];
                var path = AssetDatabase.GUIDToAssetPath(guid);
                var ext = Path.GetExtension(path).ToLowerInvariant();
                if (ext != ".ttf" && ext != ".otf") continue;

                var id = $"unity_font_{guid}";
                tmpAssetBySourceFontGuid.TryGetValue(guid, out var tmpGuid);
                if (!string.IsNullOrEmpty(tmpGuid))
                {
                    fontIdByTmpGuid[tmpGuid] = id;
                }

                var baseName = Path.GetFileNameWithoutExtension(path);
                catalog.fonts.Add(new FontAssetDto
                {
                    id = id,
                    name = baseName,
                    familyName = SanitizeFamilyName(baseName),
                    path = path,
                    format = ext == ".otf" ? "otf" : "ttf",
                    unityFontGuid = guid,
                    unityTmpFontAssetGuid = tmpGuid,
                    unityAssetPath = path,
                    source = "unity-sync"
                });
            }

            // Also index any TMP_FontAsset inside validFolders even if its source TTF is elsewhere
            foreach (var tmpGuid in tmpGuids)
            {
                if (fontIdByTmpGuid.ContainsKey(tmpGuid)) continue;
                var tmpPath = AssetDatabase.GUIDToAssetPath(tmpGuid);
                var tmpAsset = AssetDatabase.LoadAssetAtPath<TMP_FontAsset>(tmpPath);
                if (tmpAsset != null)
                {
                    RegisterOrResolveFont(tmpAsset, catalog, fontIdByTmpGuid);
                }
            }

            // 2.5 Export SpriteAtlases (.spriteatlas / .spriteatlasv2) & resolve all packed source sprites
            ReportOrCancel(0.31f, "[2/3] Indexing SpriteAtlases...");
            var atlasGuids = AssetDatabase.FindAssets("t:SpriteAtlas", validFolders).Distinct().ToArray();
            for (int i = 0; i < atlasGuids.Length; i++)
            {
                var atlasGuid = atlasGuids[i];
                var atlasPath = AssetDatabase.GUIDToAssetPath(atlasGuid);
                if (string.IsNullOrEmpty(atlasPath)) continue;

                var atlas = AssetDatabase.LoadAssetAtPath<SpriteAtlas>(atlasPath);
                if (atlas == null) continue;

                var memberIds = new HashSet<string>(StringComparer.Ordinal);

                UnityEngine.Object[] packables = null;
                try
                {
                    packables = atlas.GetPackables();
                }
                catch
                {
                    // Fallback for SpriteAtlasV2 if GetPackables throws
                    try
                    {
                        var v2 = SpriteAtlasAsset.Load(atlasPath);
                        if (v2 != null)
                        {
                            // SpriteAtlasAsset has no direct public GetPackables in all Unity versions; handled below via SerializedObject
                        }
                    }
                    catch { /* ignore */ }
                }

                if (packables != null)
                {
                    foreach (var obj in packables)
                    {
                        CollectSpritesFromPackable(obj, catalog, spriteIdByKey, memberIds);
                    }
                }

                // Also inspect SerializedObject for m_PackedSprites & m_MasterAtlas (covers both v1 & v2 cleanly)
                string masterAtlasId = null;
                try
                {
                    var so = new SerializedObject(atlas);
                    var masterProp = so.FindProperty("m_MasterAtlas");
                    if (masterProp != null && masterProp.objectReferenceValue is SpriteAtlas masterAtlas)
                    {
                        var masterPath = AssetDatabase.GetAssetPath(masterAtlas);
                        var masterGuid = AssetDatabase.AssetPathToGUID(masterPath);
                        if (!string.IsNullOrEmpty(masterGuid))
                        {
                            masterAtlasId = $"unity_atlas_{masterGuid}";
                        }
                    }

                    var packedProp = so.FindProperty("m_PackedSprites");
                    if (packedProp != null && packedProp.isArray)
                    {
                        for (int k = 0; k < packedProp.arraySize; k++)
                        {
                            var elem = packedProp.GetArrayElementAtIndex(k);
                            if (elem?.objectReferenceValue is Sprite packedSp)
                            {
                                var sid = RegisterOrResolveSprite(packedSp, catalog, spriteIdByKey);
                                if (!string.IsNullOrEmpty(sid)) memberIds.Add(sid);
                            }
                        }
                    }
                }
                catch { /* ignore serialized fallback errors */ }

                var spriteNameLookup = catalog.sprites.ToDictionary(s => s.id, s => s.name);
                var sortedMembers = memberIds
                    .OrderBy(id => spriteNameLookup.TryGetValue(id, out var n) ? n : id, StringComparer.OrdinalIgnoreCase)
                    .ToList();

                catalog.spriteAtlases.Add(new SpriteAtlasAssetDto
                {
                    id = $"unity_atlas_{atlasGuid}",
                    name = !string.IsNullOrEmpty(atlas.name) ? atlas.name : Path.GetFileNameWithoutExtension(atlasPath),
                    path = atlasPath,
                    unityGuid = atlasGuid,
                    unityAssetPath = atlasPath,
                    spriteIds = sortedMembers,
                    isVariant = atlas.isVariant ? (bool?)true : null,
                    masterAtlasId = masterAtlasId,
                    source = "unity-sync"
                });
            }

            // 3. Export Resolved UI Prefabs (Variants & Nested Prefabs resolved by Unity!)
            ReportOrCancel(0.35f, "[3/3] Discovering UI Prefabs...");
            var prefabGuids = AssetDatabase.FindAssets("t:Prefab", validFolders).Distinct().ToArray();
            for (int i = 0; i < prefabGuids.Length; i++)
            {
                var guid = prefabGuids[i];
                var path = AssetDatabase.GUIDToAssetPath(guid);
                var p = 0.35f + 0.63f * ((float)(i + 1) / Math.Max(1, prefabGuids.Length));
                ReportOrCancel(p, $"[3/3] Exporting UI Prefabs ({i + 1}/{prefabGuids.Length} scanned, {catalog.prefabs.Count} UI): {Path.GetFileName(path)}");

                var prefabRoot = AssetDatabase.LoadAssetAtPath<GameObject>(path);
                if (prefabRoot == null) continue;
                bool hasUiRoot = prefabRoot.GetComponent<RectTransform>() != null ||
                                 prefabRoot.GetComponentInChildren<Canvas>(true) != null;
                if (!hasUiRoot) continue;

                GameObject loaded = null;
                try
                {
                    loaded = PrefabUtility.LoadPrefabContents(path);
                    var dto = SerializePrefab(loaded, guid, path, catalog, spriteIdByKey, fontIdByTmpGuid);
                    if (dto != null)
                    {
                        catalog.prefabs.Add(dto);
                    }
                }
                catch (Exception ex)
                {
                    catalog.warnings.Add($"Failed exporting prefab {path}: {ex.Message}");
                }
                finally
                {
                    if (loaded != null)
                    {
                        PrefabUtility.UnloadPrefabContents(loaded);
                    }
                }
            }

            // 3.5 Synthesize virtual SpriteAtlas entries for multi-layer .psd/.psb files so layers are browsable in Studio
            var existingAtlasIds = new HashSet<string>(catalog.spriteAtlases.Select(a => a.id), StringComparer.Ordinal);
            var psdGroups = catalog.sprites
                .Where(s => !string.IsNullOrEmpty(s.unityGuid) &&
                            !string.IsNullOrEmpty(s.unityAssetPath) &&
                            PsdImageExtensions.Contains(Path.GetExtension(s.unityAssetPath)))
                .GroupBy(s => s.unityGuid, StringComparer.OrdinalIgnoreCase);

            foreach (var grp in psdGroups)
            {
                var members = grp.ToList();
                if (members.Count <= 1) continue;
                var atlasId = $"unity_psd_{grp.Key}";
                if (existingAtlasIds.Contains(atlasId)) continue;
                var assetPath = members[0].unityAssetPath;
                catalog.spriteAtlases.Add(new SpriteAtlasAssetDto
                {
                    id = atlasId,
                    name = Path.GetFileNameWithoutExtension(assetPath),
                    path = assetPath,
                    unityGuid = grp.Key,
                    unityAssetPath = assetPath,
                    spriteIds = members
                        .OrderBy(m => m.name, StringComparer.OrdinalIgnoreCase)
                        .ThenBy(m => m.id, StringComparer.Ordinal)
                        .Select(m => m.id)
                        .ToList(),
                    source = "unity-sync"
                });
                existingAtlasIds.Add(atlasId);
            }

            ReportOrCancel(1f, $"Catalog ready: {catalog.sprites.Count} sprites, {catalog.spriteAtlases.Count} atlases, {catalog.fonts.Count} fonts, {catalog.prefabs.Count} UI prefabs.");
            return catalog;
        }

        private static void CollectSpritesFromPackable(
            UnityEngine.Object packable,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey,
            HashSet<string> memberIds)
        {
            if (packable == null) return;

            if (packable is Sprite directSp)
            {
                var sid = RegisterOrResolveSprite(directSp, catalog, spriteIdByKey);
                if (!string.IsNullOrEmpty(sid)) memberIds.Add(sid);
                return;
            }

            var path = AssetDatabase.GetAssetPath(packable);
            if (string.IsNullOrEmpty(path)) return;

            if (AssetDatabase.IsValidFolder(path))
            {
                var folderSpriteGuids = AssetDatabase.FindAssets("t:Sprite", new[] { path }).Distinct();
                foreach (var guid in folderSpriteGuids)
                {
                    var spPath = AssetDatabase.GUIDToAssetPath(guid);
                    if (string.IsNullOrEmpty(spPath)) continue;
                    RegisterAllSpritesAtPath(spPath, catalog, spriteIdByKey, memberIds);
                }
                return;
            }

            if (packable is Texture2D)
            {
                RegisterAllSpritesAtPath(path, catalog, spriteIdByKey, memberIds);
            }
        }

        private static void RegisterAllSpritesAtPath(
            string assetPath,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey,
            HashSet<string> memberIds)
        {
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            if (importer == null || importer.spriteImportMode == SpriteImportMode.Multiple)
            {
                foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(assetPath))
                {
                    if (obj is Sprite subSp)
                    {
                        var sid = RegisterOrResolveSprite(subSp, catalog, spriteIdByKey);
                        if (!string.IsNullOrEmpty(sid)) memberIds.Add(sid);
                    }
                }
            }
            else
            {
                var sp = AssetDatabase.LoadAssetAtPath<Sprite>(assetPath);
                if (sp != null)
                {
                    var sid = RegisterOrResolveSprite(sp, catalog, spriteIdByKey);
                    if (!string.IsNullOrEmpty(sid)) memberIds.Add(sid);
                }
            }
        }

        /// <summary>
        /// Exports a single Unity Prefab asset path into a self-contained catalog (useful for targeted sync or tests).
        /// </summary>
        public static UnitySyncCatalogDto ExportSinglePrefab(string prefabAssetPath)
        {
            var projectRoot = Path.GetFullPath(Path.Combine(Application.dataPath, ".."));
            var catalog = new UnitySyncCatalogDto
            {
                projectPath = projectRoot,
                syncedAt = DateTime.UtcNow.ToString("O"),
                source = "unity-editor"
            };
            var spriteIdByKey = new Dictionary<string, string>();
            var fontIdByTmpGuid = new Dictionary<string, string>();
            var guid = AssetDatabase.AssetPathToGUID(prefabAssetPath);
            if (string.IsNullOrEmpty(guid)) return catalog;

            GameObject loaded = null;
            try
            {
                loaded = PrefabUtility.LoadPrefabContents(prefabAssetPath);
                var dto = SerializePrefab(loaded, guid, prefabAssetPath, catalog, spriteIdByKey, fontIdByTmpGuid);
                if (dto != null) catalog.prefabs.Add(dto);
            }
            catch (Exception ex)
            {
                catalog.warnings.Add($"Failed exporting prefab {prefabAssetPath}: {ex.Message}");
            }
            finally
            {
                if (loaded != null) PrefabUtility.UnloadPrefabContents(loaded);
            }
            return catalog;
        }

        private static bool IsBuiltinAssetPath(string assetPath) =>
            !string.IsNullOrEmpty(assetPath) &&
            (assetPath.StartsWith("Resources/unity_builtin_extra", StringComparison.OrdinalIgnoreCase) ||
             assetPath.StartsWith("Library/unity default resources", StringComparison.OrdinalIgnoreCase));

        private static string RegisterOrResolveSprite(
            Sprite sp,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey)
        {
            if (sp == null) return null;

            var assetPath = AssetDatabase.GetAssetPath(sp) ?? "";
            var guid = AssetDatabase.AssetPathToGUID(assetPath) ?? "";
            var isBuiltin = IsBuiltinAssetPath(assetPath) || string.IsNullOrEmpty(guid);
            var importer = !isBuiltin ? AssetImporter.GetAtPath(assetPath) as TextureImporter : null;
            // Treat both TextureImporter Multi-Sprite sheets AND non-TextureImporter multi-subasset files (e.g. .psb/.psd) as multi-sprite!
            var isMulti = !isBuiltin && (importer == null || importer.spriteImportMode == SpriteImportMode.Multiple);

            long localId = 0;
            bool hasLocalId = !isBuiltin && AssetDatabase.TryGetGUIDAndLocalFileIdentifier(sp, out _, out localId) && localId != 0;

            var subName = isBuiltin
                ? sp.name
                : (isMulti ? (hasLocalId ? $"{sp.name}#{localId.ToString(CultureInfo.InvariantCulture)}" : sp.name) : null);

            var key = isBuiltin
                ? $"builtin::{sp.name}"
                : (isMulti ? (hasLocalId ? $"{guid}::{localId.ToString(CultureInfo.InvariantCulture)}" : $"{guid}::{sp.name}") : guid);

            if (spriteIdByKey.TryGetValue(key, out var existingId))
            {
                return existingId;
            }

            var id = isBuiltin
                ? $"unity_builtin_spr_{SanitizeFamilyName(sp.name)}"
                : (isMulti ? $"unity_spr_{guid}_{SanitizeFamilyName(sp.name)}_{(hasLocalId ? localId.ToString(CultureInfo.InvariantCulture) : "0")}" : $"unity_spr_{guid}");

            spriteIdByKey[key] = id;

            int width = sp.rect.width > 0 ? Mathf.RoundToInt(sp.rect.width) : (sp.texture != null ? sp.texture.width : 0);
            int height = sp.rect.height > 0 ? Mathf.RoundToInt(sp.rect.height) : (sp.texture != null ? sp.texture.height : 0);

            SpriteRectDto spriteRect = null;
            if (!isBuiltin && sp.texture != null && sp.rect.width > 0 && sp.rect.height > 0 &&
                (sp.rect.x > 0.5f || sp.rect.y > 0.5f ||
                 sp.rect.width < sp.texture.width - 0.5f ||
                 sp.rect.height < sp.texture.height - 0.5f))
            {
                // Convert Unity bottom-left rect to top-left CSS/SVG pixel coordinates
                float topY = Mathf.Max(0f, sp.texture.height - (sp.rect.y + sp.rect.height));
                spriteRect = new SpriteRectDto
                {
                    x = Vec2Dto.SafeFloat(sp.rect.x),
                    y = Vec2Dto.SafeFloat(topY),
                    width = Vec2Dto.SafeFloat(sp.rect.width),
                    height = Vec2Dto.SafeFloat(sp.rect.height),
                    textureWidth = sp.texture.width,
                    textureHeight = sp.texture.height
                };
            }

            catalog.sprites.Add(new SpriteAssetDto
            {
                id = id,
                name = !string.IsNullOrEmpty(sp.name) ? sp.name : Path.GetFileNameWithoutExtension(assetPath),
                path = assetPath,
                unityGuid = isBuiltin ? null : guid,
                unityAssetPath = assetPath,
                unitySpriteName = subName,
                spriteRect = spriteRect,
                width = width,
                height = height,
                pixelsPerUnit = sp.pixelsPerUnit > 0 ? sp.pixelsPerUnit : 100f,
                border = NineSliceBorderDto.From(sp.border),
                pivot = Vec2Dto.From(new Vector2(
                    sp.rect.width > 0 ? sp.pivot.x / sp.rect.width : 0.5f,
                    sp.rect.height > 0 ? sp.pivot.y / sp.rect.height : 0.5f)),
                source = "unity-sync"
            });

            return id;
        }

        private static string RegisterOrResolveTexture(
            Texture tex,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey)
        {
            if (tex == null) return null;

            var assetPath = AssetDatabase.GetAssetPath(tex) ?? "";
            var guid = AssetDatabase.AssetPathToGUID(assetPath) ?? "";
            var isBuiltin = IsBuiltinAssetPath(assetPath) || string.IsNullOrEmpty(guid);

            // Reuse existing sprite entry if this texture is already indexed by GUID as a Single sprite
            if (!isBuiltin && spriteIdByKey.TryGetValue(guid, out var existingSpriteId))
            {
                return existingSpriteId;
            }

            var key = isBuiltin ? $"builtin_tex::{tex.name}" : $"tex::{guid}";
            if (spriteIdByKey.TryGetValue(key, out var existingTexId))
            {
                return existingTexId;
            }

            var id = isBuiltin
                ? $"unity_builtin_tex_{SanitizeFamilyName(tex.name)}"
                : $"unity_tex_{guid}";
            spriteIdByKey[key] = id;

            catalog.sprites.Add(new SpriteAssetDto
            {
                id = id,
                name = !string.IsNullOrEmpty(tex.name) ? tex.name : Path.GetFileNameWithoutExtension(assetPath),
                path = assetPath,
                unityGuid = isBuiltin ? null : guid,
                unityAssetPath = assetPath,
                unitySpriteName = isBuiltin ? tex.name : null,
                width = tex.width,
                height = tex.height,
                pixelsPerUnit = 100f,
                border = new NineSliceBorderDto(),
                pivot = new Vec2Dto { x = 0.5f, y = 0.5f },
                source = "unity-sync"
            });

            return id;
        }

        private static string RegisterOrResolveFont(
            TMP_FontAsset tmpFont,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> fontIdByTmpGuid)
        {
            if (tmpFont == null) return null;

            var tmpPath = AssetDatabase.GetAssetPath(tmpFont) ?? "";
            var tmpGuid = AssetDatabase.AssetPathToGUID(tmpPath);
            if (string.IsNullOrEmpty(tmpGuid)) return null;

            if (fontIdByTmpGuid.TryGetValue(tmpGuid, out var existingId))
            {
                return existingId;
            }

            string sourceFontPath = null;
            string sourceFontGuid = null;
            string format = "ttf";
            if (tmpFont.sourceFontFile != null)
            {
                sourceFontPath = AssetDatabase.GetAssetPath(tmpFont.sourceFontFile);
                if (!string.IsNullOrEmpty(sourceFontPath))
                {
                    sourceFontGuid = AssetDatabase.AssetPathToGUID(sourceFontPath);
                    var ext = Path.GetExtension(sourceFontPath).ToLowerInvariant();
                    if (ext == ".otf") format = "otf";
                }
            }

            var id = $"unity_font_tmp_{tmpGuid}";
            fontIdByTmpGuid[tmpGuid] = id;

            var displayName = !string.IsNullOrEmpty(tmpFont.name) ? tmpFont.name : Path.GetFileNameWithoutExtension(tmpPath);
            catalog.fonts.Add(new FontAssetDto
            {
                id = id,
                name = displayName,
                familyName = SanitizeFamilyName(displayName),
                path = !string.IsNullOrEmpty(sourceFontPath) ? sourceFontPath : tmpPath,
                format = format,
                unityFontGuid = string.IsNullOrEmpty(sourceFontGuid) ? null : sourceFontGuid,
                unityTmpFontAssetGuid = tmpGuid,
                unityAssetPath = !string.IsNullOrEmpty(sourceFontPath) ? sourceFontPath : tmpPath,
                source = "unity-sync"
            });

            return id;
        }

        private static PrefabAssetDto SerializePrefab(
            GameObject root,
            string prefabGuid,
            string assetPath,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey,
            Dictionary<string, string> fontIdByTmpGuid)
        {
            var warnings = new List<string>();
            var transformToId = new Dictionary<Transform, string>();
            int counter = 0;

            bool IsTransientEditorChild(Transform child) =>
                child == null || (child.gameObject.hideFlags & HideFlags.DontSaveInEditor) != 0;

            void AssignIds(Transform tr)
            {
                transformToId[tr] = $"up_{prefabGuid.Substring(0, Math.Min(8, prefabGuid.Length))}_{counter++}";
                for (int i = 0; i < tr.childCount; i++)
                {
                    var child = tr.GetChild(i);
                    if (IsTransientEditorChild(child)) continue;
                    AssignIds(child);
                }
            }
            AssignIds(root.transform);

            var inputTextComponents = new HashSet<TMP_Text>();
            foreach (var inp in root.GetComponentsInChildren<TMP_InputField>(true))
            {
                if (inp != null && inp.textComponent != null)
                {
                    inputTextComponents.Add(inp.textComponent);
                }
            }

            var nodes = new Dictionary<string, UINodeDto>();
            void Walk(Transform tr, string parentId, string hierarchyPath)
            {
                var nodeId = transformToId[tr];
                var rt = tr as RectTransform;
                var go = tr.gameObject;

                var preserved = new UnityPreservedNodeDataDto();
                bool hasPreserved = false;

                if (!string.Equals(go.tag, "Untagged", StringComparison.Ordinal))
                {
                    preserved.tag = go.tag;
                    hasPreserved = true;
                }
                if (go.layer != 5)
                {
                    preserved.layer = go.layer;
                    hasPreserved = true;
                }
                var staticFlags = (int)GameObjectUtility.GetStaticEditorFlags(go);
                if (staticFlags != 0)
                {
                    preserved.staticEditorFlags = staticFlags;
                    hasPreserved = true;
                }

                var cr = go.GetComponent<CanvasRenderer>();
                if (cr != null)
                {
                    preserved.hasCanvasRenderer = true;
                    preserved.cullTransparentMesh = cr.cullTransparentMesh;
                    hasPreserved = true;
                }

                RectTransformDto rtDto;
                if (rt != null)
                {
                    rtDto = new RectTransformDto
                    {
                        anchorMin = Vec2Dto.From(rt.anchorMin),
                        anchorMax = Vec2Dto.From(rt.anchorMax),
                        anchoredPosition = Vec2Dto.From(rt.anchoredPosition),
                        sizeDelta = Vec2Dto.From(rt.sizeDelta),
                        pivot = Vec2Dto.From(rt.pivot),
                        rotationZ = rt.localEulerAngles.z,
                        scale = new Vec2Dto { x = rt.localScale.x, y = rt.localScale.y }
                    };

                    if (Mathf.Abs(rt.localPosition.z) > 0.0001f)
                    {
                        preserved.localPositionZ = rt.localPosition.z;
                        hasPreserved = true;
                    }
                }
                else
                {
                    // Non-RectTransform node (e.g. root controller wrapping a Canvas, or ParticleSystem/Audio anchor).
                    // If it wraps RectTransform children, give it full-stretch web layout bounds so child UI renders
                    // at full canvas size in the Web Editor, while preserved.isNonRectTransform keeps Unity round-trip lossless.
                    bool wrapsUiChildren = tr.GetComponentInChildren<RectTransform>(true) != null;
                    rtDto = new RectTransformDto
                    {
                        anchorMin = wrapsUiChildren ? new Vec2Dto { x = 0f, y = 0f } : new Vec2Dto { x = 0.5f, y = 0.5f },
                        anchorMax = wrapsUiChildren ? new Vec2Dto { x = 1f, y = 1f } : new Vec2Dto { x = 0.5f, y = 0.5f },
                        anchoredPosition = wrapsUiChildren ? new Vec2Dto { x = 0f, y = 0f } : new Vec2Dto { x = tr.localPosition.x, y = tr.localPosition.y },
                        sizeDelta = new Vec2Dto { x = 0f, y = 0f },
                        pivot = new Vec2Dto { x = 0.5f, y = 0.5f },
                        rotationZ = tr.localEulerAngles.z,
                        scale = new Vec2Dto { x = tr.localScale.x, y = tr.localScale.y }
                    };
                    preserved.isNonRectTransform = true;
                    preserved.localPosition = Vec3Dto.From(tr.localPosition);
                    hasPreserved = true;
                }

                var euler = tr.localEulerAngles;
                if (Mathf.Abs(Mathf.DeltaAngle(0f, euler.x)) > 0.001f)
                {
                    preserved.localRotationX = euler.x;
                    hasPreserved = true;
                }
                if (Mathf.Abs(Mathf.DeltaAngle(0f, euler.y)) > 0.001f)
                {
                    preserved.localRotationY = euler.y;
                    hasPreserved = true;
                }
                if (Mathf.Abs(tr.localScale.z - 1f) > 0.0001f)
                {
                    preserved.localScaleZ = tr.localScale.z;
                    hasPreserved = true;
                }

                var nodeDto = new UINodeDto
                {
                    id = nodeId,
                    name = go.name,
                    active = go.activeSelf,
                    parentId = parentId,
                    rectTransform = rtDto
                };

                bool componentsAddedPreserved = ExtractComponents(
                    go,
                    nodeDto,
                    preserved,
                    transformToId,
                    catalog,
                    spriteIdByKey,
                    fontIdByTmpGuid,
                    inputTextComponents);

                if (hasPreserved || componentsAddedPreserved)
                {
                    preserved.unitySourcePath = hierarchyPath;
                    nodeDto.unityPreservedData = preserved;
                }

                for (int i = 0; i < tr.childCount; i++)
                {
                    var child = tr.GetChild(i);
                    if (IsTransientEditorChild(child)) continue;
                    nodeDto.childrenIds.Add(transformToId[child]);
                    Walk(child, nodeId, string.IsNullOrEmpty(hierarchyPath) ? child.name : $"{hierarchyPath}/{child.name}");
                }
                nodes[nodeId] = nodeDto;
            }

            Walk(root.transform, null, "");

            var parts = assetPath.Split('/');
            var category = parts.Length >= 3 ? parts[parts.Length - 3] : "Unity Prefabs";

            return new PrefabAssetDto
            {
                id = $"unity_prefab_{prefabGuid}",
                name = Path.GetFileNameWithoutExtension(assetPath),
                category = category,
                source = "unity-sync",
                unityPrefabGuid = prefabGuid,
                unityAssetPath = assetPath,
                rootNodeId = transformToId[root.transform],
                nodes = nodes,
                importWarnings = warnings.Count > 0 ? warnings : null
            };
        }

        private static bool ExtractComponents(
            GameObject go,
            UINodeDto nodeDto,
            UnityPreservedNodeDataDto preserved,
            Dictionary<Transform, string> transformToId,
            UnitySyncCatalogDto catalog,
            Dictionary<string, string> spriteIdByKey,
            Dictionary<string, string> fontIdByTmpGuid,
            HashSet<TMP_Text> inputTextComponents)
        {
            string ResolveNodeId(Component comp) =>
                comp != null && transformToId.TryGetValue(comp.transform, out var id) ? id : null;

            string ResolveSpriteId(Sprite sp) => RegisterOrResolveSprite(sp, catalog, spriteIdByKey);
            string ResolveTextureId(Texture tx) => RegisterOrResolveTexture(tx, catalog, spriteIdByKey);

            var handledComponents = new HashSet<Component>();
            bool hasPreserved = false;

            void RecordSupportedExtra(string studioType, Component comp, Type expectedBaseType)
            {
                if (comp == null) return;
                handledComponents.Add(comp);

                var json = EditorJsonUtility.ToJson(comp);
                var refs = ExtractObjectRefs(comp, transformToId);
                var actualType = comp.GetType();
                bool isSubclass = actualType != expectedBaseType;

                if (preserved.supportedComponentExtras == null)
                {
                    preserved.supportedComponentExtras = new Dictionary<string, UnitySupportedComponentExtraDto>();
                }
                preserved.supportedComponentExtras[studioType] = new UnitySupportedComponentExtraDto
                {
                    actualTypeName = isSubclass ? actualType.AssemblyQualifiedName : null,
                    scriptGuid = isSubclass ? GetScriptGuid(comp) : null,
                    serializedJson = json,
                    objectRefs = refs.Count > 0 ? refs : null
                };
                hasPreserved = true;

                // Record lightweight persistent UnityEvent summary for UI Studio Inspector visibility
                CollectUnityEventSummaries(studioType, comp, preserved);
            }

            // 1. Image
            var img = go.GetComponent<Image>();
            if (img != null)
            {
                var resolvedSpriteId = ResolveSpriteId(img.sprite);
                string resolvedAtlasId = null;
                if (!string.IsNullOrEmpty(resolvedSpriteId) && catalog.spriteAtlases != null)
                {
                    foreach (var atlasDto in catalog.spriteAtlases)
                    {
                        if (atlasDto.spriteIds != null && atlasDto.spriteIds.Contains(resolvedSpriteId))
                        {
                            resolvedAtlasId = atlasDto.id;
                            break;
                        }
                    }
                }
                var imgObj = JObject.FromObject(new
                {
                    type = "Image",
                    enabled = img.enabled,
                    spriteId = resolvedSpriteId,
                    color = RgbaDto.From(img.color),
                    imageType = img.type.ToString(),
                    preserveAspect = img.preserveAspect,
                    fillCenter = img.fillCenter,
                    pixelsPerUnitMultiplier = img.pixelsPerUnitMultiplier > 0 ? img.pixelsPerUnitMultiplier : 1f,
                    fillMethod = img.fillMethod.ToString(),
                    fillOrigin = img.fillOrigin,
                    fillAmount = img.fillAmount,
                    fillClockwise = img.fillClockwise,
                    raycastTarget = img.raycastTarget,
                    maskable = img.maskable
                });
                if (!string.IsNullOrEmpty(resolvedAtlasId))
                {
                    imgObj["spriteAtlasId"] = resolvedAtlasId;
                }
                nodeDto.components.Add(imgObj);
                RecordSupportedExtra("Image", img, typeof(Image));
            }

            // 2. RawImage
            var rawImg = go.GetComponent<RawImage>();
            if (rawImg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "RawImage",
                    enabled = rawImg.enabled,
                    textureId = ResolveTextureId(rawImg.texture),
                    color = RgbaDto.From(rawImg.color),
                    uvRect = new
                    {
                        x = rawImg.uvRect.x,
                        y = rawImg.uvRect.y,
                        width = rawImg.uvRect.width,
                        height = rawImg.uvRect.height
                    },
                    raycastTarget = rawImg.raycastTarget,
                    maskable = rawImg.maskable
                }));
                RecordSupportedExtra("RawImage", rawImg, typeof(RawImage));
            }

            // 3. TMP_Text
            var tmp = go.GetComponent<TMP_Text>();
            if (tmp != null)
            {
                string fontId = RegisterOrResolveFont(tmp.font, catalog, fontIdByTmpGuid);

                float outlineWidth = 0f;
                Color outlineColor = Color.black;
                var sharedMat = tmp.fontSharedMaterial;
                if (sharedMat != null && sharedMat.HasProperty(ShaderUtilities.ID_OutlineWidth))
                {
                    outlineWidth = sharedMat.GetFloat(ShaderUtilities.ID_OutlineWidth);
                    if (sharedMat.HasProperty(ShaderUtilities.ID_OutlineColor))
                    {
                        outlineColor = sharedMat.GetColor(ShaderUtilities.ID_OutlineColor);
                    }
                }

                var exportedText = tmp.text ?? "";
                if (inputTextComponents != null &&
                    inputTextComponents.Contains(tmp) &&
                    exportedText.EndsWith("\u200B", StringComparison.Ordinal))
                {
                    exportedText = exportedText.Substring(0, exportedText.Length - 1);
                }

                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "TMP_Text",
                    enabled = tmp.enabled,
                    text = exportedText,
                    fontId,
                    fontSize = tmp.fontSize > 0 ? tmp.fontSize : 36f,
                    fontStyle = new
                    {
                        bold = (tmp.fontStyle & FontStyles.Bold) != 0,
                        italic = (tmp.fontStyle & FontStyles.Italic) != 0,
                        underline = (tmp.fontStyle & FontStyles.Underline) != 0,
                        strikethrough = (tmp.fontStyle & FontStyles.Strikethrough) != 0,
                        upperCase = (tmp.fontStyle & FontStyles.UpperCase) != 0,
                        lowerCase = (tmp.fontStyle & FontStyles.LowerCase) != 0,
                        smallCaps = (tmp.fontStyle & FontStyles.SmallCaps) != 0
                    },
                    color = RgbaDto.From(tmp.color),
                    horizontalAlignment = MapTmpHAlign(tmp.horizontalAlignment),
                    verticalAlignment = MapTmpVAlign(tmp.verticalAlignment),
                    wordWrapping = tmp.textWrappingMode == TextWrappingModes.Normal || tmp.textWrappingMode == TextWrappingModes.PreserveWhitespace,
                    textWrappingMode = tmp.textWrappingMode.ToString(),
                    overflowMode = MapTmpOverflow(tmp.overflowMode),
                    characterSpacing = tmp.characterSpacing,
                    lineSpacing = tmp.lineSpacing,
                    autoSize = tmp.enableAutoSizing,
                    fontSizeMin = tmp.fontSizeMin >= 0 ? tmp.fontSizeMin : 18f,
                    fontSizeMax = tmp.fontSizeMax >= 0 ? tmp.fontSizeMax : 72f,
                    outlineWidth = Mathf.Clamp01(outlineWidth),
                    outlineColor = RgbaDto.From(outlineColor),
                    margin = new
                    {
                        left = Vec2Dto.SafeFloat(tmp.margin.x),
                        top = Vec2Dto.SafeFloat(tmp.margin.y),
                        right = Vec2Dto.SafeFloat(tmp.margin.z),
                        bottom = Vec2Dto.SafeFloat(tmp.margin.w)
                    },
                    richText = tmp.richText,
                    raycastTarget = tmp.raycastTarget
                }));
                RecordSupportedExtra("TMP_Text", tmp, typeof(TextMeshProUGUI));
            }

            // 4. Button
            var btn = go.GetComponent<Button>();
            if (btn != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "Button",
                    enabled = btn.enabled,
                    interactable = btn.interactable,
                    transition = MapSelectableTransition(btn.transition),
                    targetGraphicNodeId = ResolveNodeId(btn.targetGraphic),
                    colors = SerializeColorBlock(btn.colors),
                    spriteState = SerializeSpriteState(btn.spriteState, ResolveSpriteId)
                }));
                RecordSupportedExtra("Button", btn, typeof(Button));
            }

            // 5. Toggle
            var toggle = go.GetComponent<Toggle>();
            if (toggle != null)
            {
                var tglObj = JObject.FromObject(new
                {
                    type = "Toggle",
                    enabled = toggle.enabled,
                    interactable = toggle.interactable,
                    isOn = toggle.isOn,
                    transition = MapSelectableTransition(toggle.transition),
                    targetGraphicNodeId = ResolveNodeId(toggle.targetGraphic),
                    graphicNodeId = ResolveNodeId(toggle.graphic),
                    toggleGroupNodeId = ResolveNodeId(toggle.group),
                    colors = SerializeColorBlock(toggle.colors),
                    spriteState = SerializeSpriteState(toggle.spriteState, ResolveSpriteId)
                });
                if (toggle.group != null)
                {
                    tglObj["toggleGroupName"] = toggle.group.name;
                }
                nodeDto.components.Add(tglObj);
                RecordSupportedExtra("Toggle", toggle, typeof(Toggle));
            }

            // 6. ToggleGroup
            var toggleGroup = go.GetComponent<ToggleGroup>();
            if (toggleGroup != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "ToggleGroup",
                    enabled = toggleGroup.enabled,
                    allowSwitchOff = toggleGroup.allowSwitchOff
                }));
                RecordSupportedExtra("ToggleGroup", toggleGroup, typeof(ToggleGroup));
            }

            // 7. Slider
            var slider = go.GetComponent<Slider>();
            if (slider != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "Slider",
                    enabled = slider.enabled,
                    interactable = slider.interactable,
                    direction = slider.direction.ToString(),
                    minValue = slider.minValue,
                    maxValue = slider.maxValue,
                    value = slider.value,
                    wholeNumbers = slider.wholeNumbers,
                    fillRectNodeId = ResolveNodeId(slider.fillRect),
                    handleRectNodeId = ResolveNodeId(slider.handleRect),
                    transition = MapSelectableTransition(slider.transition),
                    targetGraphicNodeId = ResolveNodeId(slider.targetGraphic),
                    colors = SerializeColorBlock(slider.colors),
                    spriteState = SerializeSpriteState(slider.spriteState, ResolveSpriteId)
                }));
                RecordSupportedExtra("Slider", slider, typeof(Slider));
            }

            // 8. TMP_InputField
            var input = go.GetComponent<TMP_InputField>();
            if (input != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "TMP_InputField",
                    enabled = input.enabled,
                    interactable = input.interactable,
                    text = input.text ?? "",
                    placeholderNodeId = ResolveNodeId(input.placeholder),
                    textComponentNodeId = ResolveNodeId(input.textComponent),
                    contentType = MapInputContentType(input.contentType),
                    lineType = input.lineType.ToString(),
                    characterLimit = input.characterLimit,
                    richText = input.richText,
                    customCaretColor = input.customCaretColor,
                    caretColor = RgbaDto.From(input.caretColor),
                    selectionColor = RgbaDto.From(input.selectionColor)
                }));
                RecordSupportedExtra("TMP_InputField", input, typeof(TMP_InputField));
            }

            // 9. TMP_Dropdown
            var dropdown = go.GetComponent<TMP_Dropdown>();
            if (dropdown != null)
            {
                var options = new List<object>();
                if (dropdown.options != null)
                {
                    foreach (var opt in dropdown.options)
                    {
                        options.Add(new
                        {
                            text = opt?.text ?? "",
                            imageId = ResolveSpriteId(opt?.image)
                        });
                    }
                }
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "TMP_Dropdown",
                    enabled = dropdown.enabled,
                    interactable = dropdown.interactable,
                    templateNodeId = ResolveNodeId(dropdown.template),
                    captionTextNodeId = ResolveNodeId(dropdown.captionText),
                    captionImageNodeId = ResolveNodeId(dropdown.captionImage),
                    itemTextNodeId = ResolveNodeId(dropdown.itemText),
                    itemImageNodeId = ResolveNodeId(dropdown.itemImage),
                    value = dropdown.value,
                    options,
                    alphaFadeSpeed = dropdown.alphaFadeSpeed >= 0f ? dropdown.alphaFadeSpeed : 0.15f,
                    transition = MapSelectableTransition(dropdown.transition),
                    targetGraphicNodeId = ResolveNodeId(dropdown.targetGraphic),
                    colors = SerializeColorBlock(dropdown.colors),
                    spriteState = SerializeSpriteState(dropdown.spriteState, ResolveSpriteId)
                }));
                RecordSupportedExtra("TMP_Dropdown", dropdown, typeof(TMP_Dropdown));
            }

            // 10. Scrollbar
            var scrollbar = go.GetComponent<Scrollbar>();
            if (scrollbar != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "Scrollbar",
                    enabled = scrollbar.enabled,
                    interactable = scrollbar.interactable,
                    handleRectNodeId = ResolveNodeId(scrollbar.handleRect),
                    direction = scrollbar.direction.ToString(),
                    value = scrollbar.value,
                    size = scrollbar.size,
                    numberOfSteps = scrollbar.numberOfSteps,
                    transition = MapSelectableTransition(scrollbar.transition),
                    targetGraphicNodeId = ResolveNodeId(scrollbar.targetGraphic),
                    colors = SerializeColorBlock(scrollbar.colors),
                    spriteState = SerializeSpriteState(scrollbar.spriteState, ResolveSpriteId)
                }));
                RecordSupportedExtra("Scrollbar", scrollbar, typeof(Scrollbar));
            }

            // 11. ScrollRect
            var scroll = go.GetComponent<ScrollRect>();
            if (scroll != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "ScrollRect",
                    enabled = scroll.enabled,
                    contentNodeId = ResolveNodeId(scroll.content),
                    viewportNodeId = ResolveNodeId(scroll.viewport),
                    horizontal = scroll.horizontal,
                    vertical = scroll.vertical,
                    movementType = scroll.movementType.ToString(),
                    elasticity = scroll.elasticity,
                    inertia = scroll.inertia,
                    decelerationRate = scroll.decelerationRate,
                    scrollSensitivity = scroll.scrollSensitivity,
                    horizontalScrollbarNodeId = ResolveNodeId(scroll.horizontalScrollbar),
                    verticalScrollbarNodeId = ResolveNodeId(scroll.verticalScrollbar)
                }));
                RecordSupportedExtra("ScrollRect", scroll, typeof(ScrollRect));
            }

            // 12. RectMask2D
            var rectMask = go.GetComponent<RectMask2D>();
            if (rectMask != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "RectMask2D",
                    enabled = rectMask.enabled,
                    padding = NineSliceBorderDto.From(rectMask.padding),
                    softness = new Vec2Dto { x = rectMask.softness.x, y = rectMask.softness.y }
                }));
                RecordSupportedExtra("RectMask2D", rectMask, typeof(RectMask2D));
            }

            // 13. Mask
            var mask = go.GetComponent<Mask>();
            if (mask != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "Mask",
                    enabled = mask.enabled,
                    showMaskGraphic = mask.showMaskGraphic
                }));
                RecordSupportedExtra("Mask", mask, typeof(Mask));
            }

            // 13b. CanvasRenderer
            var cr = go.GetComponent<CanvasRenderer>();
            if (cr != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "CanvasRenderer",
                    enabled = true,
                    cullTransparentMesh = cr.cullTransparentMesh
                }));
            }

            // 14. CanvasGroup
            var cg = go.GetComponent<CanvasGroup>();
            if (cg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "CanvasGroup",
                    enabled = cg.enabled,
                    alpha = cg.alpha,
                    interactable = cg.interactable,
                    blocksRaycasts = cg.blocksRaycasts,
                    ignoreParentGroups = cg.ignoreParentGroups
                }));
                RecordSupportedExtra("CanvasGroup", cg, typeof(CanvasGroup));
            }

            // 15. Nested Canvas (Override Sorting - Advanced Mode)
            var canvas = go.GetComponent<Canvas>();
            if (canvas != null)
            {
                // Read raw serialized m_OverrideSorting & m_SortingOrder via SerializedObject because
                // Canvas.overrideSorting returns false when detached from a parent Canvas in Prefab isolation!
                var cvSo = new SerializedObject(canvas);
                bool overrideSorting = cvSo.FindProperty("m_OverrideSorting")?.boolValue ?? canvas.overrideSorting;
                int sortingOrder = cvSo.FindProperty("m_SortingOrder")?.intValue ?? canvas.sortingOrder;
                bool overridePixelPerfect = cvSo.FindProperty("m_OverridePixelPerfect")?.boolValue ?? canvas.overridePixelPerfect;
                bool pixelPerfect = cvSo.FindProperty("m_PixelPerfect")?.boolValue ?? canvas.pixelPerfect;
                int sortingLayerId = cvSo.FindProperty("m_SortingLayerID")?.intValue ?? canvas.sortingLayerID;
                string layerName = SortingLayer.IDToName(sortingLayerId);
                if (string.IsNullOrEmpty(layerName)) layerName = "Default";
                int additionalShaderChannels = cvSo.FindProperty("m_AdditionalShaderChannelsFlag")?.intValue ?? (int)canvas.additionalShaderChannels;

                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "Canvas",
                    enabled = canvas.enabled,
                    overrideSorting,
                    sortingOrder,
                    sortingLayerName = layerName,
                    overridePixelPerfect,
                    pixelPerfect,
                    additionalShaderChannels
                }));
                RecordSupportedExtra("Canvas", canvas, typeof(Canvas));
            }

            // 16. GraphicRaycaster (Advanced Mode)
            var raycaster = go.GetComponent<GraphicRaycaster>();
            if (raycaster != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "GraphicRaycaster",
                    enabled = raycaster.enabled,
                    ignoreReversedGraphics = raycaster.ignoreReversedGraphics,
                    blockingObjects = raycaster.blockingObjects.ToString(),
                    blockingMask = raycaster.blockingMask.value
                }));
                RecordSupportedExtra("GraphicRaycaster", raycaster, typeof(GraphicRaycaster));
            }

            // 17-22. Unity Layout Components (Advanced Mode)
            var hlg = go.GetComponent<HorizontalLayoutGroup>();
            if (hlg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "HorizontalLayoutGroup",
                    enabled = hlg.enabled,
                    padding = SerializePadding(hlg.padding),
                    spacing = hlg.spacing,
                    childAlignment = hlg.childAlignment.ToString(),
                    reverseArrangement = hlg.reverseArrangement,
                    childControlWidth = hlg.childControlWidth,
                    childControlHeight = hlg.childControlHeight,
                    childScaleWidth = hlg.childScaleWidth,
                    childScaleHeight = hlg.childScaleHeight,
                    childForceExpandWidth = hlg.childForceExpandWidth,
                    childForceExpandHeight = hlg.childForceExpandHeight
                }));
                RecordSupportedExtra("HorizontalLayoutGroup", hlg, typeof(HorizontalLayoutGroup));
            }

            var vlg = go.GetComponent<VerticalLayoutGroup>();
            if (vlg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "VerticalLayoutGroup",
                    enabled = vlg.enabled,
                    padding = SerializePadding(vlg.padding),
                    spacing = vlg.spacing,
                    childAlignment = vlg.childAlignment.ToString(),
                    reverseArrangement = vlg.reverseArrangement,
                    childControlWidth = vlg.childControlWidth,
                    childControlHeight = vlg.childControlHeight,
                    childScaleWidth = vlg.childScaleWidth,
                    childScaleHeight = vlg.childScaleHeight,
                    childForceExpandWidth = vlg.childForceExpandWidth,
                    childForceExpandHeight = vlg.childForceExpandHeight
                }));
                RecordSupportedExtra("VerticalLayoutGroup", vlg, typeof(VerticalLayoutGroup));
            }

            var glg = go.GetComponent<GridLayoutGroup>();
            if (glg != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "GridLayoutGroup",
                    enabled = glg.enabled,
                    padding = SerializePadding(glg.padding),
                    cellSize = Vec2Dto.From(glg.cellSize),
                    spacing = Vec2Dto.From(glg.spacing),
                    startCorner = glg.startCorner.ToString(),
                    startAxis = glg.startAxis.ToString(),
                    childAlignment = glg.childAlignment.ToString(),
                    constraint = glg.constraint.ToString(),
                    constraintCount = Mathf.Max(1, glg.constraintCount)
                }));
                RecordSupportedExtra("GridLayoutGroup", glg, typeof(GridLayoutGroup));
            }

            var le = go.GetComponent<LayoutElement>();
            if (le != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "LayoutElement",
                    enabled = le.enabled,
                    ignoreLayout = le.ignoreLayout,
                    minWidth = le.minWidth,
                    minHeight = le.minHeight,
                    preferredWidth = le.preferredWidth,
                    preferredHeight = le.preferredHeight,
                    flexibleWidth = le.flexibleWidth,
                    flexibleHeight = le.flexibleHeight,
                    layoutPriority = le.layoutPriority
                }));
                RecordSupportedExtra("LayoutElement", le, typeof(LayoutElement));
            }

            var csf = go.GetComponent<ContentSizeFitter>();
            if (csf != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "ContentSizeFitter",
                    enabled = csf.enabled,
                    horizontalFit = csf.horizontalFit.ToString(),
                    verticalFit = csf.verticalFit.ToString()
                }));
                RecordSupportedExtra("ContentSizeFitter", csf, typeof(ContentSizeFitter));
            }

            var arf = go.GetComponent<AspectRatioFitter>();
            if (arf != null)
            {
                nodeDto.components.Add(JObject.FromObject(new
                {
                    type = "AspectRatioFitter",
                    enabled = arf.enabled,
                    aspectMode = arf.aspectMode.ToString(),
                    aspectRatio = arf.aspectRatio > 0 ? arf.aspectRatio : 1f
                }));
                RecordSupportedExtra("AspectRatioFitter", arf, typeof(AspectRatioFitter));
            }

            // -----------------------------------------------------------------
            // Lossless capture of ALL remaining Unity components on this node
            // (custom MonoBehaviours, Shadow, Outline, Animator, AudioSource,
            // ParticleSystem, CanvasScaler, etc.)
            // -----------------------------------------------------------------
            var allComps = go.GetComponents<Component>();
            foreach (var comp in allComps)
            {
                if (comp == null) continue; // Missing script guard
                if (comp is Transform || comp is CanvasRenderer) continue;
                if ((comp.hideFlags & HideFlags.DontSaveInEditor) != 0) continue; // Skip transient [ExecuteAlways] components Unity never saves
                if (handledComponents.Contains(comp)) continue;

                var t = comp.GetType();
                var json = EditorJsonUtility.ToJson(comp);
                var refs = ExtractObjectRefs(comp, transformToId);

                if (preserved.customComponents == null)
                {
                    preserved.customComponents = new List<UnityPreservedComponentDto>();
                }
                preserved.customComponents.Add(new UnityPreservedComponentDto
                {
                    typeName = t.AssemblyQualifiedName,
                    shortName = t.Name,
                    scriptGuid = GetScriptGuid(comp),
                    serializedJson = json,
                    objectRefs = refs.Count > 0 ? refs : null
                });
                hasPreserved = true;
            }

            return hasPreserved;
        }

        private static string GetScriptGuid(Component comp)
        {
            if (comp is MonoBehaviour mb)
            {
                var ms = MonoScript.FromMonoBehaviour(mb);
                if (ms != null)
                {
                    var path = AssetDatabase.GetAssetPath(ms);
                    if (!string.IsNullOrEmpty(path))
                    {
                        var guid = AssetDatabase.AssetPathToGUID(path);
                        if (!string.IsNullOrEmpty(guid)) return guid;
                    }
                }
            }
            return null;
        }

        private static void CollectUnityEventSummaries(
            string studioType,
            Component comp,
            UnityPreservedNodeDataDto preserved)
        {
            var so = new SerializedObject(comp);
            foreach (var evPropName in KnownUnityEventProperties)
            {
                var evProp = so.FindProperty(evPropName);
                if (evProp == null) continue;
                var callsProp = evProp.FindPropertyRelative("m_PersistentCalls.m_Calls");
                if (callsProp == null || !callsProp.isArray || callsProp.arraySize == 0) continue;

                if (preserved.unityEvents == null)
                {
                    preserved.unityEvents = new List<UnityPreservedEventDto>();
                }
                preserved.unityEvents.Add(new UnityPreservedEventDto
                {
                    componentType = studioType,
                    eventPropertyPath = evPropName,
                    serializedJson = $"persistentCalls:{callsProp.arraySize}"
                });
            }
        }

        private static List<UnityObjectRefBindingDto> ExtractObjectRefs(
            Component comp,
            Dictionary<Transform, string> transformToId)
        {
            var result = new List<UnityObjectRefBindingDto>();
            var so = new SerializedObject(comp);
            var prop = so.GetIterator();
            bool enterChildren = true;

            while (prop.Next(enterChildren))
            {
                if (prop.depth == 0 && SkippedSerializedRoots.Contains(prop.name))
                {
                    enterChildren = false;
                    continue;
                }

                if (prop.propertyType == SerializedPropertyType.String)
                {
                    enterChildren = false;
                    continue;
                }

                if (prop.propertyType == SerializedPropertyType.ObjectReference)
                {
                    enterChildren = false;
                    var obj = prop.objectReferenceValue;
                    if (obj == null) continue;

                    var binding = ClassifyObjectReference(prop.propertyPath, obj, transformToId);
                    if (binding != null)
                    {
                        result.Add(binding);
                    }
                    continue;
                }

                enterChildren = true;
            }

            return result;
        }

        private static UnityObjectRefBindingDto ClassifyObjectReference(
            string propertyPath,
            UnityEngine.Object obj,
            Dictionary<Transform, string> transformToId)
        {
            if (obj == null) return null;

            // 1. Internal prefab GameObject or Component reference
            if (obj is GameObject targetGo)
            {
                if (targetGo != null && transformToId.TryGetValue(targetGo.transform, out var goNodeId))
                {
                    return new UnityObjectRefBindingDto
                    {
                        propertyPath = propertyPath,
                        kind = "node",
                        nodeId = goNodeId
                    };
                }
            }
            else if (obj is Component targetComp)
            {
                if (targetComp != null && transformToId.TryGetValue(targetComp.transform, out var compNodeId))
                {
                    var compType = targetComp.GetType();
                    var sameType = targetComp.gameObject.GetComponents(compType);
                    int idx = Array.IndexOf(sameType, targetComp);
                    return new UnityObjectRefBindingDto
                    {
                        propertyPath = propertyPath,
                        kind = "node",
                        nodeId = compNodeId,
                        componentType = compType.AssemblyQualifiedName,
                        componentIndex = idx >= 0 ? idx : 0
                    };
                }
            }

            // 2. External asset on disk or Unity built-in resource
            var assetPath = AssetDatabase.GetAssetPath(obj) ?? "";
            if (IsBuiltinAssetPath(assetPath) || string.IsNullOrEmpty(assetPath))
            {
                return new UnityObjectRefBindingDto
                {
                    propertyPath = propertyPath,
                    kind = "builtin",
                    assetPath = string.IsNullOrEmpty(assetPath) ? null : assetPath,
                    subAssetName = obj.name,
                    componentType = obj.GetType().AssemblyQualifiedName
                };
            }

            if (AssetDatabase.TryGetGUIDAndLocalFileIdentifier(obj, out string guid, out long localId) &&
                !string.IsNullOrEmpty(guid))
            {
                return new UnityObjectRefBindingDto
                {
                    propertyPath = propertyPath,
                    kind = "asset",
                    assetGuid = guid,
                    localFileId = localId.ToString(CultureInfo.InvariantCulture),
                    assetPath = assetPath,
                    subAssetName = obj.name,
                    componentType = obj.GetType().AssemblyQualifiedName
                };
            }

            return null;
        }

        private static object SerializePadding(RectOffset p) => new
        {
            left = p != null ? p.left : 0,
            right = p != null ? p.right : 0,
            top = p != null ? p.top : 0,
            bottom = p != null ? p.bottom : 0
        };

        /// <summary>
        /// Rasterizes a Unity Texture2D (even when non-readable or GPU-compressed, including
        /// 2D PSD Importer Mosaic textures) into standard PNG bytes via RenderTexture blit.
        /// </summary>
        public static byte[] EncodeTextureToPngBytes(Texture2D source)
        {
            if (source == null || source.width <= 0 || source.height <= 0) return null;

            RenderTexture prevActive = RenderTexture.active;
            RenderTexture rt = RenderTexture.GetTemporary(
                source.width,
                source.height,
                0,
                RenderTextureFormat.ARGB32,
                RenderTextureReadWrite.sRGB);
            Texture2D readable = null;
            try
            {
                Graphics.Blit(source, rt);
                RenderTexture.active = rt;
                readable = new Texture2D(source.width, source.height, TextureFormat.RGBA32, false, false);
                readable.ReadPixels(new Rect(0, 0, source.width, source.height), 0, 0);
                readable.Apply(false, false);
                return ImageConversion.EncodeToPNG(readable);
            }
            finally
            {
                RenderTexture.active = prevActive;
                if (rt != null) RenderTexture.ReleaseTemporary(rt);
                if (readable != null) UnityEngine.Object.DestroyImmediate(readable);
            }
        }

        /// <summary>
        /// Loads the primary Texture2D (including the compiled Mosaic Texture2D for layered
        /// .psd/.psb ScriptedImporter assets) at the given Unity asset path.
        /// </summary>
        public static Texture2D LoadSourceTextureForAssetPath(string assetPath)
        {
            if (string.IsNullOrEmpty(assetPath)) return null;
            // For layered PSD/PSB files, Sprite.texture returns the exact compiled Mosaic Texture2D
            foreach (var obj in AssetDatabase.LoadAllAssetsAtPath(assetPath))
            {
                if (obj is Sprite sp && sp.texture != null)
                {
                    return sp.texture;
                }
            }
            return AssetDatabase.LoadAssetAtPath<Texture2D>(assetPath);
        }

        /// <summary>
        /// Uploads rasterized PNGs for unique non-browser image assets (.psd, .psb, .tga, .tif, .tiff)
        /// to Bridge Server `PUT /api/unity/asset-cache/:guid` (Tier A exact rendering).
        /// Returns the number of textures successfully uploaded.
        /// </summary>
        public static int ExportNonBrowserTexturesToBridge(
            string bridgeBaseUrl,
            IEnumerable<string> assetPaths)
        {
            if (string.IsNullOrWhiteSpace(bridgeBaseUrl) || assetPaths == null) return 0;

            var baseUrl = bridgeBaseUrl.TrimEnd('/');
            var visitedGuids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            int uploaded = 0;

            foreach (var rawPath in assetPaths)
            {
                if (string.IsNullOrWhiteSpace(rawPath)) continue;
                var ext = Path.GetExtension(rawPath);
                if (!NonBrowserImageExtensions.Contains(ext)) continue;

                var guid = AssetDatabase.AssetPathToGUID(rawPath);
                if (string.IsNullOrEmpty(guid) || !visitedGuids.Add(guid)) continue;

                try
                {
                    var tex = LoadSourceTextureForAssetPath(rawPath);
                    var pngBytes = EncodeTextureToPngBytes(tex);
                    if (pngBytes == null || pngBytes.Length < 24) continue;

                    var putUrl = $"{baseUrl}/api/unity/asset-cache/{guid}";
                    using (var putReq = new UnityWebRequest(putUrl, "PUT"))
                    {
                        putReq.timeout = 60;
                        putReq.uploadHandler = new UploadHandlerRaw(pngBytes);
                        putReq.downloadHandler = new DownloadHandlerBuffer();
                        putReq.SetRequestHeader("Content-Type", "image/png");
                        var op = putReq.SendWebRequest();
                        while (!op.isDone)
                        {
                            System.Threading.Thread.Sleep(2);
                        }
                        if (putReq.result == UnityWebRequest.Result.Success)
                        {
                            uploaded++;
                        }
                        else
                        {
                            Debug.LogWarning($"[Unity UI Studio] Failed to upload raster cache for {rawPath}: {putReq.error}");
                        }
                    }
                }
                catch (Exception ex)
                {
                    Debug.LogWarning($"[Unity UI Studio] Could not rasterize {rawPath}: {ex.Message}");
                }
            }

            return uploaded;
        }

        public static PushOperationHandle PushCatalogToBridge(
            string bridgeBaseUrl,
            UnitySyncCatalogDto catalog,
            Action<bool, string> onDone)
        {
            var url = $"{bridgeBaseUrl.TrimEnd('/')}/api/unity/catalog";
            var json = JsonConvert.SerializeObject(catalog);
            var rawBytes = Encoding.UTF8.GetBytes(json);

            byte[] payloadBytes;
            bool isGzipped = false;
            try
            {
                using (var ms = new MemoryStream())
                {
                    using (var gz = new GZipStream(ms, System.IO.Compression.CompressionLevel.Fastest, leaveOpen: true))
                    {
                        gz.Write(rawBytes, 0, rawBytes.Length);
                    }
                    payloadBytes = ms.ToArray();
                    isGzipped = true;
                }
            }
            catch
            {
                payloadBytes = rawBytes;
            }

            var req = new UnityWebRequest(url, "POST");
            req.timeout = 180;
            req.uploadHandler = new UploadHandlerRaw(payloadBytes);
            req.downloadHandler = new DownloadHandlerBuffer();
            req.SetRequestHeader("Content-Type", "application/json");
            if (isGzipped)
            {
                req.SetRequestHeader("Content-Encoding", "gzip");
            }

            var rawMb = rawBytes.Length / (1024f * 1024f);
            var sentMb = payloadBytes.Length / (1024f * 1024f);
            var handle = new PushOperationHandle(req)
            {
                RawMegabytes = rawMb,
                CompressedMegabytes = sentMb
            };

            var op = req.SendWebRequest();
            op.completed += _ =>
            {
                handle.IsDone = true;
                bool ok = !handle.IsCancelled && req.result == UnityWebRequest.Result.Success;
                string message;
                if (handle.IsCancelled)
                {
                    message = "Upload cancelled by user.";
                }
                else if (ok)
                {
                    int rasterUploaded = 0;
                    try
                    {
                        var nonBrowserPaths = catalog.sprites
                            .Select(s => s.unityAssetPath)
                            .Where(p => !string.IsNullOrEmpty(p) && NonBrowserImageExtensions.Contains(Path.GetExtension(p)))
                            .Distinct(StringComparer.OrdinalIgnoreCase)
                            .ToList();
                        if (nonBrowserPaths.Count > 0)
                        {
                            rasterUploaded = ExportNonBrowserTexturesToBridge(bridgeBaseUrl, nonBrowserPaths);
                        }
                    }
                    catch (Exception ex)
                    {
                        Debug.LogWarning($"[Unity UI Studio] Non-browser texture cache upload warning: {ex.Message}");
                    }

                    var rasterNote = rasterUploaded > 0 ? $", {rasterUploaded} PSD/raster texture(s) cached" : "";
                    message = $"Synced {catalog.sprites.Count} sprites, {catalog.fonts.Count} fonts, {catalog.prefabs.Count} templates/prefabs{rasterNote} ({rawMb:F1} MB -> {sentMb:F1} MB{(isGzipped ? " gzip" : "")}).";
                }
                else
                {
                    message = FormatBridgeUploadError(bridgeBaseUrl, req);
                }
                req.Dispose();
                onDone?.Invoke(ok, message);
            };
            return handle;
        }

        private static string FormatBridgeUploadError(string bridgeBaseUrl, UnityWebRequest req)
        {
            var code = req.responseCode;
            var body = req.downloadHandler?.text ?? "";

            if (req.result == UnityWebRequest.Result.ConnectionError)
            {
                return $"Could not connect to Unity UI Studio Bridge at '{bridgeBaseUrl}'.\n" +
                       $"• Ensure the Web Studio / Bridge Server is running (npm run dev on port 4173).\n" +
                       $"• Details: {req.error}";
            }

            if (code == 413)
            {
                return $"Bridge Server rejected payload as too large (HTTP 413).\n" +
                       $"• Restart the Bridge Server so it uses the 512 MB limit, or narrow the Asset Folders list to specific UI folders.";
            }

            if (code == 400 && !string.IsNullOrWhiteSpace(body))
            {
                try
                {
                    var obj = JObject.Parse(body);
                    var errTitle = obj.Value<string>("error") ?? "Schema validation failed";
                    var issues = obj["issues"] as JArray;
                    if (issues != null && issues.Count > 0)
                    {
                        var sb = new StringBuilder();
                        sb.AppendLine($"{errTitle} (HTTP 400, {issues.Count} issue(s)):");
                        int max = Math.Min(5, issues.Count);
                        for (int i = 0; i < max; i++)
                        {
                            var iss = issues[i];
                            var p = iss["path"] is JArray arr ? string.Join(".", arr.Select(x => x.ToString())) : "";
                            var m = iss.Value<string>("message") ?? iss.ToString();
                            sb.AppendLine($"• {(string.IsNullOrEmpty(p) ? m : $"{p}: {m}")}");
                        }
                        if (issues.Count > max)
                        {
                            sb.AppendLine($"• ... and {issues.Count - max} more issue(s).");
                        }
                        return sb.ToString().TrimEnd();
                    }
                    return $"{errTitle} (HTTP 400)";
                }
                catch
                {
                    // fallback below
                }
            }

            var snippet = body.Length > 300 ? body.Substring(0, 300) + "..." : body;
            return $"Sync failed ({req.error}, HTTP {code})." +
                   (string.IsNullOrWhiteSpace(snippet) ? "" : $"\nServer response: {snippet}");
        }

        private static object SerializeColorBlock(ColorBlock c) => new
        {
            normalColor = RgbaDto.From(c.normalColor),
            highlightedColor = RgbaDto.From(c.highlightedColor),
            pressedColor = RgbaDto.From(c.pressedColor),
            selectedColor = RgbaDto.From(c.selectedColor),
            disabledColor = RgbaDto.From(c.disabledColor),
            colorMultiplier = c.colorMultiplier > 0 ? c.colorMultiplier : 1f,
            fadeDuration = c.fadeDuration >= 0 ? c.fadeDuration : 0.1f
        };

        private static object SerializeSpriteState(SpriteState s, Func<Sprite, string> resolver) => new
        {
            highlightedSpriteId = resolver(s.highlightedSprite),
            pressedSpriteId = resolver(s.pressedSprite),
            selectedSpriteId = resolver(s.selectedSprite),
            disabledSpriteId = resolver(s.disabledSprite)
        };

        private static string MapSelectableTransition(Selectable.Transition t) => t switch
        {
            Selectable.Transition.None => "None",
            Selectable.Transition.SpriteSwap => "SpriteSwap",
            Selectable.Transition.Animation => "Animation",
            _ => "ColorTint"
        };

        private static string MapTmpHAlign(HorizontalAlignmentOptions h) => h switch
        {
            HorizontalAlignmentOptions.Left => "Left",
            HorizontalAlignmentOptions.Right => "Right",
            HorizontalAlignmentOptions.Justified => "Justified",
            HorizontalAlignmentOptions.Flush => "Flush",
            HorizontalAlignmentOptions.Geometry => "Geometry",
            _ => "Center"
        };

        private static string MapTmpVAlign(VerticalAlignmentOptions v) => v switch
        {
            VerticalAlignmentOptions.Top => "Top",
            VerticalAlignmentOptions.Bottom => "Bottom",
            VerticalAlignmentOptions.Baseline => "Baseline",
            VerticalAlignmentOptions.Capline => "Capline",
            VerticalAlignmentOptions.Geometry => "Geometry",
            _ => "Middle"
        };

        private static string MapTmpOverflow(TextOverflowModes o) => o switch
        {
            TextOverflowModes.Ellipsis => "Ellipsis",
            TextOverflowModes.Truncate => "Truncate",
            TextOverflowModes.Masking => "Masking",
            TextOverflowModes.ScrollRect => "ScrollRect",
            TextOverflowModes.Page => "Page",
            TextOverflowModes.Linked => "Linked",
            _ => "Overflow"
        };

        private static string MapInputContentType(TMP_InputField.ContentType ct) => ct switch
        {
            TMP_InputField.ContentType.Autocorrected => "Autocorrected",
            TMP_InputField.ContentType.IntegerNumber => "IntegerNumber",
            TMP_InputField.ContentType.DecimalNumber => "DecimalNumber",
            TMP_InputField.ContentType.Alphanumeric => "Alphanumeric",
            TMP_InputField.ContentType.Name => "Name",
            TMP_InputField.ContentType.EmailAddress => "EmailAddress",
            TMP_InputField.ContentType.Password => "Password",
            TMP_InputField.ContentType.Pin => "Pin",
            TMP_InputField.ContentType.Custom => "Custom",
            _ => "Standard"
        };

        private static string SanitizeFamilyName(string raw)
        {
            var sb = new StringBuilder();
            foreach (var ch in raw ?? "")
            {
                if (char.IsLetterOrDigit(ch) || ch == '_' || ch == '-') sb.Append(ch);
                else sb.Append('_');
            }
            return sb.Length > 0 ? sb.ToString() : "UnityFont";
        }
    }
}
