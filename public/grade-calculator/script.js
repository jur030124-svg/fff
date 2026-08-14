const els = {
  scaleToggle: document.getElementById('scaleToggle'),
  modeToggle: document.getElementById('modeToggle'),
  manualPanel: document.getElementById('manualPanel'),
  manualCategoryBlocks: document.getElementById('manualCategoryBlocks'),
  coursesPanel: document.getElementById('coursesPanel'),
  courseGroups: document.getElementById('courseGroups'),
  addCourseBtn: document.getElementById('addCourseBtn'),
  categorySummary: document.getElementById('categorySummary'),
  allowRetakeAPlus: document.getElementById('allowRetakeAPlus'),

  categoryChips: document.getElementById('categoryChips'),
  newCategoryInput: document.getElementById('newCategoryInput'),
  addCategoryBtn: document.getElementById('addCategoryBtn'),

  requiredFieldsContainer: document.getElementById('requiredFieldsContainer'),
  creditRemainingBody: document.getElementById('creditRemainingBody'),

  goalConfigs: document.getElementById('goalConfigs'),
  addGoalBtn: document.getElementById('addGoalBtn'),
  goalResults: document.getElementById('goalResults'),
};

let scaleMax = 4.5;
let mode = 'manual';
let allowRetakeAPlus = false;

const YEAR_OPTIONS = [1, 2, 3, 4];
const TERM_KEYS = ['spring', 'summer', 'fall', 'winter'];
const TERM_LABELS = { spring: '1학기', summer: '여름학기', fall: '2학기', winter: '겨울학기' };

let categorySeq = 1;
let categories = [
  { id: 'major', label: '전공' },
  { id: 'gyoyang', label: '교양' },
  { id: 'free', label: '일반선택' },
  { id: 'gyojik', label: '교직' },
];

let manualValues = {};
let requiredValues = {};

let goalSeq = 3;
let goals = [
  { id: 'goal1', selected: new Set(['major']), target: '' },
  { id: 'goal2', selected: new Set(['gyoyang', 'free', 'gyojik']), target: '' },
];

const GRADE_TABLES = {
  4.5: [['A+', 4.5], ['A0', 4.0], ['B+', 3.5], ['B0', 3.0], ['C+', 2.5], ['C0', 2.0], ['D+', 1.5], ['D0', 1.0], ['F', 0]],
  4.3: [['A+', 4.3], ['A0', 4.0], ['A-', 3.7], ['B+', 3.3], ['B0', 3.0], ['B-', 2.7], ['C+', 2.3], ['C0', 2.0], ['C-', 1.7], ['D+', 1.3], ['D0', 1.0], ['D-', 0.7], ['F', 0]],
};

function currentGradeTable() { return GRADE_TABLES[scaleMax] || GRADE_TABLES[4.5]; }
function gradeKeys() { return currentGradeTable().map(([k]) => k); }
function gradePoint(grade) {
  const entry = currentGradeTable().find(([k]) => k === grade);
  return entry ? entry[1] : 0;
}

function termOrder(year, termKey) { return year * 4 + TERM_KEYS.indexOf(termKey); }

function categoryLabel(id) {
  const c = categories.find(x => x.id === id);
  return c ? c.label : id;
}

let courseIdSeq = 1;
let courses = [];

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function num(el) {
  const v = parseFloat(el.value);
  return Number.isFinite(v) ? v : null;
}

function numFromString(s) {
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : null;
}

function fmt(n, digits = 2) {
  return n.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

function classify(needed) {
  if (needed === null) return 'neutral';
  if (needed <= 0) return 'good';
  if (needed > scaleMax) return 'danger';
  if (needed > scaleMax - 0.2) return 'caution';
  return 'good';
}

function setFigure(el, needed, cls) {
  el.classList.remove('good', 'caution', 'danger', 'neutral');
  el.classList.add(cls);
}

/* ---------- Category management ---------- */

function addCategory(name) {
  const trimmed = (name || '').trim();
  if (!trimmed) return null;
  const existing = categories.find(c => c.label.toLowerCase() === trimmed.toLowerCase());
  if (existing) return existing.id;
  const id = 'custom_' + (categorySeq++);
  categories.push({ id, label: trimmed });
  return id;
}

function removeCategory(id) {
  if (categories.length <= 1) return;
  categories = categories.filter(c => c.id !== id);
  const fallback = categories[0].id;
  courses.forEach(c => { if (c.category === id) c.category = fallback; });
  goals.forEach(g => g.selected.delete(id));
  delete manualValues[id];
  delete requiredValues[id];
  refreshCategoryDependentUI();
}

function renderCategoryManager() {
  els.categoryChips.innerHTML = categories.map(c => `
    <span class="category-manage-chip">
      ${escapeAttr(c.label)}
      ${categories.length > 1 ? `<button type="button" class="category-remove" data-id="${c.id}" aria-label="${escapeAttr(c.label)} 구분 삭제">×</button>` : ''}
    </span>
  `).join('');
}

els.addCategoryBtn.addEventListener('click', () => {
  const id = addCategory(els.newCategoryInput.value);
  if (id) {
    els.newCategoryInput.value = '';
    refreshCategoryDependentUI();
  }
});

els.newCategoryInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    els.addCategoryBtn.click();
  }
});

