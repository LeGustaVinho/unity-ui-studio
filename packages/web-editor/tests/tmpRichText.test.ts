import { describe, expect, it } from 'vitest';
import {
  expandTmpStyles,
  parseTmpColor,
  parseTmpRichText,
  stripTmpRichText,
} from '../src/utils/tmpRichText';

describe('Unity TextMeshPro Rich Text parser', () => {
  it('parses plain text with no tags into a single text token', () => {
    const blocks = parseTmpRichText('Hello World', 36);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].tokens).toEqual([
      { kind: 'text', text: 'Hello World', style: {} },
    ]);
  });

  it('supports nested styling tags (b, i, u, s, sup, sub, case transforms)', () => {
    const blocks = parseTmpRichText(
      '<b>Bold <i>and italic</i></b> <u>under</u> <s>strike</s> <sup>2</sup> <sub>x</sub> <uppercase>up</uppercase> <smallcaps>Sc</smallcaps>',
      32
    );
    expect(blocks).toHaveLength(1);
    const tokens = blocks[0].tokens.filter((t) => t.kind === 'text');
    expect(tokens[0]).toMatchObject({ text: 'Bold ', style: { bold: true } });
    expect(tokens[1]).toMatchObject({
      text: 'and italic',
      style: { bold: true, italic: true },
    });
    expect(tokens.find((t) => t.text === 'under')?.style.underline).toBe(true);
    expect(tokens.find((t) => t.text === 'strike')?.style.strikethrough).toBe(
      true
    );
    expect(tokens.find((t) => t.text === '2')?.style.superscript).toBe(true);
    expect(tokens.find((t) => t.text === 'x')?.style.subscript).toBe(true);
    expect(tokens.find((t) => t.text === 'up')?.style.textTransform).toBe(
      'uppercase'
    );
    expect(tokens.find((t) => t.text === 'Sc')?.style.textTransform).toBe(
      'smallcaps'
    );
  });

  it('parses named colors, hex colors, alpha, mark, and TMP <#hex> shorthand', () => {
    expect(parseTmpColor('#F0A')).toBe('rgb(255, 0, 170)');
    expect(parseTmpColor('#FF000080')).toBe('rgba(255, 0, 0, 0.502)');
    expect(parseTmpColor('yellow')).toBe('#ffff00');
    expect(parseTmpColor('notacolor')).toBeNull();

    const blocks = parseTmpRichText(
      '<#FFD700>Gold</color> <color="red">Red</color> <mark=#2563eb66>Hi</mark> <alpha=#80>Half',
      36
    );
    const textTokens = blocks[0].tokens.filter((t) => t.kind === 'text');
    expect(textTokens.find((t) => t.text === 'Gold')?.style.color).toBe(
      'rgb(255, 215, 0)'
    );
    expect(textTokens.find((t) => t.text === 'Red')?.style.color).toBe(
      '#ff0000'
    );
    expect(textTokens.find((t) => t.text === 'Hi')?.style.mark).toBe(
      'rgba(37, 99, 235, 0.4)'
    );
    expect(textTokens.find((t) => t.text === 'Half')?.style.alpha).toBeCloseTo(
      0.502,
      2
    );
  });

  it('computes absolute, percent, relative, and em <size> values', () => {
    const blocks = parseTmpRichText(
      '<size=48>Abs</size><size=150%>Pct</size><size=+10>Rel</size><size=0.5em>Em</size>',
      40
    );
    const textTokens = blocks[0].tokens.filter((t) => t.kind === 'text');
    expect(textTokens[0].style.fontSize).toBe(48);
    expect(textTokens[1].style.fontSize).toBe(60);
    expect(textTokens[2].style.fontSize).toBe(50);
    expect(textTokens[3].style.fontSize).toBe(20);
  });

  it('honors <noparse> and preserves unrecognized tags & literal < characters', () => {
    const blocks = parseTmpRichText(
      '<noparse><b>raw</b></noparse> HP < 50 <PlayerName> <b>bold</b>',
      30
    );
    const textTokens = blocks[0].tokens.filter((t) => t.kind === 'text');
    expect(textTokens[0].text).toBe('<b>raw</b> HP < 50 <PlayerName> ');
    expect(textTokens[0].style.bold).toBeUndefined();
    expect(textTokens[1]).toMatchObject({
      text: 'bold',
      style: { bold: true },
    });
  });

  it('parses <br>, <space>, <align>, <indent>, <font>, and <sprite> tags', () => {
    const blocks = parseTmpRichText(
      '<align="left">Left<br><space=24px><sprite name="coin" color=#FFD700></align><align="right"><font="Roboto">Right</font></align>',
      36
    );
    expect(blocks).toHaveLength(2);
    expect(blocks[0].align).toBe('left');
    expect(blocks[0].tokens.map((t) => t.kind)).toEqual([
      'text',
      'br',
      'space',
      'sprite',
    ]);
    const spriteTok = blocks[0].tokens[3];
    expect(spriteTok).toMatchObject({
      kind: 'sprite',
      name: 'coin',
      color: 'rgb(255, 215, 0)',
    });
    expect(blocks[1].align).toBe('right');
    expect(blocks[1].tokens[0]).toMatchObject({
      kind: 'text',
      text: 'Right',
      style: { fontFamily: 'Roboto' },
    });
  });

  it('strips rich text tags accurately for layout measurement and AutoSize', () => {
    expect(
      stripTmpRichText(
        '<b>WIN</b> <#FFD700><size=130%>+500</size></color><br><i>Bonus</i> <noparse><b>raw</b></noparse> 5 < 10'
      )
    ).toBe('WIN +500\nBonus <b>raw</b> 5 < 10');
  });

  it('expands TMP_StyleSheet <style=...> tags including quotes, case-insensitivity, nesting, cycle protection, and <noparse>', () => {
    const styles = {
      goldBold: {
        name: 'goldBold',
        openingDefinition: '<b><color=#ffc867>',
        closingDefinition: '</color></b>',
      },
      bigGold: {
        name: 'bigGold',
        openingDefinition: '<size=120%><style="goldBold">',
        closingDefinition: '</style></size>',
      },
      recursiveA: {
        name: 'recursiveA',
        openingDefinition: '<style=recursiveA>X',
        closingDefinition: '</style>',
      },
    };

    expect(expandTmpStyles('Accuracy: <style=goldBold>Mod</style>', styles)).toBe(
      'Accuracy: <b><color=#ffc867>Mod</color></b>'
    );

    // Case-insensitive + quoted
    const blocks = parseTmpRichText(
      'Accuracy: <style="GOLDBOLD">Mod</style> <noparse><style=goldBold>raw</style></noparse>',
      32,
      styles
    );
    const textTokens = blocks[0].tokens.filter((t) => t.kind === 'text');
    expect(textTokens[0]).toMatchObject({ text: 'Accuracy: ' });
    expect(textTokens[1]).toMatchObject({
      text: 'Mod',
      style: { bold: true, color: 'rgb(255, 200, 103)' },
    });
    expect(textTokens[2].text).toBe(' <style=goldBold>raw</style>');

    // Nested style expansion
    const nested = parseTmpRichText('<style=bigGold>Hi</style>', 20, styles);
    const nestedTokens = nested[0].tokens.filter((t) => t.kind === 'text');
    expect(nestedTokens[0]).toMatchObject({
      text: 'Hi',
      style: { bold: true, color: 'rgb(255, 200, 103)', fontSize: 24 },
    });

    // Cycle protection terminates cleanly
    const cyc = expandTmpStyles('<style=recursiveA>OK</style>', styles);
    expect(cyc).toContain('OK');

    // stripTmpRichText strips expanded style tags
    expect(stripTmpRichText('Accuracy: <style=goldBold>Mod</style>', styles)).toBe(
      'Accuracy: Mod'
    );
  });
});
