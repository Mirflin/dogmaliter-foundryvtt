// ================================================================
//  Бросок характеристики — DogmaLiter
// ================================================================
//
//  Этот макрос запускают кнопка «Бросок» на листе персонажа и
//  game.dogmaliter.rollStat(). Его можно перетащить на панель
//  макросов и менять как угодно — система всегда запускает макрос
//  «Бросок характеристики» этого мира.
//
//  Вернуть исходный текст: Панель мастера → Игроки →
//  «Бросок характеристики» → «Восстановить исходный».
//
//  Переменные, которые даёт Foundry:
//    actor — кто бросает: выбранный токен, свой персонаж
//            или тот, чей лист открыт;
//    token — его токен на сцене (может не быть).
//
//  Формула:  результат = ⌊ (мультипликатор + d20) / 10 × характеристика ⌋
//  Формул может быть несколько (FORMULAS ниже): у каждой свой кубик и
//  своё выражение. Несколько — в окне броска можно выбрать; «Авто»
//  берёт ту, в чьём списке атрибутов есть характеристика, иначе первую
//  без списка.
//
//  Настройки ниже можно менять без кода: Панель мастера → Макросы →
//  «Настройки броска». Пока там включено «Брать настройки из панели»,
//  макрос берёт значения оттуда, а написанные здесь не действуют;
//  выключено — работают те, что написаны здесь.
//
//  С галочкой «Атака» второй d20 + мультипликатор попадания решает
//  дистанцию: 13+ средняя, 10+ ближняя, меньше — промах.
//  Криты (CRITS ниже) — правила. Исходное одно: фехтование критует,
//  когда d20 характеристики не меньше «Шанса крита»: результат ×2,
//  шанс возвращается к 20. Каждая атака фехтованием без крита снижает
//  шанс на 1 (не ниже 13). Любая другая атака возвращает шанс к 20.
//
//  Атака «с преимуществом»: два броска на попадание и два броска
//  характеристики — в чат идут оба. Заряд тратится один, если попал
//  хотя бы один из бросков; оба промаха заряд не тратят.
//
//  Каждая атака, которая не промахнулась, тратит заряд атрибута
//  «Атака» (если у него есть максимум); промах заряд не тратит.
//  Заряды тратятся только в бою (персонаж в начатом бою).
//  Без зарядов атаковать нельзя: когда они кончились, они
//  возвращаются по +1 в начале каждого хода персонажа в бою — столько
//  раз, сколько максимум. Это делает система (game.dogmaliter.charges).
//
//  После броска срабатывают звуковые привязки (Панель мастера →
//  Звуки): attack, attackMiss / attackNear / attackMid, attackHit, statRoll,
//  nat20, nat1, crit.
// ================================================================


// ---------------- Настройки ----------------

// Характеристики, которые идут в «Тип атаки», а не в список характеристик.
let ATTACK_NAMES = ['Ударная сила', 'Фехтование', 'Владение', 'Меткость', 'Рукопашный бой'];

// Характеристики, которых нет в списке вовсе.
let HIDDEN_NAMES = [
  'Заметность', 'Класс брони', 'Очки движения', 'Время путешествия', 'Регенерация', 'Шанс крита',
  'Атака', 'Блок', 'Уворот', // заряды
];

// Формулы результата. die — кубик (его значение — @die), expression —
// формула Foundry. В ней: @die, @mult (мультипликатор характеристики),
// @stat (характеристика), @attack (значение типа атаки, без атаки 0),
// @attackMult (мультипликатор попадания); floor, ceil, round, min, max,
// abs; можно и кубики: 1d4. attributes — для каких характеристик эта
// формула сама выбирается («Авто»); пустой — для остальных.
let FORMULAS = [
  { name: 'Обычная', die: 20, expression: 'floor((@mult + @die) / 10 * @stat)', attributes: [] },
];

// Бросок на попадание: кубик (@hit) и формула; итог решает дистанцию.
let HIT = { die: 20, expression: '@hit + @attackMult' };
let DISTANCE_MID = 13;       // итог ≥ 13 — средняя дистанция
let DISTANCE_NEAR = 10;      // итог ≥ 10 — ближняя, иначе промах
let ADVANTAGE = true;        // можно ли атаковать с преимуществом

