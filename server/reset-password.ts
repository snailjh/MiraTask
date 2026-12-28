import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createResetToken } from './auth.ts';
import { openDb } from './db.ts';

// The way back in when nobody who can log in is an admin. Only someone with access to the server can run it.
const path = join(process.env.DATA_DIR ?? './data', 'mira.db');
if (!existsSync(path)) {
  console.error(`DB 파일이 없습니다: ${path}`);
  process.exit(1);
}
const db = openDb(path);
const email = process.argv[2]?.trim().toLowerCase();
const user = email
  ? (db.prepare('SELECT id, name, active FROM users WHERE email = ?').get(email) as { id: number; name: string; active: number } | undefined)
  : undefined;

if (user?.active) {
  const token = createResetToken(db, user.id);
  // Whoever can run this can get in anyway; a lost phone must not lock the last admin out.
  const otp = db.prepare('UPDATE users SET otp_secret = NULL, otp_pending = NULL WHERE id = ? AND otp_secret IS NOT NULL').run(user.id);
  if (otp.changes) console.log('2단계 인증을 껐습니다. 로그인한 뒤 내 계정에서 다시 켤 수 있습니다.');
  console.log(`${user.name}님의 비밀번호 재설정 링크입니다. 24시간 안에 한 번만 쓸 수 있습니다.`);
  // The address the team uses: PUBLIC_URL, or where someone last logged in from. In Docker the port of the container
  // is not the one of the computer, so localhost is the last resort.
  const known = db.prepare("SELECT value FROM settings WHERE key = 'origin'").get() as { value: string } | undefined;
  const origin = (process.env.PUBLIC_URL?.trim() || known?.value || '').replace(/\/+$/, '');
  console.log(`${origin || `http://localhost:${process.env.PORT ?? 4000}`}/invite/${token}`);
  if (!origin) console.log('다른 컴퓨터에서 열려면 localhost 를 서버 주소로 바꾸세요.');
} else {
  if (user) console.error('비활성화된 계정입니다. 관리자가 팀원 창에서 다시 활성화해야 합니다.');
  else if (email) console.error(`가입하지 않은 이메일입니다: ${email}`);
  console.error('사용법: npm run reset-password -- 이메일');
  const admins = db.prepare("SELECT name, email FROM users WHERE role IN ('admin', 'super') AND active = 1 ORDER BY id").all() as { name: string; email: string }[];
  if (admins.length) console.error(`관리자: ${admins.map((a) => `${a.name} <${a.email}>`).join(', ')}`);
  process.exitCode = 1;
}
db.close();
