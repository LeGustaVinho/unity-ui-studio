using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using TMPro;
using UnityEditor;
using UnityEditor.U2D;
using UnityEngine;
using UnityEngine.U2D;
using UnityUIStudio.Editor.Schema;

namespace UnityUIStudio.Editor.Import
{
    /// <summary>
    /// Deterministically resolves Sprites (including exact 9-slice TextureImporter borders & PPU),
    /// raw Textures (for RawImage), TMP_FontAssets, and generic UnityEngine.Object asset/node/builtin
    /// references for 100% lossless round-trip preservation.
    /// </summary>
    public class UIStudioAssetResolver
    {
        private readonly string _bundleRootDir;
        private readonly string _unityOutputRoot;
        private readonly Dictionary<string, Sprite> _sprites = new Dictionary<string, Sprite>();
        private readonly Dictionary<string, SpriteAssetDto> _spriteDtos = new Dictionary<string, SpriteAssetDto>();
        private readonly Dictionary<string, SpriteAtlas> _spriteAtlases = new Dictionary<string, SpriteAtlas>();
        private readonly Dictionary<string, Texture> _textures = new Dictionary<string, Texture>();
        private readonly Dictionary<string, TMP_FontAsset> _fonts = new Dictionary<string, TMP_FontAsset>();
        private Sprite _solidWhiteSprite;

        private static readonly Dictionary<string, Type> TypeCache = new Dictionary<string, Type>();

        public List<string> Warnings { get; } = new List<string>();

        public UIStudioAssetResolver(string bundleRootDir, string unityOutputRoot)
        {
            _bundleRootDir = bundleRootDir;
            _unityOutputRoot = unityOutputRoot.TrimEnd('/');
        }

        public void ResolveAll(UIStudioProjectDto project)
        {
            if (project.assets == null) return;

            if (project.assets.sprites != null)
            {
                foreach (var kv in project.assets.sprites)
                {
                    _spriteDtos[kv.Key] = kv.Value;
                    var sprite = ResolveSprite(kv.Value);
                    if (sprite != null) _sprites[kv.Key] = sprite;

                    var tex = ResolveTexture(kv.Value, sprite);
                    if (tex != null) _textures[kv.Key] = tex;
                }
            }

            if (project.assets.spriteAtlases != null)
            {
                foreach (var kv in project.assets.spriteAtlases)
                {
                    var atlas = ResolveSpriteAtlas(kv.Value);
                    if (atlas != null) _spriteAtlases[kv.Key] = atlas;
                }
            }

            if (project.assets.fonts != null)
            {
                foreach (var kv in project.assets.fonts)
                {
                    var font = ResolveFont(kv.Value);
                    if (font != null) _fonts[kv.Key] = font;
                }
            }
        }

        public Sprite GetSprite(string spriteId) =>
            !string.IsNullOrEmpty(spriteId) && _sprites.TryGetValue(spriteId, out var sp) ? sp : null;