els.categoryChips.addEventListener('click', (e) => {
  const btn = e.target.closest('.category-remove');
  if (!btn) return;
  removeCategory(btn.dataset.id);
});

/* ---------- Manual per-category inputs ---------- */

function renderManualPanel() {
  els.manualCategoryBlocks.innerHTML = categories.map(c => {
    const v = manualValues[c.id] || {};
    return `<div class="category-block">
      <p class="subfield-heading">${escapeAttr(c.label)}</p>
      <div class="field-grid">
        <div class="field">
          <label>${escapeAttr(c.label)} 이수학점</label>
          <div class="input-row">
            <input type="number" class="manual-credits" data-cat="${c.id}" value="${v.credits ?? ''}" inputmode="decimal" placeholder="예: 12" min="0" step="0.5" />
            <span class="unit">학점</span>
          </div>
        </div>
        <div class="field">
          <label>${escapeAttr(c.label)} 평점평균</label>
          <div class="input-row">
            <input type="number" class="manual-gpa" data-cat="${c.id}" value="${v.gpa ?? ''}" inputmode="decimal" placeholder="예: 3.8" min="0" max="${scaleMax}" step="0.01" />
            <span class="unit">/ ${fmt(scaleMax, 1)}</span>
          </div>
        </div>
      </div>
    </div>`;
  }).join('');
}

els.manualCategoryBlocks.addEventListener('input', (e) => {
  const catId = e.target.dataset.cat;
  if (!catId) return;
  if (!manualValues[catId]) manualValues[catId] = {};
  if (e.target.classList.contains('manual-credits')) manualValues[catId].credits = e.target.value;
  if (e.target.classList.contains('manual-gpa')) {
    clampToScale(e.target);
    manualValues[catId].gpa = e.target.value;
  }
  render();
});

/* ---------- Required credit inputs ---------- */

function renderRequiredFields() {
  els.requiredFieldsContainer.innerHTML = categories.map(c => `
    <div class="field">
      <label>${escapeAttr(c.label)}</label>
      <div class="input-row">
        <input type="number" class="required-credit" data-cat="${c.id}" value="${requiredValues[c.id] ?? ''}" inputmode="decimal" placeholder="예: 30" min="0" step="0.5" />
        <span class="unit">학점</span>
      </div>
    </div>
  `).join('');
}

els.requiredFieldsContainer.addEventListener('input', (e) => {
  const catId = e.target.dataset.cat;
  if (!catId) return;
  requiredValues[catId] = e.target.value;
  render();
});

/* ---------- Course model ---------- */

function addCourse() {
  courses.push({ id: courseIdSeq++, year: 1, termKey: 'spring', category: categories[0].id, name: '', credit: 3, grade: 'A0', isRetake: false, counted: true, addingCategory: false });
  recomputeAndRenderCourses();
}

function removeCourse(id) {
  courses = courses.filter(c => c.id !== id);
  recomputeAndRenderCourses();
}

function recomputeCourses() {
  const validGrades = new Set(gradeKeys());
  courses.forEach(c => {
    if (!validGrades.has(c.grade)) c.grade = 'A0';
    c.isRetake = false;
    c.counted = true;
  });
  const groups = new Map();
  courses.forEach(c => {
    const key = c.name.trim();
    if (!key) return;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  });
  groups.forEach(group => {
    if (group.length < 2) return;
    group.sort((a, b) => termOrder(a.year, a.termKey) - termOrder(b.year, b.termKey));
    group.forEach((c, idx) => {
      c.isRetake = idx > 0;
      c.counted = idx === group.length - 1;
      if (c.isRetake && !allowRetakeAPlus && c.grade === 'A+') c.grade = 'A0';
    });
  });
}

