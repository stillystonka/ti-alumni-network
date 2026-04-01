// ── Shared auth helpers ───────────────────────────────────────────────────────
const API = '';

function getToken() { return localStorage.getItem('token'); }
function getUser()  { try { return JSON.parse(localStorage.getItem('user')); } catch { return null; } }
function isLoggedIn() { return !!getToken(); }

function logout() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  window.location.href = '/index.html';
}

async function apiFetch(path, options = {}) {
  const token = getToken();
  const res = await fetch(API + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(options.headers || {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Request failed');
  return data;
}

function requireAuth() {
  if (!isLoggedIn()) {
    window.location.href = '/index.html';
    return false;
  }
  return true;
}

function redirectIfAuthed() {
  if (isLoggedIn()) window.location.href = '/directory.html';
}

function buildNav() {
  const user = getUser();
  const navEl = document.getElementById('main-nav');
  if (!navEl || !user) return;

  const links = [
    { href: '/directory.html',              label: 'Directory' },
    { href: '/events.html',                 label: 'Events'    },
    { href: '/profile.html?id=' + user.id,  label: 'My Profile'},
  ];

  const currentPage = window.location.pathname.split('/').pop().split('?')[0];

  navEl.innerHTML = `
    <a href="/directory.html" class="nav-logo">
      <img src="https://tigerinvestments.org/wp-content/uploads/2025/03/tilogopng.png" alt="Tiger Investments">
      <div class="nav-logo-text">
        Tiger Investments
        <span>Alumni Network</span>
      </div>
    </a>
    <div class="nav-links">
      ${links.map(l => {
        const page = l.href.split('/').pop().split('?')[0];
        return `<a href="${l.href}" class="${page === currentPage ? 'active' : ''}">${l.label}</a>`;
      }).join('')}
    </div>
    <div class="nav-right">
      <span class="nav-user">${user.first_name} ${user.last_name}</span>
      <button class="btn btn-ghost btn-sm" onclick="logout()">Log Out</button>
    </div>
  `;
}

function initials(first, last) {
  return ((first || '?')[0] + (last || '?')[0]).toUpperCase();
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

function parseDate(dateStr) {
  if (!dateStr) return {};
  const d = new Date(dateStr + 'T00:00:00');
  return {
    month: d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase(),
    day:   d.getDate(),
    year:  d.getFullYear(),
  };
}