        /// <summary>
        /// Resolves a Sprite belonging to a referenced SpriteAtlas (preferring the real source Sprite asset
        /// inside the atlas packables for clean prefab serialization, with SpriteAtlas.GetSprite fallback).
        /// </summary>
        public Sprite GetSpriteFromAtlas(string spriteAtlasId, string spriteId)
        {
            if (string.IsNullOrEmpty(spriteAtlasId) || string.IsNullOrEmpty(spriteId)) return null;
            if (!_spriteAtlases.TryGetValue(spriteAtlasId, out var atlas) || atlas == null) return null;

            string targetName = spriteId;
            if (_spriteDtos.TryGetValue(spriteId, out var dto) && dto != null)
            {
                targetName = !string.IsNullOrEmpty(dto.unitySpriteName) ? dto.unitySpriteName : dto.name;
                var hashIdx = targetName != null ? targetName.LastIndexOf('#') : -1;
                if (hashIdx > 0) targetName = targetName.Substring(0, hashIdx);
            }
            if (string.IsNullOrEmpty(targetName)) return null;

            try
            {
                var packables = atlas.GetPackables();
                if (packables != null)
                {
                    foreach (var obj in packables)
                    {
                        if (obj is Sprite direct && string.Equals(direct.name, targetName, StringComparison.OrdinalIgnoreCase))
                            return direct;

                        var path = AssetDatabase.GetAssetPath(obj);
                        if (string.IsNullOrEmpty(path)) continue;

                        if (AssetDatabase.IsValidFolder(path))
                        {
                            foreach (var guid in AssetDatabase.FindAssets($"{targetName} t:Sprite", new[] { path }))
                            {
                                var spPath = AssetDatabase.GUIDToAssetPath(guid);
                                foreach (var sub in AssetDatabase.LoadAllAssetsAtPath(spPath))
                                {
                                    if (sub is Sprite sp && string.Equals(sp.name, targetName, StringComparison.OrdinalIgnoreCase))
                                        return sp;
                                }
                            }
                        }
                        else if (obj is Texture2D)
                        {
                            foreach (var sub in AssetDatabase.LoadAllAssetsAtPath(path))
                            {
                                if (sub is Sprite sp && string.Equals(sp.name, targetName, StringComparison.OrdinalIgnoreCase))
                                    return sp;
                            }
                        }
                    }
                }
            }
            catch { /* fall back to runtime atlas lookup */ }

            return atlas.GetSprite(targetName);
        }

        private static SpriteAtlas ResolveSpriteAtlas(SpriteAtlasAssetDto dto)
        {
            if (dto == null) return null;
            if (!string.IsNullOrEmpty(dto.unityGuid))
            {
                var existingPath = AssetDatabase.GUIDToAssetPath(dto.unityGuid);
                if (!string.IsNullOrEmpty(existingPath))
                {
                    var byGuid = AssetDatabase.LoadAssetAtPath<SpriteAtlas>(existingPath);
                    if (byGuid != null) return byGuid;
                }
            }
            if (!string.IsNullOrEmpty(dto.unityAssetPath))
            {
                var byPath = AssetDatabase.LoadAssetAtPath<SpriteAtlas>(dto.unityAssetPath);
                if (byPath != null) return byPath;
            }
            return null;
        }

        public Texture GetTexture(string textureId)
        {
            if (string.IsNullOrEmpty(textureId)) return null;
            if (_textures.TryGetValue(textureId, out var tex) && tex != null) return tex;
            if (_sprites.TryGetValue(textureId, out var sp) && sp != null) return sp.texture;
            return null;
        }

        /// <summary>
        /// UnityEngine.UI.Image ignores fillAmount in Image.Type.Filled when sprite == null.
        /// Generates (once per output folder) a tiny 4x4 opaque white Sprite asset so solid-color
        /// Filled progress bars and radial gauges render identically to Unity UI Studio.
        /// </summary>
        public Sprite GetOrCreateSolidWhiteSprite()
        {
            if (_solidWhiteSprite != null) return _solidWhiteSprite;

            var spritesDir = $"{_unityOutputRoot}/Sprites";
            EnsureUnityFolder(spritesDir);
            var targetAssetPath = $"{spritesDir}/_uistudio_white_pixel.png";

            var existing = AssetDatabase.LoadAssetAtPath<Sprite>(targetAssetPath);
            if (existing != null)
            {
                _solidWhiteSprite = existing;
                return _solidWhiteSprite;
            }

            var targetDiskPath = Path.Combine(
                Path.GetFullPath(Path.Combine(Application.dataPath, "..")),
                targetAssetPath);
            var tex = new Texture2D(4, 4, TextureFormat.RGBA32, false);
            var pixels = new Color32[16];
            for (int i = 0; i < pixels.Length; i++) pixels[i] = new Color32(255, 255, 255, 255);
            tex.SetPixels32(pixels);
            tex.Apply(false, false);
            File.WriteAllBytes(targetDiskPath, ImageConversion.EncodeToPNG(tex));
            UnityEngine.Object.DestroyImmediate(tex);

            AssetDatabase.ImportAsset(targetAssetPath, ImportAssetOptions.ForceSynchronousImport);
            var importer = AssetImporter.GetAtPath(targetAssetPath) as TextureImporter;
            if (importer != null)
            {
                importer.textureType = TextureImporterType.Sprite;
                importer.spriteImportMode = SpriteImportMode.Single;
                importer.filterMode = FilterMode.Point;
                importer.SaveAndReimport();
            }

            _solidWhiteSprite = AssetDatabase.LoadAssetAtPath<Sprite>(targetAssetPath);
            return _solidWhiteSprite;
        }

