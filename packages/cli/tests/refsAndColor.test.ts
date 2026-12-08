import { describe, expect, it } from 'vitest';
import { createNode, createStarterProject } from '@unity-ui-studio/schema';
import {
  CliError,
  parseColor,
  parsePadding,
  parseVec2,
  resolveFeatureRef,
  resolveNodeRef,
  resolveScreenRef,
  rgbaToHex,
} from '@unity-ui-studio/cli';

describe('color, vec2, and padding parsers', () => {
  it('parses hex, rgba(), named colors, and Unity RGBA objects', () => {
    expect(parseColor('#2563EB')).toEqual({
      r: 0.145,
      g: 0.388,
      b: 0.922,
      a: 1,
    });
    expect(parseColor('#00000080').a).toBeCloseTo(0.502, 2);
    expect(parseColor('rgba(255, 128, 0, 0.5)')).toEqual({
      r: 1,
      g: 0.502,
      b: 0,
      a: 0.5,
    });
    expect(parseColor({ r: 0.5, g: 0.25, b: 1, a: 0.8 })).toEqual({
      r: 0.5,
      g: 0.25,
      b: 1,
      a: 0.8,
    });
    expect(rgbaToHex({ r: 1, g: 0, b: 0.5, a: 1 })).toBe('#FF0080');
  });

  it('parses Vec2 and LayoutPadding shorthands', () => {
    expect(parseVec2('1080x2160')).toEqual({ x: 1080, y: 2160 });
    expect(parseVec2('-24, 48')).toEqual({ x: -24, y: 48 });
    expect(parseVec2([120, 64])).toEqual({ x: 120, y: 64 });
    expect(parsePadding(16)).toEqual({ left: 16, right: 16, top: 16, bottom: 16 });
    expect(parsePadding([24, 12])).toEqual({
      left: 24,
      right: 24,
      top: 12,
      bottom: 12,
    });
    expect(parsePadding('10,20,30,40')).toEqual({
      left: 10,
      right: 20,
      top: 30,
      bottom: 40,
    });
  });
});

describe('flexible reference resolver', () => {
  it('resolves feature, screen by name or Feature/Screen path, and nodes by path/index', () => {
    const project = createStarterProject('Test');
    const feat = resolveFeatureRef(project, 'Monster Market');
    expect(feat.name).toBe('Monster Market');

    const shop = resolveScreenRef(project, 'Monster Market/ShopMainScreen');
    expect(shop.name).toBe('ShopMainScreen');
    expect(resolveScreenRef(project, shop.id).id).toBe(shop.id);

    // Add duplicate sibling names to verify disambiguation and [index] syntax
    const root = shop.nodes[shop.rootNodeId];
    const dupA = createNode('Badge', root.id, undefined, [], 'node_dup_a');
    const dupB = createNode('Badge', root.id, undefined, [], 'node_dup_b');
    shop.nodes[dupA.id] = dupA;
    shop.nodes[dupB.id] = dupB;
    root.childrenIds.push(dupA.id, dupB.id);

    expect(resolveNodeRef(shop.rootNodeId, shop.nodes, 'Badge[0]').id).toBe('node_dup_a');
    expect(resolveNodeRef(shop.rootNodeId, shop.nodes, 'Badge[1]').id).toBe('node_dup_b');

    let caught: unknown;
    try {
      resolveNodeRef(shop.rootNodeId, shop.nodes, 'Badge');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(CliError);
    expect((caught as CliError).exitCode).toBe(2);
    expect((caught as CliError).candidates?.length).toBe(2);
  });
});
