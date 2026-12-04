import {dateKey, parseDate, shiftDate} from './workout-state.js';

const API_URL = 'https://script.google.com/macros/s/AKfycbzSdpqyiye1J69SupLr3uNe4OUv9CyDpaHzht3Qw2Gyf9a258zobes-K5wXG9bHwQCJ/exec';
const APP_VERSION = '0.3.8';

const DEFAULT_TEMPLATE_ID = 'andrew-ankle-rehab';
const DAILY_SESSIONS = [
  {templateId: DEFAULT_TEMPLATE_ID, number: 1, title: 'Session 1', workout: 'Andrew Ankle Rehab', items: 7},
  {templateId: DEFAULT_TEMPLATE_ID, number: 2, title: 'Session 2', workout: 'Andrew Ankle Rehab', items: 7},
  {templateId: 'andrew-teeth-morning', number: 1, title: 'Morning teeth brushing', workout: '2 minutes · Morning', items: 1},
  {templateId: 'andrew-teeth-evening', number: 1, title: 'Evening teeth brushing', workout: '2 minutes · Before bed', items: 1}
];
const LIFT_SESSIONS = [8, 7, 10].map((items, index) => ({
  templateId: `winter-soccer-lift-day-${index + 1}`,
  number: 1,
  title: `Winter Soccer Lift · Day ${index + 1}`,
  workout: 'Strength training',
  items
}));

function isLiftProfile() {
  return user === 'steve' || user === 'jason';
}

const LIFT_DAY_DEFAULTS = {2: LIFT_SESSIONS[0], 4: LIFT_SESSIONS[1], 6: LIFT_SESSIONS[2]};

function liftOverrideKey(date) {
  return `myfitnesspal:lift-override:${user}:${date}`;
}

const liftOverrides = new Map();

function liftOverride(date) {
  if (liftOverrides.has(date)) return liftOverrides.get(date);
  try {
    return localStorage.getItem(liftOverrideKey(date));
  } catch {
    return null;
  }
}

function sessionsForDate(date) {
  if (isLiftProfile()) {
    const weekday = parseDate(date)?.getDay();
    const override = liftOverride(date);
    const scheduled = LIFT_SESSIONS.find(slot => slot.templateId === override) || LIFT_DAY_DEFAULTS[weekday];
    const data = date === selectedDate ? dashboardData : savedDashboards[date]?.data;
    const existing = new Set(data?.sessions?.map(session => session.template_id));
    return LIFT_SESSIONS.filter(slot => slot === scheduled || existing.has(slot.templateId));
  }
  return userData?.user_id === 'USR-0001' || user === 'andrew.hunter' ? DAILY_SESSIONS : DAILY_SESSIONS.slice(0, 2);
}

const params = new URLSearchParams(location.search);
const user = (params.get('user') || '').trim().toLowerCase();
const $ = id => document.getElementById(id);
$('appVersion').textContent = `v${APP_VERSION}`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

let userData;
let dashboardData;
let selectedDate;
let selectedSessionNumber;
let selectedSession;
let openingSession = false;
let historyRequest;
let metricsVersion = 0;

const DASHBOARD_CACHE_KEY = `myfitnesspal:dashboard:v1:${user}`;
const CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
let savedDashboards = {};
let savedHistory;
let dashboardIsSaved = false;
const dashboardRequests = new Map();
const dashboardRevisions = new Map();
try {
  const saved = JSON.parse(localStorage.getItem(DASHBOARD_CACHE_KEY) || '{}');
  if (saved && saved.schema === 1 && saved.user === user) {
    for (const [date, entry] of Object.entries(saved.dates || {})) {
      if (parseDate(date) && Number.isFinite(entry?.savedAt) &&
          Date.now() - entry.savedAt < CACHE_MAX_AGE_MS && entry.data?.user?.user_id &&
          Array.isArray(entry.data.sessions) && entry.data.sessions.every(session =>
            session && typeof session.session_id === 'string' && Array.isArray(session.items))) {
        savedDashboards[date] = entry;
      }
    }
    if (Array.isArray(saved.history?.sessions)) savedHistory = saved.history;
  }
} catch { /* A missing or unavailable cache falls back to live loading. */ }