        /// <summary>
        /// Ensures a locally imported texture under our generated output folder uses Repeat wrapMode
        /// when referenced by a RawImage with tiling uvRect (width/height > 1).
        /// </summary>
        public void EnsureTextureWrapRepeat(Texture tex)
        {
            if (tex == null) return;
            var assetPath = AssetDatabase.GetAssetPath(tex);
            if (string.IsNullOrEmpty(assetPath) || !assetPath.StartsWith(_unityOutputRoot, StringComparison.OrdinalIgnoreCase))
                return;
            var importer = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            if (importer != null && importer.wrapMode != TextureWrapMode.Repeat)
            {
                importer.wrapMode = TextureWrapMode.Repeat;
                importer.SaveAndReimport();
            }
        }

        public TMP_FontAsset GetFont(string fontId) =>
            !string.IsNullOrEmpty(fontId) && _fonts.TryGetValue(fontId, out var f) ? f : null;

        private Texture ResolveTexture(SpriteAssetDto dto, Sprite alreadyResolvedSprite)
        {
            if (dto == null) return alreadyResolvedSprite != null ? alreadyResolvedSprite.texture : null;

            // 1. Built-in textures
            if (!string.IsNullOrEmpty(dto.unityAssetPath) && IsBuiltinAssetPath(dto.unityAssetPath))
            {
                var targetName = !string.IsNullOrEmpty(dto.unitySpriteName) ? dto.unitySpriteName : dto.name;
                var builtin = ResolveBuiltinObject(typeof(Texture), targetName) as Texture;
                if (builtin != null) return builtin;
            }

            // 2. Existing Unity Texture by GUID (works for Texture2D, RenderTexture, Sprite textures, etc.)
            if (!string.IsNullOrEmpty(dto.unityGuid))
            {
                var existingPath = AssetDatabase.GUIDToAssetPath(dto.unityGuid);
                if (!string.IsNullOrEmpty(existingPath))
                {
                    var existingTex = AssetDatabase.LoadAssetAtPath<Texture>(existingPath);
                    if (existingTex != null) return existingTex;
                }
            }

            // 3. Fallback by unityAssetPath
            if (!string.IsNullOrEmpty(dto.unityAssetPath))
            {
                var byPath = AssetDatabase.LoadAssetAtPath<Texture>(dto.unityAssetPath);
                if (byPath != null) return byPath;
            }

            return alreadyResolvedSprite != null ? alreadyResolvedSprite.texture : null;
        }

