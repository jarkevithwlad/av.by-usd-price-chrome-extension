(() => {
  const MARK_ATTR = 'data-avby-usd-replaced';
  const ORIG_ATTR = 'data-avby-original-price';
  const DEBUG = false;

  let knownPairs = [];
  let knownRate = null;
  let observerStarted = false;

  function log(...args) {
    if (DEBUG) console.log('[AVBY-USD]', ...args);
  }

  function normalizeText(str) {
    return String(str || '')
      .replace(/\u00A0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseNum(val) {
    if (val == null) return null;
    const cleaned = String(val)
      .replace(/\u00A0/g, ' ')
      .replace(/\s+/g, '')
      .replace(',', '.')
      .replace(/[^\d.]/g, '');
    if (!cleaned) return null;
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  function formatUsd(value) {
    return `$${Math.round(value).toLocaleString('en-US')}`;
  }

  function extractJsonCandidatesFromHtml() {
    const html = document.documentElement?.outerHTML || '';
    const results = [];

    const regexes = [
      /"priceusd"[\s\S]{0,120}?"amount":\s*([0-9]+(?:\.[0-9]+)?)[\s\S]{0,120}?"byncurrency"[\s\S]{0,80}?"amount":\s*([0-9]+(?:\.[0-9]+)?)/gi,
      /priceusdcurrencyusd,amount([0-9]+(?:\.[0-9]+)?),amountFiat[0-9.]+,byncurrencybyn,amount([0-9]+(?:\.[0-9]+)?)/gi,
      /"currency":"USD"[\s\S]{0,80}?"amount":\s*([0-9]+(?:\.[0-9]+)?)[\s\S]{0,120}?"currency":"BYN"[\s\S]{0,80}?"amount":\s*([0-9]+(?:\.[0-9]+)?)/gi
    ];

    for (const regex of regexes) {
      let match;
      while ((match = regex.exec(html)) !== null) {
        const usd = parseNum(match[1]);
        const byn = parseNum(match[2]);
        if (usd && byn && usd > 100 && byn > 100) {
          results.push({ byn, usd, rate: byn / usd });
        }
      }
    }

    return results;
  }

  function buildKnownPairs() {
    const pairs = extractJsonCandidatesFromHtml();

    const unique = [];
    const seen = new Set();

    for (const p of pairs) {
      const key = `${Math.round(p.byn)}_${Math.round(p.usd)}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push({
          byn: Math.round(p.byn),
          usd: Math.round(p.usd),
          rate: p.rate
        });
      }
    }

    knownPairs = unique;

    if (knownPairs.length) {
      const avgRate =
        knownPairs.reduce((sum, p) => sum + p.rate, 0) / knownPairs.length;
      knownRate = avgRate;
    }

    log('knownPairs:', knownPairs.length, 'knownRate:', knownRate);
  }

  function isPriceLikeText(text) {
    const t = normalizeText(text);

    if (!t) return false;
    if (t.length > 50) return false;
    if (!/\d/.test(t)) return false;
    if (/\$|USD|€|EUR/i.test(t)) return false;

    return (
      /\bBYN\b/i.test(t) ||
      /\bBr\b/i.test(t) ||
      /\bруб\b/i.test(t) ||
      /\bр\.\b/i.test(t) ||
      /^\d[\d\s.,]+$/.test(t) ||
      /^\d[\d\s.,]+\s*(BYN|Br|руб|р\.?)?$/i.test(t)
    );
  }

  function extractBynFromText(text) {
    const t = normalizeText(text);
    const match = t.match(/(\d[\d\s.,]*)/);
    if (!match) return null;

    const value = parseNum(match[1]);
    if (!value) return null;
    if (value < 500 || value > 1000000) return null;

    return Math.round(value);
  }

  function findUsdByByn(byn) {
    if (!byn) return null;

    for (const pair of knownPairs) {
      if (Math.abs(pair.byn - byn) <= 1) {
        return pair.usd;
      }
    }

    for (const pair of knownPairs) {
      const diff = Math.abs(pair.byn - byn);
      if (diff <= Math.max(5, pair.byn * 0.002)) {
        return pair.usd;
      }
    }

    if (knownRate && knownRate > 0) {
      return Math.round(byn / knownRate);
    }

    return null;
  }

  function isLeafElement(el) {
    return el && el.children && el.children.length === 0;
  }

  function shouldSkip(el) {
    if (!el) return true;
    if (!isLeafElement(el)) return true;
    if (el.hasAttribute(MARK_ATTR)) return true;
    if (el.closest('script, style, noscript, textarea, input, select, option')) return true;
    return false;
  }

  function replacePriceInElement(el) {
    if (shouldSkip(el)) return false;

    const text = normalizeText(el.textContent);
    if (!isPriceLikeText(text)) return false;

    const byn = extractBynFromText(text);
    if (!byn) return false;

    const usd = findUsdByByn(byn);
    if (!usd) return false;

    const newText = formatUsd(usd);

    el.setAttribute(MARK_ATTR, '1');
    el.setAttribute(ORIG_ATTR, text);
    el.textContent = newText;
    el.title = `Было: ${text}`;

    return true;
  }

  function replaceAllPrices() {
    buildKnownPairs();
    if (!knownPairs.length && !knownRate) {
      log('No known pairs/rate found');
      return;
    }

    const all = document.body.querySelectorAll('*');
    let changed = 0;

    for (const el of all) {
      try {
        if (replacePriceInElement(el)) changed++;
      } catch (err) {
        log('replace error', err);
      }
    }

    log('changed:', changed);
  }

  let scheduled = false;

  function scheduleReplace() {
    if (scheduled) return;
    scheduled = true;

    setTimeout(() => {
      scheduled = false;
      replaceAllPrices();
    }, 250);
  }

  function startObserver() {
    if (observerStarted) return;
    observerStarted = true;

    const observer = new MutationObserver(() => {
      scheduleReplace();
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true
    });
  }

  function init() {
    scheduleReplace();
    startObserver();
    window.addEventListener('load', scheduleReplace);
    setInterval(scheduleReplace, 2000);
  }

  init();
})();