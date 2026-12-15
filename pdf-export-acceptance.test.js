const fs = require('node:fs');
const vm = require('node:vm');
const { jsPDF } = require('./vendor/jspdf.umd.min.js');
const capturedDocs = [];

class CapturingJsPDF extends jsPDF {
  constructor(options) {
    super(options);
    capturedDocs.push(this);
  }
}

const html = fs.readFileSync('index.html', 'utf8');
const script = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].pop()[1];
const seed = vm.runInNewContext(script.match(/var SEED=(\[[\s\S]*?\n\s*\]);/)[1]);
const logo = script.match(/var LOGO='([^']+)';/)[1];
const nodes = seed.map((row) => {
  const options = row[6] || {};
  return {
    id: row[0],
    parent: row[1],
    tier: row[2],
    title: row[3],
    name: row[4] || '',
    phone: row[5] || '',
    mode: options.mode || 'h',
    side: options.side || '',
    group: !!options.group,
    dept: options.dept || '',
    collapsed: false
  };
});
const TIER = {
  exec: { label: 'Executive', w: 330, h: 112, c: '#1C2480' },
  head: { label: 'Department head', w: 304, h: 94, c: '#12873A' },
  senior: { label: 'Senior staff', w: 238, h: 76, c: '#F27A10' },
  team: { label: 'Team', w: 196, h: 58, c: '#6A7BA6' },
  unit: { label: 'Function', w: 276, h: 46, c: '#6A6E92' }
};

const helpersStart = script.indexOf('function byId(');
const helpersEnd = script.indexOf('/* ---------- render ---------- */');
const helpers = script.slice(helpersStart, helpersEnd);
const colorsStart = script.indexOf('function hex(c)');
const colorsEnd = script.indexOf('function csvCell');
const colors = script.slice(colorsStart, colorsEnd);
const pdfStart = script.indexOf('var PDF_PT=');
const pdfEnd = script.indexOf('\nvar pdfPending=', pdfStart);
const pdfFunctions = script.slice(pdfStart, pdfEnd);
const context = {
  TIER,
  LOGO: logo,
  S: { nodes },
  document: { fonts: { ready: Promise.resolve() } },
  window: { jspdf: { jsPDF: CapturingJsPDF } },
  Date,
  Math,
  Number,
  String,
  Array,
  Object,
  Promise,
  Infinity
};
context.globalThis = context;
vm.createContext(context);
vm.runInContext(
  helpers + colors + pdfFunctions +
    '\nglobalThis.testApi={pdfMeasure,pdfLayout,pdfDrawFrame,pdfDepartmentPagePlan,pdfOverviewNodes,pdfPeopleCount,pdfSubtreeIds,isPerson,descendants,compute,pdfSetFont,PDF_ROLE,PDF_LABEL};',
  context
);

function check(results, name, passed, detail) {
  results.push({ name, result: passed ? 'PASS' : 'FAIL', detail });
}

