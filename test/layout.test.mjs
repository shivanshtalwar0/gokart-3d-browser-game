import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transform } from 'lightningcss';
import postcss from 'postcss';

const __dirname = dirname(fileURLToPath(import.meta.url));
const realCSS = readFileSync(resolve(__dirname, '..', 'styles.css'), 'utf-8');

// ---- helpers ----

function queryKey(query) {
  return JSON.stringify(query);
}

function parseCss(cssText) {
  let captured = null;
  const result = transform({
    filename: 'test.css',
    code: Buffer.from(cssText),
    minify: false,
    visitor: {
      StyleSheet(sheet) { captured = sheet; }
    }
  });
  assert.ok(captured, 'StyleSheet visitor must capture sheet');
  const code = result.code.toString();
  const root = postcss.parse(code);
  return { sheet: captured, root, code };
}

function buildSpec(fixtureCss) {
  const parsed = parseCss(fixtureCss);
  let queryAST = null;
  for (const rule of parsed.sheet.rules) {
    if (rule.type === 'media') {
      queryAST = rule.value.query;
      break;
    }
  }
  assert.ok(queryAST, 'fixture must contain a media rule');

  let canonicalParams = null;
  for (const node of parsed.root.nodes) {
    if (node.type === 'atrule' && node.name === 'media') {
      canonicalParams = node.params;
      break;
    }
  }
  assert.ok(canonicalParams, 'fixture must produce canonical media at-rule');

  return { queryKey: queryKey(queryAST), canonicalParams };
}

function findExactTopLevelMedia(sheet, root, expectedSpec) {
  const lightningMatches = [];
  for (const rule of sheet.rules) {
    if (rule.type === 'media' && queryKey(rule.value.query) === expectedSpec.queryKey) {
      lightningMatches.push(rule);
    }
  }
  assert.strictEqual(lightningMatches.length, 1,
    `Expected exactly 1 Lightning media with query key, got ${lightningMatches.length}`);

  const postcssMatches = [];
  for (const node of root.nodes) {
    if (node.type === 'atrule' && node.name === 'media' && node.params === expectedSpec.canonicalParams) {
      postcssMatches.push(node);
    }
  }
  assert.strictEqual(postcssMatches.length, 1,
    `Expected exactly 1 canonical media with params "${expectedSpec.canonicalParams}", got ${postcssMatches.length}`);

  return { queryAst: lightningMatches[0].value.query, canonicalAtRule: postcssMatches[0] };
}

function effectiveMap(atRule, targetSelector) {
  const store = new Map();
  for (const node of atRule.nodes) {
    if (node.type === 'rule' && node.selectors.includes(targetSelector)) {
      for (const decl of node.nodes) {
        if (decl.type === 'decl') {
          const prev = store.get(decl.prop);
          const imp = decl.important === true;
          if (!prev) {
            store.set(decl.prop, { value: decl.value, important: imp });
          } else if (imp && !prev.important) {
            store.set(decl.prop, { value: decl.value, important: imp });
          } else if (!imp && prev.important) {
            // skip — later normal never overrides prior !important
          } else {
            store.set(decl.prop, { value: decl.value, important: imp });
          }
        }
      }
    }
  }
  const out = new Map();
  for (const [k, v] of store) out.set(k, v.value);
  return out;
}

// ---- viewport evaluation ----

function evalFeature(ft, width, height) {
  if (ft.type !== 'feature') throw new Error(`Unsupported condition type: ${ft.type}`);
  const rv = ft.value;
  if (rv.type !== 'range') throw new Error(`Unsupported feature value type: ${rv.type}`);
  const name = rv.name;
  const op = rv.operator;
  const pxVal = rv.value.value.value.value;
  let actual;
  if (name === 'width') actual = width;
  else if (name === 'height') actual = height;
  else throw new Error(`Unsupported feature name: ${name}`);

  switch (op) {
    case 'less-than-equal': return actual <= pxVal;
    case 'greater-than-equal': return actual >= pxVal;
    default: throw new Error(`Unsupported operator: ${op}`);
  }
}