// Криты. Каждое правило проверяется в каждом броске, к которому оно относится.
//   on        'attack' — атаки (names — типы атаки), 'stat' — любой бросок
//             (names — характеристики), 'any' — любой бросок (names — и то и то);
//             пустой names — все
//   die       какой кубик сравнивается с порогом: 'stat' — характеристики,
//             'hit' — попадания
//   source    'attribute' — порог в атрибуте attribute (нет или не число —
//             resetTo), 'fixed' — порог value
//   multiply, add  крит: результат × multiply + add
//   resetTo   после крита порог в атрибуте становится этим
//   step      бросок этого правила без крита меняет порог на step,
//             но не дальше floor (не ниже при step < 0, не выше при step > 0)
//   resetOn   какие другие броски возвращают порог к resetTo:
//             'none', 'attack' — атаки, 'any' — любые
let CRITS = [
  {
    name: 'Фехтование', enabled: true, label: 'КРИТ',
    on: 'attack', names: ['Фехтование'], die: 'stat',
    source: 'attribute', attribute: 'Шанс крита', value: 20,
    multiply: 2, add: 0,
    resetTo: 20, step: -1, floor: 13, resetOn: 'attack',
  },
];


// ---------------- Настройки из панели мастера ----------------
// Включены (Панель мастера → Макросы → «Настройки броска») — заменяют
// значения выше. Выключены — game.dogmaliter.statRollConfig() даёт null.

const fromPanel = game.dogmaliter.statRollConfig?.();
if (fromPanel) {
  ATTACK_NAMES = fromPanel.attacks;
  HIDDEN_NAMES = fromPanel.hidden;
  FORMULAS = fromPanel.formulas;
  HIT = fromPanel.hit;
  DISTANCE_MID = fromPanel.distanceMid;
  DISTANCE_NEAR = fromPanel.distanceNear;
  ADVANTAGE = fromPanel.advantage;
  CRITS = fromPanel.crits;
}


// ---------------- Кто бросает ----------------

if (!actor) {
  ui.notifications.warn('Сначала выбери токен персонажа.');
  return null;
}

// Сравнение названий без учёта регистра и пробелов по краям.
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const inList = (names) => (attribute) => names.some((name) => same(name, attribute.name));

const attributes = actor.attributeList;
const stats = attributes.filter((a) => !inList(ATTACK_NAMES)(a) && !inList(HIDDEN_NAMES)(a));
const attacks = attributes.filter(inList(ATTACK_NAMES));

if (!stats.length) {
  ui.notifications.error('У персонажа нет характеристик.');
  return null;
}

// Заряды атаки. Нет атрибута «Атака» с максимумом — атаки без ограничений.
const charges = game.dogmaliter.charges;
const attackCharge = charges.get(actor, 'attack');
const canAttack = attacks.length > 0 && charges.canSpend(actor, 'attack');

const escape = (text) => foundry.utils.escapeHTML(String(text ?? ''));
const option = (a) => `<option value="${a.id}">${escape(a.name)} (${escape(a.value)})</option>`;

// Формула по характеристике: та, в чьём списке она есть, иначе первая без списка.
const formulaFor = (name) => FORMULAS.find((f) => (f.attributes ?? []).some((n) => same(n, name)))
  ?? FORMULAS.find((f) => !(f.attributes ?? []).length)
  ?? FORMULAS[0];
const formulaChoice = FORMULAS.length > 1
  ? `<div class="form-group">
      <label>Формула</label>
      <select name="formula">
        <option value="auto">Авто — по характеристике</option>
        ${FORMULAS.map((f, i) => `<option value="${i}">${escape(f.name)} (d${f.die})</option>`).join('')}
      </select>
    </div>`
  : '';


// ---------------- Окно броска ----------------
// Поля атаки бледные, пока не отмечена «Атака» (стиль .dl-stat-roll в системе).