function categoryTotals(cat) {
  let credits = 0, points = 0;
  courses.forEach(c => {
    if (!c.counted || c.category !== cat || !c.name.trim()) return;
    const credit = parseFloat(c.credit);
    if (!Number.isFinite(credit) || credit <= 0) return;
    credits += credit;
    points += credit * gradePoint(c.grade);
  });
  return { credits, gpa: credits > 0 ? points / credits : null };
}

function termRawSummary(list) {
  let credits = 0, points = 0;
  list.forEach(c => {
    if (!c.name.trim()) return;
    const credit = parseFloat(c.credit);
    if (!Number.isFinite(credit) || credit <= 0) return;
    credits += credit;
    points += credit * gradePoint(c.grade);
  });
  return { credits, gpa: credits > 0 ? points / credits : 0 };
}

function groupCoursesByTerm() {
  const map = new Map();
  courses.forEach(c => {
    const key = `${c.year}-${c.termKey}`;
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(c);
  });
  return [...map.entries()].sort((a, b) => {
    const [ay, at] = a[0].split('-');
    const [by, bt] = b[0].split('-');
    return termOrder(Number(ay), at) - termOrder(Number(by), bt);
  });
}

function courseRowHtml(c) {
  const yearOptionsHtml = YEAR_OPTIONS.map(y =>
    `<option value="${y}" ${y === c.year ? 'selected' : ''}>${y}</option>`
  ).join('');
  const termOptionsHtml = TERM_KEYS.map(k =>
    `<option value="${k}" ${k === c.termKey ? 'selected' : ''}>${TERM_LABELS[k]}</option>`
  ).join('');
  const gradeOptionsHtml = gradeKeys()
    .filter(g => !(c.isRetake && !allowRetakeAPlus && g === 'A+'))
    .map(g => `<option value="${g}" ${g === c.grade ? 'selected' : ''}>${g}</option>`)
    .join('');
  let badge;
  if (c.isRetake && c.counted) badge = '<span class="badge retake">재수강 반영</span>';
  else if (c.isRetake && !c.counted) badge = '<span class="badge excluded">이전 수강 · 제외</span>';
  else badge = '<span style="color:var(--muted-2)">—</span>';

  let categoryFieldHtml;
  if (c.addingCategory) {
    categoryFieldHtml = `<input type="text" class="course-category-new" data-id="${c.id}" placeholder="새 구분 이름" />`;
  } else {
    const categoryOptionsHtml = categories.map(cat =>
      `<option value="${cat.id}" ${cat.id === c.category ? 'selected' : ''}>${escapeAttr(cat.label)}</option>`
    ).join('') + `<option value="__new__">+ 새 구분 추가</option>`;
    categoryFieldHtml = `<select class="course-category" data-id="${c.id}">${categoryOptionsHtml}</select>`;
  }

  return `<div class="course-row${!c.counted ? ' excluded' : ''}" data-id="${c.id}">
    <div class="course-field course-field-year">
      <label>학년</label>
      <select class="course-year" data-id="${c.id}">${yearOptionsHtml}</select>
    </div>
    <div class="course-field course-field-term">
      <label>학기</label>
      <select class="course-term" data-id="${c.id}">${termOptionsHtml}</select>
    </div>
    <div class="course-field course-field-category">
      <label>구분</label>
      ${categoryFieldHtml}
    </div>
    <div class="course-field course-field-name">
      <label>과목명</label>
      <input type="text" class="course-name" data-id="${c.id}" value="${escapeAttr(c.name)}" placeholder="예: 미시경제학" />
    </div>
    <div class="course-field course-field-credit">
      <label>학점</label>
      <input type="number" class="course-credit" data-id="${c.id}" value="${c.credit}" min="0" step="0.5" />
    </div>
    <div class="course-field course-field-grade">
      <label>성적</label>
      <select class="course-grade" data-id="${c.id}">${gradeOptionsHtml}</select>
    </div>
    <div class="course-field course-field-status">
      <label>상태</label>
      ${badge}
    </div>
    <button type="button" class="row-del" data-id="${c.id}" aria-label="과목 삭제">×</button>
  </div>`;
}