        private Sprite ResolveSprite(SpriteAssetDto dto)
        {
            // 1. Resolve Unity built-in UI sprites (e.g. UISprite, Background, Checkmark, Knob, InputFieldBackground)
            if (!string.IsNullOrEmpty(dto.unityAssetPath) && IsBuiltinAssetPath(dto.unityAssetPath))
            {
                var targetName = !string.IsNullOrEmpty(dto.unitySpriteName) ? dto.unitySpriteName : dto.name;
                var builtin = ResolveBuiltinSprite(targetName);
                if (builtin != null) return builtin;
            }

            // 2. Reuse existing Unity Sprite by GUID (supporting Multi-Sprite sheets & PSD/PSB sub-sprites via localFileId or name!)
            if (!string.IsNullOrEmpty(dto.unityGuid))
            {
                var existingPath = AssetDatabase.GUIDToAssetPath(dto.unityGuid);
                if (!string.IsNullOrEmpty(existingPath))
                {
                    if (!string.IsNullOrEmpty(dto.unitySpriteName))
                    {
                        var matched = FindSubSprite(existingPath, dto.unitySpriteName);
                        if (matched != null) return matched;
                    }

                    var existing = AssetDatabase.LoadAssetAtPath<Sprite>(existingPath);
                    if (existing != null) return existing;
                }
            }

            // 3. Fallback by asset path if GUID wasn't set
            if (!string.IsNullOrEmpty(dto.unityAssetPath))
            {
                if (!string.IsNullOrEmpty(dto.unitySpriteName))
                {
                    var matched = FindSubSprite(dto.unityAssetPath, dto.unitySpriteName);
                    if (matched != null) return matched;
                }
                var byPath = AssetDatabase.LoadAssetAtPath<Sprite>(dto.unityAssetPath);
                if (byPath != null) return byPath;
            }

            // 4. Import locally bundled sprite file into target Unity folder with exact 9-slice settings
            if (string.IsNullOrEmpty(_bundleRootDir) || string.IsNullOrEmpty(dto.path))
                return null;

            var sourceFile = Path.Combine(
                _bundleRootDir,
                dto.path.Replace('\\', '/').Replace('/', Path.DirectorySeparatorChar));
            if (!File.Exists(sourceFile))
            {
                Warnings.Add($"Sprite file missing from bundle: {dto.path}");
                return null;
            }

            var spritesDir = $"{_unityOutputRoot}/Sprites";
            EnsureUnityFolder(spritesDir);
            var fileName = Path.GetFileName(sourceFile);
            var targetAssetPath = $"{spritesDir}/{fileName}";
            var targetDiskPath = Path.Combine(Path.GetFullPath(Path.Combine(Application.dataPath, "..")), targetAssetPath);

            File.Copy(sourceFile, targetDiskPath, overwrite: true);
            AssetDatabase.ImportAsset(targetAssetPath, ImportAssetOptions.ForceSynchronousImport);

            var importer = AssetImporter.GetAtPath(targetAssetPath) as TextureImporter;
            if (importer != null)
            {
                importer.textureType = TextureImporterType.Sprite;
                importer.spriteImportMode = SpriteImportMode.Single;
                importer.spritePixelsPerUnit = dto.pixelsPerUnit > 0 ? dto.pixelsPerUnit : 100f;
                importer.spriteBorder = dto.border != null ? dto.border.ToVector4() : Vector4.zero;
                importer.spritePivot = dto.pivot != null ? dto.pivot.ToVector2() : new Vector2(0.5f, 0.5f);
                importer.SaveAndReimport();
            }

            return AssetDatabase.LoadAssetAtPath<Sprite>(targetAssetPath);
        }

        private static Sprite FindSubSprite(string assetPath, string unitySpriteName)
        {
            var allAssets = AssetDatabase.LoadAllAssetsAtPath(assetPath);
            if (allAssets == null || allAssets.Length == 0) return null;

            // Support exact "name#localFileId" encoding for PSD/PSB or multi-sprite sheets with duplicate sub-sprite names
            var hashIdx = unitySpriteName.LastIndexOf('#');
            if (hashIdx > 0 &&
                long.TryParse(unitySpriteName.Substring(hashIdx + 1), NumberStyles.Integer, CultureInfo.InvariantCulture, out var targetLocalId))
            {
                foreach (var obj in allAssets)
                {
                    if (obj is Sprite subSprite &&
                        AssetDatabase.TryGetGUIDAndLocalFileIdentifier(subSprite, out _, out long cid) &&
                        cid == targetLocalId)
                    {
                        return subSprite;
                    }
                }
                var baseName = unitySpriteName.Substring(0, hashIdx);
                foreach (var obj in allAssets)
                {
                    if (obj is Sprite subSprite && subSprite.name == baseName)
                        return subSprite;
                }
            }

            foreach (var obj in allAssets)
            {
                if (obj is Sprite subSprite && subSprite.name == unitySpriteName)
                    return subSprite;
            }
            return null;
        }