function evalCondition(cond, width, height) {
  if (cond.type === 'feature') return evalFeature(cond, width, height);
  if (cond.type === 'operation') {
    if (cond.operator === 'and') {
      return cond.conditions.every(c => evalCondition(c, width, height));
    }
    throw new Error(`Unsupported operation: ${cond.operator}`);
  }
  throw new Error(`Unsupported condition type: ${cond.type}`);
}

function evalViewport(queryAst, width, height) {
  const mq = queryAst.mediaQueries[0];
  if (mq.qualifier !== null) throw new Error('Unsupported qualifier');
  if (mq.mediaType !== 'all') throw new Error('Unsupported mediaType');
  return evalCondition(mq.condition, width, height);
}

// ---- build expected specs ----

const smallSpec = buildSpec(
  '@media (max-width:480px) and (max-height:900px){.probe{color:red}}');
const desktopSpec = buildSpec(
  '@media (min-width:1024px){.probe{color:red}}');
const wideSpec = buildSpec(
  '@media (min-width:1280px) and (min-height:800px){.probe{color:red}}');

// ---- auditLayout ----

function auditLayout(cssText) {
  // Step 1: Raw prevalidation with PostCSS before Lightning transform
  try {
    postcss.parse(cssText);
  } catch (e) {
    throw new Error(`Malformed CSS: ${e.message}`);
  }

  const parsed = parseCss(cssText);

  // ---- small media ----
  const { queryAst: smallAst, canonicalAtRule: smallAtRule } =
    findExactTopLevelMedia(parsed.sheet, parsed.root, smallSpec);

  const smallRaceMap = effectiveMap(smallAtRule, '#race-status');
  assert.strictEqual(smallRaceMap.get('left'), 'max(8px, env(safe-area-inset-left))', 'small race left');
  assert.strictEqual(smallRaceMap.get('right'), 'calc(max(8px, env(safe-area-inset-right)) + 124px)', 'small race right');
  assert.strictEqual(smallRaceMap.get('transform'), 'none', 'small race transform');
  assert.strictEqual(smallRaceMap.get('min-width'), '0', 'small race min-width');
  assert.strictEqual(smallRaceMap.get('padding'), '6px 12px', 'small race padding');

  const smallActionsMap = effectiveMap(smallAtRule, '.top-actions');
  assert.strictEqual(smallActionsMap.get('top'), 'max(8px, env(safe-area-inset-top))', 'small actions top');
  assert.strictEqual(smallActionsMap.get('right'), 'max(8px, env(safe-area-inset-right))', 'small actions right');
  assert.strictEqual(smallActionsMap.get('gap'), '4px', 'small actions gap');

  const smallPauseMap = effectiveMap(smallAtRule, '#pause-button');
  assert.strictEqual(smallPauseMap.get('width'), '56px', 'small pause width');
  assert.strictEqual(smallPauseMap.get('flex'), '0 0 56px', 'small pause flex');
  assert.strictEqual(smallPauseMap.get('min-width'), '56px', 'small pause min-width');
  assert.strictEqual(smallPauseMap.get('min-height'), '56px', 'small pause min-height');

  const smallSoundMap = effectiveMap(smallAtRule, '#sound-button');
  assert.strictEqual(smallSoundMap.get('width'), '56px', 'small sound width');
  assert.strictEqual(smallSoundMap.get('flex'), '0 0 56px', 'small sound flex');
  assert.strictEqual(smallSoundMap.get('min-width'), '56px', 'small sound min-width');
  assert.strictEqual(smallSoundMap.get('min-height'), '56px', 'small sound min-height');

  // ---- desktop media ----
  const { queryAst: desktopAst, canonicalAtRule: desktopAtRule } =
    findExactTopLevelMedia(parsed.sheet, parsed.root, desktopSpec);

  const desktopRaceMap = effectiveMap(desktopAtRule, '#race-status');
  assert.strictEqual(desktopRaceMap.get('left'), '16px', 'desktop race left');
  assert.strictEqual(desktopRaceMap.get('top'), 'max(16px, env(safe-area-inset-top))', 'desktop race top');
  assert.strictEqual(desktopRaceMap.get('transform'), 'none', 'desktop race transform');

  const desktopActionsMap = effectiveMap(desktopAtRule, '.top-actions');
  assert.strictEqual(desktopActionsMap.get('top'), 'max(16px, env(safe-area-inset-top))', 'desktop actions top');
  assert.strictEqual(desktopActionsMap.get('right'), 'max(16px, env(safe-area-inset-right))', 'desktop actions right');

  // ---- wide media ----
  const { queryAst: wideAst, canonicalAtRule: wideAtRule } =
    findExactTopLevelMedia(parsed.sheet, parsed.root, wideSpec);

  const wideRaceMap = effectiveMap(wideAtRule, '#race-status');
  assert.strictEqual(wideRaceMap.get('max-width'), '360px', 'wide race max-width');
  assert.strictEqual(wideRaceMap.get('padding'), '12px 24px', 'wide race padding');

  const widePauseMap = effectiveMap(wideAtRule, '#pause-button');
  assert.strictEqual(widePauseMap.get('min-width'), '48px', 'wide pause min-width');
  assert.strictEqual(widePauseMap.get('min-height'), '48px', 'wide pause min-height');
  assert.strictEqual(widePauseMap.get('font-size'), '.95rem', 'wide pause font-size');

  const wideSoundMap = effectiveMap(wideAtRule, '#sound-button');
  assert.strictEqual(wideSoundMap.get('min-width'), '48px', 'wide sound min-width');
  assert.strictEqual(wideSoundMap.get('min-height'), '48px', 'wide sound min-height');
  assert.strictEqual(wideSoundMap.get('font-size'), '.95rem', 'wide sound font-size');

  // ---- top-level reset box-sizing audit ----
  // LightningCSS canonicalizes *::before → :before, *::after → :after.
  const topLevelRules = parsed.root.nodes.filter(n => n.type === 'rule');
  const resetCandidates = topLevelRules.filter(r => {
    const selSet = new Set(r.selectors);
    return selSet.size === 3 && selSet.has('*') && selSet.has(':before') && selSet.has(':after');
  });
  assert.strictEqual(resetCandidates.length, 1,
    `Must have exactly 1 top-level reset rule with *,:before,:after, got ${resetCandidates.length}`);

  for (const target of ['*', ':before', ':after']) {
    const store = new Map();
    for (const rule of topLevelRules) {
      if (rule.selectors.includes(target)) {
        for (const decl of rule.nodes) {
          if (decl.type === 'decl' && decl.prop === 'box-sizing') {
            const prev = store.get('box-sizing');
            const imp = decl.important === true;
            if (!prev) {
              store.set('box-sizing', { value: decl.value, important: imp });
            } else if (imp && !prev.important) {
              store.set('box-sizing', { value: decl.value, important: imp });
            } else if (!imp && prev.important) {
              // skip
            } else {
              store.set('box-sizing', { value: decl.value, important: imp });
            }
          }
        }
      }
    }
    const bs = store.get('box-sizing');
    assert.ok(bs, `Must have box-sizing for ${target}`);
    assert.strictEqual(bs.value, 'border-box',
      `box-sizing for ${target} must be border-box, got ${bs.value}`);
  }

  // ---- in-audit viewport evaluation ----
  const viewportSmall = {};
  const smallViewports = [[390,844],[320,568],[480,850],[1440,900],[390,1024]];
  for (const [w, h] of smallViewports) {
    viewportSmall[`${w}x${h}`] = evalViewport(smallAst, w, h);
  }
  assert.strictEqual(viewportSmall['390x844'], true, '390x844 should match small');
  assert.strictEqual(viewportSmall['320x568'], true, '320x568 should match small');
  assert.strictEqual(viewportSmall['480x850'], true, '480x850 should match small');
  assert.strictEqual(viewportSmall['1440x900'], false, '1440x900 should NOT match small');
  assert.strictEqual(viewportSmall['390x1024'], false, '390x1024 should NOT match small');

  const viewportDesktop = {};
  for (const [w, h] of [[1440,900],[390,844]]) {
    viewportDesktop[`${w}x${h}`] = evalViewport(desktopAst, w, h);
  }
  assert.strictEqual(viewportDesktop['1440x900'], true);
  assert.strictEqual(viewportDesktop['390x844'], false);

  const viewportWide = {};
  for (const [w, h] of [[1440,900],[390,844]]) {
    viewportWide[`${w}x${h}`] = evalViewport(wideAst, w, h);
  }
  assert.strictEqual(viewportWide['1440x900'], true);
  assert.strictEqual(viewportWide['390x844'], false);

  // ---- in-audit geometry ----
  const buttonW = parseInt(smallPauseMap.get('width'), 10);
  assert.strictEqual(buttonW, 56);
  const actionGap = parseInt(smallActionsMap.get('gap'), 10);
  assert.strictEqual(actionGap, 4);
  const actionTotal = 2 * buttonW + actionGap;
  const hudRightReserve = 124;

  const widths = [320, 390, 480];
  const safes = [0, 8, 24];
  for (const width of widths) {
    for (const leftRaw of safes) {
      for (const rightRaw of safes) {
        const sl = Math.max(8, leftRaw);
        const sr = Math.max(8, rightRaw);
        const hudLeft = sl;
        const hudRight = width - sr - hudRightReserve;
        const hudW = hudRight - hudLeft;
        const actRight = width - sr;
        const actLeft = actRight - actionTotal;
        const gap = actLeft - hudRight;
        const ctx = `w=${width} l=${leftRaw} r=${rightRaw}`;
        assert.ok(hudW > 0, `${ctx}: hudW ${hudW} must be positive`);
        assert.strictEqual(actRight - actLeft, actionTotal, `${ctx}: action width`);
        assert.strictEqual(gap, 8, `${ctx}: gap ${gap} must be 8`);
        assert.ok(actLeft >= hudRight, `${ctx}: actions must not overlap HUD`);
      }
    }
  }

  const w = 390;
  const sr0 = Math.max(8, 0);
  const sl0 = Math.max(8, 0);
  const exact390x844 = {
    hudLeft: sl0,
    hudRight: w - sr0 - 124,
    actionLeft: w - sr0 - 116,
    actionRight: w - sr0,
    gap: (w - sr0 - 116) - (w - sr0 - 124),
  };
  assert.deepStrictEqual(exact390x844,
    { hudLeft: 8, hudRight: 258, actionLeft: 266, actionRight: 382, gap: 8 });

  // ---- return evidence ----
  return {
    smallMedia: {
      queryAst: smallAst,
      canonicalAtRule: smallAtRule,
      raceMap: smallRaceMap,
      actionsMap: smallActionsMap,
      pauseMap: smallPauseMap,
      soundMap: smallSoundMap,
    },
    desktopMedia: {
      queryAst: desktopAst,
      canonicalAtRule: desktopAtRule,
      raceMap: desktopRaceMap,
      actionsMap: desktopActionsMap,
    },
    wideMedia: {
      queryAst: wideAst,
      canonicalAtRule: wideAtRule,
      raceMap: wideRaceMap,
      pauseMap: widePauseMap,
      soundMap: wideSoundMap,
    },
    viewport: {
      small: viewportSmall,
      desktop: viewportDesktop,
      wide: viewportWide,
    },
    geometry: {
      buttonWidth: buttonW,
      actionGap,
      hudRightReserve,
      exact390x844,
    },
  };
}

