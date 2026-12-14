import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ButtonComponent,
  createBlankProject,
  createDefaultComponent,
  createNode,
  createStretchFullRectTransform,
  ImageComponent,
  TmpTextComponent,
  validateProject,
} from '@unity-ui-studio/schema';
import {
  addCommentOp,
  addCommentReplyOp,
  createCliProgram,
  deleteCommentReplyOp,
  findNodesOp,
  getBatchSchemaInfo,
  getComponentSchemaInfo,
  getEnumsSchemaInfo,
  introspectCliCommands,
  listTemplateOverridesOp,
  mergeUnityCatalogSummaryOp,
  reorderNodeOp,
  resolveEditableContainer,
  setUnityLinkOp,
  toggleFavoriteAssetOp,
  updateCommentOp,
  updateCommentReplyOp,
  updateTemplateMetaOp,
} from '@unity-ui-studio/cli';

const execFileAsync = promisify(execFile);
const here = path.dirname(fileURLToPath(import.meta.url));
const CLI_BIN = path.resolve(here, '..', 'dist', 'cli.js');

describe('AI discoverability & full app parity', () => {
  const cleanups: (() => Promise<void>)[] = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!().catch(() => undefined);
    }
  });

  it('introspects the entire CLI command tree, Zod component enums/nested objects, batch ops, and canonical enums', () => {
    const program = createCliProgram();
    const fullCatalog = introspectCliCommands(program);
    expect(fullCatalog.commands.length).toBeGreaterThanOrEqual(95);
    expect(fullCatalog.globalOptions.some((o) => o.flags.includes('--json'))).toBe(true);
    expect(fullCatalog.commands.some((c) => c.command === 'schema commands')).toBe(true);
    expect(fullCatalog.commands.some((c) => c.command === 'unity catalog merge')).toBe(true);
    expect(fullCatalog.commands.some((c) => c.command === 'node find')).toBe(true);
    expect(fullCatalog.commands.some((c) => c.command === 'node reorder')).toBe(true);
    expect(fullCatalog.commands.some((c) => c.command === 'template override list')).toBe(true);

    const webCatalog = introspectCliCommands(program, 'web');
    expect(webCatalog.commands.map((c) => c.command)).toEqual(
      expect.arrayContaining(['web export', 'web import', 'web check', 'web template'])
    );

    // Live Zod enum + nested schema extraction
    const imgSchema = getComponentSchemaInfo('Image') as {
      fields: Record<string, { enum?: unknown[]; fields?: Record<string, unknown> }>;
    };
    expect(imgSchema.fields.imageType.enum).toEqual([
      'Simple',
      'Sliced',
      'Tiled',
      'Filled',
    ]);
    expect(imgSchema.fields.fillMethod.enum).toContain('Radial360');
    expect(imgSchema.fields.color.fields).toHaveProperty('r');

    const txtSchema = getComponentSchemaInfo('TMP_Text') as {
      fields: Record<string, { enum?: unknown[]; fields?: Record<string, unknown> }>;
    };
    expect(txtSchema.fields.horizontalAlignment.enum).toContain('Justified');
    expect(txtSchema.fields.fontStyle.fields).toHaveProperty('bold');

    const batchSchema = getBatchSchemaInfo();
    expect(batchSchema.operations.length).toBeGreaterThanOrEqual(30);

    const enumsSchema = getEnumsSchemaInfo();
    expect(enumsSchema.transitionAction).toEqual(
      expect.arrayContaining(['openScreen', 'openPopup', 'closePopup', 'goBack'])
    );
    expect(enumsSchema.anchorPresets).toHaveLength(16);
  });

  it('supports node find, node reorder, template override list/meta, comment reply edit/delete, favorites, and Unity catalog merge', () => {
    const proj = createBlankProject('Parity Ops');
    const mainScreen = Object.values(proj.screens)[0];
    const header = createNode('Header', mainScreen.rootNodeId, { sizeDelta: { x: 1080, y: 160 } }, [createDefaultComponent('Image')], 'node_header');

    const prefBg = createDefaultComponent('Image') as ImageComponent;
    const prefBtn = createDefaultComponent('Button') as ButtonComponent;
    prefBtn.targetGraphicNodeId = 'pbtn_root';
    const prefRoot = createNode(
      'PrimaryActionButton',
      null,
      { sizeDelta: { x: 460, y: 120 } },
      [prefBg, prefBtn],
      'pbtn_root'
    );
    prefRoot.childrenIds = ['pbtn_label'];
    const prefTxt = createDefaultComponent('TMP_Text') as TmpTextComponent;
    prefTxt.text = 'Action';
    const prefLbl = createNode(
      'Label',
      'pbtn_root',
      createStretchFullRectTransform(),
      [prefTxt],
      'pbtn_label'
    );
    proj.prefabs['prefab_primary_btn'] = {
      id: 'prefab_primary_btn',
      name: 'PrimaryActionButton',
      category: 'Buttons',
      source: 'local',
      rootNodeId: 'pbtn_root',
      nodes: { pbtn_root: prefRoot, pbtn_label: prefLbl },
    };

    const btn1 = createNode('Btn_Details', mainScreen.rootNodeId, { sizeDelta: { x: 400, y: 100 } }, [], 'btn_details');
    btn1.prefabInstance = {
      prefabId: 'prefab_primary_btn',
      overrides: [{ targetSourceNodeId: 'pbtn_label', propertyPath: 'component:TMP_Text.text', value: '500 Tokens Info' }],
    };
    const btn2 = createNode('Btn_QuickBuy', mainScreen.rootNodeId, { sizeDelta: { x: 400, y: 100 } }, [], 'btn_quick_buy');
    btn2.prefabInstance = {
      prefabId: 'prefab_primary_btn',
      overrides: [{ targetSourceNodeId: 'pbtn_label', propertyPath: 'component:TMP_Text.text', value: 'Buy Now — 500 Tokens' }],
    };
    mainScreen.nodes['node_header'] = header;
    mainScreen.nodes['btn_details'] = btn1;
    mainScreen.nodes['btn_quick_buy'] = btn2;
    mainScreen.nodes[mainScreen.rootNodeId].childrenIds.push('node_header', 'btn_details', 'btn_quick_buy');

    const c = resolveEditableContainer(proj, { screenRef: 'MainScreen' });

    // node find across expanded prefab children
    const buttons = findNodesOp(proj, c, { component: 'Button' });
    expect(buttons.length).toBeGreaterThanOrEqual(2);
    const buyText = findNodesOp(proj, c, { text: '500 Tokens' });
    expect(buyText.length).toBeGreaterThanOrEqual(2);
    expect(buyText.some((m) => Boolean(m.fromPrefabInstance))).toBe(true);

    // node reorder (z-order)
    const rootChildren = c.nodes[c.rootNodeId].childrenIds;
    const firstId = rootChildren[0];
    const reordered = reorderNodeOp(proj, c, firstId, 'front');
    expect(reordered.newIndex).toBe(rootChildren.length - 1);
    const back = reorderNodeOp(proj, c, firstId, 'back');
    expect(back.newIndex).toBe(0);

    // template override list + template update
    const ovInfo = listTemplateOverridesOp(proj, c, 'Btn_QuickBuy');
    expect(ovInfo.overrides.length).toBeGreaterThanOrEqual(1);
    const tpl = updateTemplateMetaOp(proj, ovInfo.prefabId, {
      name: 'PrimaryActionBtnRenamed',
      category: 'Buttons',
    });
    expect(tpl.category).toBe('Buttons');

    // comment update (--node) + reply update/delete
    const cmt = addCommentOp(proj, 'MainScreen', {
      body: 'Initial note',
      category: 'note',
    });
    updateCommentOp(proj, 'MainScreen', cmt.id, {
      body: 'Updated note',
      nodeRef: 'Header',
      position: { x: 0.25, y: 0.75 },
    });
    expect(cmt.nodeNameSnapshot).toBe('Header');
    const rep = addCommentReplyOp(proj, 'MainScreen', cmt.id, {
      body: 'First reply',
      author: 'AI',
    });
    updateCommentReplyOp(proj, 'MainScreen', cmt.id, rep.id, 'Edited reply');
    expect(cmt.replies[0].body).toBe('Edited reply');
    deleteCommentReplyOp(proj, 'MainScreen', cmt.id, rep.id);
    expect(cmt.replies).toHaveLength(0);

    // favorites
    const fav = toggleFavoriteAssetOp(proj, 'template', tpl.id);
    expect(fav.favorited).toBe(true);

    // Unity link + catalog merge (preserves local sprites, upserts & prunes unity-sync sprites)
    proj.assets.sprites['local_1'] = {
      id: 'local_1',
      name: 'LocalSprite',
      path: 'assets/sprites/local.png',
      width: 64,
      height: 64,
      pixelsPerUnit: 100,
      border: { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'local',
    };
    proj.assets.sprites['stale_unity'] = {
      id: 'stale_unity',
      name: 'RemovedInUnity',
      path: 'Assets/UI/old.png',
      width: 64,
      height: 64,
      pixelsPerUnit: 100,
      border: { left: 0, bottom: 0, right: 0, top: 0 },
      pivot: { x: 0.5, y: 0.5 },
      source: 'unity-sync',
    };

    setUnityLinkOp(proj, {
      projectPath: 'D:/Games/MyUnityProject',
      scanFolders: ['Assets/UI'],
    });
    const merged = mergeUnityCatalogSummaryOp(proj, {
      projectPath: 'D:/Games/MyUnityProject',
      syncedAt: new Date().toISOString(),
      source: 'unity-editor',
      sprites: [
        {
          id: 'unity_spr_1',
          name: 'GoldCoin',
          path: 'Assets/UI/GoldCoin.png',
          unityGuid: 'abc123',
          width: 128,
          height: 128,
          pixelsPerUnit: 100,
          border: { left: 0, bottom: 0, right: 0, top: 0 },
          pivot: { x: 0.5, y: 0.5 },
          source: 'unity-sync',
        },
      ],
      fonts: [],
      spriteAtlases: [],
      prefabs: [],
      warnings: [],
    });
    expect(merged.spritesUpserted).toBe(1);
    expect(merged.spritesPruned).toBe(1);
    expect(proj.assets.sprites['local_1']).toBeTruthy();
    expect(proj.assets.sprites['unity_spr_1']).toBeTruthy();
    expect(proj.assets.sprites['stale_unity']).toBeUndefined();
    expect(validateProject(proj).success).toBe(true);
  });

  it('supports CLI binary schema commands, expanded inst::src comp set override, and dry-run audit on screen build', async () => {
    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'uistudio-disc-'));
    cleanups.push(() => fs.rm(tmpRoot, { recursive: true, force: true }));

    const run = async (args: string[]) => {
      const { stdout } = await execFileAsync(process.execPath, [CLI_BIN, ...args], {
        windowsHide: true,
      });
      return JSON.parse(stdout) as { ok: boolean; data: Record<string, unknown> };
    };

    const cmdsRes = await run(['--json', 'schema', 'commands']);
    expect(cmdsRes.ok).toBe(true);
    expect(Number(cmdsRes.data.count)).toBeGreaterThanOrEqual(95);

    const compSchemaRes = await run(['--json', 'schema', 'component', 'Image']);
    expect(compSchemaRes.ok).toBe(true);
    expect(
      (compSchemaRes.data.fields as Record<string, { enum?: string[] }>).imageType.enum
    ).toContain('Sliced');

    await run(['--root', tmpRoot, '--json', 'project', 'create', 'DiscDemo']);

    // Add a button, group it as template, then edit its expanded child via comp set (writes PropertyOverride)
    const btnAdd = await run([
      '--root', tmpRoot, '-p', 'DiscDemo', '--json',
      'node', 'add', 'MainScreen', '--widget', 'Button', '--name', 'ActionBtn',
    ]);
    expect(btnAdd.ok).toBe(true);
    const btnId = btnAdd.data.rootNodeId as string;

    const grp = await run([
      '--root', tmpRoot, '-p', 'DiscDemo', '--json',
      'template', 'group', 'MainScreen', btnId, '--name', 'ActionBtnTpl',
    ]);
    expect(grp.ok).toBe(true);
    const tplId = grp.data.templateId as string;
    const tplGet = await run([
      '--root', tmpRoot, '-p', 'DiscDemo', '--json',
      'template', 'get', tplId,
    ]);
    expect(tplGet.ok).toBe(true);
    const tplNodes = tplGet.data.nodes as Record<
      string,
      { id: string; name: string; components?: Array<{ type: string }> }
    >;
    const labelSrcId = Object.values(tplNodes).find((n) =>
      n.components?.some((c) => c.type === 'TMP_Text')
    )!.id;

    const ovSet = await run([
      '--root', tmpRoot, '-p', 'DiscDemo', '--json',
      'comp', 'set', 'MainScreen', `${btnId}::${labelSrcId}`, 'TMP_Text',
      '--set', 'text=Instant Buy!',
    ]);
    expect(ovSet.ok).toBe(true);
    expect(ovSet.data.overrideApplied).toBe(true);

    const ovList = await run([
      '--root', tmpRoot, '-p', 'DiscDemo', '--json',
      'template', 'override', 'list', 'MainScreen', btnId,
    ]);
    expect(ovList.ok).toBe(true);
    const ovs = ovList.data.overrides as { propertyPath: string; value: unknown }[];
    expect(
      ovs.some((o) => o.propertyPath === 'component:TMP_Text.text' && o.value === 'Instant Buy!')
    ).toBe(true);

    // screen build --dry-run returns embedded audit report
    const specFile = path.join(tmpRoot, 'dry.json');
    await fs.writeFile(
      specFile,
      JSON.stringify({
        name: 'DryScreen',
        feature: 'Main',
        kind: 'screen',
        children: [
          {
            name: 'Banner',
            anchor: 'top-stretch',
            size: [0, 120],
            components: [{ type: 'Image', color: '#334155' }],
          },
        ],
      }),
      'utf8'
    );
    const dryRes = await run([
      '--root', tmpRoot, '-p', 'DiscDemo', '--dry-run', '--json',
      'screen', 'build', '--file', specFile,
    ]);
    expect(dryRes.ok).toBe(true);
    expect((dryRes.data.audit as { ok: boolean }).ok).toBe(true);
  }, 30_000);
});