function renderCourseTable() {
  const groups = groupCoursesByTerm();
  if (groups.length === 0) {
    els.courseGroups.innerHTML = '<p class="empty-note">아직 추가된 과목이 없습니다. "+ 과목 추가" 버튼으로 시작하세요.</p>';
    return;
  }
  els.courseGroups.innerHTML = groups.map(([key, list]) => {
    const [year, termKey] = key.split('-');
    const label = `${year}학년 ${TERM_LABELS[termKey]}`;
    const summary = termRawSummary(list);
    const statsText = summary.credits > 0
      ? `이수학점 ${fmt(summary.credits, 1)} · 평점평균 ${fmt(summary.gpa)}`
      : '입력된 과목 없음';
    const rowsHtml = list.map(courseRowHtml).join('');
    return `<div class="term-group">
      <div class="term-group-header">
        <span class="term-group-title">${label}</span>
        <span class="term-group-stats">${statsText}</span>
      </div>
      <div class="term-group-body">
        <div class="course-rows">${rowsHtml}</div>
      </div>
    </div>`;
  }).join('');

  const pendingInput = els.courseGroups.querySelector('.course-category-new');
  if (pendingInput) pendingInput.focus();
}

function updateCategorySummary() {
  els.categorySummary.innerHTML = categories.map(c => {
    const t = categoryTotals(c.id);
    return `<span>${escapeAttr(c.label)} <b>${fmt(t.credits, 1)}학점${t.gpa !== null ? ' · ' + fmt(t.gpa) : ''}</b></span>`;
  }).join('');
}

function recomputeAndRenderCourses() {
  recomputeCourses();
  renderCourseTable();
  updateCategorySummary();
  render();
}

function refreshCategoryDependentUI() {
  renderCategoryManager();
  renderManualPanel();
  renderRequiredFields();
  renderGoalConfigs();
  recomputeAndRenderCourses();
}

els.addCourseBtn.addEventListener('click', () => addCourse());

els.allowRetakeAPlus.addEventListener('change', () => {
  allowRetakeAPlus = els.allowRetakeAPlus.checked;
  recomputeAndRenderCourses();
});

els.courseGroups.addEventListener('input', (e) => {
  const id = Number(e.target.dataset.id);
  const c = courses.find(x => x.id === id);
  if (!c) return;
  if (e.target.classList.contains('course-name')) c.name = e.target.value;
  if (e.target.classList.contains('course-credit')) c.credit = e.target.value;
});

els.courseGroups.addEventListener('change', (e) => {
  const id = Number(e.target.dataset.id);
  const c = courses.find(x => x.id === id);
  if (!c) return;

  if (e.target.classList.contains('course-category')) {
    if (e.target.value === '__new__') {
      c.addingCategory = true;
      renderCourseTable();
      return;
    }
    c.category = e.target.value;
  }
  if (e.target.classList.contains('course-year')) c.year = Number(e.target.value);
  if (e.target.classList.contains('course-term')) c.termKey = e.target.value;
  if (e.target.classList.contains('course-grade')) c.grade = e.target.value;
  if (e.target.classList.contains('course-name')) c.name = e.target.value;
  if (e.target.classList.contains('course-credit')) c.credit = e.target.value;
  recomputeAndRenderCourses();
});

function finalizeNewCategoryInput(inputEl) {
  const id = Number(inputEl.dataset.id);
  const c = courses.find(x => x.id === id);
  if (!c) return;
  const newId = addCategory(inputEl.value);
  c.category = newId || categories[0].id;
  c.addingCategory = false;
  if (newId) refreshCategoryDependentUI();
  else recomputeAndRenderCourses();
}

els.courseGroups.addEventListener('focusout', (e) => {
  if (!e.target.classList.contains('course-category-new')) return;
  finalizeNewCategoryInput(e.target);
});

els.courseGroups.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.classList.contains('course-category-new')) {
    e.preventDefault();
    e.target.blur();
  }
});

els.courseGroups.addEventListener('click', (e) => {
  const btn = e.target.closest('.row-del');
  if (!btn) return;
  removeCourse(Number(btn.dataset.id));
});

els.modeToggle.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-mode]');
  if (!btn) return;
  mode = btn.dataset.mode;
  [...els.modeToggle.children].forEach(b => b.classList.toggle('active', b === btn));
  els.manualPanel.hidden = mode !== 'manual';
  els.coursesPanel.hidden = mode !== 'courses';
  if (mode === 'courses' && courses.length === 0) addCourse();
  else render();
});

/* ---------- Scale + target clamping ---------- */

