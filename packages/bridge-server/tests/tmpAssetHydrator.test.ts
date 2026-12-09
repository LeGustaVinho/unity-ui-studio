import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { FontAsset } from '@unity-ui-studio/schema';
import {
  clearTmpStyleDiskCache,
  hydrateStaticSdfFontsSync,
  loadTmpStylesFromUnityProjectSync,
  parseTmpStyleSheetYaml,
  stripTmpSdfSuffix,
} from '../src/tmpAssetHydrator.js';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  clearTmpStyleDiskCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
});

describe('tmpAssetHydrator (project-agnostic TMP StyleSheet & Static SDF font hydration)', () => {
  it('parses TMP_StyleSheet YAML entries including quoted values and escapes', () => {
    const sampleYaml = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!114 &11400000
MonoBehaviour:
  m_ObjectHideFlags: 0
  m_Name: Custom Styles
  m_StyleList:
  - m_Name: goldBold
    m_HashCode: 123456
    m_OpeningDefinition: <b><color=#ffc867>
    m_ClosingDefinition: </color></b>
  - m_Name: "QuotedStyle"
    m_HashCode: 654321
    m_OpeningDefinition: "<size=125%><i>"
    m_ClosingDefinition: "</i></size>"
  - m_Name: EmptyStyle
    m_HashCode: 999
    m_OpeningDefinition: 
    m_ClosingDefinition: 
`;

    const styles = parseTmpStyleSheetYaml(sampleYaml);
    expect(styles['goldBold']).toEqual({
      name: 'goldBold',
      openingDefinition: '<b><color=#ffc867>',
      closingDefinition: '</color></b>',
    });
    expect(styles['QuotedStyle']).toEqual({
      name: 'QuotedStyle',
      openingDefinition: '<size=125%><i>',
      closingDefinition: '</i></size>',
    });
    expect(styles['EmptyStyle']).toEqual({
      name: 'EmptyStyle',
      openingDefinition: '',
      closingDefinition: '',
    });
  });

  it('strips TMP SDF suffixes cleanly', () => {
    expect(stripTmpSdfSuffix('AfacadFlux-Bold SDF')).toBe('AfacadFlux-Bold');
    expect(stripTmpSdfSuffix('Cinzel-Bold_SDF')).toBe('Cinzel-Bold');
    expect(stripTmpSdfSuffix('Inter-Regular - SDF')).toBe('Inter-Regular');
  });

  it('hydrates Static SDF fonts with missing url from sibling .ttf/.otf files and reads TMP_StyleSheet assets from any project layout', () => {
    const projectDir = makeTempDir('uistudio-tmp-hydrator-');
    const fontsDir = path.join(projectDir, 'Assets', 'UI', 'Fonts');
    const stylesDir = path.join(projectDir, 'Assets', 'Resources', 'Style Sheets');
    fs.mkdirSync(fontsDir, { recursive: true });
    fs.mkdirSync(stylesDir, { recursive: true });

    // Create a sibling .ttf font + .meta next to a Static SDF .asset
    const ttfPath = path.join(fontsDir, 'DisplayFont-Bold.ttf');
    fs.writeFileSync(ttfPath, Buffer.from('FAKE_TTF_DATA'));
    fs.writeFileSync(
      `${ttfPath}.meta`,
      'fileFormatVersion: 2\nguid: 11223344556677889900aabbccddeeff\n'
    );

    // Create a TMP_StyleSheet asset
    fs.writeFileSync(
      path.join(stylesDir, 'Default Style Sheet.asset'),
      `%YAML 1.1
--- !u!114 &11400000
MonoBehaviour:
  m_Name: Default Style Sheet
  m_StyleList:
  - m_Name: highlight
    m_HashCode: 42
    m_OpeningDefinition: <color=#00ffcc><b>
    m_ClosingDefinition: </b></color>
`
    );

    const fonts: FontAsset[] = [
      {
        id: 'ufont_sdf_1',
        name: 'DisplayFont-Bold SDF',
        family: 'DisplayFont-Bold SDF',
        path: 'Assets/UI/Fonts/DisplayFont-Bold SDF.asset',
        format: 'ttf',
        source: 'unity-sync',
        unityAssetPath: 'Assets/UI/Fonts/DisplayFont-Bold SDF.asset',
        unityTmpFontAssetGuid: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      },
    ];

    const registered: Array<{ guid: string; mimeType: string }> = [];
    const hydratedCount = hydrateStaticSdfFontsSync(fonts, projectDir, (res) => {
      registered.push({ guid: res.guid, mimeType: res.mimeType });
    });

    expect(hydratedCount).toBe(1);
    expect(fonts[0].url).toBe('/api/unity/asset/11223344556677889900aabbccddeeff');
    expect(fonts[0].unityFontGuid).toBe('11223344556677889900aabbccddeeff');
    expect(registered).toEqual([
      { guid: '11223344556677889900aabbccddeeff', mimeType: 'font/ttf' },
    ]);

    const styles = loadTmpStylesFromUnityProjectSync(projectDir);
    expect(styles?.['highlight']).toEqual({
      name: 'highlight',
      openingDefinition: '<color=#00ffcc><b>',
      closingDefinition: '</b></color>',
    });
  });
});