function persistDashboardCache() {
  const dates = Object.fromEntries(Object.entries(savedDashboards)
    .sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, 7));
  savedDashboards = dates;
  try { localStorage.setItem(DASHBOARD_CACHE_KEY,
    JSON.stringify({schema: 1, user, dates, history: savedHistory})); } catch {}
}

function saveDashboard(date, data) {
  // Older backends may omit user from dashboard responses.
  if (!data.user && userData) data = {...data, user: userData};
  savedDashboards[date] = {savedAt: Date.now(), data};
  persistDashboardCache();
}

function rememberSession(session) {
  if (!session?.session_id || !Array.isArray(session.items)) return;
  const date = String(session.session_date || selectedDate).slice(0, 10);
  dashboardRevisions.set(date, (dashboardRevisions.get(date) || 0) + 1);
  const data = date === selectedDate ? dashboardData : savedDashboards[date]?.data;
  if (data) {
    const index = data.sessions.findIndex(item => item.session_id === session.session_id);
    if (index < 0) data.sessions.push(session); else data.sessions[index] = session;
    saveDashboard(date, data);
  }
  if (savedHistory) {
    const index = savedHistory.sessions.findIndex(item => item.session_id === session.session_id);
    const summary = {...session, items: session.items.map(item => ({
      session_item_id: item.session_item_id, completed: item.completed
    }))};
    if (index < 0) savedHistory.sessions.push(summary); else savedHistory.sessions[index] = summary;
    persistDashboardCache();
  }
}

function renderTodayMetrics(data) {
  const sessions = data?.sessions || [];
  const complete = sessions.filter(sessionDone).length;
  const total = sessions.reduce((sum, session) => sum + (session.items?.length || 0), 0);
  const checked = sessions.reduce((sum, session) => sum + countCompleted(session), 0);
  const today = dateKey();
  const options = sessionsForDate(today);
  const target = isLiftProfile() ? Math.max(sessions.length, Number(options.length > 0)) : options.length;
  const itemTarget = isLiftProfile() ? total : options.reduce((sum, slot) => sum + slot.items, 0);
  $('todaySessions').textContent = `${complete} / ${target}`;
  $('todayExercises').textContent = isLiftProfile() && !total && target ? '—' : `${checked} / ${Math.max(total, itemTarget)}`;
  if (savedHistory) {
    const dates = Array.from({length: 7}, (_, i) => shiftDate(today, -i));
    const planned = dates.reduce((sum, date) => {
      const count = sessionsForDate(date).length;
      return sum + (isLiftProfile() ? Number(count > 0) : count);
    }, 0);
    const count = savedHistory.sessions.filter(session => dates.includes(String(session.session_date).slice(0, 10)) && sessionDone(session)).length;
    $('weekSessions').textContent = `${count} / ${Math.max(planned, count)}`;
  }
}

function updateDashboardNotice(text) {
  $('dashboardNotice').textContent = text;
}

function formatDate(date, options) {
  return parseDate(date).toLocaleDateString(undefined, options);
}

const CALL_LOG_KEY = `myfitnesspal:api-log:${user || 'anonymous'}`;
const MAX_CALL_LOGS = 200;
let callLogs = [];
try {
  const saved = JSON.parse(sessionStorage.getItem(CALL_LOG_KEY) || '[]');
  if (Array.isArray(saved)) callLogs = saved.slice(-MAX_CALL_LOGS);
} catch { /* Logging also works when browser storage is unavailable. */ }
let callSequence = 0;

function renderCallLogs() {
  if (!$('callLogRows')) return;
  $('callLogRows').innerHTML = callLogs.slice().reverse().map(entry => {
    const start = new Date(entry.startedAt).toLocaleTimeString();
    const duration = entry.durationMs === undefined ? '…' : `${(entry.durationMs / 1000).toFixed(2)} s`;
    return `<tr><td>${esc(start)}</td><td>${esc(entry.action)}</td><td>${esc(duration)}</td><td>${esc(entry.outcome)}</td></tr>`;
  }).join('');
}

function saveCallLogs() {
  try { sessionStorage.setItem(CALL_LOG_KEY, JSON.stringify(callLogs)); } catch {}
  renderCallLogs();
}

// Inspect or download timings from the browser console; no workout payloads are logged.
window.myFitnessPalLog = {
  entries: () => callLogs.map(entry => ({...entry})),
  table: () => console.table(callLogs),
  clear: () => { callLogs = []; saveCallLogs(); },
  download: () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(callLogs, null, 2)], {type: 'application/json'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'myfitnesspal-call-log.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
};