        private static bool IsBuiltinAssetPath(string assetPath) =>
            !string.IsNullOrEmpty(assetPath) &&
            (assetPath.StartsWith("Resources/unity_builtin_extra", StringComparison.OrdinalIgnoreCase) ||
             assetPath.StartsWith("Library/unity default resources", StringComparison.OrdinalIgnoreCase));

        private static Sprite ResolveBuiltinSprite(string spriteName)
        {
            if (string.IsNullOrEmpty(spriteName)) return null;

            string[] candidatePaths =
            {
                $"UI/Skin/{spriteName}.psd",
                $"{spriteName}.psd"
            };
            foreach (var candidate in candidatePaths)
            {
                try
                {
                    var sp = AssetDatabase.GetBuiltinExtraResource<Sprite>(candidate);
                    if (sp != null) return sp;
                }
                catch { /* try next candidate */ }
            }

            return ResolveBuiltinObject(typeof(Sprite), spriteName) as Sprite;
        }

        public static UnityEngine.Object ResolveBuiltinObject(Type targetType, string objectName)
        {
            if (string.IsNullOrEmpty(objectName)) return null;
            var searchType = targetType != null && typeof(UnityEngine.Object).IsAssignableFrom(targetType)
                ? targetType
                : typeof(UnityEngine.Object);

            if (searchType == typeof(Sprite))
            {
                string[] spriteCandidates = { $"UI/Skin/{objectName}.psd", $"{objectName}.psd" };
                foreach (var c in spriteCandidates)
                {
                    try
                    {
                        var sp = AssetDatabase.GetBuiltinExtraResource<Sprite>(c);
                        if (sp != null) return sp;
                    }
                    catch { /* ignore */ }
                }
            }
            else if (searchType == typeof(Material))
            {
                string[] matCandidates = { $"{objectName}.mat", objectName };
                foreach (var c in matCandidates)
                {
                    try
                    {
                        var m = AssetDatabase.GetBuiltinExtraResource<Material>(c);
                        if (m != null) return m;
                    }
                    catch { /* ignore */ }
                }
            }
            else if (searchType == typeof(Shader))
            {
                var sh = Shader.Find(objectName);
                if (sh != null) return sh;
            }

            // Fallback: scan all loaded built-in objects of the matching type
            foreach (var obj in Resources.FindObjectsOfTypeAll(searchType))
            {
                if (obj != null && obj.name == objectName)
                {
                    var p = AssetDatabase.GetAssetPath(obj);
                    if (IsBuiltinAssetPath(p))
                    {
                        return obj;
                    }
                }
            }
            return null;
        }

        public static Type ResolveType(string assemblyQualifiedName, string scriptGuid = null)
        {
            // 1. Resolve via MonoScript GUID first (survives class renames/namespace moves in same project!)
            if (!string.IsNullOrEmpty(scriptGuid))
            {
                var scriptPath = AssetDatabase.GUIDToAssetPath(scriptGuid);
                if (!string.IsNullOrEmpty(scriptPath))
                {
                    var monoScript = AssetDatabase.LoadAssetAtPath<MonoScript>(scriptPath);
                    if (monoScript != null)
                    {
                        var cls = monoScript.GetClass();
                        if (cls != null) return cls;
                    }
                }
            }

            if (string.IsNullOrEmpty(assemblyQualifiedName)) return null;
            if (TypeCache.TryGetValue(assemblyQualifiedName, out var cached)) return cached;

            var direct = Type.GetType(assemblyQualifiedName, false);
            if (direct != null)
            {
                TypeCache[assemblyQualifiedName] = direct;
                return direct;
            }

            // Fallback: match by full type name (without assembly version/culture) across loaded AppDomain assemblies
            var commaIdx = assemblyQualifiedName.IndexOf(',');
            var fullName = commaIdx >= 0 ? assemblyQualifiedName.Substring(0, commaIdx).Trim() : assemblyQualifiedName.Trim();

            foreach (var asm in AppDomain.CurrentDomain.GetAssemblies())
            {
                try
                {
                    var t = asm.GetType(fullName, false);
                    if (t != null)
                    {
                        TypeCache[assemblyQualifiedName] = t;
                        return t;
                    }
                }
                catch { /* skip dynamic/unreadable assemblies */ }
            }

            return null;
        }