const choice = await foundry.applications.api.DialogV2.wait({
  window: { title: `Проверка характеристики — ${actor.name}`, icon: 'fa-solid fa-dice-d20' },
  classes: ['dogmaliter', 'dl-dialog', 'dl-stat-roll-dialog'],
  position: { width: 520 },
  content: `
    <div class="dl-stat-roll">
      <div class="form-group">
        <label class="dl-stat-roll-check">
          <input type="checkbox" name="isAttack" ${canAttack ? '' : 'disabled'}> Атака
          ${attackCharge.limited ? `<span class="hint">(заряды ${attackCharge.value} / ${attackCharge.max})</span>` : ''}
        </label>
        ${attacks.length ? '' : '<p class="hint">У персонажа нет характеристик атаки.</p>'}
        ${attacks.length && !canAttack ? '<p class="hint">Нет зарядов атаки — они восстанавливаются в начале хода.</p>' : ''}
      </div>
      <div class="form-group dl-stat-roll-attack">
        <label>Тип атаки</label>
        <select name="attackType">${attacks.map(option).join('')}</select>
      </div>
      <div class="form-group dl-stat-roll-attack">
        <label>Мультипликатор попадания</label>
        <input type="number" name="attackMultiplier" value="0" step="any">
      </div>
      ${ADVANTAGE ? `<div class="form-group dl-stat-roll-attack">
        <label class="dl-stat-roll-check" title="Два броска на попадание и характеристику; заряд тратится один">
          <input type="checkbox" name="advantage"> Преимущество
        </label>
      </div>` : ''}
      <div class="form-group">
        <label>Характеристика</label>
        <select name="ability">${stats.map(option).join('')}</select>
      </div>
      <div class="form-group">
        <label>Мультипликатор характеристики</label>
        <input type="number" name="multiplier" value="0" step="any" autofocus>
      </div>
      ${formulaChoice}
    </div>`,
  buttons: [
    {
      action: 'roll',
      label: 'Бросить',
      icon: 'fa-solid fa-dice-d20',
      default: true,
      callback: (event, button) => {
        const form = button.form.elements;
        return {
          isAttack: !!form.isAttack?.checked,
          advantage: !!form.advantage?.checked,
          attackId: form.attackType?.value ?? '',
          attackMultiplier: Number(form.attackMultiplier?.value),
          abilityId: form.ability.value,
          multiplier: Number(form.multiplier.value),
          formula: form.formula?.value ?? 'auto',
        };
      },
    },
    { action: 'cancel', label: 'Отмена', icon: 'fa-solid fa-xmark' },
  ],
  rejectClose: false,
});
if (!choice || typeof choice !== 'object') return null;


// ---------------- Проверки ----------------

if (!Number.isFinite(choice.multiplier) || (choice.isAttack && !Number.isFinite(choice.attackMultiplier))) {
  ui.notifications.error('Некорректный мультипликатор.');
  return null;
}
const ability = stats.find((a) => a.id === choice.abilityId);
if (!ability) {
  ui.notifications.error('Характеристика не найдена.');
  return null;
}
const attack = choice.isAttack ? attacks.find((a) => a.id === choice.attackId) : null;
if (choice.isAttack && !attack) {
  ui.notifications.error('Тип атаки не найден.');
  return null;
}


// Без зарядов атаковать нельзя (проверка ещё раз: окно могло висеть долго).
if (attack && !charges.canSpend(actor, 'attack')) {
  ui.notifications.warn('Нет зарядов атаки — они восстанавливаются в начале хода.');
  return null;
}


// ---------------- Бросок ----------------

const formula = choice.formula === 'auto' ? formulaFor(ability.name) : (FORMULAS[Number(choice.formula)] ?? formulaFor(ability.name));
const statValue = Number(ability.value) || 0;
const attackValue = attack ? Number(attack.value) || 0 : 0;

// Формула: @переменные — числа (в скобках: отрицательное остаётся целым).
const fill = (expression, data) => Roll.replaceFormulaData(expression, Object.fromEntries(
  Object.entries(data).map(([key, value]) => [key, `(${Number(value) || 0})`])), { missing: '0' });
const evaluate = async (expression, data) => (await new Roll(fill(expression, data)).evaluate()).total;

// Правила крита, что относятся к этому броску, и их пороги до броска.
// value — с бонусами эффектов навыков, bonus — их сумма: записывается
// значение без бонуса, иначе он останется после конца эффекта.
const named = (rule, ...names) => !(rule.names ?? []).length || rule.names.some((n) => names.some((name) => name && same(n, name)));
const appliesTo = (rule) => rule.enabled !== false && (
  rule.on === 'attack' ? !!attack && named(rule, attack.name)
    : rule.on === 'stat' ? named(rule, ability.name)
      : named(rule, attack?.name, ability.name));
const thresholdOf = (rule) => {
  if (rule.source === 'fixed') return { threshold: Number(rule.value), bonus: 0 };
  const found = rule.attribute ? actor.findAttribute(rule.attribute) : null;
  const raw = found?.value ?? '';
  return {
    threshold: raw !== '' && Number.isFinite(Number(raw)) ? Number(raw) : Number(rule.resetTo),
    bonus: found?.bonus ?? 0,
  };
};
const rules = CRITS.filter(appliesTo).map((rule) => ({ rule, ...thresholdOf(rule) }));

// Сколько бросков: с преимуществом (только атака) — два.
const throwCount = attack && ADVANTAGE && choice.advantage ? 2 : 1;

