// Mise receipt reading: turns a receipt photo into a list of grocery items, all on the phone.
// window.MiseReceipt = { prepare, read, parse, isRetailBarcode }
(function () {
  'use strict';

  // ---------- 1. Photo cleanup ----------
  // Grey, upscaled so receipt text is big enough, then an adaptive black/white threshold that copes
  // with shadows, curls and faded thermal print (a global threshold loses half the receipt).
  function prepare(src, crop) {
    const W = src.videoWidth || src.naturalWidth || src.width, H = src.videoHeight || src.naturalHeight || src.height;
    let sx = 0, sy = 0, w = W, h = H;
    if (crop) { sx = crop.x; sy = crop.y; w = crop.w; h = crop.h; }
    const k = Math.min(3, 2000 / w);
    const cw = Math.round(w * k), ch = Math.round(h * k);
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(src, sx, sy, w, h, 0, 0, cw, ch);
    const img = ctx.getImageData(0, 0, cw, ch), d = img.data, n = cw * ch;
    const g = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    // integral images of value and value² for a local mean / spread (Sauvola thresholding)
    const S = new Float64Array((cw + 1) * (ch + 1)), Q = new Float64Array((cw + 1) * (ch + 1));
    for (let y = 1; y <= ch; y++) {
      let rs = 0, rq = 0;
      for (let x = 1; x <= cw; x++) {
        const v = g[(y - 1) * cw + x - 1];
        rs += v; rq += v * v;
        const i = y * (cw + 1) + x;
        S[i] = S[i - cw - 1] + rs; Q[i] = Q[i - cw - 1] + rq;
      }
    }
    const r = Math.max(8, Math.round(cw / 60)), K = 0.2, R = 128;
    const out = ctx.createImageData(cw, ch), o = out.data;
    for (let y = 0; y < ch; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(ch, y + r + 1);
      for (let x = 0; x < cw; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(cw, x + r + 1);
        const a = y1 * (cw + 1) + x1, b = y0 * (cw + 1) + x1, c = y1 * (cw + 1) + x0, e = y0 * (cw + 1) + x0;
        const cnt = (x1 - x0) * (y1 - y0);
        const mean = (S[a] - S[b] - S[c] + S[e]) / cnt;
        const sd = Math.sqrt(Math.max(0, (Q[a] - Q[b] - Q[c] + Q[e]) / cnt - mean * mean));
        const t = mean * (1 + K * (sd / R - 1));
        const v = g[y * cw + x] > t ? 255 : 0, j = (y * cw + x) * 4;
        o[j] = o[j + 1] = o[j + 2] = v; o[j + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
    return deskew(cv);
  }

  // Straighten a tilted receipt: try small angles and keep the one where the text rows line up best
  // (dark pixels bunch into the fewest, sharpest rows). Tesseract splits a name from its price when rows slope.
  function deskew(cv) {
    const cw = cv.width, ch = cv.height, f = Math.min(1, 600 / cw);
    const sw = Math.round(cw * f), sh = Math.round(ch * f);
    const sm = document.createElement('canvas'); sm.width = sw; sm.height = sh;
    const sc = sm.getContext('2d', { willReadFrequently: true });
    sc.drawImage(cv, 0, 0, sw, sh);
    const d = sc.getImageData(0, 0, sw, sh).data, xs = [], ys = [];
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) if (d[(y * sw + x) * 4] < 128) { xs.push(x); ys.push(y); }
    if (xs.length < 50) return cv;
    const score = (deg) => {
      const a = deg * Math.PI / 180, sn = Math.sin(a), cs = Math.cos(a), off = sw, bins = new Float32Array(sh + 2 * sw);
      for (let i = 0; i < xs.length; i++) { const b = Math.round(ys[i] * cs - xs[i] * sn) + off; if (b >= 0 && b < bins.length) bins[b]++; }
      let v = 0; for (let i = 0; i < bins.length; i++) v += bins[i] * bins[i];
      return v;
    };
    let best = 0, bestS = score(0);
    for (let deg = -12; deg <= 12; deg += 0.5) { const sc2 = score(deg); if (sc2 > bestS) { bestS = sc2; best = deg; } }
    for (let deg = best - 0.4; deg <= best + 0.4; deg += 0.1) { const sc2 = score(deg); if (sc2 > bestS) { bestS = sc2; best = deg; } }
    if (Math.abs(best) < 0.3) return cv;
    const out = document.createElement('canvas'); out.width = cw; out.height = ch;
    const oc = out.getContext('2d');
    oc.fillStyle = '#fff'; oc.fillRect(0, 0, cw, ch);
    oc.translate(cw / 2, ch / 2); oc.rotate(-best * Math.PI / 180); oc.translate(-cw / 2, -ch / 2);
    oc.drawImage(cv, 0, 0);
    return out;
  }

  // ---------- 2. Text recognition (Tesseract, loaded on first use, kept warm) ----------
  let workerP = null;
  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src));
      document.head.appendChild(s);
    });
  }
  function worker(onProgress) {
    if (workerP) return workerP;
    workerP = (async () => {
      if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
      const w = await window.Tesseract.createWorker('eng', 1, { logger: (m) => worker.onProgress && worker.onProgress(m) });
      // PSM 4: one column of text lines of varying size, which is what a receipt is.
      await w.setParameters({ tessedit_pageseg_mode: '4', preserve_interword_spaces: '1' });
      return w;
    })().catch((e) => { workerP = null; throw e; });
    return workerP;
  }
  async function read(canvas, onProgress) {
    worker.onProgress = (m) => { if (m.status === 'recognizing text' && onProgress) onProgress(Math.round(m.progress * 100)); };
    const w = await worker();
    const r = await w.recognize(canvas);
    return (r.data.lines || []).map((l) => ({ text: l.text.replace(/\n/g, ' '), conf: l.confidence }));
  }

  // ---------- 3. Words ----------
  // Receipt shorthand → full word. Applied word by word, before spelling fixes.
  const ABBR = {
    chkn: 'chicken', chk: 'chicken', ckn: 'chicken', chick: 'chicken', thgh: 'thighs', thg: 'thighs', thghs: 'thighs', brst: 'breast', brs: 'breast',
    bnls: 'boneless', bnless: 'boneless', sknls: 'skinless', skls: 'skinless', grnd: 'ground', grd: 'ground', bf: 'beef', stk: 'steak',
    org: 'organic', orgnc: 'organic', whl: 'whole', mlk: 'milk', yog: 'yogurt', ygt: 'yogurt', yogrt: 'yogurt', chs: 'cheese', chse: 'cheese', chz: 'cheese',
    shrd: 'shredded', shred: 'shredded', mozz: 'mozzarella', parm: 'parmesan', ched: 'cheddar', chdr: 'cheddar', shrp: 'sharp',
    brd: 'bread', bnna: 'bananas', bnn: 'bananas', bana: 'bananas', tom: 'tomato', toms: 'tomatoes', tmt: 'tomato', pot: 'potatoes', pots: 'potatoes', ptt: 'potatoes',
    onio: 'onions', onin: 'onions', crrt: 'carrots', crt: 'carrots', lttc: 'lettuce', ltc: 'lettuce', rom: 'romaine', spin: 'spinach', brocc: 'broccoli', broc: 'broccoli',
    avo: 'avocado', avoc: 'avocado', strw: 'strawberries', strwb: 'strawberries', blub: 'blueberries', blbry: 'blueberries', rasp: 'raspberries', grp: 'grapes', grps: 'grapes', appl: 'apples', aple: 'apples', orng: 'oranges', lmn: 'lemons', 
    btr: 'butter', bttr: 'butter', crm: 'cream', hvy: 'heavy', whp: 'whipping', pnt: 'peanut', pb: 'peanut butter', jly: 'jelly',
    veg: 'vegetable', vgtbl: 'vegetable', frz: 'frozen', fz: 'frozen', frzn: 'frozen', icecrm: 'ice cream', crl: 'cereal', cer: 'cereal', grnla: 'granola', oatml: 'oatmeal',
    pst: 'pasta', spag: 'spaghetti', sce: 'sauce', sauc: 'sauce', ktchp: 'ketchup', mstrd: 'mustard', mayo: 'mayonnaise', drsg: 'dressing', drs: 'dressing',
    jce: 'juice', juc: 'juice', oj: 'orange juice', h2o: 'water', wtr: 'water', sprklng: 'sparkling', spk: 'sparkling', cof: 'coffee', cff: 'coffee', grnd_cof: 'ground coffee',
    chp: 'chips', chps: 'chips', tort: 'tortillas', tortl: 'tortillas', sdwch: 'sandwich', bgl: 'bagels', bgls: 'bagels', eng: 'english', mfn: 'muffins', ckie: 'cookies', ckies: 'cookies', crkr: 'crackers', crkrs: 'crackers',
    lg: 'large', lrg: 'large', xl: 'extra large', dz: 'dozen', doz: 'dozen', frsh: 'fresh', rstd: 'roasted', smkd: 'smoked', sltd: 'salted', unsltd: 'unsalted', rdcd: 'reduced', ff: 'fat free', lf: 'low fat', nf: 'nonfat',
    ppr: 'paper', twl: 'towels', twls: 'towels', tlt: 'toilet', tsu: 'tissue', dtrg: 'detergent', sfd: 'seafood', slmn: 'salmon', shrmp: 'shrimp', tky: 'turkey', trky: 'turkey', bcn: 'bacon', saus: 'sausage', sau: 'sausage', pprni: 'pepperoni', hotdg: 'hot dogs',
    rce: 'rice', ric: 'rice', bns: 'beans', blk: 'black', pnto: 'pinto', chkpea: 'chickpeas', brth: 'broth', stck: 'stock', flr: 'flour', sgr: 'sugar', slt: 'salt', vin: 'vinegar', hny: 'honey',
  };
  // Units and sizes to drop from names.
  const SIZE = /\b\d+(?:[.,]\d+)?\s?(?:oz|fl ?oz|lb|lbs|g|kg|ml|l|ct|pk|pack|gal|qt|pt|ea|each)\b\.?|\b(?:oz|lb|lbs|ct|pk|gal|qt|ea)\b|\b\d{1,3}(?:ct|pk)\b/gi;
  // Known grocery words (the dictionary spellings are fixed against).
  const FOOD_WORDS = ('milk oat soy almond cream butter margarine cheese cheddar mozzarella parmesan feta brie swiss provolone yogurt kefir eggs egg ' +
    'bread bagels bagel buns rolls loaf toast tortillas pita naan croissants muffins cake cookies biscuits crackers pastry pie donuts english ' +
    'chicken breast thighs wings drumsticks beef steak ground pork chops bacon ham sausage turkey lamb salami pepperoni hot dogs jerky boneless skinless ' +
    'fish salmon tuna cod shrimp crab tilapia sardines seafood ' +
    'apples bananas oranges lemons limes grapes berries strawberries blueberries raspberries peaches pears plums cherries mango pineapple melon watermelon kiwi avocado avocados ' +
    'tomatoes potatoes onions carrots celery lettuce romaine spinach kale cabbage broccoli cauliflower peppers cucumber zucchini squash corn peas beans garlic ginger mushrooms herbs basil cilantro parsley salad greens asparagus beets radish leeks ' +
    'rice pasta spaghetti penne rigatoni macaroni noodles ramen flour sugar salt oil olive vinegar sauce ketchup mustard mayonnaise dressing salsa soup broth stock cereal oats oatmeal granola honey jam jelly peanut nuts almonds walnuts cashews ' +
    'chips crisps popcorn pretzels candy chocolate snacks bars ' +
    'coffee tea juice water soda cola lemonade beer wine kombucha sparkling ' +
    'frozen pizza ice icecream gelato fries nuggets waffles dinner burrito dumplings ' +
    'chickpeas lentils hummus tofu organic whole large small fresh baby sweet red green yellow white black brown vanilla cinnamon yeast baking cocoa syrup maple sour heavy whipping shredded sliced natural greek plain smoked salted unsalted roasted ' +
    'vegetable fruit sandwich deli dozen orange grape apple banana lemon lime tomato potato onion carrot pepper strawberry blueberry raspberry cookie cracker').split(/\s+/);
  const FOOD = new Set(FOOD_WORDS);
  const BY_LEN = {};
  FOOD_WORDS.forEach((w) => { (BY_LEN[w.length] = BY_LEN[w.length] || []).push(w); });

  // Damerau-Levenshtein distance, stopping early past max.
  function dist(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev2 = null, prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur.push(v); if (v < best) best = v;
      }
      if (best > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  // Common OCR letter mix-ups on receipts.
  const OCR_FIX = (w) => w.replace(/0/g, 'o').replace(/1/g, 'l').replace(/5/g, 's').replace(/8/g, 'b').replace(/rn/g, 'm').replace(/vv/g, 'w');
  function fixWord(w) {
    if (FOOD.has(w)) return { word: w, food: true };
    if (ABBR[w]) return { word: ABBR[w], food: true };
    const o = OCR_FIX(w);
    if (FOOD.has(o)) return { word: o, food: true };
    if (ABBR[o]) return { word: ABBR[o], food: true };
    if (o.length < 4) return { word: w, food: false };
    const max = o.length >= 9 ? 2 : 1;
    let best = null, bd = max + 1;
    for (let L = o.length - max; L <= o.length + max; L++) {
      for (const c of BY_LEN[L] || []) {
        const dd = dist(o, c, max);
        if (dd < bd || (dd === bd && best && c[0] === o[0] && best[0] !== o[0])) { bd = dd; best = c; }
      }
    }
    if (best && bd <= max && best[0] === o[0]) return { word: best, food: true };
    // receipt shorthand drops vowels: STRWBRY → strawberry, CHDR → cheddar
    let sub = null;
    for (const c of FOOD_WORDS) {
      if (c[0] !== o[0] || c.length < o.length || o.length / c.length < 0.5) continue;
      let i = 0;
      for (const ch of c) if (ch === o[i]) i++;
      if (i === o.length && (!sub || c.length < sub.length)) sub = c;
    }
    if (sub) return { word: sub, food: true };
    return { word: w, food: false };
  }
  function cleanName(raw) {
    let t = ' ' + raw.toLowerCase() + ' ';
    t = t.replace(SIZE, ' ').replace(/[^a-z0-9&' ]+/g, ' ').replace(/\b\d[a-z0-9]*\b/g, ' ').replace(/\s+/g, ' ').trim();
    const words = t.split(' ').filter(Boolean);
    let food = 0;
    const fixed = words.map((w) => { const f = fixWord(w); if (f.food) food++; return f.word; });
    // drop 1–2 letter leftovers (brand codes, tax flags) at the ends
    while (fixed.length > 1 && fixed[fixed.length - 1].length <= 2 && !ABBR[fixed[fixed.length - 1]]) fixed.pop();
    while (fixed.length > 1 && fixed[0].length <= 2 && !ABBR[fixed[0]]) fixed.shift();
    const name = fixed.join(' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
    return { name, food, words: fixed.length };
  }
  function wordy(name) {
    const letters = name.replace(/[^A-Za-z]/g, '');
    if (letters.length < 3) return false;
    const vowels = (letters.match(/[aeiouy]/gi) || []).length;
    return vowels / letters.length >= 0.2 && !/[bcdfghjklmnpqrstvwxz]{5,}/i.test(letters) && !/(.)\1\1/i.test(letters);
  }

  // ---------- 4. Lines → items ----------
  const SKIP = /\b(sub ?-?total|total|tax|vat|change|cash|card|visa|master|amex|discover|debit|credit|balance|tender|paid|payment|saving|savings|saved|discount|coupon|points|member|rewards|thank|receipt|approved|auth|ref|terminal|trans|store|manager|cashier|tel|phone|www|items? sold|tip|refund|rounding|bottle dep|deposit|crv|survey|feedback|return|policy|loyalty|you saved|price you pay)\b/i;
  const HOUSEHOLD = /soap|detergent|paper|towel|tissue|toilet|foil|plastic wrap|trash|bags?\b|bleach|clean|battery|batteries|sponge|shampoo|conditioner|toothpaste|toothbrush|deodorant|razor|diaper|wipes|napkin|candle|bulb|lotion|vitamin|medicine|pet food|dog food|cat food|litter/i;
  // A price at the end of a line, allowing common OCR slips (O for 0, S for 5, comma or space for the point).
  const PRICE_END = /(?:^|\s)[$£€]?\s?(-?[0-9OoSsIl]{1,4})\s?[.,:]\s?([0-9OoSsIl]{2})\s*(?:[A-Z]{1,2}|\*|-)?\s*$/;
  const toNum = (s) => s.replace(/[Oo]/g, '0').replace(/[Ss]/g, '5').replace(/[Il]/g, '1');
  const WEIGHT = /(\d+(?:[.,]\d+)?)\s?(?:lb|lbs|kg)\s?@\s?[$£€]?\s?\d+[.,]\d{2}/i;
  const DETAIL_WORDS = /\b(lb|lbs|kg|oz|ea|each|net|wt|for|at|reg|regular|price|sale|with|card|save|saved|bogo|off|qty|buy|get|free|limit|mix|match|and|per)\b/gi;
  // "1 @ 2 for $5.00", "2 @ 3/$10.00", "1 @ 2/5.00"
  const DEAL = /(?:^|\s)(\d{1,2})\s*@\s*(\d{1,2})\s*(?:for|\/)\s*[$£€]?\s*([0-9OoSsIl]{1,3}[.,][0-9OoSsIl]{2})/i;
  const QTY = /^(\d{1,2})\s*(?:x|@|×)\s*(?:[$£€]?\d+[.,]\d{2}\s*(?:ea|each)?\s*)?/i;

  function parse(rows, place) {
    const items = [];
    let pendingName = null; // a name line whose price is on the next line
    for (const row of rows) {
      if (row.conf < 45) { pendingName = null; continue; }
      let line = row.text.replace(/[|_~=*#]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!line) continue;
      if (SKIP.test(line)) { pendingName = null; continue; }
      const m = PRICE_END.exec(line);
      if (!m) {
        // no price: maybe the item name, with its price (or weight × price) on the next line
        pendingName = /[A-Za-z]{3}/.test(line) && !/\d{5,}/.test(line) ? { text: line, conf: row.conf } : null;
        continue;
      }
      let price = parseFloat(toNum(m[1]) + '.' + toNum(m[2]));
      let namePart = line.slice(0, m.index).trim();
      let qty = 1;
      const w = WEIGHT.exec(namePart);
      if (w) { namePart = namePart.replace(w[0], ' ').trim(); }
      const q = QTY.exec(namePart);
      if (q) { qty = parseInt(q[1], 10) || 1; namePart = namePart.slice(q[0].length).trim(); }
      namePart = namePart.replace(/^\d{3,}\s*/, '').replace(/\s\d{5,}\b/g, ' ').trim();
      // a detail line under its name: weight ("2.14 lb @ 0.59 /lb  1.26"), quantity ("2 @ 1.99"),
      // or a deal ("1 @ 2 for $5.00", "3/$10.00"). It has no product words of its own.
      const detail = !/[A-Za-z]{3}/.test(namePart.replace(DETAIL_WORDS, ' '));
      if (detail) {
        const deal = DEAL.exec(line);
        if (deal) {
          const each = parseFloat(toNum(deal[3]).replace(',', '.')) / (parseInt(deal[2], 10) || 1);
          qty = parseInt(deal[1], 10) || 1;
          if (each > 0) price = Math.round(each * qty * 100) / 100;
        }
        if (!pendingName) continue; // nothing to attach it to
        namePart = pendingName.text;
      }
      pendingName = null;
      if (!(price > 0) || price > 500 || !/[A-Za-z]{2}/.test(namePart)) continue;
      const c = cleanName(namePart);
      if (!c.name || c.name.replace(/[^A-Za-z]/g, '').length < 3) continue;
      const household = HOUSEHOLD.test(c.name) || HOUSEHOLD.test(namePart);
      if (!c.food && !household && (!wordy(c.name) || row.conf < 70)) continue;
      const [cat, loc, days] = place([c.name.toLowerCase()]);
      items.push({ name: c.name, qty, unit: w ? 'lb' : 'item', cat, loc: household ? null : loc, exp: household ? null : days, price, skip: household, unsure: !household && !c.food, on: !household && c.food > 0 });
    }
    // the same item read twice in one photo (e.g. a coupon line under it) → keep one
    const seen = new Set();
    return items.filter((l) => { const k = l.name.toLowerCase() + '|' + l.price; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 80);
  }

  // ---------- 5. Barcodes ----------
  // Product barcodes (EAN-13, EAN-8, UPC-A, UPC-E) are 8, 12 or 13 digits with a check digit.
  // Anything else, such as the long code on a receipt, is a store's own number.
  function isRetailBarcode(code) {
    if (!/^\d+$/.test(code)) return false;
    if (code.length === 6) return true; // UPC-E without system/check digits, as some readers report it
    if (![8, 12, 13, 14].includes(code.length)) return false;
    const digits = code.split('').map(Number), check = digits.pop();
    let sum = 0;
    digits.reverse().forEach((d, i) => { sum += d * (i % 2 === 0 ? 3 : 1); });
    return (10 - (sum % 10)) % 10 === check;
  }

  window.MiseReceipt = { prepare, read, parse, cleanName, isRetailBarcode };
})();