// ---- reusable block builders (avoids duplication) ----

const RESET_BLOCK = '*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }';

function smallMediaBlock() {
  return [
    '@media (max-width:480px) and (max-height:900px) {',
    '  #race-status { left: max(8px, env(safe-area-inset-left)); right: calc(max(8px, env(safe-area-inset-right)) + 124px); transform: none; min-width: 0; padding: 6px 12px; }',
    '  .top-actions { top: max(8px, env(safe-area-inset-top)); right: max(8px, env(safe-area-inset-right)); gap: 4px; }',
    '  #pause-button { width: 56px; flex: 0 0 56px; min-width: 56px; min-height: 56px; }',
    '  #sound-button { width: 56px; flex: 0 0 56px; min-width: 56px; min-height: 56px; }',
    '}',
  ].join('\n');
}

function desktopMediaBlock() {
  return [
    '@media (min-width:1024px) {',
    '  #race-status { left: 16px; top: max(16px, env(safe-area-inset-top)); transform: none; }',
    '  .top-actions { top: max(16px, env(safe-area-inset-top)); right: max(16px, env(safe-area-inset-right)); }',
    '}',
  ].join('\n');
}

function wideMediaBlock() {
  return [
    '@media (min-width:1280px) and (min-height:800px) {',
    '  #race-status { max-width: 360px; padding: 12px 24px; }',
    '  #pause-button, #sound-button { min-width: 48px; min-height: 48px; font-size: 0.95rem; }',
    '}',
  ].join('\n');
}