// Дистанция (только для атаки): 'miss' | 'near' | 'mid' — по итогу попадания.
const distanceOf = (total) => (total >= DISTANCE_MID ? 'mid' : total >= DISTANCE_NEAR ? 'near' : 'miss');

// Броски: у каждого своя дистанция (для атаки) и свой кубик характеристики.
const throws = [];
try {
  for (let i = 0; i < throwCount; i++) {
    let distanceDie = null;
    let hitTotal = null;
    let distance = null;
    if (attack) {
      distanceDie = (await new Roll(`1d${HIT.die}`).evaluate()).total;
      hitTotal = await evaluate(HIT.expression, { hit: distanceDie, attackMult: choice.attackMultiplier, attack: attackValue });
      distance = distanceOf(hitTotal);
    }
    const die = (await new Roll(`1d${formula.die}`).evaluate()).total;
    let result = Math.floor(await evaluate(formula.expression, {
      die, mult: choice.multiplier, stat: statValue, attack: attackValue, attackMult: attack ? choice.attackMultiplier : 0,
    }));
    // Криты этого броска: каждый меняет результат по очереди.
    const crits = [];
    for (const { rule, threshold } of rules) {
      const compared = rule.die === 'hit' ? distanceDie : die;
      if (compared == null || compared < threshold) continue;
      result = Math.floor(result * Number(rule.multiply ?? 1) + Number(rule.add ?? 0));
      crits.push(rule);
    }
    throws.push({ distanceDie, hitTotal, distance, die, isCrit: crits.length > 0, crits: crits.map((r) => r.name), critRules: crits, result });
  }
} catch (error) {
  console.error(error);
  ui.notifications.error(`Формула броска не сработала: ${error.message}`);
  return null;
}

// Лучший бросок: дальше дистанция, потом больше результат. Без преимущества — единственный.
const RANK = { miss: 0, near: 1, mid: 2 };
const best = throws.reduce((a, b) => ((RANK[b.distance] ?? 0) - (RANK[a.distance] ?? 0) || b.result - a.result) > 0 ? b : a);
const hit = !!attack && throws.some((t) => t.distance !== 'miss');
const anyCrit = throws.some((t) => t.isCrit);

// Заряд атаки: один, если попал хотя бы один бросок.
if (attack) {
  if (!hit) game.dogmaliter.actionLog.note(actor, `Атака (${attack.name.trim()}): промах — заряд не потрачен`);
  else await charges.spend(actor, 'attack', `атака: ${attack.name.trim()}${throwCount > 1 ? ' (с преимуществом)' : ''}`);
}
const chargesLeft = charges.get(actor, 'attack').value;
const chargeNote = !attack ? '' : !hit ? ' (промах — заряд не потрачен)' : !charges.inCombat(actor) ? ' (вне боя — заряд не тратится)' : '';

// Новые пороги крита (только у правил с порогом в атрибуте).
for (const rule of CRITS) {
  if (rule.enabled === false || rule.source === 'fixed' || !rule.attribute) continue;
  const mine = rules.find((r) => r.rule === rule);
  if (!mine) {
    // Чужой бросок: атака или любой возвращает порог.
    if (rule.resetOn === 'any' || (rule.resetOn === 'attack' && attack)) await actor.updateAttribute(rule.attribute, { value: Number(rule.resetTo) });
    continue;
  }
  if (throws.some((t) => t.critRules.includes(rule))) {
    await actor.updateAttribute(rule.attribute, { value: Number(rule.resetTo) });
    continue;
  }
  const step = Number(rule.step) || 0;
  const next = mine.threshold + step;
  if (step === 0 || (step < 0 && next < Number(rule.floor)) || (step > 0 && next > Number(rule.floor))) continue;
  await actor.updateAttribute(rule.attribute, { value: next - mine.bonus });
}


// ---------------- Сообщение в чат ----------------

// data-dl-line — метка строки: Панель мастера → Макросы → «Строки в чате»
// может скрыть её (отдельно для игроков и НПС). Без метки строка видна всегда.

const DISTANCE_TEXT = { miss: 'Не попал', near: 'Ближняя дистанция', mid: 'Средняя дистанция' };
const DISTANCE_COLOR = { miss: 'color: red;', near: 'color: darkblue;', mid: 'color: darkgreen;' };

const dieColor = (t) => (t.die >= formula.die || t.isCrit ? 'color: green;' : t.die <= 1 ? 'color: red;' : 'color: black;');

