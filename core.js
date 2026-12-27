// חישובי קצב שבועי/חודשי – טהורים, ללא DOM (נבדקים גם ב-Node)
(function (root) {
  'use strict';

  // --- תאריכים (מחרוזות YYYY-MM-DD, חישוב ב-UTC כדי להימנע מבעיות שעון קיץ) ---
  function parse(s) {
    var p = s.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  }
  function iso(dt) {
    return dt.toISOString().slice(0, 10);
  }
  function addDays(s, n) {
    var dt = parse(s);
    dt.setUTCDate(dt.getUTCDate() + n);
    return iso(dt);
  }
  function daysInMonth(s) {
    var dt = parse(s);
    return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  }
  // שבוע ישראלי: ראשון (0) עד שבת
  function weekStart(s) {
    return addDays(s, -parse(s).getUTCDay());
  }
  function monthStart(s) {
    return s.slice(0, 8) + '01';
  }
  function monthEnd(s) {
    return s.slice(0, 8) + String(daysInMonth(s)).padStart(2, '0');
  }
  function todayIL() {
    // התאריך הנוכחי לפי שעון ישראל
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' }).format(new Date());
  }

  function monthKey(s) {
    return s.slice(0, 7);
  }

  // סכום חודשי של סעיף בחודש מסוים. אם אין לחודש סכום – החודש הקרוב הקודם, ואם אין – הקרוב הבא
  function monthlyBudget(sec, key) {
    var b = sec.budgets || {};
    if (b[key] != null) return Number(b[key]) || 0;
    if (b['*'] != null) return Number(b['*']) || 0;
    var keys = Object.keys(b).filter(function (k) { return /^\d{4}-\d{2}$/.test(k); }).sort();
    if (!keys.length) return 0;
    var prev = keys.filter(function (k) { return k < key; });
    return Number(b[prev.length ? prev[prev.length - 1] : keys[0]]) || 0;
  }

  // תקציב שבועי: כל יום מקבל את החלק היומי של החודש שלו (שבוע שחוצה חודש מחושב נכון)
  // כלומר בתוך חודש: חודשי × 7 / ימים בחודש
  function weekBudget(sec, start) {
    var sum = 0;
    for (var i = 0; i < 7; i++) {
      var day = addDays(start, i);
      sum += monthlyBudget(sec, monthKey(day)) / daysInMonth(day);
    }
    return sum;
  }

  // סעיפי התקציב. תשובה ישנה מהשרת (בלי sections) הופכת לסעיפים שבועיים עם סכום קבוע
  function sectionsOf(data) {
    if (Array.isArray(data.sections) && data.sections.length) return data.sections;
    return (data.budgets || []).map(function (b) {
      return { name: b.code, label: b.name, kind: 'weekly', budgets: { '*': b.budget } };
    });
  }

  // הוצאה נטו בטווח (הוצאות פחות זיכויים), רצפה 0
  function netSpend(txs, from, to) {
    var t = 0;
    txs.forEach(function (x) {
      if (x.d >= from && x.d <= to) t -= x.amt;
    });
    return Math.max(0, t);
  }

  // צבע לקטגוריה: אדום 100%+, ענבר 80%+ (או בחודש – מעל קצב הזמן ב-10 נק'), ירוק אחרת
  function levelFor(pct, mode, timePct) {
    if (pct >= 100) return 'red';
    if (mode === 'fixed') return 'green';
    if (pct >= 80) return 'amber';
    if (mode === 'month' && pct > timePct + 10) return 'amber';
    return 'green';
  }

  // סטטוס מילולי ל-Hero
  function heroStatus(spent, budget, mode, timePct) {
    var pct = budget > 0 ? (spent / budget) * 100 : 0;
    if (pct >= 100) return { level: 'red', text: 'חריגה' };
    if (mode === 'week') {
      if (pct >= 85) return { level: 'amber', text: 'קרוב לגבול' };
      return { level: 'green', text: 'בתוך התקציב' };
    }
    if (pct > timePct + 10) return { level: 'amber', text: 'מעל הקצב' };
    if (pct > timePct) return { level: 'amber', text: 'קצת מעל הקצב' };
    return { level: 'green', text: 'בתוך הקצב' };
  }

  /**
   * מחשב את כל התצוגה.
   * data: { sections:[{name,label,kind:'weekly'|'monthly',budgets:{'YYYY-MM':n}}],
   *         transactions:[{d,desc,cat,sub,amt,acct,orig}] }  (cat = שם הסעיף, sub = קטגוריה במאניטור)
   * מצב ישן: { budgets:[{code,name,budget,parent}], transactions:[{d,desc,cat,...}] }
   * mode: 'week' | 'month'; anchor: תאריך כלשהו בתוך התקופה; today: היום (YYYY-MM-DD)
   * ב'שבוע' מוצגים רק סעיפים שבועיים. ב'חודש' גם הקבועים (fixed) ותנועות ללא סעיף (unassigned).
   * הסיכום הראשי (budget/spent) תמיד של הסעיפים השבועיים בלבד.
   */
  function computeView(data, mode, anchor, today) {
    var from, to;
    if (mode === 'week') {
      from = weekStart(anchor);
      to = addDays(from, 6);
    } else {
      from = monthStart(anchor);
      to = monthEnd(anchor);
    }
    function periodBudgetOf(sec) {
      return mode === 'week' ? weekBudget(sec, from) : monthlyBudget(sec, monthKey(from));
    }

    var totalDays = mode === 'week' ? 7 : daysInMonth(from);
    var elapsed;
    if (today < from) elapsed = 0;
    else if (today > to) elapsed = totalDays;
    else elapsed = Math.round((parse(today) - parse(from)) / 86400000) + 1;
    var timePct = (elapsed / totalDays) * 100;
    var isCurrent = today >= from && today <= to;

    var periodTx = data.transactions.filter(function (x) { return x.d >= from && x.d <= to; });
    var sortTx = function (a, c) { return a.d === c.d ? a.amt - c.amt : (a.d < c.d ? 1 : -1); };

    var sections = sectionsOf(data);
    var known = {};
    sections.forEach(function (s) { known[s.name] = true; });

    var items = [], fixed = [];
    sections.forEach(function (sec) {
      var weekly = sec.kind !== 'monthly';
      if (!weekly && mode === 'week') return;
      var txs = periodTx.filter(function (x) { return x.cat === sec.name; });
      var budget = periodBudgetOf(sec);
      var spent = netSpend(txs, from, to);
      var pct = budget > 0 ? (spent / budget) * 100 : (spent > 0 ? 100 : 0);

      // פירוט לפי קטגוריות של מאניטור בתוך הסעיף
      var subMap = {}, subs = [];
      txs.forEach(function (x) {
        var k = x.sub || sec.label || sec.name;
        if (!subMap[k]) { subMap[k] = { name: k, spent: 0 }; subs.push(subMap[k]); }
        subMap[k].spent -= x.amt;
      });
      subs.forEach(function (u) { u.spent = Math.max(0, Math.round(u.spent * 100) / 100); });
      subs.sort(function (a, b) { return b.spent - a.spent; });

      var item = {
        code: sec.name,
        name: sec.label || sec.name,
        kind: weekly ? 'weekly' : 'monthly',
        budget: budget,
        spent: spent,
        remaining: budget - spent,
        pct: pct,
        level: levelFor(pct, weekly ? mode : 'fixed', timePct),
        subs: subs,
        transactions: txs.slice().sort(sortTx)
      };
      (weekly ? items : fixed).push(item);
    });

    var unassignedTx = mode === 'month'
      ? periodTx.filter(function (x) { return !known[x.cat]; }).sort(sortTx)
      : [];
    var unassigned = unassignedTx.length
      ? { code: '__none__', name: 'ללא סעיף', spent: netSpend(unassignedTx, from, to), transactions: unassignedTx }
      : null;

    var budget = items.reduce(function (s, i) { return s + i.budget; }, 0);
    var spent = items.reduce(function (s, i) { return s + i.spent; }, 0);

    // בחודש: כמה נשאר לכל שבוע עד סוף החודש (רק אם נשאר לפחות שבוע)
    var perWeekLeft = null;
    var daysLeft = totalDays - elapsed + (isCurrent ? 1 : 0);
    if (mode === 'month' && isCurrent && daysLeft >= 7) {
      perWeekLeft = Math.max(0, budget - spent) / (daysLeft / 7);
    }

    return {
      mode: mode,
      from: from,
      to: to,
      isCurrent: isCurrent,
      elapsed: elapsed,
      totalDays: totalDays,
      timePct: timePct,
      budget: budget,
      spent: spent,
      remaining: budget - spent,
      pct: budget > 0 ? (spent / budget) * 100 : 0,
      status: heroStatus(spent, budget, mode, timePct),
      perWeekLeft: perWeekLeft,
      items: items,
      fixed: fixed,
      fixedBudget: fixed.reduce(function (s, i) { return s + i.budget; }, 0),
      fixedSpent: fixed.reduce(function (s, i) { return s + i.spent; }, 0),
      unassigned: unassigned
    };
  }

  var Core = {
    parse: parse, iso: iso, addDays: addDays, daysInMonth: daysInMonth,
    weekStart: weekStart, monthStart: monthStart, monthEnd: monthEnd, todayIL: todayIL,
    monthKey: monthKey, monthlyBudget: monthlyBudget, sectionsOf: sectionsOf,
    weekBudget: weekBudget, netSpend: netSpend, levelFor: levelFor,
    heroStatus: heroStatus, computeView: computeView
  };
  if (typeof module !== 'undefined') module.exports = Core;
  else root.Core = Core;
})(this);
