(() => {
  const url = new URL(location.href);
  const lessonPath = '/mod/lesson/view.php';
  const coursePath = '/course/view.php';
  const flowKey = 'guap-lesson-course-flow';
  const followKey = 'guap-lesson-follow-course';
  const main = document.querySelector('#region-main');
  if (!main) return;

  const ruleText = rule => (rule.getAttribute('aria-label') || rule.textContent).trim();
  const isComplete = rule => /^Выполнено\s*:/i.test(ruleText(rule));
  const requirementsList = container => [...container.querySelectorAll('[role="list"][aria-label]')]
    .find(list => /^Требования для выполнения/i.test(list.getAttribute('aria-label')));
  const getRules = list => list ? [...list.querySelectorAll('[role="listitem"]')] : [];
  let followCourse = read(followKey) !== false;
  const flow = read(flowKey);

  if (url.pathname === coursePath) {
    openNextLesson();
    return;
  }

  const lessonId = url.searchParams.get('id');
  if (url.pathname !== lessonPath || !/^\d+$/.test(lessonId)) return;

  const rules = requirementsList(document);
  const endPageId = '-9'; // Moodle's LESSON_EOL.
  const items = getRules(rules);
  if (!items.length) return;
  const timeRule = items.find(rule => /провести в этой лекции не менее/i.test(ruleText(rule)));
  const minimum = timeRule ? readDuration(ruleText(timeRule)) || null : 0;
  const courseFlow = flow?.nextLessonId === lessonId ? flow : null;

  const key = `guap-lesson-timer:${lessonId}`;
  let state = { elapsedMs: 0, autoFinish: true, finishing: false };
  const saved = read(key);
  if (Number.isFinite(saved?.elapsedMs) && saved.elapsedMs >= 0) state = saved;

  function save() {
    return write(key, state);
  }

  if (url.searchParams.get('pageid') === endPageId) {
    if (!state.finishing) return;
    state.finishing = false;
    const course = [...main.querySelectorAll('a.lessonbutton[href]')].find(link => {
      const target = new URL(link.href);
      return target.origin === url.origin && target.pathname === coursePath &&
        /^\d+$/.test(target.searchParams.get('id'));
    });
    if (course && items.every(isComplete) && !url.searchParams.has('outoftime') && save()) {
      prepareCourse(new URL(course.href));
      course.click();
    } else {
      // If the result still needs attention, leave the LMS feedback open.
      state.autoFinish = false;
      save();
      if (courseFlow) write(flowKey, null);
    }
    return;
  }

  if (courseFlow && followCourse && items.every(isComplete)) {
    const course = new URL(coursePath, url.origin);
    course.searchParams.set('id', courseFlow.courseId);
    if (prepareCourse(course)) location.assign(course.href);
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
  const navigation = lessonForms.filter(form =>
    !form.querySelector('input:not([type="hidden"], [type="submit"]), select, textarea')
  ).map(form => {
    const jumpField = form.closest('.branchbuttoncontainer') ? 'jumpto' : 'newpageid';
    const jump = form.querySelector(`input[type="hidden"][name="${jumpField}"]`)?.value;
    const source = form.querySelector('input[type="hidden"][name="pageid"]')?.value;
    const button = form.querySelector('button[type="submit"], input[type="submit"]');
    return { jump, source, button };
  });
  const endButton = navigation.find(({jump}) => jump === endPageId)?.button;
  const forward = navigation.find(({jump, button}) => button && (jump === '-1' || /^[1-9]\d*$/.test(jump)) &&
    /^(следующая|далее|продолжить)$/i.test((button.value || button.textContent).trim()));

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
  const toggle = addToggle('Автозавершение', state.autoFinish, checked => {
    state.autoFinish = checked;
    autoFinishAvailable = save();
    update();
  });
  const followToggle = addToggle('Следующая лекция автоматически', followCourse, checked => {
    followCourse = checked;
    write(followKey, checked);
    if (!checked) write(flowKey, null);
    update();
  });
  panel.prepend(timer);
  panel.append(status);
  rules.after(panel);

  let startedAt = performance.now();
  let autoFinishAvailable = save();
  let submitting = false;

  function update() {
    if (startedAt === null || submitting) return;
    const elapsed = state.elapsedMs + performance.now() - startedAt;
    const lessonComplete = items.every(isComplete);
    const ready = timeRule ? isComplete(timeRule) || (minimum !== null && elapsed >= minimum) : Boolean(courseFlow);
    timer.textContent = `Время во вкладке ${formatTime(elapsed)}` +
      (minimum ? ` / минимум ${formatTime(minimum)}` : '');
    toggle.disabled = !autoFinishAvailable || lessonComplete;
    followToggle.disabled = !autoFinishAvailable;

    let message = '';
    if (lessonComplete) message = 'Лекция уже выполнена.';
    else if (!autoFinishAvailable) message = 'Автозавершению нужно хранилище вкладки.';
    else if (ready && toggle.checked) {
      const visited = state.forwardPages || [];
      const next = followCourse && forward?.source && !visited.includes(forward.source) ? forward : null;
      const button = endButton || next?.button;
      if (canFinish && button && !button.matches(':disabled') && button.getClientRects().length) {
        state.elapsedMs = elapsed;
        startedAt = performance.now();
        state.finishing = Boolean(endButton);
        if (!endButton) state.forwardPages = [...visited, next.source];
        if (save()) {
          submitting = true;
          message = endButton ? 'Проверяем завершение в LMS…' : 'Открываем следующую страницу лекции…';
          button.click();
        } else {
          state.finishing = false;
          autoFinishAvailable = false;
        }
      } else {
        message = 'Заверши оставшиеся шаги в LMS.';
      }
    }
    if (status.textContent !== message) status.textContent = message;
  }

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

  function addToggle(text, checked, onChange) {
    const label = document.createElement('label');
    label.className = 'mb-0';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'me-1';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    label.append(input, text);
    panel.append(label);
    return input;
  }

  function prepareCourse(course) {
    if (!followCourse) return write(flowKey, null);
    const courseId = course.searchParams.get('id');
    const seen = courseFlow?.courseId === courseId ? courseFlow.seen : [];
    return write(flowKey, { courseId, after: lessonId, seen: [...seen, lessonId], nextLessonId: null });
  }

  function openNextLesson() {
    const courseId = url.searchParams.get('id');
    if (!/^\d+$/.test(courseId)) return;
    const lessons = [...main.querySelectorAll('.activity.modtype_lesson[data-id]')].map(card => {
      const id = card.dataset.id;
      const link = [...card.querySelectorAll('.activityname a[href]')].find(anchor => {
        const target = new URL(anchor.href);
        return target.origin === url.origin && target.pathname === lessonPath && target.searchParams.get('id') === id;
      });
      const requirements = getRules(requirementsList(card));
      return { id, link, tracked: requirements.length > 0, complete: requirements.length > 0 && requirements.every(isComplete) };
    });
    const available = ({link, tracked, complete}) => link && tracked && !complete;
    if (!followCourse || !flow || flow.nextLessonId || flow.courseId !== courseId) {
      const first = lessons.find(available);
      if (!first) return;
      const start = document.createElement('button');
      start.type = 'button';
      start.className = 'btn btn-secondary mb-3';
      start.textContent = 'Пройти оставшиеся лекции';
      start.addEventListener('click', () => {
        if (write(followKey, true) && write(flowKey, { courseId, after: null, seen: [], nextLessonId: first.id })) {
          location.assign(first.link.href);
        }
      });
      main.prepend(start);
      return;
    }
    const index = lessons.findIndex(lesson => lesson.id === flow.after);
    const ordered = [...lessons.slice(index + 1), ...lessons.slice(0, index + 1)];
    const next = ordered.find(lesson => available(lesson) && !flow.seen.includes(lesson.id));
    if (next && write(flowKey, { ...flow, nextLessonId: next.id })) {
      location.assign(next.link.href);
      return;
    }

    write(flowKey, null);
    const status = document.createElement('p');
    status.className = 'alert alert-info';
    status.setAttribute('role', 'status');
    status.textContent = lessons.length && lessons.every(lesson => lesson.complete || flow.seen.includes(lesson.id))
      ? 'Все лекции курса выполнены.'
      : 'Автопереход остановлен. Проверь доступность и условия оставшихся лекций.';
    main.prepend(status);
  }

  function read(storageKey) {
    try {
      return JSON.parse(sessionStorage.getItem(storageKey));
    } catch {
      return null;
    }
  }

  function write(storageKey, value) {
    try {
      if (value === null) sessionStorage.removeItem(storageKey);
      else sessionStorage.setItem(storageKey, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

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
