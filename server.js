const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');
const db = require('./db');

const app = express();
const JWT_SECRET = process.env.JWT_SECRET || 'alumni-network-secret-2024-change-in-prod';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Auth middleware ──────────────────────────────────────────────────────────
function auth(req, res, next) {
  const header = req.headers.authorization;
  if (!header) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(header.replace('Bearer ', ''), JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
}

function adminOnly(req, res, next) {
  if (!req.user.is_admin) return res.status(403).json({ error: 'Admins only' });
  next();
}

// ── Auth routes ──────────────────────────────────────────────────────────────
app.post('/api/auth/signup', async (req, res) => {
  const { email, password, first_name, last_name, class_year } = req.body;
  if (!email || !password || !first_name || !last_name) {
    return res.status(400).json({ error: 'Missing required fields' });
  }

  try {
    const hash = await bcrypt.hash(password, 10);
    const stmt = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)');
    const result = stmt.run(email.toLowerCase().trim(), hash);
    const userId = result.lastInsertRowid;

    db.prepare(`INSERT INTO profiles (id, first_name, last_name, class_year, contact_email)
                VALUES (?, ?, ?, ?, ?)`).run(userId, first_name, last_name, class_year || null, email.toLowerCase().trim());

    const token = jwt.sign({ id: userId, email, is_admin: 0 }, JWT_SECRET, { expiresIn: '7d' });
    res.json({ token, user: { id: userId, email, first_name, last_name, is_admin: 0 } });
  } catch (err) {
    if (err.message.includes('UNIQUE')) return res.status(409).json({ error: 'Email already registered' });
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { email, password } = req.body;
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());
  if (!user) return res.status(401).json({ error: 'Invalid credentials' });

  const ok = await bcrypt.compare(password, user.password_hash);
  if (!ok) return res.status(401).json({ error: 'Invalid credentials' });

  const profile = db.prepare('SELECT first_name, last_name FROM profiles WHERE id = ?').get(user.id);
  const token = jwt.sign({ id: user.id, email: user.email, is_admin: user.is_admin }, JWT_SECRET, { expiresIn: '7d' });
  res.json({ token, user: { id: user.id, email: user.email, is_admin: user.is_admin, ...profile } });
});

// ── Alumni / Profile routes ──────────────────────────────────────────────────
app.get('/api/alumni', auth, (req, res) => {
  const { search, class_year } = req.query;
  let query = `
    SELECT p.id, p.first_name, p.last_name, p.class_year, p.degree,
           p.current_company, p.current_title, p.current_location,
           p.hometown, p.profile_photo, p.linkedin_url
    FROM profiles p
    JOIN users u ON u.id = p.id
  `;
  const params = [];
  const conditions = [];

  if (search) {
    conditions.push(`(p.first_name || ' ' || p.last_name LIKE ? OR p.current_company LIKE ? OR p.degree LIKE ?)`);
    const like = `%${search}%`;
    params.push(like, like, like);
  }
  if (class_year) {
    conditions.push('p.class_year = ?');
    params.push(class_year);
  }
  if (conditions.length) query += ' WHERE ' + conditions.join(' AND ');
  query += ' ORDER BY p.last_name, p.first_name';

  res.json(db.prepare(query).all(...params));
});

app.get('/api/alumni/:id', auth, (req, res) => {
  const profile = db.prepare(`
    SELECT p.*, u.email, u.is_admin
    FROM profiles p JOIN users u ON u.id = p.id
    WHERE p.id = ?
  `).get(req.params.id);
  if (!profile) return res.status(404).json({ error: 'Not found' });

  try { profile.past_employment = JSON.parse(profile.past_employment || '[]'); } catch { profile.past_employment = []; }
  res.json(profile);
});