function clampToScale(el) {
  const v = parseFloat(el.value);
  if (Number.isFinite(v) && v > scaleMax) {
    el.value = scaleMax;
  }
}

els.scaleToggle.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-scale]');
  if (!btn) return;
  scaleMax = parseFloat(btn.dataset.scale);
  [...els.scaleToggle.children].forEach(b => b.classList.toggle('active', b === btn));
  goals.forEach(g => {
    const v = parseFloat(g.target);
    if (Number.isFinite(v) && v > scaleMax) g.target = String(scaleMax);
  });
  Object.keys(manualValues).forEach(catId => {
    const v = manualValues[catId];
    const g = parseFloat(v.gpa);
    if (Number.isFinite(g) && g > scaleMax) v.gpa = String(scaleMax);
  });
  renderManualPanel();
  renderGoalConfigs();
  recomputeAndRenderCourses();
});

/* ---------- Goal configuration (add/remove goals, category picker per goal) ---------- */

function goalSelectedIds(goal) {
  return categories.map(c => c.id).filter(id => goal.selected.has(id));
}

function goalLabel(goal) {
  const sel = goalSelectedIds(goal);
  return sel.length ? sel.map(categoryLabel).join('·') : '선택한 구분 없음';
}

function goalConfigHtml(goal) {
  const checkboxesHtml = categories.map(c => `
    <label class="category-chip">
      <input type="checkbox" class="goal-category" data-goal-id="${goal.id}" value="${c.id}" ${goal.selected.has(c.id) ? 'checked' : ''} />
      ${escapeAttr(c.label)}
    </label>
  `).join('');
  return `<div class="goal-config" data-goal-id="${goal.id}">
    <div class="goal-config-header">
      <span class="goal-config-title" id="goalTitle_${goal.id}">${escapeAttr(goalLabel(goal))}</span>
      ${goals.length > 1 ? `<button type="button" class="goal-remove" data-goal-id="${goal.id}" aria-label="목표 삭제">×</button>` : ''}
    </div>
    <div class="category-picker">${checkboxesHtml}</div>
    <div class="field" style="margin-top:14px;">
      <label>목표 평점</label>
      <div class="input-row">
        <input type="number" class="goal-target" data-goal-id="${goal.id}" value="${goal.target ?? ''}" inputmode="decimal" placeholder="예: 3.7" min="0" max="${scaleMax}" step="0.01" />
        <span class="unit">/ ${fmt(scaleMax, 1)}</span>
      </div>
    </div>
  </div>`;
}

function renderGoalConfigs() {
  els.goalConfigs.innerHTML = goals.map(goalConfigHtml).join('');
}

els.goalConfigs.addEventListener('change', (e) => {
  if (!e.target.classList.contains('goal-category')) return;
  const goal = goals.find(g => g.id === e.target.dataset.goalId);
  if (!goal) return;
  if (e.target.checked) goal.selected.add(e.target.value);
  else goal.selected.delete(e.target.value);
  const titleEl = document.getElementById('goalTitle_' + goal.id);
  if (titleEl) titleEl.textContent = goalLabel(goal);
  render();
});

els.goalConfigs.addEventListener('input', (e) => {
  if (!e.target.classList.contains('goal-target')) return;
  const goal = goals.find(g => g.id === e.target.dataset.goalId);
  if (!goal) return;
  clampToScale(e.target);
  goal.target = e.target.value;
  render();
});

els.goalConfigs.addEventListener('click', (e) => {
  const btn = e.target.closest('.goal-remove');
  if (!btn) return;
  removeGoal(btn.dataset.goalId);
});

function addGoal() {
  const id = 'goal' + (goalSeq++);
  goals.push({ id, selected: new Set(), target: '' });
  renderGoalConfigs();
  renderGoalResultsScaffold();
  render();
}

function removeGoal(id) {
  if (goals.length <= 1) return;
  goals = goals.filter(g => g.id !== id);
  renderGoalConfigs();
  renderGoalResultsScaffold();
  render();
}

els.addGoalBtn.addEventListener('click', addGoal);

