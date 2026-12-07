using System.Collections.Generic;
using System.IO;
using System.Linq;
using NUnit.Framework;
using UnityEditor;
using UnityEngine;
using UnityEngine.UI;
using UnityUIStudio.Editor.Schema;
using UnityUIStudio.Editor.Sync;

namespace UnityUIStudio.Editor.Tests
{
    public class UIStudioIncrementalSyncTests
    {
        private string _tempFolder;

        [SetUp]
        public void SetUp()
        {
            _tempFolder = $"Assets/UIStudioIncrementalTest_{System.Guid.NewGuid():N}";
            AssetDatabase.CreateFolder("Assets", Path.GetFileName(_tempFolder));
        }

        [TearDown]
        public void TearDown()
        {
            if (!string.IsNullOrEmpty(_tempFolder) && AssetDatabase.IsValidFolder(_tempFolder))
            {
                AssetDatabase.DeleteAsset(_tempFolder);
                AssetDatabase.Refresh();
            }
        }

        [Test]
        public void BuildIncrementalDelta_SkipsUnchanged_AndDetectsModifyAndRemove()
        {
            var prefabPath = $"{_tempFolder}/TestCard.prefab";
            var go = new GameObject("TestCard", typeof(RectTransform), typeof(Image));
            try
            {
                PrefabUtility.SaveAsPrefabAsset(go, prefabPath);
            }
            finally
            {
                Object.DestroyImmediate(go);
            }
            AssetDatabase.Refresh();

            var prefabGuid = AssetDatabase.AssetPathToGUID(prefabPath);
            Assert.IsFalse(string.IsNullOrEmpty(prefabGuid));

            // 1. Initial sync (full)
            var req1 = new IncrementalSyncRequestDto
            {
                scanFolders = new List<string> { _tempFolder },
                forceFull = false
            };
            var res1 = UIStudioPrefabExporter.BuildIncrementalDelta(req1);
            Assert.IsTrue(res1.Delta.fullReplace);
            Assert.AreEqual(1, res1.Delta.upsertedPrefabs.Count);
            Assert.AreEqual(prefabGuid, res1.Delta.upsertedPrefabs[0].unityPrefabGuid);

            // 2. Second sync with unchanged state -> 0 upserts, 1 unchanged
            var req2 = BuildFollowupRequest(_tempFolder, res1.Delta);
            var res2 = UIStudioPrefabExporter.BuildIncrementalDelta(req2);
            Assert.IsFalse(res2.Delta.fullReplace);
            Assert.AreEqual(0, res2.Delta.upsertedPrefabs.Count);
            Assert.AreEqual(0, res2.Delta.removedGuids.Count);
            Assert.GreaterOrEqual(res2.Delta.stats.unchanged, 1);

            // 3. Modify prefab -> only modified prefab re-exported
            var loaded = PrefabUtility.LoadPrefabContents(prefabPath);
            try
            {
                loaded.GetComponent<RectTransform>().sizeDelta = new Vector2(320, 180);
                PrefabUtility.SaveAsPrefabAsset(loaded, prefabPath);
            }
            finally
            {
                PrefabUtility.UnloadPrefabContents(loaded);
            }
            AssetDatabase.Refresh();

            var req3 = BuildFollowupRequest(_tempFolder, res2.Delta);
            var res3 = UIStudioPrefabExporter.BuildIncrementalDelta(req3);
            Assert.AreEqual(1, res3.Delta.upsertedPrefabs.Count);
            Assert.AreEqual(1, res3.Delta.stats.modified);

            // 4. Delete prefab -> reported in removedGuids
            AssetDatabase.DeleteAsset(prefabPath);
            AssetDatabase.Refresh();

            var req4 = BuildFollowupRequest(_tempFolder, res3.Delta);
            var res4 = UIStudioPrefabExporter.BuildIncrementalDelta(req4);
            Assert.AreEqual(0, res4.Delta.upsertedPrefabs.Count);
            Assert.IsTrue(res4.Delta.removedGuids.Contains(prefabGuid));
            Assert.GreaterOrEqual(res4.Delta.stats.removed, 1);
        }

        private static IncrementalSyncRequestDto BuildFollowupRequest(string folder, UnitySyncDeltaDto prev)
        {
            var req = new IncrementalSyncRequestDto
            {
                scanFolders = new List<string> { folder },
                forceFull = false
            };
            foreach (var rec in prev.assetRecords)
            {
                if (!string.IsNullOrEmpty(rec.unityDependencyHash))
                {
                    req.previousHashesByGuid[rec.guid] = rec.unityDependencyHash;
                }
                req.previousPathsByGuid[rec.guid] = rec.assetPath;
                if (rec.producedSpriteIds != null) req.knownSpriteIdsByGuid[rec.guid] = new List<string>(rec.producedSpriteIds);
                if (rec.producedFontIds != null) req.knownFontIdsByGuid[rec.guid] = new List<string>(rec.producedFontIds);
                if (rec.producedAtlasIds != null) req.knownAtlasIdsByGuid[rec.guid] = new List<string>(rec.producedAtlasIds);
                if (rec.producedPrefabIds != null) req.knownPrefabIdsByGuid[rec.guid] = new List<string>(rec.producedPrefabIds);
            }
            return req;
        }
    }
}
