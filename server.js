const express = require('express');
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DATA_FILE = path.join(__dirname, 'data.json');
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TS_FILE = path.join(__dirname, 'team-schedule.json');
const CERT_DIR = path.join(__dirname, 'cert-uploads');
const EVENTS_FILE = path.join(__dirname, 'events.json');
const EVENT_CATEGORIES = ['대외활동', '과제', '자격증/어학', '기타'];

if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, '[]', 'utf-8');
if (!fs.existsSync(TS_FILE)) fs.writeFileSync(TS_FILE, '{"projects":[]}', 'utf-8');
if (!fs.existsSync(CERT_DIR)) fs.mkdirSync(CERT_DIR, { recursive: true });
if (!fs.existsSync(EVENTS_FILE)) fs.writeFileSync(EVENTS_FILE, '[]', 'utf-8');

function readMeta() {
  try {
    return JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
  } catch {
    return [];
  }
}

function writeMeta(list) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(list, null, 2), 'utf-8');
}

function readTS() {
  try {
    return JSON.parse(fs.readFileSync(TS_FILE, 'utf-8'));
  } catch {
    return { projects: [] };
  }
}

function writeTS(data) {
  fs.writeFileSync(TS_FILE, JSON.stringify(data, null, 2), 'utf-8');
}

function readEvents() {
  try {
    return JSON.parse(fs.readFileSync(EVENTS_FILE, 'utf-8'));
  } catch {
    return [];
  }
}

function writeEvents(list) {
  fs.writeFileSync(EVENTS_FILE, JSON.stringify(list, null, 2), 'utf-8');
}

// busboy가 멀티파트 헤더를 latin1로 읽어서 한글 파일명이 깨지는 문제를 되돌림
function fixFilenameEncoding(name) {
  const str = String(name || '');
  try {
    return Buffer.from(str, 'latin1').toString('utf8');
  } catch {
    return str;
  }
}

// 클라이언트가 보낸 상대 경로에서 위험한 부분(.., 절대경로 등)을 제거
function sanitizeRelPath(relPath) {
  const parts = String(relPath || '')
    .split(/[\\/]/)
    .map((p) => p.trim())
    .filter((p) => p && p !== '.' && p !== '..');
  return parts.join('/');
}

// 자격증/어학 폴더용: 상대 경로를 CERT_DIR 밑으로 안전하게 변환 (경로 탈출 방지)
function resolveCertPath(relPath) {
  const clean = sanitizeRelPath(relPath);
  const full = path.join(CERT_DIR, clean);
  const normalizedRoot = path.join(CERT_DIR, path.sep);
  if (full !== CERT_DIR && !full.startsWith(normalizedRoot)) {
    throw new Error('올바르지 않은 경로입니다.');
  }
  return { clean, full };
}

// 폴더/파일 이름에 경로 구분자가 섞여 들어오는 것을 막음 (단일 세그먼트만 허용)
function sanitizeSegmentName(name) {
  return String(name || '').trim().replace(/[\\/]/g, '');
}

