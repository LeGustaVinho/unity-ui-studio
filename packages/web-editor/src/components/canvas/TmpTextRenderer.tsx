import React, { useMemo } from 'react';
import {
  FontAsset,
  SpriteAsset,
  TmpTextComponent,
} from '@unity-ui-studio/schema';
import { rgbaToCss } from '../../utils/color';
import {
  parseTmpRichText,
  stripTmpRichText,
  TmpInlineToken,
  TmpRichTextBlock,
} from '../../utils/tmpRichText';

interface TmpTextRendererProps {
  component: TmpTextComponent;
  font?: FontAsset;
  allFonts?: Record<string, FontAsset>;
  sprites?: Record<string, SpriteAsset>;
  width: number;
  height: number;
  overrideText?: string;
}

function findMatchingFontFamily(
  requestedName: string,
  allFonts?: Record<string, FontAsset>
): string {
  if (allFonts) {
    const needle = requestedName.trim().toLowerCase();
    for (const f of Object.values(allFonts)) {
      if (
        f.name.toLowerCase() === needle ||
        f.familyName.toLowerCase() === needle
      ) {
        return `"${f.familyName}", Inter, sans-serif`;
      }
    }
  }
  return `"${requestedName}", Inter, sans-serif`;
}

function findMatchingSprite(
  name?: string,
  sprites?: Record<string, SpriteAsset>
): SpriteAsset | undefined {
  if (!name || !sprites) return undefined;
  const needle = name.trim().toLowerCase();
  for (const sp of Object.values(sprites)) {
    if (sp.name.toLowerCase() === needle) return sp;
  }
  // Fallback: match asset filename without extension
  for (const sp of Object.values(sprites)) {
    const base = (sp.unityAssetPath ?? sp.name)
      .split('/')
      .pop()
      ?.replace(/\.[^.]+$/, '')
      .toLowerCase();
    if (base === needle) return sp;
  }
  return undefined;
}

/**
 * Closest-possible browser approximation of Unity TextMeshPro (TMP_Text),
 * including Unity TMP Rich Text (HTML-like markup tags) rendered safely as React elements.
 */