$('downloadCallLog').addEventListener('click', () => window.myFitnessPalLog.download());
$('clearCallLog').addEventListener('click', () => window.myFitnessPalLog.clear());
renderCallLogs();

async function apiRequest(action, method, url, options) {
  const started = performance.now();
  const entry = {
    id: `${Date.now()}-${++callSequence}`,
    action, method, version: APP_VERSION, startedAt: new Date().toISOString(), outcome: 'pending'
  };
  callLogs.push(entry);
  callLogs = callLogs.slice(-MAX_CALL_LOGS);
  saveCallLogs();
  console.debug('[myFitnessPal API] start', {...entry});
  try {
    const response = await fetch(url, options);
    entry.responseReceivedMs = Math.round(performance.now() - started);
    entry.status = response.status;
    if (!response.ok) throw new Error(`Backend request failed (${response.status}).`);
    const payload = await response.json();
    entry.backendVersion = payload.backend_version || 'legacy';
    $('backendVersion').textContent = `Backend: ${entry.backendVersion}`;
    if (!payload.ok) throw new Error(payload.error || 'Backend request failed.');
    entry.outcome = 'success';
    return payload.data;
  } catch (error) {
    entry.outcome = 'error';
    throw error;
  } finally {
    entry.finishedAt = new Date().toISOString();
    entry.durationMs = Math.round(performance.now() - started);
    saveCallLogs();
    console.debug('[myFitnessPal API] end', {...entry});
  }
}

async function apiGet(action, query = {}) {
  const url = new URL(API_URL);
  url.searchParams.set('action', action);
  Object.entries(query).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, value);
  });
  return apiRequest(action, 'GET', url, {cache: 'no-store'});
}

async function apiPost(action, body = {}) {
  const data = await apiRequest(action, 'POST', API_URL, {
    method: 'POST',
    body: JSON.stringify({action, ...body})
  });
  historyRequest = null;
  rememberSession(data?.session || data);
  return data;
}

function updateUrl(session = null) {
  const url = new URL(location.href);
  url.searchParams.set('user', user);
  url.searchParams.set('date', selectedDate);
  session ? url.searchParams.set('session', session) : url.searchParams.delete('session');
  history.replaceState(null, '', url);
}

function sessionsForSelectedDate() {
  return dashboardData?.sessions || [];
}

function sessionForSlot(slot) {
  const definition = sessionsForDate(selectedDate)[slot - 1];
  if (!definition) return null;
  return sessionsForSelectedDate().filter(session => session.template_id === definition.templateId)[definition.number - 1] || null;
}

function countCompleted(session) {
  return (session?.items || []).filter(item => item.completed === true || String(item.completed).toLowerCase() === 'true').length;
}

function sessionDone(session) {
  return !!session && session.status === 'completed';
}

async function loadDashboard(date = selectedDate) {
  if (!dashboardRequests.has(date)) {
    const revision = dashboardRevisions.get(date) || 0;
    const request = apiGet('dashboard', {user, date}).then(data => {
      // A late read must never replace a session that was saved meanwhile.
      if ((dashboardRevisions.get(date) || 0) !== revision && savedDashboards[date]) {
        data = savedDashboards[date].data;
      }
      saveDashboard(date, data);
      if (selectedDate === date) {
        dashboardData = data;
        dashboardIsSaved = false;
      }
      return data;
    }).finally(() => dashboardRequests.delete(date));
    dashboardRequests.set(date, request);
  }
  return dashboardRequests.get(date);
}

async function refreshMetrics() {
  const version = ++metricsVersion;
  const today = dateKey();
  const allRequest = historyRequest ||= apiGet('sessions', {user, summary: true}).catch(error => {
    historyRequest = null;
    throw error;
  });
  const historyResult = allRequest.then(data => {
    if (version === metricsVersion) { savedHistory = data; persistDashboardCache(); }
  }, () => {});
  const todayData = selectedDate === today ? dashboardData : await apiGet('dashboard', {user, date: today});
  await historyResult;
  if (version === metricsVersion) renderTodayMetrics(todayData);
}