function resultCardHtml(goal, index) {
  const num = String(index + 4).padStart(2, '0');
  return `<section class="card result-card" data-goal-id="${goal.id}">
    <div class="result-inner">
      <div class="stamp-row">
        <p class="card-label" style="margin:0;"><span class="num">${num}</span> <span id="goalResultTitle_${goal.id}">${escapeAttr(goalLabel(goal))}</span> · 필요한 평균 평점</p>
        <span class="stamp neutral" id="${goal.id}Stamp">입력 대기</span>
      </div>
      <div class="headline-figure">
        <span class="figure neutral" id="${goal.id}NeededFigure">—</span>
        <span class="figure-label" id="${goal.id}NeededOutOf">/ 4.5</span>
      </div>
      <p class="result-message" id="${goal.id}ResultMessage">선택한 구분의 정보를 입력하면 필요한 평균을 계산합니다.</p>
    </div>
    <div class="divider"></div>
    <div class="result-inner table-wrap">
      <table class="sens-table">
        <thead>
          <tr>
            <th>다른 목표라면?</th>
            <th>필요 평균</th>
            <th>가능 여부</th>
          </tr>
        </thead>
        <tbody id="${goal.id}SensBody"></tbody>
      </table>
    </div>
  </section>`;
}

function renderGoalResultsScaffold() {
  els.goalResults.innerHTML = goals.map(resultCardHtml).join('');
}

/* ---------- Aggregation across modes ---------- */

function computeAllCategoryTotals() {
  const result = {};
  if (mode === 'manual') {
    categories.forEach(c => {
      const v = manualValues[c.id] || {};
      result[c.id] = { credits: numFromString(v.credits), gpa: numFromString(v.gpa) };
    });
  } else {
    categories.forEach(c => { result[c.id] = categoryTotals(c.id); });
  }
  return result;
}

function combineCategories(totals, selected) {
  if (selected.length === 0) return { credits: null, gpa: null };
  const noneEntered = selected.every(cat => !totals[cat] || totals[cat].credits === null);
  if (noneEntered) return { credits: null, gpa: null };
  let credits = 0, points = 0;
  selected.forEach(cat => {
    const t = totals[cat] || { credits: null, gpa: null };
    const c = t.credits ?? 0;
    const g = t.gpa ?? 0;
    credits += c;
    points += c * g;
  });
  return { credits, gpa: credits > 0 ? points / credits : null };
}

function combineRequired(selected) {
  if (selected.length === 0) return null;
  let sum = 0;
  for (const cat of selected) {
    const v = numFromString(requiredValues[cat]);
    if (v === null) return null;
    sum += v;
  }
  return sum;
}

/* ---------- Credit remaining table ---------- */

function renderCreditRemaining(totals) {
  els.creditRemainingBody.innerHTML = categories.map(c => {
    const req = numFromString(requiredValues[c.id]);
    const have = totals[c.id].credits;
    const remaining = (req !== null && have !== null) ? req - have : null;
    let remainingText;
    let style = '';
    if (remaining === null) {
      remainingText = '—';
    } else if (remaining < 0) {
      remainingText = `${fmt(Math.abs(remaining), 1)}학점 초과 이수`;
      style = 'style="color:var(--good);font-weight:700;"';
    } else {
      remainingText = fmt(remaining, 1);
    }
    return `<tr>
      <td class="target">${escapeAttr(c.label)}</td>
      <td class="needed">${req === null ? '—' : fmt(req, 1)}</td>
      <td class="needed">${have === null ? '—' : fmt(have, 1)}</td>
      <td class="needed" ${style}>${remainingText}</td>
    </tr>`;
  }).join('');
}

/* ---------- Goal blocks ---------- */