export const TmpTextRenderer: React.FC<TmpTextRendererProps> = React.memo(
  ({ component, font, allFonts, sprites, width, height, overrideText }) => {
    const rawText = overrideText !== undefined ? overrideText : component.text;
    const richTextEnabled = component.richText !== false;
    const hasMarkup = richTextEnabled && rawText.includes('<');

    // Measure plain text (tags stripped) when estimating TMP AutoSize
    const plainForSizing = useMemo(() => {
      const base = hasMarkup ? stripTmpRichText(rawText) : rawText;
      if (component.fontStyle.upperCase) return base.toUpperCase();
      if (component.fontStyle.lowerCase) return base.toLowerCase();
      return base;
    }, [
      rawText,
      hasMarkup,
      component.fontStyle.upperCase,
      component.fontStyle.lowerCase,
    ]);

    // Approximate TMP auto-size if enabled
    let effectiveSize = component.fontSize;
    if (component.autoSize && plainForSizing.length > 0) {
      const estCharWidth = 0.56;
      const maxByWidth =
        width / Math.max(1, plainForSizing.length * estCharWidth);
      const maxByHeight = height * 0.78;
      effectiveSize = Math.max(
        component.fontSizeMin,
        Math.min(component.fontSizeMax, Math.min(maxByWidth, maxByHeight))
      );
    }

    const richBlocks = useMemo<TmpRichTextBlock[] | null>(() => {
      if (!hasMarkup) return null;
      return parseTmpRichText(rawText, effectiveSize);
    }, [hasMarkup, rawText, effectiveSize]);

    const alignItems =
      component.verticalAlignment === 'Top'
        ? 'flex-start'
        : component.verticalAlignment === 'Bottom'
          ? 'flex-end'
          : 'center';

    const justifyContent =
      component.horizontalAlignment === 'Left'
        ? 'flex-start'
        : component.horizontalAlignment === 'Right'
          ? 'flex-end'
          : 'center';

    const textAlign: React.CSSProperties['textAlign'] =
      component.horizontalAlignment === 'Left'
        ? 'left'
        : component.horizontalAlignment === 'Right'
          ? 'right'
          : component.horizontalAlignment === 'Justified' ||
              component.horizontalAlignment === 'Flush'
            ? 'justify'
            : 'center';

    const baseDecorations: string[] = [];
    if (component.fontStyle.underline) baseDecorations.push('underline');
    if (component.fontStyle.strikethrough) baseDecorations.push('line-through');

    const isClipped =
      component.overflowMode === 'Masking' ||
      component.overflowMode === 'Truncate' ||
      component.overflowMode === 'Ellipsis';

    const outlinePx =
      component.outlineWidth > 0
        ? Math.max(1, component.outlineWidth * effectiveSize * 0.16)
        : 0;
    const outlineCol = rgbaToCss(component.outlineColor);

    const renderTokens = (tokens: TmpInlineToken[], blockIdx: number) =>
      tokens.map((tok, tokIdx) => {
        const key = `${blockIdx}_${tokIdx}`;
        if (tok.kind === 'br') {
          return <br key={key} />;
        }
        if (tok.kind === 'space') {
          return (
            <span
              key={key}
              style={{ display: 'inline-block', width: tok.width }}
            />
          );
        }
        if (tok.kind === 'sprite') {
          const sp = findMatchingSprite(tok.name, sprites);
          const glyphSize = tok.style.fontSize ?? effectiveSize;
          if (sp?.url) {
            return (
              <img
                key={key}
                src={sp.url}
                alt={tok.name ?? 'sprite'}
                draggable={false}
                style={{
                  display: 'inline-block',
                  height: `${glyphSize}px`,
                  width: 'auto',
                  verticalAlign: '-0.18em',
                  objectFit: 'contain',
                  opacity: tok.style.alpha,
                }}
              />
            );
          }
          const badgeLabel =
            tok.name ??
            (tok.index !== undefined ? `#${tok.index}` : 'sprite');
          return (
            <span
              key={key}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                padding: '0 0.28em',
                margin: '0 0.08em',
                borderRadius: '0.22em',
                backgroundColor: 'rgba(148, 163, 184, 0.22)',
                border: '1px solid rgba(148, 163, 184, 0.45)',
                fontSize: `${Math.max(10, Math.round(glyphSize * 0.72))}px`,
                lineHeight: 1.2,
                verticalAlign: '0.08em',
                color: tok.color ?? tok.style.color,
                opacity: tok.style.alpha,
              }}
            >
              [{badgeLabel}]
            </span>
          );
        }

        // Text token
        const st = tok.style;
        let text = tok.text;
        const effectiveTransform =
          st.textTransform ??
          (component.fontStyle.upperCase
            ? 'uppercase'
            : component.fontStyle.lowerCase
              ? 'lowercase'
              : component.fontStyle.smallCaps
                ? 'smallcaps'
                : 'none');

        if (effectiveTransform === 'uppercase') {
          text = text.toUpperCase();
        } else if (effectiveTransform === 'lowercase') {
          text = text.toLowerCase();
        }

        const spanStyle: React.CSSProperties = {};
        if (st.fontWeight !== undefined) {
          spanStyle.fontWeight = st.fontWeight;
        } else if (st.bold) {
          spanStyle.fontWeight = 700;
        }
        if (st.italic) spanStyle.fontStyle = 'italic';

        if (st.underline || st.strikethrough) {
          const dec = new Set(baseDecorations);
          if (st.underline) dec.add('underline');
          if (st.strikethrough) dec.add('line-through');
          spanStyle.textDecoration = Array.from(dec).join(' ');
        }

        if (effectiveTransform === 'smallcaps') {
          spanStyle.fontVariant = 'small-caps';
        }
        if (st.color) spanStyle.color = st.color;
        if (st.alpha !== undefined) spanStyle.opacity = st.alpha;
        if (st.mark) {
          spanStyle.backgroundColor = st.mark;
          spanStyle.borderRadius = '0.12em';
          spanStyle.padding = '0 0.08em';
        }

        let tokenFontSize = st.fontSize;
        if (st.superscript || st.subscript) {
          const baseSz = tokenFontSize ?? effectiveSize;
          tokenFontSize = Math.max(1, baseSz * 0.65);
          spanStyle.verticalAlign = st.superscript ? 'super' : 'sub';
          spanStyle.lineHeight = 0;
        }
        if (tokenFontSize !== undefined) {
          spanStyle.fontSize = `${tokenFontSize}px`;
        }

        if (st.fontFamily) {
          spanStyle.fontFamily = findMatchingFontFamily(
            st.fontFamily,
            allFonts
          );
        } else if (st.monospace) {
          spanStyle.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, monospace';
        }

        if (st.letterSpacing) spanStyle.letterSpacing = st.letterSpacing;
        if (st.voffset) {
          spanStyle.position = 'relative';
          spanStyle.bottom = st.voffset;
        }
        if (st.nobr) spanStyle.whiteSpace = 'nowrap';

        const transforms: string[] = [];
        if (st.rotate !== undefined && st.rotate !== 0) {
          // Unity TMP positive rotation is counter-clockwise
          transforms.push(`rotate(${-st.rotate}deg)`);
        }
        if (st.scaleX !== undefined && st.scaleX !== 1) {
          transforms.push(`scaleX(${st.scaleX})`);
        }
        if (transforms.length > 0) {
          spanStyle.display = 'inline-block';
          spanStyle.transform = transforms.join(' ');
        }

        const hasInlineStyle =
          Object.keys(spanStyle).length > 0 || st.linkId !== undefined;
        if (!hasInlineStyle) {
          return <React.Fragment key={key}>{text}</React.Fragment>;
        }
        return (
          <span
            key={key}
            style={spanStyle}
            data-tmp-link={st.linkId}
          >
            {text}
          </span>
        );
      });

    const renderContent = () => {
      if (!richBlocks) {
        return plainForSizing;
      }
      const singlePlainBlock =
        richBlocks.length === 1 &&
        !richBlocks[0].align &&
        !richBlocks[0].indent &&
        !richBlocks[0].lineIndent &&
        !richBlocks[0].marginLeft &&
        !richBlocks[0].marginRight &&
        !richBlocks[0].lineHeight &&
        !richBlocks[0].width;

      if (singlePlainBlock) {
        return renderTokens(richBlocks[0].tokens, 0);
      }

      return richBlocks.map((block, bIdx) => {
        const blockStyle: React.CSSProperties = {
          textAlign: block.align ?? textAlign,
        };
        if (block.indent || block.marginLeft) {
          blockStyle.paddingLeft =
            block.indent && block.marginLeft
              ? `calc(${block.indent} + ${block.marginLeft})`
              : (block.indent ?? block.marginLeft);
        }
        if (block.marginRight) blockStyle.paddingRight = block.marginRight;
        if (block.lineIndent) blockStyle.textIndent = block.lineIndent;
        if (block.lineHeight) blockStyle.lineHeight = block.lineHeight;
        if (block.width) blockStyle.maxWidth = block.width;

        return (
          <div key={bIdx} style={blockStyle}>
            {renderTokens(block.tokens, bIdx)}
          </div>
        );
      });
    };

    return (
      <div
        className="w-full h-full flex pointer-events-none"
        style={{
          alignItems,
          justifyContent,
          overflow: isClipped ? 'hidden' : 'visible',
        }}
      >
        <div
          style={{
            width: component.wordWrapping ? '100%' : 'auto',
            fontFamily: font
              ? `"${font.familyName}", Inter, sans-serif`
              : 'Inter, -apple-system, BlinkMacSystemFont, sans-serif',
            fontSize: `${effectiveSize}px`,
            fontWeight: component.fontStyle.bold ? 700 : 400,
            fontStyle: component.fontStyle.italic ? 'italic' : 'normal',
            fontVariant: component.fontStyle.smallCaps
              ? 'small-caps'
              : undefined,
            textDecoration: baseDecorations.length
              ? baseDecorations.join(' ')
              : 'none',
            color: rgbaToCss(component.color),
            textAlign,
            whiteSpace: component.wordWrapping ? 'pre-wrap' : 'pre',
            wordBreak: component.wordWrapping ? 'break-word' : 'normal',
            textOverflow:
              component.overflowMode === 'Ellipsis' ? 'ellipsis' : 'clip',
            overflow: isClipped ? 'hidden' : 'visible',
            letterSpacing: `${component.characterSpacing * 0.01}em`,
            lineHeight: `${Math.max(0.8, 1.15 + component.lineSpacing * 0.015)}`,
            WebkitTextStroke:
              outlinePx > 0 ? `${outlinePx}px ${outlineCol}` : undefined,
            paintOrder: outlinePx > 0 ? 'stroke fill' : undefined,
          }}
        >
          {renderContent()}
        </div>
      </div>
    );
  }
);
