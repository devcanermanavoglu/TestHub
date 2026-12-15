(() => {
  if (window.top !== window) return;
  function candidates(el) {
    const result = [];
    const text = (el.innerText || el.textContent || '').trim().slice(0, 100);
    const label =
      el.getAttribute('aria-label') || [...(el.labels || [])].map((x) => x.textContent.trim()).join(' ');
    const role =
      el.getAttribute('role') ||
      { BUTTON: 'button', A: 'link', SELECT: 'combobox', TEXTAREA: 'textbox' }[el.tagName] ||
      (el.tagName === 'INPUT'
        ? { checkbox: 'checkbox', radio: 'radio', submit: 'button' }[el.type] || 'textbox'
        : '');
    const name = label || (role === 'button' || role === 'link' ? text : '');
    if (role && name && el.type !== 'password') result.push({ kind: 'role', role, value: name, exact: true });
    if (label) result.push({ kind: 'label', value: label, exact: true });
    if (el.dataset.testid) result.push({ kind: 'testid', value: el.dataset.testid });
    if (el.placeholder) result.push({ kind: 'placeholder', value: el.placeholder, exact: true });
    if (text && ['BUTTON', 'A', 'SUMMARY'].includes(el.tagName))
      result.push({ kind: 'text', value: text, exact: true });
    let css = el.id ? '#' + CSS.escape(el.id) : '';
    if (!css) {
      const path = [];
      for (let node = el; node?.parentElement && path.length < 12; node = node.parentElement) {
        const position =
          Array.from(node.parentElement.children)
            .filter((other) => other.tagName === node.tagName)
            .indexOf(node) + 1;
        path.unshift(node.tagName.toLowerCase() + ':nth-of-type(' + position + ')');
        if (node.parentElement.id) {
          path.unshift('#' + CSS.escape(node.parentElement.id));
          break;
        }
      }
      css = path.join(' > ');
    }
    if (css) result.push({ kind: 'css', value: css });
    return result.map((item) => ({ ...item, value: item.value.slice(0, 500) }));
  }
  function capture(action, event, fields = {}) {
    const el = event.target.closest?.('button,a,input,textarea,select,[role],[data-testid]') || event.target;
    if (!(el instanceof Element)) return;
    const locators = candidates(el);
    if (!locators.length) return;
    window
      .__testhubCapture?.({
        action,
        locator: locators[0],
        alternatives: locators.slice(1),
        pagePath: location.pathname,
        ...fields,
      })
      .catch(() => {});
  }
  addEventListener(
    'click',
    (e) => {
      if (!e.isTrusted || e.target.closest?.('input,textarea,select')) return;
      capture('click', e);
    },
    true,
  );
  addEventListener(
    'change',
    (e) => {
      if (!e.isTrusted) return;
      const el = e.target;
      if (el instanceof HTMLSelectElement)
        capture('select', e, { values: Array.from(el.selectedOptions, (o) => o.value) });
      else if (el instanceof HTMLInputElement && ['checkbox', 'radio'].includes(el.type))
        capture(el.checked ? 'check' : 'uncheck', e);
      else if (el instanceof HTMLInputElement && el.type === 'password') capture('fill', e, { secret: true });
      else if (
        (el instanceof HTMLInputElement && !['file', 'hidden', 'submit'].includes(el.type)) ||
        el instanceof HTMLTextAreaElement
      )
        capture('fill', e, { value: el.value.slice(0, 4000) });
    },
    true,
  );
  addEventListener(
    'keydown',
    (e) => {
      if (e.isTrusted && ['Enter', 'Escape', 'Tab'].includes(e.key)) capture('press', e, { value: e.key });
    },
    true,
  );
  window.__testhubPick = (x, y) => {
    const el = document.elementFromPoint(x, y);
    return el ? candidates(el) : [];
  };
})();