// Формула броска с его числами; кубик — цветом.
const formulaHtml = (t) => escape(formula.expression).replace(/@([a-zA-Z]+)/g, (match, key) => {
  const values = { die: t.die, mult: choice.multiplier, stat: statValue, attack: attackValue, attackMult: attack ? choice.attackMultiplier : 0 };
  if (key === 'die') return `<span style="${dieColor(t)}">${t.die}</span>`;
  return key in values ? String(values[key]) : '0';
});

// Разделитель между бросками (с преимуществом): линия, посередине — подпись или ромбик (стиль .dl-roll-sep в системе).
const separator = (label = '') => `<div class="dl-roll-sep">${label ? `<span>${label}</span>` : '<span class="dl-roll-sep-mark"></span>'}</div>`;

// Один бросок: дистанция, крит, формула и результат, кубик.
const throwHtml = (t, index) => `
  ${throwCount > 1 ? separator(`Бросок ${index + 1}${t === best ? ' (лучший)' : ''}`) : ''}
  ${attack ? `<p data-dl-line="statRoll.distance"><strong>Дистанция:</strong> <span style="${DISTANCE_COLOR[t.distance]}">${DISTANCE_TEXT[t.distance]}</span></p>` : ''}
  ${t.critRules.map((rule) => `<p data-dl-line="statRoll.crit"><strong>${escape(rule.name)}: </strong><strong style="color: green;">${escape(rule.label || 'КРИТ')}</strong></p>`).join('')}
  <div class="dice-result">
    <div class="dice-formula" data-dl-line="statRoll.formula">${formulaHtml(t)}</div>
    <h4 class="dice-total"><span style="${dieColor(t)}">${t.result}</span></h4>
  </div>
  <p data-dl-line="statRoll.die"><strong>Выпавший кубик характеристики:</strong> ${t.die}</p>`;

const attackLines = attack
  ? `
    <p data-dl-line="statRoll.attack"><strong>Атака:</strong> ${escape(attack.name)}</p>
    <p data-dl-line="statRoll.attackMult"><strong>Мультипликатор атаки:</strong> ${choice.attackMultiplier}</p>
    ${throwCount > 1 ? '<p data-dl-line="statRoll.advantage"><strong>Преимущество:</strong> два броска</p>' : ''}
    ${attackCharge.limited ? `<p data-dl-line="statRoll.attackCharges"><strong>Заряды атаки:</strong> ${chargesLeft} / ${attackCharge.max}${chargeNote}</p>` : ''}`
  : '';

await ChatMessage.create({
  speaker: ChatMessage.getSpeaker({ actor, token: token?.document }),
  content: `
    <div class="dice-roll">
      <h3>${escape(ability.name)} — ${escape(actor.name)}</h3>
      ${attackLines}
      ${throws.map(throwHtml).join('')}
      ${throwCount > 1 ? separator() : ''}
      <p data-dl-line="statRoll.stat"><strong>Характеристика:</strong> ${escape(ability.name)} (${statValue})</p>
      <p data-dl-line="statRoll.mult"><strong>Мультипликатор характеристики:</strong> ${choice.multiplier}</p>
      ${FORMULAS.length > 1 ? `<p data-dl-line="statRoll.formulaName"><strong>Формула:</strong> ${escape(formula.name)}</p>` : ''}
    </div>`,
});


// ---------------- Звуковые привязки ----------------

// С преимуществом: die / result / distance / isCrit — лучшего броска, все — в throws.
const summary = {
  abilityName: ability.name,
  statValue,
  multiplier: choice.multiplier,
  die: best.die,
  result: best.result,
  isAttack: !!attack,
  attackName: attack?.name ?? null,
  attackMultiplier: attack ? choice.attackMultiplier : null,
  distance: best.distance,
  isCrit: anyCrit,
  crits: [...new Set(throws.flatMap((t) => t.crits))],
  formula: formula.name,
  advantage: throwCount > 1,
  throws: throws.map(({ critRules, ...t }) => t),
};
const fire = (trigger, values) => game.dogmaliter.fireTrigger(trigger, { values, actor, token, data: summary });

if (attack) {
  await fire('attack', [attack.name]);
  await fire({ miss: 'attackMiss', near: 'attackNear', mid: 'attackMid' }[best.distance], [attack.name]);
  if (hit) await fire('attackHit', [attack.name]); // попала, любая дистанция
}
await fire('statRoll', [ability.name]);
if (throws.some((t) => t.die >= formula.die)) await fire('nat20', [ability.name]); // наибольшее на кубике
if (throws.some((t) => t.die <= 1)) await fire('nat1', [ability.name]);
if (anyCrit) await fire('crit', [attack?.name ?? ability.name, ...summary.crits]);

return summary;