function pageCount(buffer) {
  return (buffer.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
}

function pageContents(doc) {
  return doc.internal.pages.slice(1).map((page) => page.join('\n'));
}

function overlaps(rectangles) {
  let count = 0;
  for (let i = 0; i < rectangles.length; i++) {
    for (let j = i + 1; j < rectangles.length; j++) {
      const a = rectangles[i], b = rectangles[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) count++;
    }
  }
  return count;
}

function routingFailures(layout) {
  const cards = layout.chart.cards.filter((card) => !card.n.pdfContainer);
  let crossings = 0, wrongTargets = 0;
  function crossesInterior(a, b, card) {
    const left = card.x + 1e-5, right = card.x + card.w - 1e-5;
    const top = card.y + 1e-5, bottom = card.y + card.h - 1e-5;
    if (Math.abs(a[0] - b[0]) < 1e-8) {
      return a[0] > left && a[0] < right &&
        Math.max(Math.min(a[1], b[1]), top) < Math.min(Math.max(a[1], b[1]), bottom);
    }
    if (Math.abs(a[1] - b[1]) < 1e-8) {
      return a[1] > top && a[1] < bottom &&
        Math.max(Math.min(a[0], b[0]), left) < Math.min(Math.max(a[0], b[0]), right);
    }
    return true;
  }
  for (const wire of layout.chart.wires) {
    const target = cards.find((card) => card.n.id === wire.to);
    const end = wire.pts[wire.pts.length - 1];
    if (!target || end[0] < target.x - 0.01 || end[0] > target.x + target.w + 0.01 ||
        end[1] < target.y - 0.01 || end[1] > target.y + target.h + 0.01) wrongTargets++;
    for (let i = 1; i < wire.pts.length; i++) {
      for (const card of cards) {
        if (crossesInterior(wire.pts[i - 1], wire.pts[i], card)) crossings++;
      }
    }
  }
  return { crossings, wrongTargets };
}

(async function run() {
  const results = [];
  const treeFixture = [
    { id: 'root', parent: null, tier: 'exec', title: 'Root', name: '', phone: '', mode: 'h', side: '', group: false, dept: '', gap: 0, lvl: 0, note: '', collapsed: false },
    { id: 'branch', parent: 'root', tier: 'head', title: 'Branch', name: '', phone: '', mode: 'h', side: '', group: false, dept: '', gap: 0, lvl: 0, note: '', collapsed: false },
    { id: 'leaf', parent: 'branch', tier: 'team', title: 'Leaf', name: '', phone: '', mode: 'h', side: '', group: false, dept: '', gap: 0, lvl: 0, note: '', collapsed: false },
    { id: 'peer', parent: 'root', tier: 'team', title: 'Peer', name: '', phone: '', mode: 'h', side: '', group: false, dept: '', gap: 0, lvl: 0, note: '', collapsed: false }
  ];
  check(results, 'Seed chart passes structural validation',
    context.validateNodes(context.normalizeNodes(nodes)) === null);
  check(results, 'Tree index counts descendants and refreshes after reparenting',
    context.descendantCount('branch', treeFixture) === 1 &&
    context.descendants('root', treeFixture).length === 3);
  treeFixture[3].parent = 'branch';
  context.invalidateTreeIndex(treeFixture);
  check(results, 'Tree index refresh reflects hierarchy changes',
    context.descendantCount('branch', treeFixture) === 2);
  const cycleFixture = treeFixture.map((node) => ({ ...node }));
  cycleFixture[1].parent = 'leaf';
  cycleFixture[2].parent = 'branch';
  check(results, 'Import validation rejects disconnected reporting cycles',
    context.validateNodes(cycleFixture) !== null);
  const eagerPdfEngine = context.window.jspdf;
  let pdfScriptLoads = 0;
  context.window.jspdf = null;
  context.document.createElement = () => ({});
  context.document.head = {
    appendChild(script) {
      pdfScriptLoads++;
      context.window.jspdf = eagerPdfEngine;
      script.onload();
    }
  };
  const lazyPdfEngine = await context.ensurePdfEngine();
  await context.ensurePdfEngine();
  check(results, 'PDF engine loads once on demand', lazyPdfEngine === eagerPdfEngine.jsPDF && pdfScriptLoads === 1);
  const panStart = script.indexOf('var wheelPanFrame=0');
  const panEnd = script.indexOf('\nfunction go(', panStart);
  const panFrames = [];
  const panContext = {
    S: { tx: 0, ty: 0 },
    stage: { classList: { add() {}, remove() {} } },
    reduce: false,
    performance: { now: () => 0 },
    requestAnimationFrame(callback) { panFrames.push(callback); return panFrames.length },
    cancelAnimationFrame() {},
    apply() {}
  };
  vm.createContext(panContext);
  vm.runInContext(script.slice(panStart, panEnd) +
    '\nglobalThis.panTest={wheelPanBy:wheelPanBy,wheelPanFrame:function(){return wheelPanFrame}};',
    panContext);
  panContext.panTest.wheelPanBy(120, -60);
  let time = 16;
  panFrames.shift()(time);
  const easingMovesTowardTarget = panContext.S.tx < 0 && panContext.S.tx > -120 &&
    panContext.S.ty > 0 && panContext.S.ty < 60;
  while (panFrames.length && time < 1600) {
    time += 16;
    panFrames.shift()(time);
  }
  check(results, 'Wheel panning eases smoothly to its target',
    easingMovesTowardTarget && panContext.S.tx === -120 && panContext.S.ty === 60 &&
    panContext.panTest.wheelPanFrame() === 0);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a3' });
  const frame = context.pdfDrawFrame(doc, 1, 1, context.pdfPeopleCount(nodes), true);
  const overviewNodes = context.pdfOverviewNodes(nodes);
  const overviewLayout = context.pdfLayout(doc, overviewNodes, true, { w: frame.w, h: 145 }, nodes);
  const departmentPlans = context.pdfDepartmentPagePlan(doc, nodes, true, { w: frame.w, h: frame.h });
  const plans = [{ title: 'Leadership and department overview', layout: overviewLayout }, ...departmentPlans];
  const a0Doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a0' });
  const a0Frame = context.pdfDrawFrame(a0Doc, 1, 1, context.pdfPeopleCount(nodes), true);
  const singlePageNodes = nodes.map((node) => ({ ...node }));
  singlePageNodes.find((node) => node.id === 'plant').pdfWrapRows = 2;
  const a0Measure = context.pdfMeasure(a0Doc, singlePageNodes);
  const a0Chart = context.compute(true, singlePageNodes, a0Measure.sizes, nodes);
  const a0Scale = Math.min(a0Frame.w / Math.max(a0Chart.W, 1), a0Frame.h / Math.max(a0Chart.H, 1));
  const a0Layout = { nodes: singlePageNodes, measure: a0Measure, chart: a0Chart, scale: a0Scale };
  const departmentRows = new Set(a0Chart.cards
    .filter((card) => card.n.parent === 'plant')
    .map((card) => card.y.toFixed(2)));

  const appearances = new Map(nodes.map((node) => [node.id, 0]));
  let cardOverlaps = 0, headingOverlaps = 0, textWidthFailures = 0, panelWidthFailures = 0, paddingFailures = 0;
  let connectorCrossings = 0, wrongConnectorTargets = 0, undersizedPages = 0;
  const missingDepartmentHeadings = [];
  const checkedLayouts = plans.map((plan) => ({ ...plan, countsSourceNodes: true }))
    .concat([{ title: 'A0 full chart', layout: a0Layout, countsSourceNodes: false }]);
  for (const plan of checkedLayouts) {
    if (plan.layout.fit === false) undersizedPages++;
    if (plan.countsSourceNodes) {
      for (const node of plan.layout.nodes) {
        if (appearances.has(node.id)) appearances.set(node.id, appearances.get(node.id) + 1);
      }
    }
    const realCards = plan.layout.chart.cards.filter((card) => !card.n.pdfContainer);
    cardOverlaps += overlaps(realCards);
    const root = plan.layout.nodes[0];
    const topIds = root.pdfContainer
      ? plan.layout.nodes.filter((node) => node.parent === root.id).map((node) => node.id)
      : [root.id];
    headingOverlaps += overlaps(plan.layout.chart.panels.filter((panel) => topIds.includes(panel.id)));
    for (const panel of plan.layout.chart.panels) {
      const label = String(panel.label || '').toUpperCase();
      context.pdfSetFont(doc, 'bold', context.testApi.PDF_LABEL);
      const labelWidth = doc.getTextWidth(label) + 0.4 * label.length;
      context.pdfSetFont(doc, 'normal', context.testApi.PDF_LABEL);
      const countWidth = doc.getTextWidth(String(panel.count));
      if (20 + labelWidth + 5 + countWidth > panel.w + 0.01) panelWidthFailures++;
    }
    const routing = routingFailures(plan.layout);
    connectorCrossings += routing.crossings;
    wrongConnectorTargets += routing.wrongTargets;
    for (const card of realCards) {
      const metrics = plan.layout.measure.text[card.n.id];
      for (const [lines, size, style] of [
        [metrics.roleLines, context.testApi.PDF_ROLE, 'bold'],
        [metrics.nameLines, metrics.nameSize, card.n.name ? 'bold' : 'italic'],
        [metrics.phoneLines, 11, 'normal']
      ]) {
        context.pdfSetFont(doc, style, size);
        for (const line of lines) {
          if (doc.getTextWidth(line) > metrics.textWidth + 0.01) textWidthFailures++;
        }
      }
      const contentHeight =
        metrics.roleLines.length * context.testApi.PDF_ROLE * 1.25 +
        (metrics.nameLines.length ? (metrics.roleLines.length ? 4 : 0) + metrics.nameLines.length * metrics.nameSize * 1.3 : 0) +
        (metrics.phoneLines.length ? (metrics.roleLines.length || metrics.nameLines.length ? 4 : 0) + metrics.phoneLines.length * 11 * 1.25 : 0);
      if (contentHeight > plan.layout.measure.sizes[card.n.id].h - 16 + 0.01) paddingFailures++;
    }
  }

  const people = nodes.filter(context.isPerson);
  const missingOrRepeated = [...appearances].filter(([, count]) => count !== 1);
  const expectedCounts = { plant: 51, ops: 19, jcb: 1, raw: 9, prod: 8, mech: 10 };
  const actualCounts = {};
  for (const [id] of Object.entries(expectedCounts)) {
    const node = nodes.find((item) => item.id === id);
    actualCounts[id] = (context.isPerson(node) ? 1 : 0) + context.descendants(id, nodes).filter(context.isPerson).length;
  }
  for (const department of nodes.filter((node) => node.parent === 'plant')) {
    if (!plans.some((plan) =>
      plan.layout.nodes.some((node) => node.id === department.id) &&
      plan.layout.chart.panels.some((panel) => panel.id === department.id))) {
      missingDepartmentHeadings.push(department.dept || department.title);
    }
  }
  const sharedTitles = departmentPlans.map((plan) => plan.title);
  const expectedSharedPages = [
    'Human Resources · Store & Purchase · Quality',
    'Accounts · Imports · Civil',
    'Dispatch · IT'
  ];

  const fixture = {
    ...nodes.find((node) => node.id === 'mm'),
    id: 'acceptance-long-text',
    parent: null,
    name: 'ABCDEFGHIJKLMNOPQRSTABCDEFGHIJKLMNOPQRST',
    title: 'Senior Manufacturing Operations and Continuous Improvement Manager · Global Plant Operations'
  };
  const fixtureMeasure = context.pdfMeasure(doc, [fixture]);
  const fixtureText = fixtureMeasure.text[fixture.id];
  const fixtureLayout = context.pdfLayout(doc, [fixture], true, { w: frame.w, h: frame.h }, [fixture]);
  const fixturePass = fixture.name.length === 40 &&
    fixtureText.nameLines.join(' ') === fixture.name &&
    fixtureText.roleLines.join(' ') === fixture.title.toUpperCase() &&
    fixtureLayout.fit;

  const a0 = await context.buildPdf('a0', true, 'single');
  const a0Document = capturedDocs.at(-1);
  const a3 = await context.buildPdf('a3', true, 'multi-a3');
  const a3Document = capturedDocs.at(-1);
  const a2Single = await context.buildPdf('a2', true, 'single');
  const a3Single = await context.buildPdf('a3', true, 'single');
  const a4 = await context.buildPdf('a4', true, 'single');
  const a0Buffer = Buffer.from(await a0.blob.arrayBuffer());
  const a3Buffer = Buffer.from(await a3.blob.arrayBuffer());
  const a0Contents = pageContents(a0Document);
  const a3Contents = pageContents(a3Document);
  const a0Text = a0Contents.join('\n');
  const a3Text = a3Contents.join('\n');
  const pageNumbers = [...a3Text.matchAll(/Page\s+(\d+)\s+of\s+(\d+)/g)]
    .map((match) => [Number(match[1]), Number(match[2])])
    .sort((a, b) => a[0] - b[0]);
  const expectedPageNumbers = Array.from({ length: a3.pageCount }, (_, index) => [index + 1, a3.pageCount]);

  const baseline = a0Contents;
  context.S.k = 0.75;
  context.S.q = 'name filter';
  context.S.edit = true;
  await context.buildPdf('a0', true, 'single');
  const at75 = pageContents(capturedDocs.at(-1));
  context.S.k = 1.5;
  context.S.q = 'role filter';
  context.S.edit = false;
  await context.buildPdf('a0', true, 'single');
  const at150 = pageContents(capturedDocs.at(-1));

  check(results, 'A0 is one searchable vector page', pageCount(a0Buffer) === 1 && /BT/.test(a0Text) && /\bTj\b/.test(a0Text));
  check(results, 'Single-page departments use two rows and fill at least half the page height', departmentRows.size === 2 && a0Chart.H * a0Scale / a0Frame.h >= 0.5, `${departmentRows.size} rows, ${(a0Chart.H * a0Scale / a0Frame.h * 100).toFixed(1)}% height`);
  check(results, 'A3 page count matches the readability-driven page plan', a3.pageCount === plans.length && pageCount(a3Buffer) === plans.length, sharedTitles.join(' | '));
  check(results, 'A3 overview is on page one with no blank pages', a3Contents[0].includes('LEADERSHIP') && a3Contents.every((page) => page.trim().length > 0) && !a3Contents.slice(1).some((page) => page.includes('LEADERSHIP')));
  check(results, 'Every A3 page meets the minimum font threshold', undersizedPages === 0, `${undersizedPages} undersized pages`);
  check(results, 'A3 names and roles meet the new 13pt/10pt targets', a3.minName >= 13 && a3.minRole >= 10, `${a3.minName.toFixed(2)}pt / ${a3.minRole.toFixed(2)}pt`);
  check(results, 'A0 text meets 8pt/7pt minimums', a0.minName >= 8 && a0.minRole >= 7, `${a0.minName.toFixed(2)}pt / ${a0.minRole.toFixed(2)}pt`);
  const smallerPageResults = [a2Single, a3Single, a4];
  check(results, 'A2-A4 below-minimum exports trigger the warning threshold', smallerPageResults.every((result) => !context.pdfWarningPass({ name: result.minName, role: result.minRole })), smallerPageResults.map((result) => `${result.minName.toFixed(2)}pt / ${result.minRole.toFixed(2)}pt`).join(' | '));
  check(results, 'All 55 people and source nodes appear exactly once', people.length === 55 && missingOrRepeated.length === 0, missingOrRepeated.map(([id]) => id).join(', ') || '55 named people, all source nodes unique');
  check(results, 'Required group counts match', JSON.stringify(actualCounts) === JSON.stringify(expectedCounts), JSON.stringify(actualCounts));
  check(results, 'Cards and department headings do not overlap', cardOverlaps === 0 && headingOverlaps === 0, `cards=${cardOverlaps}, headings=${headingOverlaps}`);
  check(results, 'Card and panel text fits measured bounds/padding', textWidthFailures === 0 && panelWidthFailures === 0 && paddingFailures === 0, `card width=${textWidthFailures}, panel width=${panelWidthFailures}, padding=${paddingFailures}`);
  check(results, 'Connectors touch target cards without crossing cards', connectorCrossings === 0 && wrongConnectorTargets === 0, `crossings=${connectorCrossings}, wrong targets=${wrongConnectorTargets}`);
  check(results, 'Each department has a heading', missingDepartmentHeadings.length === 0, missingDepartmentHeadings.join(', ') || 'all 10 headings present');
  check(results, 'Footer numbering is correct on all A3 pages', JSON.stringify(pageNumbers) === JSON.stringify(expectedPageNumbers), `${pageNumbers.length} numbered pages`);
  check(results, '40-character name and long role fit without truncation', fixturePass, `${fixture.name.length} chars, ${fixtureText.roleLines.length} role lines`);
  check(results, 'Search/edit/zoom state does not change PDF content', JSON.stringify(baseline) === JSON.stringify(at75) && JSON.stringify(baseline) === JSON.stringify(at150));
  check(results, 'Security and Safety section labels are visible', a3Text.includes('SECURITY') && a3Text.includes('SAFETY'));
  check(results, 'A3 department bundles match the expected grouping', expectedSharedPages.every((title) => sharedTitles.includes(title)), sharedTitles.join(' | '));

  for (const result of results) {
    console.log(`${result.result} ${result.name}${result.detail ? ` — ${result.detail}` : ''}`);
  }
  const failures = results.filter((result) => result.result === 'FAIL');
  console.log(`\n${results.length - failures.length}/${results.length} acceptance checks passed`);
  if (failures.length) process.exitCode = 1;
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