function validFixture() {
  return [RESET_BLOCK, smallMediaBlock(), desktopMediaBlock(), wideMediaBlock()].join('\n');
}

function escapedFixture() {
  return [
    String.raw`*, *::before, *::after { box-sizing: border-box; }`,
    String.raw`@me\64 ia (max-width:480px) and (max-height:900px) {`,
    String.raw`  #\72 ace-status { \6c eft: max(8px, env(safe-area-inset-left)); right: calc(max(8px, env(safe-area-inset-right)) + 124px); transform: none; min-width: 0; padding: 6px 12px; }`,
    String.raw`  .\74 op-actions { top: max(8px, env(safe-area-inset-top)); right: max(8px, env(safe-area-inset-right)); \67 ap: 4px; }`,
    String.raw`  #pause-button { \77 idth: 56px; flex: 0 0 56px; min-width: 56px; min-height: 56px; }`,
    String.raw`  #sound-button { width: 56px; flex: 0 0 56px; min-width: 56px; min-height: 56px; }`,
    String.raw`}`,
    String.raw`@me\64 ia (min-width:1024px) {`,
    String.raw`  #race-status { left: 16px; top: max(16px, env(safe-area-inset-top)); transform: none; }`,
    String.raw`  .top-actions { top: max(16px, env(safe-area-inset-top)); right: max(16px, env(safe-area-inset-right)); }`,
    String.raw`}`,
    String.raw`@me\64 ia (min-width:1280px) and (min-height:800px) {`,
    String.raw`  #race-status { max-width: 360px; padding: 12px 24px; }`,
    String.raw`  #pause-button, #sound-button { min-width: 48px; min-height: 48px; font-size: 0.95rem; }`,
    String.raw`}`,
  ].join('\n');
}

