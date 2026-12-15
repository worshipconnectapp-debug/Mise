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
    else { const pc = paperBounds(src, W, H); if (pc) { sx = pc.x; w = pc.w; } }
    const k = Math.min(3, (prepare.maxW || 2000) / w);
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
    const r = Math.max(8, Math.round(cw / (prepare.win || 60))), K = prepare.k ?? 0.2, R = 128;
    // Background mask: where the wider neighbourhood is dark (table, wood, floor), it is not paper.
    // Text on paper is small, so the area around it stays bright; turn everything else white.
    let otsu = 0;
    { const hist = new Uint32Array(256); for (let i = 0; i < n; i++) hist[g[i] | 0]++;
      let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
      let sB = 0, wB = 0, best = 0;
      for (let t = 0; t < 256; t++) { wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break; sB += t * hist[t];
        const mB = sB / wB, mF = (sum - sB) / wF, b = wB * wF * (mB - mF) * (mB - mF); if (b > best) { best = b; otsu = t; } } }
    const R2 = Math.max(20, Math.round(cw / 25));
    const isBg = (x, y) => {
      const y0 = Math.max(0, y - R2), y1 = Math.min(ch, y + R2 + 1), x0 = Math.max(0, x - R2), x1 = Math.min(cw, x + R2 + 1);
      const a = y1 * (cw + 1) + x1, b = y0 * (cw + 1) + x1, c = y1 * (cw + 1) + x0, e = y0 * (cw + 1) + x0, cnt = (x1 - x0) * (y1 - y0);
      const m = (S[a] - S[b] - S[c] + S[e]) / cnt;
      if (m >= otsu * 0.85) return false;
      // dark here: background, unless it is busy black-on-white print (high contrast)
      const sd = Math.sqrt(Math.max(0, (Q[a] - Q[b] - Q[c] + Q[e]) / cnt - m * m));
      return sd < 55;
    };
    const useMask = !prepare.noMask && otsu > 60 && otsu < 200;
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
        const bg = useMask && isBg(x, y), j = (y * cw + x) * 4;
        const v = bg ? 255 : prepare.mode === 'gray' ? Math.min(255, Math.max(0, (g[y * cw + x] - mean * 0.55) / (mean * 0.45 + 1) * 255)) : g[y * cw + x] > t ? 255 : 0;
        o[j] = o[j + 1] = o[j + 2] = v; o[j + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
    return prepare.noDeskew ? cv : deskew(cv);
  }

  // Find the receipt paper's left and right edges, so the table or background beside it
  // (wood grain, shadows) is never read as letters. Paper = columns that are mostly bright.
  function paperBounds(src, W, H) {
    const sw = 240, sh = Math.max(1, Math.round(H * sw / W));
    const c = document.createElement('canvas'); c.width = sw; c.height = sh;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, 0, 0, W, H, 0, 0, sw, sh);
    const d = x.getImageData(0, 0, sw, sh).data, n = sw * sh, lum = new Uint8Array(n);
    const hist = new Uint32Array(256);
    for (let i = 0, j = 0; i < n; i++, j += 4) { const v = (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) | 0; lum[i] = v; hist[v]++; }
    // Otsu threshold between paper and background
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sB = 0, wB = 0, best = 0, T = 160;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue; const wF = n - wB; if (!wF) break;
      sB += t * hist[t]; const mB = sB / wB, mF = (sum - sB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; T = t; }
    }
    const paper = new Float32Array(sw);
    for (let xx = 0; xx < sw; xx++) { let b = 0; for (let y = 0; y < sh; y++) if (lum[y * sw + xx] > T) b++; paper[xx] = b / sh; }
    // longest run of columns that are at least 15% paper
    let bs = -1, bl = 0;
    for (let i = 0; i < sw;) { if (paper[i] < 0.15) { i++; continue; } let j = i; while (j < sw && paper[j] >= 0.15) j++; if (j - i > bl) { bl = j - i; bs = i; } i = j; }
    if (bs < 0 || bl < sw * 0.2 || bl > sw * 0.97) return null; // no clear paper, or the paper fills the photo
    const m = Math.round(sw * 0.04), x0 = Math.max(0, bs - m), x1 = Math.min(sw, bs + bl + m);
    return { x: Math.round(x0 * W / sw), w: Math.round((x1 - x0) * W / sw) };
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
    if (read.psm) await w.setParameters({ tessedit_pageseg_mode: String(read.psm) });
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
    chp: 'chips', chps: 'chips', tortl: 'tortillas', sdwch: 'sandwich', bgl: 'bagels', bgls: 'bagels', eng: 'english', mfn: 'muffins', ckie: 'cookies', ckies: 'cookies', crkr: 'crackers', crkrs: 'crackers',
    lg: 'large', lrg: 'large', xl: 'extra large', dz: 'dozen', doz: 'dozen', frsh: 'fresh', rstd: 'roasted', smkd: 'smoked', sltd: 'salted', unsltd: 'unsalted', rdcd: 'reduced', ff: 'fat free', lf: 'low fat', nf: 'nonfat',
    ppr: 'paper', twl: 'towels', twls: 'towels', tlt: 'toilet', tsu: 'tissue', dtrg: 'detergent', gr: 'grain', dmstc: 'domestic', distc: 'domestic', dnstc: 'domestic', dinstc: 'domestic', dmsts: 'domestic', dmst: 'domestic', dom: 'domestic', crsh: 'crushed', crush: 'crushed', flt: 'fillet', fllt: 'fillet', sce: 'sauce', sauc: 'sauce', sce: 'sauce', pepercrn: 'peppercorn', pprcrn: 'peppercorn', pepcrn: 'peppercorn', crn: 'corn', jasm: 'jasmine', jsmn: 'jasmine', brc: 'broccoli', broc: 'broccoli', brcl: 'broccoli', chix: 'chicken', chx: 'chicken', erl: 'earl', dcf: 'decaf', decf: 'decaf', yogrt: 'yogurt', ygrt: 'yogurt', yog: 'yogurt', ygt: 'yogurt', grk: 'greek', van: 'vanilla', vnl: 'vanilla', nf: 'nonfat', chocolte: 'chocolate', choc: 'chocolate', chc: 'chocolate', orgnl: 'original', orig: 'original', grndr: 'grinder', blck: 'black', blk: 'black', cnut: 'coconut', cofe: 'coffee', cof: 'coffee', cr: 'creamer', crmr: 'creamer', strwbry: 'strawberry', strbry: 'strawberries', straw: 'strawberries', mtica: 'mutica', reg: 'regular', gra: 'grated', grtd: 'grated', chnk: 'chunk', lt: 'light', cinn: 'cinnamon', cin: 'cinnamon', thck: 'thick', rld: 'rolled', rold: 'rolled', virgl: 'virgils', clmntn: 'clementine', ylw: 'yellow', yel: 'yellow', wht: 'white', grn: 'green', rd: 'red', avo: 'avocado', avcd: 'avocado', avoc: 'avocado', sfd: 'seafood', slmn: 'salmon', shrmp: 'shrimp', tky: 'turkey', trky: 'turkey', bcn: 'bacon', saus: 'sausage', sau: 'sausage', pprni: 'pepperoni', hotdg: 'hot dogs',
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
    'ziti penne rigatoni linguine fettuccine macaroni rotini farfalle orzo lasagna spaghetti noodles pasta rice grain long ' +
    'sage parsley cilantro basil thyme rosemary dill mint scallion scallions chives asparagus avocado avocados hass rockfish fillet tilapia cod salmon trout halibut shrimp ' +
    'bagged bag crush barilla idaho russet medley vine heirloom roma crushed diced paste wedge domestic parm parmesan flip yogurt chobani beans northern pinto kidney navy wine pinot noir merlot cabernet chardonnay ' +
    'vegetable fruit sandwich deli dozen orange grape apple banana lemon lime tomato potato onion carrot pepper strawberry blueberry raspberry cookie cracker').split(/\s+/);
  FOOD_WORDS.push(...'apples apricots artichoke arugula asparagus avocados bananas basil beets berries blackberries blueberries bok choy broccoli brussels sprouts cabbage cantaloupe carrots cauliflower celery chard cherries chives cilantro clementines clementine coconut collard corn cranberries cucumber cucumbers dates dill eggplant endive fennel figs garlic ginger grapefruit grapes greens guava herbs honeydew jalapeno jalapenos kale kiwi leeks lemons lettuce limes mandarins mango mangoes melon mint mushrooms mushroom nectarines okra olives onions oranges oregano papaya parsnips peaches pears peas peppers persimmon pineapple plantains plums pomegranate potatoes pumpkin radish radishes raspberries rhubarb romaine rosemary rutabaga scallions shallots spinach sprouts squash strawberries strawberry tangerines thyme tomatillos tomatoes turnips watercress watermelon yams zucchini portabella portobello shiitake cremini crimini gala fuji honeycrisp granny smith bartlett navel valencia cherry grape heirloom ribeye sirloin tenderloin brisket chuck roast ribs flank skirt strip tbone filet meatballs bratwurst chorizo kielbasa prosciutto pastrami corned rotisserie cutlets tenders nuggets patties burger burgers veal venison bison duck anchovies clams lobster mussels oysters scallops trout catfish halibut mahi swordfish haddock pollock flounder cottage ricotta mascarpone gouda havarti muenster colby monterey jack pepper jack asiago romano gruyere camembert goat creamer halfandhalf buttermilk whipped sour skim lowfat fatfree nonfat greek icelandic oatmilk rice jasmine basmati quinoa couscous barley oats oatmeal granola cereal flour sugar salt pepper peppercorn peppercorns spices cumin paprika turmeric cinnamon nutmeg cloves cardamom chili chile chiles chipotle cayenne garlic powder onion vanilla extract baking soda powder yeast cornmeal cornstarch breadcrumbs panko pasta spaghetti penne macaroni noodles ramen udon soba lasagna ravioli tortellini gnocchi beans lentils chickpeas black pinto kidney cannellini garbanzo refried oil olive canola vegetable sesame avocado coconut vinegar balsamic soy sauce tamari hoisin oyster sriracha ketchup mustard mayo mayonnaise relish salsa pesto marinara alfredo dressing ranch caesar vinaigrette honey syrup jam jelly preserves peanut nutella hummus guacamole bbq barbecue teriyaki worcestershire tahini miso soup broth stock bouillon chowder chili beans canned diced crushed paste puree sauce chips pretzels popcorn crackers nuts almonds cashews peanuts pecans walnuts pistachios trail mix raisins cookies candy chocolate gum mints bars granola protein snack water sparkling seltzer soda cola juice lemonade tea coffee espresso kombucha milkshake smoothie beer wine frozen ice cream pizza waffles fries tots vegetables bagel english muffin sourdough baguette ciabatta brioche rye wheat multigrain croissant tortilla wrap pita naan tofu tempeh seitan yogurt yoghurt cheese butter eggs milk sweetarts skittles reeses snickers oreo oreos cheerios doritos tostitos lays ritz goldfish chobani yoplait dannon tillamook kraft heinz hellmanns barilla goya progresso campbells nabisco kelloggs quaker silk horizon fairlife bigelow twinings lipton mccormick morton domino clementine sushi nori wasabi kimchi'.split(' '));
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
    let o = OCR_FIX(w);
    // first letters the reader confuses: l/i, D/O, R/B, C/G, Q/O
    for (const [a, b] of [['l', 'i'], ['d', 'o'], ['r', 'b'], ['c', 'g'], ['q', 'o'], ['o', 'd'], ['h', 'w'], ['u', 'w'], ['t', 'c'], ['b', 'g'], ['f', 'o']]) if (o[0] === a && FOOD.has(b + o.slice(1))) { o = b + o.slice(1); break; }
    if (FOOD.has(o)) return { word: o, food: true };
    if (ABBR[o]) return { word: ABBR[o], food: true };
    if (o.length < 4) return { word: w, food: false };
    const max = o.length >= 9 ? 2 : 1;
    let best = null, bd = max + 1;
    for (let L = o.length - max; L <= o.length + max; L++) {
      for (const c of BY_LEN[L] || []) {
        const dd = dist(o, c, max);
        const better = best && c[0] === o[0] && (best[0] !== o[0] || (c.length === o.length && best.length !== o.length));
        if (dd < bd || (dd === bd && better)) { bd = dd; best = c; }
      }
    }
    if (best && bd <= max && best[0] === o[0]) return { word: best, food: true };
    // receipt shorthand drops vowels: STRWBRY → strawberry, CHDR → cheddar
    let sub = null;
    for (const c of FOOD_WORDS) {
      if (c[0] !== o[0] || c[c.length - 1] !== o[o.length - 1] || o.length < 4 || c.length < o.length || o.length / c.length < 0.5) continue;
      let i = 0;
      for (const ch of c) if (ch === o[i]) i++;
      if (i === o.length && (!sub || c.length < sub.length)) sub = c;
    }
    if (sub) return { word: sub, food: true };
    return { word: w, food: false };
  }
  const DESCRIBERS = new Set('organic whole large small fresh baby sweet red green yellow white black brown sour heavy shredded sliced natural plain smoked salted unsalted roasted long extra mini everyone everything'.split(' '));
  function cleanName(raw) {
    let t = ' ' + raw.toLowerCase() + ' ';
    t = t.replace(SIZE, ' ').replace(/[^a-z0-9&' ]+/g, ' ').replace(/\b\d[a-z0-9]*\b/g, ' ').replace(/\s+/g, ' ').trim();
    let words = t.split(' ').filter(Boolean);
    while (words.length > 1 && (/^(ft|tf|fn|fr|rt|tort|tor|ff)$/.test(words[words.length - 1]) || (words[words.length - 1].length <= 2 && !ABBR[words[words.length - 1]]))) words.pop();
    const fi = words.findIndex((w, i) => i > 0 && /^(ft|fe|tf|fr)$/.test(w)); // tax flag column: the name ends before it
    if (fi > 0) words = words.slice(0, fi);
    while (words.length > 2 && words[0].length === 4 && !FOOD.has(words[0]) && !ABBR[words[0]] && !BRANDS.has(words[0]) && (FOOD.has(words[1]) || FOOD.has(OCR_FIX(words[1])))) words.shift();
    const bi = words.slice(0, 4).findIndex((w, i) => i > 0 && BRANDS.has(w) && !words.slice(0, i).some((v) => FOOD.has(v) || ABBR[v]));
    if (bi > 0 && words.length > bi + 1) words = words.slice(bi);
    while (words.length > 2 && words[0].length <= 3 && !FOOD.has(words[0]) && !ABBR[words[0]] && !BRANDS.has(words[0]) && (FOOD.has(words[1]) || BRANDS.has(words[1]) || ABBR[words[1]] || words[2] && (FOOD.has(words[2]) || BRANDS.has(words[2])))) words.shift();
    while (words.length > 1 && (BRANDS.has(words[0]) || (words[0].length <= 2 && !ABBR[words[0]]))) words.shift();
    let food = 0;
    const fixed = words.map((w) => { const f = fixWord(w); if (f.food) food++; return f.word; });
    // drop 1–2 letter leftovers (brand codes, tax flags) at the ends
    while (fixed.length > 1 && fixed[fixed.length - 1].length <= 2 && !ABBR[fixed[fixed.length - 1]]) fixed.pop();
    while (fixed.length > 1 && fixed[0].length <= 2 && !ABBR[fixed[0]]) fixed.shift();
    const name = fixed.join(' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
    // "fresh", "organic", "large"… describe food but don't name it; a store slogan can be all describers
    const noun = fixed.some((w) => FOOD.has(w) && !DESCRIBERS.has(w));
    return { name, food, noun, words: fixed.length };
  }
  function wordy(name) {
    const letters = name.replace(/[^A-Za-z]/g, '');
    if (letters.length < 3) return false;
    const vowels = (letters.match(/[aeiouy]/gi) || []).length;
    return vowels / letters.length >= 0.2 && !name.split(/\s+/).some((w) => /[bcdfghjklmnpqrstvwxz]{5,}/i.test(w)) && !/(.)\1\1/i.test(letters);
  }

  // ---------- 4. Lines → items ----------
  const SKIP = /\b(sub ?-?total|total|tax|vat|change|cash|card|visa|master|amex|discover|debit|credit|balance|tender|paid|payment|saving|savings|saved|discount|coupon|points|member|rewards|thank|receipt|approved|auth|ref|terminal|trans|store|manager|cashier|tel|phone|www|items? sold|refund|rounding|bottle dep|deposit|crv|survey|feedback|return|policy|loyalty|you saved|price you pay|continued|entry method|issuer|aid|tvr|tsi|mid|tid|seq)\b/i;
  const HOUSEHOLD = /soap|detergent|paper|towel|tissue|toilet|foil|plastic wrap|trash|bags?\b|bleach|clean|battery|batteries|sponge|shampoo|conditioner|toothpaste|toothbrush|deodorant|razor|diaper|wipes|napkin|candle|bulb|lotion|vitamin|medicine|pet food|dog food|cat food|litter/i;
  // A price at the end of a line, allowing common OCR slips (O for 0, S for 5, comma or space for the point).
  const PRICE_END = /(?:^|\s)[$£€]?\s?(-?[0-9OoSsIl]{1,4})\s?[.,:]\s?([0-9OoSsIl]{2})(?:\s*(?:[A-Z]{1,2}|\*|-)){0,2}\s*$/;
  const toNum = (s) => s.replace(/[Oo]/g, '0').replace(/[Ss]/g, '5').replace(/[Il]/g, '1');
  const WEIGHT = /(\d+(?:[.,]\d+)?)\s?(?:lb|lbs|kg)\s?@\s?[$£€]?\s?\d+[.,]\d{2}/i;
  const DETAIL_WORDS = /\b(lb|lbs|kg|oz|ea|each|net|wt|for|at|reg|regular|price|sale|with|card|save|saved|bogo|off|qty|buy|get|free|limit|mix|match|and|per)\b/gi;
  // "1 @ 2 for $5.00", "2 @ 3/$10.00", "1 @ 2/5.00"
  const DEAL = /(?:^|\s)(\d{1,2})\s*[@©®68]\s*(\d{1,2})\s*(?:for|\/)\s*[$£€]?\s*([0-9OoSsIl]{1,3}[.,][0-9OoSsIl]{2})/i;
  const QTY = /^(\d{1,2})\s*(?:x|@|×)\s*(?:[$£€]?\d+[.,]\d{2}\s*(?:ea|each)?\s*)?/i;

  // Store-brand and store-code prefixes that are not part of what the item is.
  const BRANDS = new Set(['pub', 'pbx', 'phx', 'pox', 'oublix', 'pubiix', 'publlx', 'pbk', 'pdx', 'publix', 'gv', 'gw', 'ks', 'kirkland', 'kroger', 'krg', 'hef', 'heb', 'tj', 'tjs', 'mm', 'wf', 'wfm', '365', 'sig', 'ss', 'fl', 'grt', 'gvl']);
  // Header and footer lines: address, phone, store info.
  const SECTION = /^\s*(grocery|groceries|produce|produce dept|dairy|meat|meats|bulk|deli|bakery|frozen|frozen foods|specialty foods|markets kitchen|general merchandise|health ?& ?beauty|floral|household|seafood|beer ?& ?wine|beverages|snacks|refrigerated|reusable bag sal)\s*$/i;
  const HEADER = /^\s*\d{2,6}\s+[A-Za-z]+.*\b(st|rd|ave|dr|ln|blvd|way|hwy|pkwy|road|drive|lane)\b\.?\s*$|\(\d{3}\)|\d{3}-\d{4}|\b[A-Z]{2},?\s+\d{5}\b|\b(shopping|center|plaza|blvd|street|avenue|highway|suite|store|manager|age verified|verified|welcome|open|hours|www|\.com)\b/i;
  // A line that only describes the item above it: "1 @ 3 for $6.00", "$0.99 x 2", "$5.49/lb x 1.26 lb", "2.00".
  const looksDetail = (t) => {
    const letters = t.replace(DETAIL_WORDS, ' ').replace(/\b(x|lb|lbs|oz|kg|ea)\b/gi, ' ').replace(/[^A-Za-z]/g, '');
    return letters.length < 3 && /\d/.test(t);
  };
  const toPrice = (a, b) => parseFloat(toNum(a) + '.' + toNum(b));

  // Turn the reader's lines into items. Prices on receipts often sit in a separate column that the
  // reader misses or misaligns, so an item is found from its NAME line; the price is a bonus.
  function parse(rows, place) {
    const items = [];
    let last = null, started = false, afterTotal = false, pre = null;
    for (let ri = 0; ri < rows.length; ri++) {
      const row = rows[ri];
      let line = row.text.replace(/[|_~=*#\[\]{}"“”'`!;]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (!line) continue;
      if (/\b(sub ?-?total|total)\b/i.test(line)) { if (items.filter((i) => i.price != null).length >= 2) afterTotal = true; last = null; continue; } // after the total: card, policy and survey text
      if (row.conf < 30) { last = null; continue; }
      if (SECTION.test(line) || SKIP.test(line) || HEADER.test(line)) { if (!/you saved/i.test(line)) last = null; continue; }
      const m = PRICE_END.exec(line);
      const body = m ? line.slice(0, m.index).trim() : line;
      if (looksDetail(body)) {
        if (!last) continue;
        const deal = DEAL.exec(line), w = /(\d+[.,]\d+)\s*(?:lb|1b|ib|lbs)\b/i.exec(line), x = /\bx\s*(\d{1,2})\b/i.exec(line);
        if (deal) {
          last.qty = parseInt(deal[1], 10) || 1;
          const each = parseFloat(toNum(deal[3]).replace(',', '.')) / (parseInt(deal[2], 10) || 1);
          if (each > 0) last.price = Math.round(each * last.qty * 100) / 100;
        } else if (w && /\//.test(line)) {
          last.unit = 'lb'; last.qty = Math.round(parseFloat(w[1].replace(',', '.')) * 100) / 100 || 1;
        } else if (x) last.qty = parseInt(x[1], 10) || 1;
        if (m && !deal) { const pr = toPrice(m[1], m[2]); if (pr > 0 && pr < 500) last.price = pr; }
        continue;
      }
      const c = cleanName(body);
      if (row.conf < 45 && !c.food) { last = null; continue; } // unsure lines only count if they name a known food
      const letters = c.name.replace(/[^A-Za-z]/g, '');
      if (letters.length < 3 || (!c.food && !wordy(c.name))) { last = null; continue; }
      const household = HOUSEHOLD.test(c.name) || HOUSEHOLD.test(body);
      // Before the first real item, only lines with a known food word count (skips the store's header).
      const nextT = rows[ri + 1] ? rows[ri + 1].text : '';
      const nextIsDetail = /\d/.test(nextT) && looksDetail(nextT.replace(PRICE_END, ''));
      // the item list starts at the first food line that looks like an item: it has a price, a product code, or a detail line under it
      if (!started && !(c.noun && (m || /\d{4,}/.test(body) || nextIsDetail || /\s(ft|f|t|n|tf|fn|nf)\s*[:.]?\s*$/i.test(body))) && !household) {
        pre = c.noun && wordy(c.name) && row.conf >= 50 ? { c, ri } : null; // may be the first item, if the next line starts the list
        continue;
      }
      if (!started && pre && pre.ri === ri - 1) {
        const [pc, pl, pd] = place([pre.c.name.toLowerCase()]);
        items.push({ name: pre.c.name, qty: 1, unit: 'item', cat: pc, loc: pl, exp: pd, price: null, skip: false, unsure: false, on: true });
      }
      if (afterTotal && !(m && c.noun)) { last = null; continue; }
      const strong = c.food > 0 || (row.conf >= 70 && started);
      if (!strong && !household) { last = null; continue; }
      started = true;
      let price = null;
      if (m) { const pr = toPrice(m[1], m[2]); if (pr > 0 && pr < 500) price = pr; }
      // second line of a long name ("MB 2% LOW FAT MILK" / "HALF GALLON"): no price, no code, no tax flag, right after a priced item
      if (!m && !nextIsDetail && last && last.price != null && !last.cont && c.words <= 2 && !/\d{4,}/.test(body) && !/\s(ft|f|t|n|tf|fn)\s*$/i.test(body) && !household) {
        last.name = last.name + ' ' + c.name; last.cont = true; continue;
      }
      const prev = items[items.length - 1];
      if (prev && prev.name.toLowerCase() === c.name.toLowerCase()) { prev.qty += 1; last = prev; continue; }
      const [cat, loc, days] = place([c.name.toLowerCase()]);
      last = { name: c.name, qty: 1, unit: 'item', cat, loc: household ? null : loc, exp: household ? null : days, price, skip: household, unsure: !household && !c.food, on: !household };
      items.push(last);
    }
    return items.slice(0, 80);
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