function renderSensitivityInto(sensBodyEl, c1, g1, c2, totalCredits) {
  const candidates = [scaleMax, 4.0, 3.5, 3.0, 2.5, 2.0].filter(t => t <= scaleMax + 0.001);
  const seen = new Set();
  const rows = candidates.filter(t => {
    const key = t.toFixed(2);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  sensBodyEl.innerHTML = rows.map(t => {
    const needed = (t * totalCredits - g1 * c1) / c2;
    const cls = classify(needed);
    const label = { good: '가능', caution: '도전적', danger: '불가능' }[cls] || '—';
    const color = `var(--${cls === 'good' ? 'good' : cls === 'caution' ? 'caution' : 'danger'})`;
    return `<tr>
      <td class="target">${fmt(t, 1)}</td>
      <td class="needed">${needed <= 0 ? '—' : fmt(needed)}</td>
      <td><span class="dot" style="background:${color}"></span>${label}</td>
    </tr>`;
  }).join('');
}

function renderGoalBlock(prefix, label, c1, g1, totalRequired, target) {
  const stampEl = document.getElementById(prefix + 'Stamp');
  const figureEl = document.getElementById(prefix + 'NeededFigure');
  const outOfEl = document.getElementById(prefix + 'NeededOutOf');
  const msgEl = document.getElementById(prefix + 'ResultMessage');
  const sensBodyEl = document.getElementById(prefix + 'SensBody');

  outOfEl.textContent = '/ ' + fmt(scaleMax, 1);

  const c1Ready = c1 !== null;
  const g1Ready = c1 === 0 || g1 !== null;
  const ready = c1Ready && g1Ready && totalRequired !== null && target !== null;

  if (!ready) {
    figureEl.textContent = '—';
    setFigure(figureEl, null, 'neutral');
    stampEl.textContent = '입력 대기';
    stampEl.className = 'stamp neutral';
    msgEl.textContent = `${label} 정보를 모두 입력하면 필요한 평균을 계산합니다.`;
    sensBodyEl.innerHTML = '';
    return;
  }

  const c2 = totalRequired - c1;

  if (c2 <= 0) {
    figureEl.textContent = '—';
    setFigure(figureEl, null, 'neutral');
    stampEl.textContent = c2 < 0 ? '입력 오류' : '남은 학점 없음';
    stampEl.className = 'stamp neutral';
    msgEl.textContent = c2 < 0
      ? `${label} 필요 총학점이 지금까지 이수학점보다 작을 수 없습니다.`
      : `${label} 남은 학점이 없어 더 이상 평균을 바꿀 수 없습니다.`;
    sensBodyEl.innerHTML = '';
    return;
  }

  const totalCredits = c1 + c2;
  const g1Effective = g1 ?? 0;
  const needed = (target * totalCredits - g1Effective * c1) / c2;
  const cls = classify(needed);

  figureEl.textContent = fmt(Math.max(needed, 0));
  setFigure(figureEl, needed, cls);

  if (needed <= 0) {
    stampEl.textContent = '이미 달성';
    stampEl.className = 'stamp good';
    msgEl.innerHTML = `${label} 현재 평점(<b>${fmt(g1Effective)}</b>)만으로 이미 목표 <b>${fmt(target)}</b>를 넘습니다. 남은 <b>${fmt(c2, 0)}학점</b>은 F만 피하면 됩니다.`;
  } else if (needed > scaleMax) {
    const over = needed - scaleMax;
    stampEl.textContent = '달성 불가';
    stampEl.className = 'stamp danger';
    msgEl.innerHTML = `${label}은 ${fmt(scaleMax, 1)} 만점 기준으로 남은 학점을 만점 받아도 부족합니다. 필요 평균이 만점보다 <b>${fmt(over)}점</b> 높습니다.`;
  } else if (needed > scaleMax - 0.2) {
    stampEl.textContent = '매우 도전적';
    stampEl.className = 'stamp caution';
    msgEl.innerHTML = `${label} 남은 <b>${fmt(c2, 0)}학점</b>을 평균 <b>${fmt(needed)}</b> 이상 받아야 목표 <b>${fmt(target)}</b>를 넘깁니다.`;
  } else {
    stampEl.textContent = '달성 가능';
    stampEl.className = 'stamp good';
    msgEl.innerHTML = `${label} 남은 <b>${fmt(c2, 0)}학점</b>을 평균 <b>${fmt(needed)}</b> 이상 받으면 목표 <b>${fmt(target)}</b>를 넘길 수 있습니다.`;
  }

  renderSensitivityInto(sensBodyEl, c1, g1Effective, c2, totalCredits);
}

function render() {
  const totals = computeAllCategoryTotals();

  renderCreditRemaining(totals);

  goals.forEach(goal => {
    const selected = goalSelectedIds(goal);
    const soFar = combineCategories(totals, selected);
    const required = combineRequired(selected);
    const target = numFromString(goal.target);
    const label = goalLabel(goal);
    const titleEl = document.getElementById('goalTitle_' + goal.id);
    if (titleEl) titleEl.textContent = label;
    const resultTitleEl = document.getElementById('goalResultTitle_' + goal.id);
    if (resultTitleEl) resultTitleEl.textContent = label;
    renderGoalBlock(goal.id, label, soFar.credits, soFar.gpa, required, target);
  });
}

renderCategoryManager();
renderManualPanel();
renderRequiredFields();
renderGoalConfigs();
renderGoalResultsScaffold();
updateCategorySummary();
render();
