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