async function renderDashboard({refresh = true} = {}) {
  renderTodayMetrics(selectedDate === dateKey() ? dashboardData : savedDashboards[dateKey()]?.data);
  if (refresh) void refreshMetrics().catch(() => {
    // Workout navigation remains available if metrics fail.
  });

  $('selectedDateLabel').textContent = formatDate(selectedDate, {weekday:'long',month:'long',day:'numeric',year:'numeric'});
  $('datePicker').value = selectedDate;

  $('dateRoller').innerHTML = Array.from({length:15}, (_, i) => {
    const date = shiftDate(selectedDate, i - 7);
    return `<button class="date-button ${date === dateKey() ? 'today' : ''}" data-date="${date}" aria-pressed="${date === selectedDate}" aria-label="${esc(formatDate(date, {weekday:'long',month:'long',day:'numeric',year:'numeric'}))}"><span>${esc(formatDate(date, {weekday:'short'}))}</span><strong>${parseDate(date).getDate()}</strong><span>${date === dateKey() ? 'Today' : esc(formatDate(date, {month:'short'}))}</span></button>`;
  }).join('');

  $('dateRoller').querySelectorAll('button').forEach(button =>
    button.addEventListener('click', () => chooseDate(button.dataset.date))
  );

  requestAnimationFrame(() => {
    const selected = $('dateRoller').querySelector('[aria-pressed=true]');
    if (selected) $('dateRoller').scrollLeft = selected.offsetLeft - ($('dateRoller').clientWidth - selected.clientWidth) / 2;
  });

  $('sessions').innerHTML = sessionsForDate(selectedDate).map((definition, i) => {
    const slot = i + 1;
    const session = sessionForSlot(slot);
    const count = countCompleted(session);
    const total = session?.items?.length || definition.items;
    const done = sessionDone(session);
    const status = done ? 'Complete' : count ? 'Continue' : 'Start';
    return `<button class="session-card ${done ? 'complete' : ''}" data-session="${slot}"><span class="session-icon" aria-hidden="true">${done ? '✓' : '›'}</span><span class="session-copy"><strong>${esc(definition.title)}</strong><span>${esc(definition.workout)} · ${count} / ${total} complete</span></span><span class="session-status">${status}</span></button>`;
  }).join('');

  if (isLiftProfile() && !sessionsForDate(selectedDate).length) {
    $('sessions').innerHTML = '<p class="muted">No workout scheduled for this date.</p>';
  }
  $('liftSetup').hidden = !isLiftProfile();
  if (isLiftProfile()) {
    $('liftChoice').value = liftOverride(selectedDate) || '';
  }
  $('sessions').querySelectorAll('button').forEach(button =>
    button.addEventListener('click', () => openSession(Number(button.dataset.session)))
  );
}

async function chooseDate(date) {
  if (!parseDate(date) || openingSession) return;
  selectedDate = date;
  $('liftSetup').open = false;
  $('liftSetupStatus').textContent = '';
  selectedSession = null;
  const cached = savedDashboards[date];
  dashboardData = cached?.data || {sessions: []};
  dashboardIsSaved = !!cached;
  updateUrl();
  await renderDashboard({refresh: false});
  updateDashboardNotice(cached ? 'Showing saved workouts · Updating…' : 'Loading workouts…');
  try {
    await loadDashboard(date);
    if (selectedDate !== date) return;
    // Do not replace an open exercise view when the background read finishes.
    if ($('workout').hidden) await renderDashboard();
    updateDashboardNotice('Up to date');
  } catch (error) {
    if (selectedDate !== date) return;
    updateDashboardNotice(cached ? 'Showing saved workouts · Refresh failed. Reload to retry.' : `Could not load workouts: ${error.message}`);
  }
}

async function ensureSession(slot) {
  const definition = sessionsForDate(selectedDate)[slot - 1];
  if (!definition) throw new Error('Unknown session');
  const matching = () => sessionsForSelectedDate().filter(session => session.template_id === definition.templateId);
  while (matching().length < definition.number) {
    const created = await apiPost('createSession', {
      user_id: userData.user_id,
      template_id: definition.templateId,
      session_date: selectedDate,
      session_number: matching().length + 1
    });
    const record = created?.session || created;
    if (record?.session_id && Array.isArray(record.items)) {
      const sessions = sessionsForSelectedDate();
      if (!sessions.some(session => session.session_id === record.session_id)) sessions.push(record);
    } else {
      await loadDashboard(selectedDate);
    }
  }
  return sessionForSlot(slot);
}

