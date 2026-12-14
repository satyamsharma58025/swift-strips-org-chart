const fs = require('node:fs');
const vm = require('node:vm');
const { jsPDF } = require('./vendor/jspdf.umd.min.js');

const capturedDocs = [];

class GeometryJsPDF extends jsPDF {
  constructor(options) {
    super(options);
    this.geometry = { texts: [], boxes: [] };
    capturedDocs.push(this);

    const roundedRect = this.roundedRect.bind(this);
    this.roundedRect = (x, y, w, h, ...args) => {
      this.geometry.boxes.push({
        page: this.internal.getCurrentPageInfo().pageNumber,
        x,
        y,
        w,
        h,
        fill: this.getFillColor()
      });
      return roundedRect(x, y, w, h, ...args);
    };

    const rect = this.rect.bind(this);
    this.rect = (x, y, w, h, ...args) => {
      this.geometry.boxes.push({
        page: this.internal.getCurrentPageInfo().pageNumber,
        x,
        y,
        w,
        h,
        fill: this.getFillColor()
      });
      return rect(x, y, w, h, ...args);
    };

    const text = this.text.bind(this);
    this.text = (value, x, y, options = {}) => {
      const lines = (Array.isArray(value) ? value : [value]).map(String);
      const fontMm = this.getFontSize() * 25.4 / 72;
      const trackingMm = (Number(options.charSpace) || 0) * 25.4 / 72;
      const width = Math.max(0, ...lines.map((line) =>
        this.getTextWidth(line) + Math.max(0, line.length - 1) * trackingMm
      ));
      const align = options.align || 'left';
      const left = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
      const top = options.baseline === 'middle' ? y - fontMm * 0.5 : y - fontMm * 0.85;
      const height = Math.max(fontMm, lines.length * fontMm * 1.15);
      this.geometry.texts.push({
        page: this.internal.getCurrentPageInfo().pageNumber,
        text: lines.join(' / '),
        x: left,
        y: top,
        w: width,
        h: height
      });
      return text(value, x, y, options);
    };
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
  window: { jspdf: { jsPDF: GeometryJsPDF } },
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
vm.runInContext(helpers + colors + pdfFunctions, context);

function intersects(a, b) {
  return a.x < b.x + b.w - 0.01 && b.x < a.x + a.w - 0.01 &&
    a.y < b.y + b.h - 0.01 && b.y < a.y + a.h - 0.01;
}

function contains(box, item) {
  return item.x >= box.x - 0.1 && item.y >= box.y - 0.1 &&
    item.x + item.w <= box.x + box.w + 0.1 &&
    item.y + item.h <= box.y + box.h + 0.1;
}

function inspectDocument(doc, format) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const failures = [];

  for (const item of doc.geometry.texts) {
    const pageBoxes = doc.geometry.boxes.filter((box) => box.page === item.page);
    const cardsAndPanels = pageBoxes;
    if (item.x < -0.1 || item.y < -0.1 ||
        item.x + item.w > pageWidth + 0.1 || item.y + item.h > pageHeight + 0.1) {
      failures.push(`${format} p${item.page}: "${item.text}" exceeds page bounds`);
    }

    const centerX = item.x + item.w / 2, centerY = item.y + item.h / 2;
    const owners = cardsAndPanels.filter((box) =>
      centerX >= box.x && centerX <= box.x + box.w &&
      centerY >= box.y && centerY <= box.y + box.h
    ).sort((a, b) => a.w * a.h - b.w * b.h);
    const owner = owners[0];
    if (owner && !contains(owner, item)) {
      failures.push(`${format} p${item.page}: "${item.text}" exceeds its ${owner.w.toFixed(1)}x${owner.h.toFixed(1)}mm box`);
    }

    for (const box of pageBoxes.filter((entry) => entry.fill !== '#f2f2f9' && entry.fill !== '#f7f9fc')) {
      if (box === owner || contains(box, item)) continue;
      if (intersects(box, item)) {
        failures.push(`${format} p${item.page}: "${item.text}" overlaps another box`);
      }
    }
  }

  const pageTexts = new Map();
  for (const item of doc.geometry.texts) {
    if (!pageTexts.has(item.page)) pageTexts.set(item.page, []);
    pageTexts.get(item.page).push(item);
  }
  for (const [page, texts] of pageTexts) {
    for (let i = 0; i < texts.length; i++) {
      for (let j = i + 1; j < texts.length; j++) {
        if (intersects(texts[i], texts[j])) {
          failures.push(`${format} p${page}: text overlaps "${texts[i].text}" / "${texts[j].text}"`);
        }
      }
    }
  }
  return failures;
}

(async function run() {
  const formats = ['a0', 'a1', 'a2', 'a3', 'a4'];
  for (const format of formats) await context.buildPdf(format, true, 'single');
  await context.buildPdf('a3', true, 'multi-a3');

  const failures = capturedDocs.flatMap((doc, index) => {
    const format = index < formats.length ? `${formats[index].toUpperCase()} single` : 'A3 multi-page';
    return inspectDocument(doc, format);
  });
  if (failures.length) {
    console.error(`FAIL ${failures.length} text geometry violation(s)`);
    failures.slice(0, 30).forEach((failure) => console.error(`- ${failure}`));
    if (failures.length > 30) console.error(`- ... ${failures.length - 30} more`);
    process.exitCode = 1;
  } else {
    console.log('PASS every text item fits its box and overlaps no text or other box across A0-A4 and A3 multi-page');
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