// ---- tests ----

describe('R05-mobile-hud-proof', () => {

  // 1. Real CSS passes full auditLayout with in-audit viewport/geometry evidence
  it('real CSS passes full auditLayout', () => {
    const evidence = auditLayout(realCSS);
    assert.ok(evidence.smallMedia.queryAst, 'must have small AST');
    assert.ok(evidence.desktopMedia.queryAst, 'must have desktop AST');
    assert.ok(evidence.wideMedia.queryAst, 'must have wide AST');
    assert.strictEqual(evidence.smallMedia.pauseMap.get('width'), '56px');
    assert.strictEqual(evidence.desktopMedia.raceMap.get('left'), '16px');
    assert.strictEqual(evidence.wideMedia.raceMap.get('max-width'), '360px');
    assert.strictEqual(evidence.viewport.small['390x844'], true);
    assert.strictEqual(evidence.viewport.desktop['1440x900'], true);
    assert.strictEqual(evidence.geometry.buttonWidth, 56);
    assert.strictEqual(evidence.geometry.exact390x844.hudLeft, 8);
  });

  // 2. Valid synthetic fixture passes full auditLayout
  it('valid synthetic fixture passes full auditLayout', () => {
    const evidence = auditLayout(validFixture());
    assert.strictEqual(evidence.smallMedia.raceMap.get('right'),
      'calc(max(8px, env(safe-area-inset-right)) + 124px)');
    assert.strictEqual(evidence.wideMedia.pauseMap.get('font-size'), '.95rem');
    assert.strictEqual(evidence.wideMedia.soundMap.get('min-width'), '48px');
    assert.strictEqual(evidence.viewport.small['390x844'], true);
    assert.strictEqual(evidence.geometry.buttonWidth, 56);
  });

  // 3. Escaped fixture passes full auditLayout
  it('escaped fixture passes full auditLayout', () => {
    const evidence = auditLayout(escapedFixture());
    assert.strictEqual(evidence.smallMedia.pauseMap.get('min-width'), '56px');
    assert.strictEqual(evidence.desktopMedia.actionsMap.get('top'),
      'max(16px, env(safe-area-inset-top))');
    assert.strictEqual(evidence.wideMedia.raceMap.get('padding'), '12px 24px');
    assert.strictEqual(evidence.viewport.wide['1440x900'], true);
    assert.strictEqual(evidence.geometry.actionGap, 4);
  });

  // 4. Contradiction: later rules in small media override → fails audit
  it('contradiction: later small override fails audit', () => {
    auditLayout(validFixture()); // precheck base passes

    const contradict = [
      '#race-status { right: 10px; min-width: 100px; }',
      '.top-actions { right: 5px; gap: 20px; }',
      '#pause-button { width: 40px; flex: 0 0 40px; min-width: 40px; }',
      '#sound-button { width: 40px; flex: 0 0 40px; min-width: 40px; }',
    ].join('\n  ');

    const badSmall = smallMediaBlock().replace('\n}', '\n  ' + contradict + '\n}');
    const badCSS = [RESET_BLOCK, badSmall, desktopMediaBlock(), wideMediaBlock()].join('\n');

    assert.throws(() => auditLayout(badCSS),
      /calc\(max\(8px, env\(safe-area-inset-right\)\) \+ 124px\)/,
      'overridden small right value must fail audit');
  });

  // 5. Contradiction: later content-box breaks border-box contract
  it('contradiction: border-box break fails audit', () => {
    auditLayout(validFixture());

    const badCSS = validFixture() + '\n* { box-sizing: content-box; }';
    assert.throws(() => auditLayout(badCSS),
      /must be border-box/,
      'later content-box must break border-box contract');
  });

  // 6. Contradiction: desktop media break
  it('contradiction: desktop break fails audit', () => {
    auditLayout(validFixture());

    const badDesktop = desktopMediaBlock().replace('left: 16px', 'left: 999px');
    const badCSS = [RESET_BLOCK, smallMediaBlock(), badDesktop, wideMediaBlock()].join('\n');

    assert.throws(() => auditLayout(badCSS),
      /16px/,
      'broken desktop race left must fail audit');
  });

  // 7. Contradiction: wide media break
  it('contradiction: wide break fails audit', () => {
    auditLayout(validFixture());

    const badWide = wideMediaBlock().replace('max-width: 360px', 'max-width: 999px');
    const badCSS = [RESET_BLOCK, smallMediaBlock(), desktopMediaBlock(), badWide].join('\n');

    assert.throws(() => auditLayout(badCSS),
      /360px/,
      'broken wide race max-width must fail audit');
  });

  // 8. Semantic duplicates (comment, whitespace, uppercase, escaped) fail cardinality
  it('semantic duplicates fail exact cardinality', () => {
    const base = validFixture();
    auditLayout(base); // precheck unchanged base passes

    // a. Comment variant
    assert.throws(() => auditLayout(
      base + '\n' + '@media/*dup*/(max-width:480px) and (max-height:900px){.x{a:1}}'
    ), /got 2/, 'comment duplicate must fail cardinality');

    // b. Whitespace variant
    assert.throws(() => auditLayout(
      base + '\n' + '@media ( max-width : 480px ) and ( max-height : 900px ){.y{b:2}}'
    ), /got 2/, 'whitespace duplicate must fail cardinality');

    // c. Uppercase variant
    assert.throws(() => auditLayout(
      base + '\n' + '@MEDIA (max-width:480px) and (max-height:900px){.y{b:2}}'
    ), /got 2/, '@MEDIA uppercase duplicate must fail cardinality');

    // d. Escaped variant
    assert.throws(() => auditLayout(
      base + '\n' + String.raw`@me\64 ia (max-width:480px) and (max-height:900px){.y{b:2}}`
    ), /got 2/, 'escaped @media duplicate must fail cardinality');
  });

  // 9. Missing-target variants (orientation, nested, bait) fail with got 0
  it('bait, nested, orientation-only fail missing target', () => {
    auditLayout(validFixture()); // precheck base passes

    // a. Orientation suffix on top-level small
    const orientSmall = smallMediaBlock().replace(
      '@media (max-width:480px) and (max-height:900px) {',
      '@media (max-width:480px) and (max-height:900px) and (orientation:portrait) {'
    );
    const orientCSS = [RESET_BLOCK, orientSmall, desktopMediaBlock(), wideMediaBlock()].join('\n');
    assert.throws(() => auditLayout(orientCSS),
      /got 0/, 'orientation suffix must not match small target');

    // b. Entire valid small block nested under top-level @supports
    const baseNoSmall = [RESET_BLOCK, desktopMediaBlock(), wideMediaBlock()].join('\n');
    const nestedCSS = baseNoSmall + '\n@supports (display:grid) {\n' + smallMediaBlock() + '\n}';
    assert.throws(() => auditLayout(nestedCSS),
      /got 0/, 'nested @media must not match small target');

    // c. Bait custom property + valid small block nested under @supports, no top-level small
    const baitCSS = baseNoSmall + '\n*{--bait:"(max-width:480px) and (max-height:900px)"}\n@supports (display:grid) {\n' + smallMediaBlock() + '\n}';
    assert.throws(() => auditLayout(baitCSS),
      /got 0/, 'bait+nested must not match small target');
  });

  // 10. Malformed CSS rejected in raw prevalidation
  it('malformed CSS rejected in raw prevalidation', () => {
    assert.throws(() => auditLayout('.x{color:red'),
      /Unclosed block/, 'unclosed block must be rejected');

    assert.throws(() => auditLayout('/* unclosed'),
      /Unclosed comment/, 'unclosed comment must be rejected');

    assert.throws(() => auditLayout('.x{--v:"unclosed;}'),
      /Unclosed string/, 'unclosed string must be rejected');

    assert.throws(() => auditLayout('.x{color:red;}}'),
      /Unexpected }/, 'extra closing brace must be rejected');
  });

  // 11. Reset negative: missing or incomplete top-level reset fails
  it('reset negative: missing or incomplete reset fails', () => {
    auditLayout(validFixture()); // precheck base passes

    // a. Reset moved under @supports (no top-level reset)
    const baseNoReset = [smallMediaBlock(), desktopMediaBlock(), wideMediaBlock()].join('\n');
    const nestedResetCSS = '@supports (display:grid) {\n' + RESET_BLOCK + '\n}\n' + baseNoReset;
    assert.throws(() => auditLayout(nestedResetCSS),
      /Must have exactly 1 top-level reset rule/,
      'reset under @supports must fail');

    // b. Selector list missing *::after
    const badResetMissing = '*, *::before { box-sizing: border-box; margin: 0; padding: 0; }';
    const missingAfterCSS = [badResetMissing, smallMediaBlock(), desktopMediaBlock(), wideMediaBlock()].join('\n');
    assert.throws(() => auditLayout(missingAfterCSS),
      /Must have exactly 1 top-level reset rule/,
      'reset missing *::after must fail');

    // c. Selector list only *
    const badResetOnly = '* { box-sizing: border-box; margin: 0; padding: 0; }';
    const onlyStarCSS = [badResetOnly, smallMediaBlock(), desktopMediaBlock(), wideMediaBlock()].join('\n');
    assert.throws(() => auditLayout(onlyStarCSS),
      /Must have exactly 1 top-level reset rule/,
      'reset with only * must fail');
  });

  // 12. Priority: !important overrides later normal, causing audit failure
  it('priority: !important override fails audit', () => {
    auditLayout(validFixture()); // precheck base passes

    // Insert an earlier #race-status with wrong !important value before the correct normal one
    const badSmall = smallMediaBlock().replace(
      '@media (max-width:480px) and (max-height:900px) {',
      '@media (max-width:480px) and (max-height:900px) {\n  #race-status { right: 10px !important; }'
    );
    const badCSS = [RESET_BLOCK, badSmall, desktopMediaBlock(), wideMediaBlock()].join('\n');

    assert.throws(() => auditLayout(badCSS),
      /calc\(max\(8px, env\(safe-area-inset-right\)\) \+ 124px\)/,
      '!important override must fail expected right value');
  });

});
