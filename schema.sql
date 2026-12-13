CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT '',
  pin TEXT NOT NULL UNIQUE,
  face TEXT, -- üz deskriptorları (JSON, face-api 128 rəqəm × N); NULL = qeydiyyatda deyil
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
-- type: in | break_start | break_end | out ; ts = unix ms (server vaxtı)
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  emp_id INTEGER NOT NULL REFERENCES employees(id),
  type TEXT NOT NULL,
  ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ev_emp_ts ON events(emp_id, ts);
CREATE INDEX IF NOT EXISTS ev_ts ON events(ts);
-- səhv PIN cəhdləri (IP üzrə limit)
CREATE TABLE IF NOT EXISTS fails (ip TEXT NOT NULL, ts INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS fails_ip ON fails(ip, ts);
-- məkanın Wi-Fi şəbəkələri (boşdursa məhdudiyyət yoxdur)
CREATE TABLE IF NOT EXISTS networks (id INTEGER PRIMARY KEY AUTOINCREMENT, net TEXT NOT NULL UNIQUE, label TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
-- üz qeydiyyatı üçün şəxsi link: bir dəfəlik, 24 saat (işçi öz telefonunda üzünü çəkir)
CREATE TABLE IF NOT EXISTS enroll (token TEXT PRIMARY KEY, emp_id INTEGER NOT NULL REFERENCES employees(id), exp INTEGER NOT NULL, used INTEGER);
-- canlılıq yoxlaması: PIN-dən sonra verilən təsadüfi hərəkətlər və uğurlu təsdiqdən sonra qeyd üçün bilet (qısa ömürlü)
CREATE TABLE IF NOT EXISTS chal (emp_id INTEGER PRIMARY KEY, seq TEXT NOT NULL, exp INTEGER NOT NULL, ticket TEXT);
-- əməkhaqqı ayarları (işçi başına): aylıq sabit maaş (qəpik), iş başlama saatı, gündəlik saat, ayda iş günü
CREATE TABLE IF NOT EXISTS pay (emp_id INTEGER PRIMARY KEY REFERENCES employees(id), salary_q INTEGER NOT NULL DEFAULT 0, start TEXT NOT NULL DEFAULT '09:00', hours REAL NOT NULL DEFAULT 8, days INTEGER NOT NULL DEFAULT 26);
-- əl ilə tutulmalar (avans, cərimə, borc...): month = YYYY-MM, amount_q = qəpik
CREATE TABLE IF NOT EXISTS deductions (id INTEGER PRIMARY KEY AUTOINCREMENT, emp_id INTEGER NOT NULL REFERENCES employees(id), month TEXT NOT NULL, amount_q INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ded_month ON deductions(month, emp_id);
-- ümumi ayarlar (məs. grace = gecikmə güzəşti, dəqiqə)
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- vəzifələr və iş saatları (rəhbər yaradır); işçiyə employees.role = positions.name ilə bağlanır
CREATE TABLE IF NOT EXISTS positions (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE, start TEXT NOT NULL, end TEXT NOT NULL, created_at INTEGER NOT NULL);
-- həftəlik iş/istirahət cədvəli (hər həftə təkrarlanır): week = 7 simvol B.e.→B., '1' iş günü
CREATE TABLE IF NOT EXISTS schedule (emp_id INTEGER PRIMARY KEY REFERENCES employees(id), week TEXT NOT NULL);
-- rəhbərin əl ilə daxil etdiyi qeydlər (yalnız bunları sonradan düzəltmək/silmək olar; işçinin üz təsdiqli qeydlərinə toxunulmur)
CREATE TABLE IF NOT EXISTS admin_events (event_id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, edited_at INTEGER);
-- rəhbər hesabları (sahib = ADMIN_KEY; bunlar sahibin yaratdığı ayrıca parollu rəhbərlər). hash = SHA-256(ADMIN_KEY|parol)
CREATE TABLE IF NOT EXISTS managers (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL);
-- əməliyyat jurnalı: kim, nə vaxt, nəyi dəyişib (köhnə dəyər ilə)
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts);
-- hər işçi qeydinin anındakı kiçik şəkil (rəhbər yoxlaması üçün; 90 gündən sonra silinir)
CREATE TABLE IF NOT EXISTS photos (event_id INTEGER PRIMARY KEY, jpg TEXT NOT NULL);
-- işçinin qeydiyyat şəkli (müqayisə üçün)
CREATE TABLE IF NOT EXISTS face_photos (emp_id INTEGER PRIMARY KEY, jpg TEXT NOT NULL, ts INTEGER NOT NULL);
-- link ilə edilən üz qeydiyyatı rəhbər təsdiqləyənə qədər gözləyir
CREATE TABLE IF NOT EXISTS enroll_pending (emp_id INTEGER PRIMARY KEY, samples TEXT NOT NULL, photo TEXT NOT NULL, created_at INTEGER NOT NULL);

CREATE TABLE IF NOT EXISTS leaves (id INTEGER PRIMARY KEY AUTOINCREMENT, emp_id INTEGER REFERENCES employees(id), kind TEXT NOT NULL, from_d TEXT NOT NULL, to_d TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS leaves_d ON leaves(from_d, to_d);
