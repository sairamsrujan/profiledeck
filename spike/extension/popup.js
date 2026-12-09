'use strict';

const $ = (s) => document.querySelector(s);

async function send(msg) {
  const res = await chrome.runtime.sendMessage(msg);
  if (res && res.error) throw new Error(res.error);
  return res;
}

function showError(err) {
  const box = $('#error');
  box.textContent = err ? String(err.message || err) : '';
  box.hidden = !err;
}

function button(label, cls, onClick) {
  const b = document.createElement('button');
  b.textContent = label;
  if (cls) b.className = cls;
  b.addEventListener('click', async () => {
    showError(null);
    try { await onClick(); } catch (e) { showError(e); }
  });
  return b;
}

function row(p, openCount) {
  const li = document.createElement('li');
  const dot = document.createElement('span');
  dot.className = 'dot';
  dot.style.background = p.color;
  const name = document.createElement('div');
  name.className = 'name';
  name.textContent = p.name;
  const small = document.createElement('small');
  small.textContent = p.id === 'main' ? 'your normal WhatsApp Web tab' : 'id: ' + p.id;
  name.appendChild(small);
  li.append(dot, name);
  if (openCount) {
    const st = document.createElement('span');
    st.className = 'state';
    st.textContent = openCount > 1 ? openCount + ' tabs' : 'open';
    li.appendChild(st);
  }
  li.appendChild(button(openCount ? 'Show' : 'Open', 'primary', async () => {
    await send({ type: 'open', id: p.id });
    window.close();
  }));
  if (p.id !== 'main') {
    li.appendChild(button('Wipe', 'danger', async () => {
      if (!confirm('Delete the stored WhatsApp session for "' + p.name + '" on this computer? Its open tab will close. You will need to scan the QR code again.')) return;
      await send({ type: 'wipe', id: p.id });
      window.close();
    }));
    li.appendChild(button('✕', null, async () => {
      if (!confirm('Remove "' + p.name + '" from the list? Wipe it first if you also want its stored session deleted.')) return;
      await send({ type: 'remove', id: p.id });
      await render();
    }));
  }
  return li;
}

async function render() {
  const { profiles, open } = await send({ type: 'list' });
  const list = $('#list');
  list.replaceChildren(row({ id: 'main', name: 'Main', color: '#6b7280' }, (open.main || []).length));
  for (const p of profiles) list.appendChild(row(p, (open[p.id] || []).length));
}

$('#add').addEventListener('submit', async (e) => {
  e.preventDefault();
  showError(null);
  try {
    await send({ type: 'add', name: $('#name').value });
    $('#name').value = '';
    await render();
  } catch (err) {
    showError(err);
  }
});

render().catch(showError);