        /// <summary>
        /// Resolves a preserved UnityObjectRefBindingDto to the exact live UnityEngine.Object:
        /// internal prefab GameObject/Component ("node"), project asset or sub-asset ("asset"),
        /// or Unity built-in resource ("builtin").
        /// </summary>
        public static UnityEngine.Object ResolveObjectReference(
            UnityObjectRefBindingDto binding,
            Dictionary<string, GameObject> nodeMap)
        {
            if (binding == null) return null;

            if (binding.kind == "node")
            {
                if (string.IsNullOrEmpty(binding.nodeId) ||
                    nodeMap == null ||
                    !nodeMap.TryGetValue(binding.nodeId, out var targetGo) ||
                    targetGo == null)
                {
                    return null;
                }

                if (string.IsNullOrEmpty(binding.componentType))
                {
                    return targetGo;
                }

                var compType = ResolveType(binding.componentType);
                if (compType == null) return null;

                var comps = targetGo.GetComponents(compType);
                if (comps == null || comps.Length == 0) return null;
                int idx = binding.componentIndex ?? 0;
                if (idx >= 0 && idx < comps.Length) return comps[idx];
                return comps[0];
            }

            if (binding.kind == "asset")
            {
                var path = !string.IsNullOrEmpty(binding.assetGuid)
                    ? AssetDatabase.GUIDToAssetPath(binding.assetGuid)
                    : null;
                if (string.IsNullOrEmpty(path)) path = binding.assetPath;
                if (string.IsNullOrEmpty(path)) return null;

                var targetType = !string.IsNullOrEmpty(binding.componentType)
                    ? ResolveType(binding.componentType)
                    : null;

                long parsedLocalId = 0;
                bool hasLocalId = !string.IsNullOrEmpty(binding.localFileId) &&
                                  long.TryParse(binding.localFileId, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsedLocalId) &&
                                  parsedLocalId != 0;

                // Try exact localFileId match first (handles multi-sprites, TMP font sub-materials, prefab child components, etc.)
                if (hasLocalId)
                {
                    var allAssets = AssetDatabase.LoadAllAssetsAtPath(path);
                    foreach (var candidate in allAssets)
                    {
                        if (candidate == null) continue;
                        if (AssetDatabase.TryGetGUIDAndLocalFileIdentifier(candidate, out _, out long cid) &&
                            cid == parsedLocalId)
                        {
                            return candidate;
                        }
                    }

                    // For prefab assets, LoadAllAssetsAtPath returns root + child GOs & Components;
                    // fallback to matching by subAssetName + targetType if localFileId shifted.
                    if (!string.IsNullOrEmpty(binding.subAssetName))
                    {
                        foreach (var candidate in allAssets)
                        {
                            if (candidate == null) continue;
                            if (candidate.name == binding.subAssetName &&
                                (targetType == null || targetType.IsInstanceOfType(candidate)))
                            {
                                return candidate;
                            }
                        }
                    }
                }

                if (targetType != null && typeof(UnityEngine.Object).IsAssignableFrom(targetType))
                {
                    var typed = AssetDatabase.LoadAssetAtPath(path, targetType);
                    if (typed != null) return typed;
                }

                return AssetDatabase.LoadMainAssetAtPath(path);
            }

            if (binding.kind == "builtin")
            {
                var targetType = !string.IsNullOrEmpty(binding.componentType)
                    ? ResolveType(binding.componentType)
                    : typeof(UnityEngine.Object);
                return ResolveBuiltinObject(targetType, binding.subAssetName);
            }

            return null;
        }