// 같은 이름의 파일이 있으면 "이름 (2).ext" 형태로 겹치지 않게 만듦
function dedupeFileName(dir, baseName) {
  const ext = path.extname(baseName);
  const stem = baseName.slice(0, baseName.length - ext.length);
  let candidate = baseName;
  let n = 2;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${stem} (${n})${ext}`;
    n++;
  }
  return candidate;
}

// 파일을 메모리로 먼저 받은 뒤, 멀티파트 전체(날짜 필드 포함)가 다 파싱되고 나서
// 직접 디스크에 씀. 이렇게 하면 폼에서 날짜/파일 필드가 어떤 순서로 전송되어도 안전함
// (반대로 diskStorage를 쓰면 파일 파트가 날짜 파트보다 먼저 오는 경우 날짜를 못 읽는 버그가 생김)
const upload = multer({
  storage: multer.memoryStorage(),
  preservePath: true, // 폴더 업로드 시 상대 경로(myproject/src/main.js)를 그대로 유지
  limits: { fileSize: 30 * 1024 * 1024, files: 500 }, // 파일당 최대 30MB, 최대 500개
});

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 특정 날짜(또는 전체)의 업로드 목록 조회
app.get('/api/files', (req, res) => {
  let list = readMeta();
  if (req.query.date) list = list.filter((m) => m.date === req.query.date);
  list.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  res.json(list);
});

// 날짜별 업로드 개수 (캘린더 뱃지 표시용)
app.get('/api/counts', (req, res) => {
  const counts = {};
  for (const m of readMeta()) counts[m.date] = (counts[m.date] || 0) + 1;
  res.json(counts);
});

// 업로드 (여러 파일 또는 폴더 전체)
app.post('/api/upload', (req, res) => {
  upload.array('files', 500)(req, res, (err) => {
    if (err) return res.status(400).json({ ok: false, error: err.message });

    const date = req.body.date;
    if (!DATE_RE.test(date)) return res.status(400).json({ ok: false, error: '올바르지 않은 날짜입니다.' });

    const note = req.body.note || '';
    const meta = readMeta();
    const now = new Date().toISOString();
    const batchId = crypto.randomUUID();
    const batchDir = path.join(UPLOAD_DIR, date, batchId);

    for (const file of req.files || []) {
      const rel = sanitizeRelPath(fixFilenameEncoding(file.originalname)) || crypto.randomUUID();
      const fullPath = path.join(batchDir, rel);
      fs.mkdirSync(path.dirname(fullPath), { recursive: true });
      fs.writeFileSync(fullPath, file.buffer);

      meta.push({
        id: crypto.randomUUID(),
        date,
        storedRelPath: path.join(batchId, rel).split(path.sep).join('/'),
        displayName: rel,
        size: file.size,
        note,
        uploadedAt: now,
      });
    }

    writeMeta(meta);
    res.json({ ok: true, count: (req.files || []).length });
  });
});

function resolveFile(id) {
  const meta = readMeta();
  const item = meta.find((m) => m.id === id);
  if (!item) return null;
  const filePath = path.join(UPLOAD_DIR, item.date, item.storedRelPath);
  if (!fs.existsSync(filePath)) return null;
  return { item, filePath };
}

// 코드 미리보기 (텍스트로 반환)
app.get('/api/view/:id', (req, res) => {
  const resolved = resolveFile(req.params.id);
  if (!resolved) return res.status(404).send('파일을 찾을 수 없습니다.');
  res.type('text/plain; charset=utf-8').send(fs.readFileSync(resolved.filePath, 'utf-8'));
});

// 다운로드
app.get('/api/download/:id', (req, res) => {
  const resolved = resolveFile(req.params.id);
  if (!resolved) return res.status(404).send('파일을 찾을 수 없습니다.');
  const baseName = path.basename(resolved.item.displayName);
  res.download(resolved.filePath, baseName);
});

// 삭제
app.delete('/api/files/:id', (req, res) => {
  const meta = readMeta();
  const idx = meta.findIndex((m) => m.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false });

  const item = meta[idx];
  const filePath = path.join(UPLOAD_DIR, item.date, item.storedRelPath);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

  meta.splice(idx, 1);
  writeMeta(meta);
  res.json({ ok: true });
});

// ---- 조별프로젝트 가능시간 정하기 ----

// 프로젝트 목록
app.get('/api/team-schedule/projects', (req, res) => {
  const data = readTS();
  const list = data.projects.map((p) => ({
    id: p.id,
    name: p.name,
    startDate: p.startDate,
    endDate: p.endDate,
    participantCount: p.participants.length,
    createdAt: p.createdAt,
  }));
  list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(list);
});

// 프로젝트 생성
app.post('/api/team-schedule/projects', (req, res) => {
  const { name, startDate, endDate } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ ok: false, error: '프로젝트 이름을 입력해주세요.' });
  if (!DATE_RE.test(startDate) || !DATE_RE.test(endDate)) return res.status(400).json({ ok: false, error: '올바른 날짜를 입력해주세요.' });
  if (startDate > endDate) return res.status(400).json({ ok: false, error: '종료일이 시작일보다 빠를 수 없습니다.' });

  const data = readTS();
  const project = {
    id: crypto.randomUUID(),
    name: String(name).trim(),
    startDate,
    endDate,
    extraHours: [],
    participants: [],
    createdAt: new Date().toISOString(),
  };
  data.projects.push(project);
  writeTS(data);
  res.json({ ok: true, project });
});

// 프로젝트 상세 (참가자 전체 데이터 포함)
app.get('/api/team-schedule/projects/:id', (req, res) => {
  const data = readTS();
  const project = data.projects.find((p) => p.id === req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: '프로젝트를 찾을 수 없습니다.' });
  res.json(project);
});

// 프로젝트 삭제
app.delete('/api/team-schedule/projects/:id', (req, res) => {
  const data = readTS();
  const idx = data.projects.findIndex((p) => p.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false });
  data.projects.splice(idx, 1);
  writeTS(data);
  res.json({ ok: true });
});

// 추가 시간대 등록 (22시 이후 등)
app.post('/api/team-schedule/projects/:id/extra-hour', (req, res) => {
  const hour = Number(req.body?.hour);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return res.status(400).json({ ok: false, error: '올바른 시간이 아닙니다.' });

  const data = readTS();
  const project = data.projects.find((p) => p.id === req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: '프로젝트를 찾을 수 없습니다.' });

  if (!project.extraHours.includes(hour)) {
    project.extraHours.push(hour);
    project.extraHours.sort((a, b) => a - b);
    writeTS(data);
  }
  res.json({ ok: true, extraHours: project.extraHours });
});

// 참가자 가능/불가능 시간 저장 (이름으로 upsert)
app.put('/api/team-schedule/projects/:id/participants/:name', (req, res) => {
  const data = readTS();
  const project = data.projects.find((p) => p.id === req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: '프로젝트를 찾을 수 없습니다.' });

  const name = decodeURIComponent(req.params.name).trim();
  if (!name) return res.status(400).json({ ok: false, error: '이름을 입력해주세요.' });

  const recurringClasses = Array.isArray(req.body?.recurringClasses) ? req.body.recurringClasses : [];
  const unavailable = Array.isArray(req.body?.unavailable) ? req.body.unavailable : [];
  const notes = (req.body?.notes && typeof req.body.notes === 'object' && !Array.isArray(req.body.notes)) ? req.body.notes : {};

  let participant = project.participants.find((p) => p.name === name);
  if (!participant) {
    participant = { name, recurringClasses: [], unavailable: [], notes: {} };
    project.participants.push(participant);
  }
  participant.recurringClasses = recurringClasses;
  participant.unavailable = unavailable;
  participant.notes = notes;
  participant.updatedAt = new Date().toISOString();

  writeTS(data);
  res.json({ ok: true, participant });
});

// 참가자 삭제
app.delete('/api/team-schedule/projects/:id/participants/:name', (req, res) => {
  const data = readTS();
  const project = data.projects.find((p) => p.id === req.params.id);
  if (!project) return res.status(404).json({ ok: false, error: '프로젝트를 찾을 수 없습니다.' });

  const name = decodeURIComponent(req.params.name).trim();
  const idx = project.participants.findIndex((p) => p.name === name);
  if (idx === -1) return res.status(404).json({ ok: false });
  project.participants.splice(idx, 1);
  writeTS(data);
  res.json({ ok: true });
});

// ---- 자격증 및 어학: 폴더 + 파일 관리 ----

// 특정 폴더의 하위 폴더/파일 목록
app.get('/api/cert/list', (req, res) => {
  let resolved;
  try {
    resolved = resolveCertPath(req.query.path || '');
  } catch {
    return res.status(400).json({ ok: false, error: '올바르지 않은 경로입니다.' });
  }
  if (!fs.existsSync(resolved.full)) return res.status(404).json({ ok: false, error: '폴더를 찾을 수 없습니다.' });

  const entries = fs.readdirSync(resolved.full, { withFileTypes: true });
  const folders = entries
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
    .sort((a, b) => a.localeCompare(b, 'ko'));
  const files = entries
    .filter((e) => e.isFile())
    .map((e) => {
      const stat = fs.statSync(path.join(resolved.full, e.name));
      return { name: e.name, size: stat.size, modifiedAt: stat.mtime.toISOString() };
    })
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));

  res.json({ path: resolved.clean, folders, files });
});

// 새 폴더 만들기
app.post('/api/cert/folder', (req, res) => {
  const name = sanitizeSegmentName(req.body?.name);
  if (!name) return res.status(400).json({ ok: false, error: '폴더 이름을 입력해주세요.' });

  let parent;
  try {
    parent = resolveCertPath(req.body?.path || '');
  } catch {
    return res.status(400).json({ ok: false, error: '올바르지 않은 경로입니다.' });
  }
  const target = path.join(parent.full, name);
  if (fs.existsSync(target)) return res.status(400).json({ ok: false, error: '이미 같은 이름의 폴더가 있습니다.' });

  fs.mkdirSync(target, { recursive: true });
  res.json({ ok: true });
});

// 파일 업로드 (현재 폴더에)
app.post('/api/cert/upload', (req, res) => {
  upload.array('files', 50)(req, res, (err) => {
    if (err) return res.status(400).json({ ok: false, error: err.message });

    let target;
    try {
      target = resolveCertPath(req.body?.path || '');
    } catch {
      return res.status(400).json({ ok: false, error: '올바르지 않은 경로입니다.' });
    }
    if (!fs.existsSync(target.full)) return res.status(404).json({ ok: false, error: '폴더를 찾을 수 없습니다.' });

    for (const file of req.files || []) {
      const baseName = path.basename(sanitizeSegmentName(fixFilenameEncoding(file.originalname))) || crypto.randomUUID();
      const finalName = dedupeFileName(target.full, baseName);
      fs.writeFileSync(path.join(target.full, finalName), file.buffer);
    }
    res.json({ ok: true, count: (req.files || []).length });
  });
});

// 파일 열기 (브라우저가 종류에 맞게 보여줌: PDF/이미지는 바로 미리보기)
app.get('/api/cert/file', (req, res) => {
  let resolved;
  try {
    resolved = resolveCertPath(req.query.path || '');
  } catch {
    return res.status(400).send('올바르지 않은 경로입니다.');
  }
  if (!fs.existsSync(resolved.full) || !fs.statSync(resolved.full).isFile()) return res.status(404).send('파일을 찾을 수 없습니다.');
  res.sendFile(resolved.full);
});

// 다운로드
app.get('/api/cert/download', (req, res) => {
  let resolved;
  try {
    resolved = resolveCertPath(req.query.path || '');
  } catch {
    return res.status(400).send('올바르지 않은 경로입니다.');
  }
  if (!fs.existsSync(resolved.full) || !fs.statSync(resolved.full).isFile()) return res.status(404).send('파일을 찾을 수 없습니다.');
  res.download(resolved.full, path.basename(resolved.full));
});

// 파일/폴더 삭제
app.delete('/api/cert/item', (req, res) => {
  let resolved;
  try {
    resolved = resolveCertPath(req.query.path || '');
  } catch {
    return res.status(400).json({ ok: false, error: '올바르지 않은 경로입니다.' });
  }
  if (!resolved.clean) return res.status(400).json({ ok: false, error: '최상위 폴더는 삭제할 수 없습니다.' });
  if (!fs.existsSync(resolved.full)) return res.status(404).json({ ok: false, error: '찾을 수 없습니다.' });

  fs.rmSync(resolved.full, { recursive: true, force: true });
  res.json({ ok: true });
});

// ---- 메인 캘린더 일정 ----

// 일정 목록 (카테고리/날짜로 필터 가능)
app.get('/api/events', (req, res) => {
  let list = readEvents();
  if (req.query.category) list = list.filter((e) => e.category === req.query.category);
  if (req.query.date) list = list.filter((e) => e.date === req.query.date);
  list.sort((a, b) => a.date.localeCompare(b.date));
  res.json(list);
});

// 일정 추가
app.post('/api/events', (req, res) => {
  const { date, title, category, memo } = req.body || {};
  if (!DATE_RE.test(date)) return res.status(400).json({ ok: false, error: '올바르지 않은 날짜입니다.' });
  if (!title || !String(title).trim()) return res.status(400).json({ ok: false, error: '일정 제목을 입력해주세요.' });
  if (!EVENT_CATEGORIES.includes(category)) return res.status(400).json({ ok: false, error: '올바르지 않은 카테고리입니다.' });

  const list = readEvents();
  const event = {
    id: crypto.randomUUID(),
    date,
    title: String(title).trim(),
    category,
    memo: memo ? String(memo).trim() : '',
    createdAt: new Date().toISOString(),
  };
  list.push(event);
  writeEvents(list);
  res.json({ ok: true, event });
});

// 일정 삭제
app.delete('/api/events/:id', (req, res) => {
  const list = readEvents();
  const idx = list.findIndex((e) => e.id === req.params.id);
  if (idx === -1) return res.status(404).json({ ok: false });
  list.splice(idx, 1);
  writeEvents(list);
  res.json({ ok: true });
});

app.listen(PORT, () => {
  console.log(`코딩 자료 업로드 사이트가 실행 중입니다: http://localhost:${PORT}`);
});