function itemPrescription(item) {
  const p = item.prescription || {};
  if (p.notes) return p.notes;
  const parts = [];
  if (p.sets) parts.push(`${p.sets} sets`);
  if (p.reps) parts.push(`${p.reps} reps`);
  if (p.duration_sec) parts.push(`${p.duration_sec} sec`);
  return parts.join(' · ');
}

function itemImages(item) {
  return (item.steps || [])
    .filter(step => step.image_url)
    .map(step => ({src: step.image_url, alt: `${item.title} illustration`}));
}

function effectiveMod(plan, itemId, week) {
  return plan.personalWeeks[week]?.[itemId] ?? plan.personalDefaults[itemId] ??
    plan.sharedWeeks[week]?.[itemId] ?? plan.defaults[itemId] ?? '';
}

async function setupWorkoutMods(session) {
  const list = $('list');
  const week = $('modsWeek');
  const scope = $('modsScope');
  const status = $('modsStatus');
  const inputs = Array.from(list.querySelectorAll('.mods-input'));
  const active = () => selectedSession?.session_id === session.session_id &&
    !$('workout').hidden && inputs[0]?.isConnected;
  week.value = '1';
  scope.value = 'personalWeeks';
  status.textContent = 'Loading mods…';
  let plan;
  let saving = false;

  const update = () => {
    if (!active()) return;
    for (const input of inputs) {
      const itemId = input.dataset.item;
      const layered = scope.value.endsWith('Weeks') ? plan?.[scope.value]?.[week.value] : plan?.[scope.value];
      input.value = layered?.[itemId] ?? '';
      input.placeholder = plan ? effectiveMod(plan, itemId, week.value) : '';
      input.disabled = !plan || saving;
      input.closest('label').querySelector('.mods-inherited').textContent =
        plan && !input.value && input.placeholder ? `Inherited: ${input.placeholder}` : '';
    }
    week.disabled = scope.disabled = !plan || saving;
  };

  week.onchange = scope.onchange = update;
  update();
  try {
    plan = await apiGet('workoutMods', {user, template_id: session.template_id});
    if (!active()) return;
    status.textContent = '';
    update();
  } catch (error) {
    if (active()) status.textContent = `Could not load mods: ${error.message}`;
    return;
  }

  for (const input of inputs) {
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter') input.blur();
    });
    input.addEventListener('change', async () => {
      if (saving || !active()) return;
      const value = input.value.trim();
      const change = {user, template_id: session.template_id, item_id: input.dataset.item,
        scope: scope.value, week: Number(week.value), value};
      saving = true;
      update();
      input.value = value;
      status.textContent = 'Saving mod…';
      try {
        plan = await apiPost('saveWorkoutMod', change);
        if (active()) status.textContent = value ? 'Mod saved.' : 'Override removed.';
      } catch (error) {
        if (active()) status.textContent = `Could not save mod: ${error.message}`;
      } finally {
        saving = false;
        update();
      }
    });
  }
}