        private TMP_FontAsset ResolveFont(FontAssetDto dto)
        {
            // 1. Reuse existing TMP_FontAsset by GUID
            if (!string.IsNullOrEmpty(dto.unityTmpFontAssetGuid))
            {
                var tmpPath = AssetDatabase.GUIDToAssetPath(dto.unityTmpFontAssetGuid);
                if (!string.IsNullOrEmpty(tmpPath))
                {
                    var tmp = AssetDatabase.LoadAssetAtPath<TMP_FontAsset>(tmpPath);
                    if (tmp != null) return tmp;
                }
            }

            // 2. Load existing Unity .ttf/.otf font by GUID or import from bundle, then generate TMP_FontAsset
            Font unityFont = null;
            if (!string.IsNullOrEmpty(dto.unityFontGuid))
            {
                var fontPath = AssetDatabase.GUIDToAssetPath(dto.unityFontGuid);
                if (!string.IsNullOrEmpty(fontPath))
                {
                    unityFont = AssetDatabase.LoadAssetAtPath<Font>(fontPath);
                }
            }

            var fontsDir = $"{_unityOutputRoot}/Fonts";
            if (unityFont == null && !string.IsNullOrEmpty(_bundleRootDir) && !string.IsNullOrEmpty(dto.path))
            {
                var sourceFile = Path.Combine(
                    _bundleRootDir,
                    dto.path.Replace('\\', '/').Replace('/', Path.DirectorySeparatorChar));
                if (File.Exists(sourceFile))
                {
                    EnsureUnityFolder(fontsDir);
                    var targetAssetPath = $"{fontsDir}/{Path.GetFileName(sourceFile)}";
                    var targetDiskPath = Path.Combine(Path.GetFullPath(Path.Combine(Application.dataPath, "..")), targetAssetPath);
                    File.Copy(sourceFile, targetDiskPath, overwrite: true);
                    AssetDatabase.ImportAsset(targetAssetPath, ImportAssetOptions.ForceSynchronousImport);
                    unityFont = AssetDatabase.LoadAssetAtPath<Font>(targetAssetPath);
                }
            }

            if (unityFont == null)
            {
                Warnings.Add($"Font '{dto.name}' could not be resolved; TMP default font will be used.");
                return null;
            }

            EnsureUnityFolder(fontsDir);
            var sdfAssetPath = $"{fontsDir}/{SanitizeAssetName(dto.name)}_SDF.asset";
            var existingSdf = AssetDatabase.LoadAssetAtPath<TMP_FontAsset>(sdfAssetPath);
            if (existingSdf != null) return existingSdf;

            var created = TMP_FontAsset.CreateFontAsset(unityFont);
            if (created != null)
            {
                AssetDatabase.CreateAsset(created, sdfAssetPath);
                if (created.atlasTexture != null)
                {
                    AssetDatabase.AddObjectToAsset(created.atlasTexture, created);
                }
                if (created.material != null)
                {
                    AssetDatabase.AddObjectToAsset(created.material, created);
                }
                AssetDatabase.SaveAssets();
            }
            return created;
        }

        public static void EnsureUnityFolder(string assetFolderPath)
        {
            var normalized = assetFolderPath.Replace('\\', '/').TrimEnd('/');
            if (AssetDatabase.IsValidFolder(normalized)) return;

            var parts = normalized.Split('/');
            var current = parts[0];
            for (int i = 1; i < parts.Length; i++)
            {
                var next = $"{current}/{parts[i]}";
                if (!AssetDatabase.IsValidFolder(next))
                {
                    AssetDatabase.CreateFolder(current, parts[i]);
                }
                current = next;
            }
        }

        public static string SanitizeAssetName(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return "Unnamed";
            var invalid = Path.GetInvalidFileNameChars();
            var chars = raw.ToCharArray();
            for (int i = 0; i < chars.Length; i++)
            {
                if (Array.IndexOf(invalid, chars[i]) >= 0 || chars[i] == '/')
                {
                    chars[i] = '_';
                }
            }
            return new string(chars).Trim();
        }
    }
}
