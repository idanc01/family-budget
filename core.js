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

  // תקציב שבועי: כל יום מקבל את החלק היומי של החודש שלו (שבוע שחוצה חודש מחושב נכון)
  function weekBudget(monthly, start) {
    var sum = 0;
    for (var i = 0; i < 7; i++) sum += monthly / daysInMonth(addDays(start, i));
    return sum;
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
   * data: { budgets:[{code,name,budget,parent}], transactions:[{d,desc,cat,amt,acct,orig}] }
   * mode: 'week' | 'month'; anchor: תאריך כלשהו בתוך התקופה; today: היום (YYYY-MM-DD)
   */
  function computeView(data, mode, anchor, today) {
    var from, to, periodBudgetOf;
    if (mode === 'week') {
      from = weekStart(anchor);
      to = addDays(from, 6);
      periodBudgetOf = function (b) { return weekBudget(b, from); };
    } else {
      from = monthStart(anchor);
      to = monthEnd(anchor);
      periodBudgetOf = function (b) { return b; };
    }

    var totalDays = mode === 'week' ? 7 : daysInMonth(from);
    var elapsed;
    if (today < from) elapsed = 0;
    else if (today > to) elapsed = totalDays;
    else elapsed = Math.round((parse(today) - parse(from)) / 86400000) + 1;
    var timePct = (elapsed / totalDays) * 100;
    var isCurrent = today >= from && today <= to;

    var codes = {};
    data.budgets.forEach(function (b) { codes[b.code] = true; });
    var periodTx = data.transactions.filter(function (x) {
      return codes[x.cat] && x.d >= from && x.d <= to;
    });

    var items = data.budgets.map(function (b) {
      var txs = periodTx.filter(function (x) { return x.cat === b.code; });
      var budget = periodBudgetOf(b.budget);
      var spent = netSpend(txs, from, to);
      var pct = budget > 0 ? (spent / budget) * 100 : 0;
      return {
        code: b.code,
        name: b.name,
        parent: b.parent,
        budget: budget,
        spent: spent,
        remaining: budget - spent,
        pct: pct,
        level: levelFor(pct, mode, timePct),
        transactions: txs.slice().sort(function (a, c) {
          return a.d === c.d ? a.amt - c.amt : (a.d < c.d ? 1 : -1);
        })
      };
    });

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
      items: items
    };
  }

  var Core = {
    parse: parse, iso: iso, addDays: addDays, daysInMonth: daysInMonth,
    weekStart: weekStart, monthStart: monthStart, monthEnd: monthEnd, todayIL: todayIL,
    weekBudget: weekBudget, netSpend: netSpend, levelFor: levelFor,
    heroStatus: heroStatus, computeView: computeView
  };
  if (typeof module !== 'undefined') module.exports = Core;
  else root.Core = Core;
})(this);