function renderWorkout() {
  const items = selectedSession.items || [];
  const showMods = isLiftProfile();
  $('modsEditor').hidden = !showMods;

  $('dashboard').hidden = true;
  $('workout').hidden = false;
  const definition = sessionsForDate(selectedDate)[selectedSessionNumber - 1];
  $('workoutTitle').textContent = selectedSession.template_id === DEFAULT_TEMPLATE_ID ? 'Andrew Ankle Rehab' : definition.title;
  $('sessionLabel').textContent = `${formatDate(selectedDate, {month:'short',day:'numeric',year:'numeric'})} · ${esc(definition.title)}`;

  $('list').innerHTML = items.map(item => {
    const checked = item.completed === true || String(item.completed).toLowerCase() === 'true';
    const exercise = item.exercise || {};
    const prescription = itemPrescription(item);
    const steps = item.steps || [];
    const images = itemImages(item);

    return `<section class="item ${checked ? 'done' : ''}" data-id="${esc(item.session_item_id)}">
      <div class="row">
        <label class="check-label">
          <input class="check" type="checkbox" ${checked ? 'checked' : ''}>
          <span class="sr-only">Complete ${esc(item.title)}</span>
        </label>
        <details class="exercise">
          <summary>
            ${item.thumbnail_url ? `<img class="thumb" src="${esc(item.thumbnail_url)}" alt="" loading="lazy">` : `<span class="thumb" aria-hidden="true">${isLiftProfile() ? '🏋' : '🦶'}</span>`}
            <span><span class="name">${esc(item.title)}</span><span class="meta">${esc(prescription)}</span></span>
            <span class="chev" aria-hidden="true">⌄</span>
          </summary>
          <div class="detail">
            ${exercise.summary ? `<p>${esc(exercise.summary)}</p>` : ''}
            ${prescription ? `<strong>${esc(prescription)}</strong>` : ''}
            <ol class="steps">${steps.map(step => `<li>${esc(step.instruction)}</li>`).join('')}</ol>
            ${exercise.notes ? `<p>${esc(exercise.notes)}</p>` : ''}
            ${images.map(img => `<img class="detail-image" src="${esc(img.src)}" alt="${esc(img.alt)}" loading="lazy">`).join('')}
            ${exercise.category === 'oral hygiene' ? '<p class="source-label">Brushing guidance: <a href="https://www.mouthhealthy.org/all-topics-a-z/brushing-your-teeth" target="_blank" rel="noopener">American Dental Association</a></p>' : `<p class="source-label">${isLiftProfile() ? 'From Winter Soccer Lift' : 'From Andrew’s exercise sheet'}</p>`}
          </div>
        </details>
        ${showMods ? `<label class="mods-field">
          <span>Mods<span class="sr-only"> for ${esc(item.title)}</span></span>
          <input class="mods-input" data-item="${esc(item.template_item_id)}" type="text" maxlength="200" autocomplete="off" disabled>
          <small class="mods-inherited"></small>
        </label>` : ''}
      </div>
    </section>`;
  }).join('');

  if (showMods) void setupWorkoutMods(selectedSession);
  $('list').querySelectorAll('.check').forEach(input => input.addEventListener('change', async () => {
    const row = input.closest('.item');
    input.disabled = true;
    try {
      selectedSession = await apiPost('checkItem', {
        session_item_id: row.dataset.id,
        completed: input.checked
      });
      refreshChecklist();

      if (selectedSession.progress?.percent === 100 && selectedSession.status !== 'completed') {
        selectedSession = await apiPost('completeSession', {session_id: selectedSession.session_id});
        refreshChecklist();
      }
    } catch (error) {
      input.checked = !input.checked;
      $('message').hidden = false;
      $('message').textContent = error.message;
    } finally {
      input.disabled = false;
    }
  }));

  refreshChecklist();
  updateUrl(selectedSessionNumber);
  window.scrollTo(0, 0);
}

function refreshChecklist() {
  const items = selectedSession?.items || [];
  const complete = countCompleted(selectedSession);
  const percentage = items.length ? Math.round(100 * complete / items.length) : 0;
  $('count').textContent = `${complete} / ${items.length} complete`;
  $('bar').style.width = `${percentage}%`;
  $('bar').parentElement.setAttribute('aria-valuenow', percentage);

  for (const item of $('list').querySelectorAll('.item')) {
    const record = items.find(value => value.session_item_id === item.dataset.id);
    const done = !!record && (record.completed === true || String(record.completed).toLowerCase() === 'true');
    item.classList.toggle('done', done);
    const checkbox = item.querySelector('input');
    if (checkbox) checkbox.checked = done;
  }
}

async function openSession(slot) {
  if (openingSession) return;
  openingSession = true;
  selectedSessionNumber = slot;
  $('message').hidden = false;
  $('message').textContent = 'Loading session…';

  try {
    if (dashboardIsSaved || dashboardRequests.has(selectedDate)) {
      const preview = sessionForSlot(slot);
      $('backButton').disabled = true;
      if (preview) {
        selectedSession = preview;
        renderWorkout();
        $('message').hidden = false;
        $('message').textContent = 'Showing saved exercises · Checking latest progress…';
        $('list').querySelectorAll('.check').forEach(input => input.disabled = true);
      }
      await loadDashboard(selectedDate);
      updateDashboardNotice('Up to date');
    }
    selectedSession = await ensureSession(slot);

    renderWorkout();
    $('message').hidden = true;

    if (selectedSession.status === 'scheduled') {
      // Show exercise details while the start event is saved.
      $('backButton').disabled = true;
      $('list').querySelectorAll('.check').forEach(input => input.disabled = true);
      $('saveNotice').textContent = 'Starting session…';
      selectedSession = await apiPost('startSession', {session_id: selectedSession.session_id});
      refreshChecklist();
      $('saveNotice').textContent = 'Progress is saved to the workout backend.';
    }
  } catch (error) {
    $('message').hidden = false;
    $('message').textContent = error.message;
    $('saveNotice').textContent = 'Session could not be started. Return to the dashboard to retry.';
    return;
  } finally {
    openingSession = false;
    $('backButton').disabled = false;
  }
  $('list').querySelectorAll('.check').forEach(input => input.disabled = false);
}

