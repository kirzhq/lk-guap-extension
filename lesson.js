(() => {
  const url = new URL(location.href);
  const lessonId = url.searchParams.get('id');
  if (url.pathname !== '/mod/lesson/view.php' || !/^\d+$/.test(lessonId)) return;

  const main = document.querySelector('#region-main');
  const rules = [...document.querySelectorAll('[role="list"][aria-label]')]
    .find(list => /^Требования для выполнения/i.test(list.getAttribute('aria-label')));
  if (!main || !rules) return;

  const endPageId = '-9'; // Moodle's LESSON_EOL.
  const ruleText = rule => (rule.getAttribute('aria-label') || rule.textContent).trim();
  const isComplete = rule => /^Выполнено\s*:/i.test(ruleText(rule));
  const items = [...rules.querySelectorAll('[role="listitem"]')];
  const timeRule = items.find(rule => /провести в этой лекции не менее/i.test(ruleText(rule)));
  if (!timeRule) return;

  const minimum = readDuration(ruleText(timeRule));
  if (!minimum) return;

  const key = `guap-lesson-timer:${lessonId}`;
  let state = { elapsedMs: 0, autoFinish: true, finishing: false };
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (Number.isFinite(saved?.elapsedMs) && saved.elapsedMs >= 0) state = saved;
  } catch {
    // The timer can still display time on this page if browser storage is unavailable.
  }

  function save() {
    try {
      sessionStorage.setItem(key, JSON.stringify(state));
      return true;
    } catch {
      return false;
    }
  }

  if (url.searchParams.get('pageid') === endPageId) {
    if (!state.finishing) return;
    state.finishing = false;
    const course = [...main.querySelectorAll('a.lessonbutton[href]')].find(link => {
      const target = new URL(link.href);
      return target.origin === url.origin && target.pathname === '/course/view.php' &&
        /^\d+$/.test(target.searchParams.get('id'));
    });
    if (course && items.every(isComplete) && !url.searchParams.has('outoftime') && save()) {
      course.click();
    } else {
      // If the result still needs attention, leave the LMS feedback open.
      state.autoFinish = false;
      save();
    }
    return;
  }

  const lessonForms = [...main.querySelectorAll('form')].filter(form => {
    const action = new URL(form.action);
    return action.origin === url.origin && action.pathname === '/mod/lesson/continue.php' &&
      (form.querySelector('input[type="hidden"][name="id"]')?.value || action.searchParams.get('id')) === lessonId;
  });
  if (!lessonForms.length) return;

  const canFinish = items.every(rule => rule === timeRule || isComplete(rule) ||
    /^(Надо сделать\s*:\s*)?пройти лекцию до конца[.!]*$/i.test(ruleText(rule)));
  const endForm = lessonForms.find(form => {
    if (form.querySelector('input:not([type="hidden"], [type="submit"]), select, textarea')) return false;
    const jumpField = form.closest('.branchbuttoncontainer') ? 'jumpto' : 'newpageid';
    return form.querySelector(`input[type="hidden"][name="${jumpField}"]`)?.value === endPageId;
  });
  const endButton = endForm?.querySelector('button[type="submit"], input[type="submit"]');

  // A return to a lesson page after submitting can indicate that Moodle rejected the action.
  if (state.finishing) {
    state.finishing = false;
    state.autoFinish = false;
  }

  const panel = document.createElement('div');
  panel.className = 'd-flex flex-wrap align-items-center gap-2 my-3';
  const timer = document.createElement('span');
  const status = document.createElement('span');
  status.className = 'text-muted';
  status.setAttribute('role', 'status');
  const label = document.createElement('label');
  label.className = 'mb-0';
  const toggle = document.createElement('input');
  toggle.type = 'checkbox';
  toggle.className = 'me-1';
  toggle.checked = state.autoFinish;
  label.append(toggle, 'Автозавершение');
  panel.append(timer, label, status);
  rules.after(panel);

  let startedAt = performance.now();
  let autoFinishAvailable = save();
  let submitting = false;

  function update() {
    if (startedAt === null || submitting) return;
    const elapsed = state.elapsedMs + performance.now() - startedAt;
    const lessonComplete = items.every(isComplete);
    const ready = isComplete(timeRule) || elapsed >= minimum;
    timer.textContent = `Время во вкладке ${formatTime(elapsed)} / минимум ${formatTime(minimum)}`;
    toggle.disabled = !autoFinishAvailable || lessonComplete;

    let message = '';
    if (lessonComplete) message = 'Лекция уже выполнена.';
    else if (!autoFinishAvailable) message = 'Автозавершению нужно хранилище вкладки.';
    else if (ready && toggle.checked && (!canFinish || !endButton || endButton.matches(':disabled') ||
      !endButton.getClientRects().length)) message = 'Заверши оставшиеся шаги в LMS.';
    else if (ready && toggle.checked) {
      state.elapsedMs = elapsed;
      startedAt = performance.now();
      state.finishing = true;
      if (save()) {
        submitting = true;
        message = 'Проверяем завершение в LMS…';
        endButton.click();
      } else {
        state.finishing = false;
        autoFinishAvailable = false;
      }
    }
    if (status.textContent !== message) status.textContent = message;
  }

  toggle.addEventListener('change', () => {
    state.autoFinish = toggle.checked;
    autoFinishAvailable = save();
    update();
  });
  window.addEventListener('pagehide', () => {
    if (startedAt !== null) {
      state.elapsedMs += performance.now() - startedAt;
      startedAt = null;
      save();
    }
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) location.reload();
  });
  document.addEventListener('visibilitychange', update);
  setInterval(update, 1000);
  update();

  function readDuration(text) {
    const units = { 'н': 604800, 'д': 86400, 'ч': 3600, 'м': 60, 'с': 1 };
    const duration = text.split(/не менее/i)[1];
    const parts = duration.matchAll(/(\d+)\s*(нед[а-яё]*|д(?:ень|ня|ней|н)?|ч(?:ас[а-яё]*)?|мин[а-яё]*|сек[а-яё]*|с)(?![а-яё])/gi);
    return [...parts].reduce((seconds, [, amount, unit]) =>
      seconds + Number(amount) * units[unit[0].toLowerCase()], 0) * 1000;
  }

  function formatTime(milliseconds) {
    const total = Math.floor(milliseconds / 1000);
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
})();