app.put('/api/alumni/:id', auth, (req, res) => {
  const targetId = parseInt(req.params.id);
  if (req.user.id !== targetId && !req.user.is_admin) {
    return res.status(403).json({ error: 'Cannot edit another user\'s profile' });
  }

  const fields = [
    'first_name','last_name','class_year','degree','minors','activities',
    'grad_degrees','hometown','current_location','current_company','current_title',
    'past_employment','linkedin_url','phone','contact_email','bio','profile_photo'
  ];

  const updates = {};
  fields.forEach(f => { if (req.body[f] !== undefined) updates[f] = req.body[f]; });

  if (updates.past_employment && typeof updates.past_employment !== 'string') {
    updates.past_employment = JSON.stringify(updates.past_employment);
  }

  if (!Object.keys(updates).length) return res.status(400).json({ error: 'No fields to update' });

  const setClauses = Object.keys(updates).map(k => `${k} = ?`).join(', ');
  db.prepare(`UPDATE profiles SET ${setClauses} WHERE id = ?`).run(...Object.values(updates), targetId);

  res.json({ ok: true });
});

// ── Events routes ────────────────────────────────────────────────────────────
app.get('/api/events', auth, (req, res) => {
  const events = db.prepare(`
    SELECT e.*, p.first_name || ' ' || p.last_name AS created_by_name,
           (SELECT COUNT(*) FROM rsvps WHERE event_id = e.id AND status = 'going') AS rsvp_count,
           (SELECT status FROM rsvps WHERE event_id = e.id AND user_id = ?) AS my_rsvp
    FROM events e
    LEFT JOIN profiles p ON p.id = e.created_by
    ORDER BY e.event_date ASC
  `).all(req.user.id);
  res.json(events);
});

app.post('/api/events', auth, adminOnly, (req, res) => {
  const { title, description, event_date, event_time, location, location_url } = req.body;
  if (!title || !event_date) return res.status(400).json({ error: 'Title and date required' });

  const result = db.prepare(`
    INSERT INTO events (title, description, event_date, event_time, location, location_url, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(title, description, event_date, event_time, location, location_url, req.user.id);

  res.json({ id: result.lastInsertRowid });
});

app.delete('/api/events/:id', auth, adminOnly, (req, res) => {
  db.prepare('DELETE FROM events WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/events/:id/rsvp', auth, (req, res) => {
  const { status } = req.body; // 'going' or 'not_going'
  if (!['going', 'not_going'].includes(status)) return res.status(400).json({ error: 'Invalid status' });

  db.prepare(`
    INSERT INTO rsvps (user_id, event_id, status) VALUES (?, ?, ?)
    ON CONFLICT(user_id, event_id) DO UPDATE SET status = excluded.status
  `).run(req.user.id, req.params.id, status);

  const count = db.prepare(`SELECT COUNT(*) as c FROM rsvps WHERE event_id = ? AND status = 'going'`).get(req.params.id);
  res.json({ ok: true, rsvp_count: count.c });
});

// ── Me route ─────────────────────────────────────────────────────────────────
app.get('/api/me', auth, (req, res) => {
  const profile = db.prepare(`
    SELECT p.*, u.email, u.is_admin FROM profiles p JOIN users u ON u.id = p.id WHERE p.id = ?
  `).get(req.user.id);
  if (!profile) return res.status(404).json({ error: 'Not found' });
  try { profile.past_employment = JSON.parse(profile.past_employment || '[]'); } catch { profile.past_employment = []; }
  res.json(profile);
});

// Seed a demo admin if none exists
const adminExists = db.prepare("SELECT id FROM users WHERE is_admin = 1 LIMIT 1").get();
if (!adminExists) {
  const hash = require('bcryptjs').hashSync('admin123', 10);
  const r = db.prepare("INSERT OR IGNORE INTO users (email, password_hash, is_admin) VALUES (?, ?, 1)").run('admin@club.com', hash);
  if (r.lastInsertRowid) {
    db.prepare("INSERT OR IGNORE INTO profiles (id, first_name, last_name) VALUES (?, 'Admin', 'User')").run(r.lastInsertRowid);
    console.log('Created demo admin: admin@club.com / admin123');
  }
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Alumni Network running at http://localhost:${PORT}`));