async function showDashboard() {
  $('workout').hidden = true;
  $('dashboard').hidden = false;
  // Writes already return current session data. Reuse it on Back.
  if (selectedSession) {
    const sessions = sessionsForSelectedDate();
    const index = sessions.findIndex(session => session.session_id === selectedSession.session_id);
    if (index >= 0) sessions[index] = selectedSession;
  }
  updateUrl();
  await renderDashboard();
  $('message').hidden = true;
  window.scrollTo(0, 0);
}

function setupUserHeading() {
  $('userName').textContent = userData.display_name;
  $('dashboardTitle').textContent = `${userData.display_name}’s workouts`;
  document.querySelector('.pill').textContent = isLiftProfile() ? 'Tue · Thu · Sat' : `Daily · ${sessionsForDate(selectedDate).length} sessions`;
  document.title = `${userData.display_name} · myFitnessPal`;
  $('saveNotice').textContent = 'Progress is saved to the workout backend.';
}

async function load() {
  if (!user) {
    $('message').innerHTML = 'Choose a user to view their dashboard. <a href="?user=andrew.hunter">Andrew</a> · <a href="?user=steve">Steve</a> · <a href="?user=jason">Jason</a>';
    return;
  }
  selectedDate = parseDate(params.get('date')) ? params.get('date') : dateKey();
  const date = selectedDate;
  const cached = savedDashboards[date];
  const deepSession = Number(params.get('session'));
  $('todayButton').addEventListener('click', () => chooseDate(dateKey()));
  $('previousDate').addEventListener('click', () => chooseDate(shiftDate(selectedDate, -1)));
  $('nextDate').addEventListener('click', () => chooseDate(shiftDate(selectedDate, 1)));
  $('datePicker').addEventListener('change', event => chooseDate(event.target.value));
  $('backButton').addEventListener('click', showDashboard);
  $('liftChoice').addEventListener('change', async event => {
    const choice = event.target.value;
    liftOverrides.set(selectedDate, choice);
    try {
      if (choice) localStorage.setItem(liftOverrideKey(selectedDate), choice);
      else localStorage.removeItem(liftOverrideKey(selectedDate));
      $('liftSetupStatus').textContent = 'Saved on this device.';
    } catch {
      $('liftSetupStatus').textContent = 'Workout changed for this visit.';
    }
    await renderDashboard();
  });

  if (cached) {
    userData = cached.data.user;
    dashboardData = cached.data;
    dashboardIsSaved = true;
    setupUserHeading();
    $('message').hidden = true;
    $('dashboard').hidden = false;
    await renderDashboard({refresh: false});
    updateDashboardNotice('Showing saved workouts · Updating…');
  }

  try {
    const data = await loadDashboard(date);
    if (selectedDate !== date) return;
    userData = data.user || await apiGet('user', {user});
    saveDashboard(date, data);
    setupUserHeading();
    $('message').hidden = true;
    if ($('workout').hidden) {
      $('dashboard').hidden = false;
      await renderDashboard();
    }
    updateDashboardNotice('Up to date');
    if (!selectedSessionNumber && Number.isInteger(deepSession) && deepSession >= 1 && deepSession <= sessionsForDate(selectedDate).length) {
      await openSession(deepSession);
    }
  } catch (error) {
    if (selectedDate !== date) return;
    if (cached) {
      updateDashboardNotice('Showing saved workouts · Refresh failed. Reload to retry.');
    } else {
      $('message').hidden = false;
      $('message').textContent = `${error.message} Please reload to try again.`;
    }
  }
}

load();

